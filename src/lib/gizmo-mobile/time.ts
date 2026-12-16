// The server and phone must agree on the Swedish workday, including at midnight.
// The live clock has its own wall-clock timestamp so ticking can safely pause.
export type Work = { projectId: string; task: string }
export type Period = Work & { day: string; start: number; end: number; pause: number }
export type Entry = Period & { id: string; source: 'manual' | 'timer' }
export type Timer = Work & { day: string; start: number; startedAt: number; stoppedAt?: number }
export type Ledger = {
  revision: number
  timer: Timer | null
  entries: Entry[]
  submitted: string[]
  preferred?: Work
  example?: string
}
export type Command =
  | { kind: 'start' | 'choose'; work: Work }
  | { kind: 'stop' | 'resume' | 'discard' }
  | { kind: 'save'; period: Period; editId?: string; fromTimer?: boolean }
  | { kind: 'remove'; id: string }
  | { kind: 'submit' | 'reopen'; day: string }

export const tasks = ['Montering', 'Rivning', 'Snickeri', 'Målning', 'Förberedelser', 'Städning', 'Övrigt']
export function preferredWork(ledger: Ledger, projectIds: string[]): Work {
  const saved = ledger.preferred
  if (saved && projectIds.includes(saved.projectId) && tasks.includes(saved.task)) return saved
  return { projectId: projectIds[0] ?? '', task: tasks[0] }
}
export const demoProjects = [
  { id: 'eken', title: 'Villa Eken' },
  { id: 'linden', title: 'Brf Linden' },
  { id: 'eken-backe', title: 'Radhus Björkbacken' },
]
export function pad(value: number) {
  return String(value).padStart(2, '0')
}
const timeZone = 'Europe/Stockholm'
const dayFormat = new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
const clockFormat = new Intl.DateTimeFormat('sv-SE', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
export function localDay(timestamp: number) {
  return dayFormat.format(timestamp)
}
export function addDays(day: string, count: number) {
  const d = new Date(day + 'T12:00Z')
  if (!Number.isFinite(d.getTime())) return ''
  return localDay(d.setUTCDate(d.getUTCDate() + count))
}
export function minute(timestamp: number) {
  const [hours, mins] = clockFormat.format(timestamp).split(':')
  return Number(hours) * 60 + Number(mins)
}
export function time(value: number) {
  return Number.isInteger(value) ? pad(Math.floor(value / 60)) + ':' + pad(value % 60) : ''
}
export function minutes(period: Period) {
  return period.end - period.start - period.pause
}
export function duration(total: number) {
  const h = Math.floor(total / 60)
  const m = total % 60
  return [h && h + ' h', (m || !h) && m + ' min'].filter(Boolean).join(' ')
}
export function dayEntries(ledger: Ledger, day: string) {
  return ledger.entries.filter(e => e.day === day).sort((a, b) => a.start - b.start)
}
export function summarize(entries: Entry[]) {
  const projects = new Map<string, number>()
  let total = 0
  for (const e of entries) {
    total += minutes(e)
    projects.set(e.projectId, (projects.get(e.projectId) ?? 0) + minutes(e))
  }
  return { total, projects }
}
export function initialLedger(demo: boolean, now: number): Ledger {
  const ledger: Ledger = { revision: 0, entries: [], timer: null, submitted: [] }
  if (demo) {
    const day = addDays(localDay(now), -1)
    ledger.example = day
    ledger.entries = [
      { id: 'first', day, start: 420, end: 720, pause: 30, source: 'timer', projectId: 'eken', task: tasks[0] },
      { id: 'second', day, start: 720, end: 930, pause: 0, source: 'manual', projectId: 'linden', task: tasks[0] },
    ]
  }
  return ledger
}

export function timerCovers(timer: Timer | null, day: string) {
  return !!timer && timer.day <= day && (timer.stoppedAt === undefined || day <= localDay(timer.stoppedAt))
}

export function periodError(ledger: Ledger, period: Period, now: number, editId?: string, fromTimer = false) {
  const { day, start, end, pause } = period
  if (ledger.submitted.includes(day)) return 'Dagen är redan skickad för attest.'
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || addDays(day, 0) !== day || day > localDay(now)) return 'Välj ett giltigt datum senast idag.'
  if (!period.projectId || !tasks.includes(period.task)) return 'Välj projekt och arbetsmoment.'
  if (![start, end].every(Number.isInteger) || start < 0 || end > 1440 || end <= start) {
    return 'Ange en sluttid efter starttiden samma dag.'
  }
  if (!Number.isInteger(pause) || pause < 0 || pause >= end - start) return 'Rasten måste vara i hela minuter och kortare än passet.'
  const timer = ledger.timer
  if (!fromTimer && timer && timerCovers(timer, day) && (day > timer.day || end > timer.start)) {
    return 'Tiden överlappar klockan som startade ' + time(timer.start) + '.'
  }
  if (day === localDay(now) && end > minute(now)) return 'Sluttiden får inte vara i framtiden.'
  const conflict = ledger.entries.find(e => e.id !== editId && e.day === day && start < e.end && end > e.start)
  if (conflict) return 'Tiden överlappar ' + time(conflict.start) + '–' + time(conflict.end) + '.'
  return null
}

export function change(ledger: Ledger, command: Command, projectIds: string[], now: number): Ledger {
  const { timer, entries, submitted } = ledger
  const next = { ...ledger, revision: ledger.revision + 1 }
  const today = localDay(now)
  const locked = (day: string) => submitted.includes(day)
  const stale = 'Tiden har ändrats. Öppna dagen igen.'
  switch (command.kind) {
    case 'choose':
    case 'start': {
      if (timer) throw new Error('En klocka är redan startad.')
      const { projectId, task } = command.work
      if (!projectIds.includes(projectId) || !tasks.includes(task)) throw new Error('Välj projekt och arbetsmoment.')
      if (command.kind === 'choose') {
        next.preferred = { projectId, task }
        break
      }
      if (locked(today)) throw new Error('Dagen är redan skickad för attest.')
      if (entries.some(e => e.day === today && e.end > minute(now))) throw new Error('Klockan överlappar en registrerad tid.')
      next.timer = { projectId, task, day: today, start: minute(now), startedAt: now }
      break
    }
    case 'stop':
      if (!timer || timer.stoppedAt !== undefined) throw new Error(stale)
      next.timer = { ...timer, stoppedAt: now }
      break
    case 'resume':
      if (timer?.stoppedAt === undefined || timer.day !== localDay(timer.startedAt)) throw new Error(stale)
      next.timer = { ...timer, stoppedAt: undefined }
      break
    case 'discard':
      if (timer?.stoppedAt === undefined) throw new Error(stale)
      next.timer = null
      break
    case 'save': {
      const { period, editId, fromTimer } = command
      const old = entries.find(e => e.id === editId)
      if (editId && (!old || old.day !== period.day)) throw new Error(stale)
      if (fromTimer) {
        if (editId || timer?.stoppedAt === undefined || timer.day !== period.day) throw new Error(stale)
        // Review each date separately, preserving the original stop across reloads.
        const tomorrow = addDays(timer.day, 1)
        const last = localDay(timer.stoppedAt)
        next.timer = tomorrow < last || (tomorrow === last && minute(timer.stoppedAt) > 0)
          ? { ...timer, day: tomorrow, start: 0 }
          : null
      }
      if (!projectIds.includes(period.projectId)) throw new Error('Välj ett aktivt projekt.')
      const error = periodError(ledger, period, now, editId, fromTimer)
      if (error) throw new Error(error)
      const entry: Entry = {
        ...period,
        id: old?.id ?? crypto.randomUUID(),
        source: old?.source ?? (fromTimer ? 'timer' : 'manual'),
      }
      next.entries = [...entries.filter(e => e.id !== editId), entry]
      break
    }
    case 'remove': {
      const old = entries.find(e => e.id === command.id)
      if (!old || locked(old.day)) throw new Error(stale)
      next.entries = entries.filter(e => e.id !== command.id)
      break
    }
    case 'submit':
      if (!dayEntries(ledger, command.day).length || locked(command.day)) throw new Error('Det finns inget utkast att skicka.')
      if (timerCovers(timer, command.day)) throw new Error('Stoppa klockan och spara tiden först.')
      next.submitted = [...submitted, command.day]
      break
    case 'reopen':
      next.submitted = submitted.filter(day => day !== command.day)
      break
  }
  return next
}
