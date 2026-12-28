import type { ActionCaseItemView } from './contracts'
import type { CustomerPlanning } from './customerPlanning'
// @ts-expect-error Node strip-types tests require the explicit extension.
import { choiceRows } from './customerChoiceCosting.ts'

export type TimeFields = { target: string; date: string; note: string; hours: string }
export type TimeEntry = TimeFields & { id: string; revision: number; editable: boolean; title: string }
export type TimeReport = { closed: boolean; rows: TimeEntry[] }
export type TimeCommand = { id: string; revision: number } & ({ remove: true } | (TimeFields & { remove: false }))

export const timeToday = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' })
export const timeLabel = (hours: number) => hours.toLocaleString('sv-SE', { maximumFractionDigits: 2 }) + ' tim'

// Keep the total in hundredths, including for whole crews working more than 24 person-hours.
export function timeHundredths(value: string) {
  const parsed = /^(\d{1,5})(?:[,.](\d{1,2}))?$/.exec(value.trim())
  if (!parsed) return null
  const result = Number(parsed[1]) * 100 + Number((parsed[2] ?? '').padEnd(2, '0'))
  return result || null
}

export function timeFieldError(row: TimeFields) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date) || row.date.startsWith('0000') ||
      !Number.isFinite(Date.parse(row.date)) || new Date(row.date).toISOString().slice(0, 10) !== row.date) return 'Ange ett giltigt datum.'
  if (row.note.length > 1000 || row.note.includes('\0')) return 'Kontrollera fritexten.'
  if (timeHundredths(row.hours) === null) return 'Ange timmar över noll med högst två decimaler.'
  return ''
}

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/
export function timeCommand(body: Record<string, unknown>): TimeCommand {
  const { id, revision, remove, target, date, note, hours } = body
  if (typeof id !== 'string' || !uuid.test(id) || typeof revision !== 'number' ||
      !Number.isSafeInteger(revision) || revision < 0 || revision > 2147483646) throw Error('TIME_INVALID')
  if (remove === true && revision > 0) return { id, revision, remove }
  if (remove !== false || typeof target !== 'string' || (target && !/^(item|order):/.test(target)) ||
      (target && !uuid.test(target.slice(target.indexOf(':') + 1))) || typeof date !== 'string' ||
      typeof note !== 'string' || typeof hours !== 'string' || timeFieldError({ target, date, note, hours })) throw Error('TIME_INVALID')
  return { id, revision, remove, target, date, note, hours }
}

type Work = { id: string; category?: string; quantity?: number | null; unit?: string; unitCost?: number | null; reservePercent?: number; description: string }
function ownHours(lines: Work[]) {
  return lines.flatMap(line => {
    if (line.category !== 'own_labor' || !['tim','h','timme','timmar'].includes(line.unit?.trim().toLowerCase() ?? '') ||
        line.quantity == null || line.quantity <= 0) return []
    return [{ id: line.id, title: line.description, hours: line.quantity, reserve: line.quantity * (line.reservePercent ?? 0) / 100,
      rateOre: line.unitCost != null && Number.isFinite(line.unitCost) && line.unitCost >= 0 ? Math.round(line.unitCost * 100) : null }]
  })
}

export function timeTargets(items: ActionCaseItemView[], planning?: CustomerPlanning | null) {
  const targets = items.filter(item => !['declined','cancelled'].includes(item.status)).map(item => ({
    key: 'item:' + item.id, title: item.title,
    lines: item.lumpSum ? [] : ownHours(item.costLines.filter(l => !l.coveredByQuoteId && l.pricingMethod !== 'quotes')),
  }))
  for (const order of planning?.orders ?? []) {
    if (order.status !== 'approved' || targets.some(t => t.key === 'order:' + order.orderId)) continue
    const option = planning?.items.find(i => i.id === order.optionId)
    if (!option) continue
    const lines = choiceRows(planning?.costing?.[option.id], option.id)
    targets.push({ key: 'order:' + order.orderId, title: 'ÄTA · ' + option.title,
      lines: ownHours(lines.map(row => ({ ...row, description: row.title, unitCost: row.unitCostOre == null ? null : row.unitCostOre / 100 }))) })
  }
  return targets
}

// Reports belong to a moment, not a particular calculation row. Do not guess
// a rate for a mixed moment, a removed one or time entered for the whole project.
export function timeOutcome(targets: ReturnType<typeof timeTargets>, rows: TimeEntry[]) {
  const byKey = new Map(targets.map(t => [t.key,t]))
  const groups = new Map<string,{title:string; hundredths:number}>()
  for (const row of rows) {
    const hours = timeHundredths(row.hours)
    if (hours === null) return null
    const title = byKey.get(row.target)?.title || row.title || (row.target ? 'Tidigare moment' : 'Hela projektet')
    const group = groups.get(row.target) ?? {title, hundredths:0}
    group.hundredths += hours
    groups.set(row.target,group)
  }
  const parts = Array.from(groups, ([key, group]) => {
    const rates = new Set(byKey.get(key)?.lines.map(l => l.rateOre))
    const rate = rates.size === 1 ? [...rates][0] : null
    const cost = rate == null ? null : Math.round(group.hundredths * rate / 100)
    return { key, title:group.title, hours:group.hundredths/100, rate, cost, mixed:rates.size > 1 }
  })
  const knownCost = parts.length && parts.every(p=>p.cost === null)
    ? null : parts.reduce((s,p)=>s+(p.cost ?? 0),0)
  return {
    parts,
    hours: Array.from(groups.values()).reduce((s,g)=>s+g.hundredths,0)/100,
    missing: Math.round(parts.reduce((s,p)=>s+(p.cost === null ? p.hours : 0),0)*100)/100,
    knownCost,
  }
}
