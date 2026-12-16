'use client'

import { useEffect, useRef, useState } from 'react'
import { Check, ChevronLeft, ChevronRight, NotebookText, Plus, ReceiptText } from 'lucide-react'
import {
  dayEntries, localDay, preferredWork, tasks, time, timerCovers,
  type Command, type Ledger,
} from '@/lib/gizmo-mobile/time'
import { TimeRequestError, transact } from '@/lib/gizmo-mobile/storage'
import TimeEditor, { type Project } from './TimeEditor'
import { ClockPanel, DatePicker, DayReport, dateTitle } from './Day'
import './mobile.css'

type Props = {
  scope: string
  initials: string
  company: string
  demo: boolean
  projects: Project[]
}
type View = 'day' | 'project' | 'task' | 'add' | 'edit' | 'review' | 'info'
const headings = {
  day: 'Min dag', project: 'Välj projekt', task: 'Välj arbetsmoment', add: 'Lägg till tid', edit: 'Ändra tid',
  review: 'Granska dagen', info: 'Gizmo Mobil',
}
const storageError = 'Det gick inte att nå lokal lagring. Kontrollera webbläsarens inställningar och ladda om sidan.'

export default function TimeApp({ scope, demo, projects, company, initials }: Props) {
  const [ledger, setLedger] = useState<Ledger | null>(null)
  const [now, setNow] = useState(0)
  const [date, setDate] = useState<string | null>(null)
  const [view, setView] = useState<View>('day')
  const [editing, setEditing] = useState<string>()
  const [returnView, setReturnView] = useState<View>('day')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [unavailable, setUnavailable] = useState('')
  const channel = useRef<BroadcastChannel | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    let alive = true
    const refresh = async () => {
      if (document.hidden) return
      try {
        const fresh = await transact(scope, demo)
        if (!alive) return
        setNow(Date.now())
        setLedger(current => !current || current.revision < fresh.revision ? fresh : current)
      } catch (reason) {
        if (alive) setUnavailable(reason instanceof TimeRequestError ? reason.message : storageError)
      }
    }
    void refresh()
    const tick = window.setInterval(() => setNow(Date.now()), 10000)
    if ('BroadcastChannel' in window) {
      channel.current = new BroadcastChannel('gizmo-mobile-time:' + scope)
      channel.current.onmessage = refresh
    }
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('pageshow', refresh)
    return () => {
      alive = false
      channel.current?.close()
      window.clearInterval(tick)
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('pageshow', refresh)
    }
  }, [scope, demo])

  const pending = ledger?.timer?.stoppedAt !== undefined ? ledger.timer : null
  const stopped = !!pending
  const today = localDay(now)
  const day = pending?.day ?? date ?? today
  useEffect(() => {
    window.scrollTo(0, 0)
    heading.current?.focus({ preventScroll: true })
  }, [view, stopped, day])

  if (unavailable) return <main className="gm">
    <h1>Gizmo Mobil</h1>
    <p className="gm-notice" role="alert">{unavailable}</p>
    <button className="gm-primary" type="button" onClick={() => window.location.reload()}>Ladda om</button>
  </main>
  if (!ledger) return <main className="gm"><p role="status">Öppnar Min dag…</p></main>
  const { timer } = ledger
  const entries = dayEntries(ledger, day)
  const active = timerCovers(timer, day)
  const submitted = ledger.submitted.includes(day)
  const clockVisible = !submitted && (timer ? day === timer.day : day === today && projects.length > 0)
  const projectIds = projects.map(p => p.id)
  const work = preferredWork(ledger, projectIds)
  const selected = timer ?? work
  const projectName = (id: string) => projects.find(p => p.id === id)?.title ?? 'Inaktivt projekt'
  const edit = entries.find(e => e.id === editing)
  const revision = ledger.revision
  const screen = stopped ? 'stop' : view

  function go(target: View, selectedDay = day) {
    setError('')
    setDate(target === 'day' && selectedDay === today ? null : selectedDay)
    setView(target)
  }

  async function signOut() {
    setBusy(true)
    try {
      const { supabase } = await import('@/lib/supabaseClient')
      const { error } = await supabase.auth.signOut({ scope: 'local' })
      if (error) throw error
      window.location.replace('/gizmo-mobil/logga-in')
    } catch {
      setError('Utloggningen kunde inte bekräftas. Kontrollera anslutningen och försök igen.')
      setBusy(false)
    }
  }

  async function run(command: Command) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const updated = await transact(scope, demo, { command, revision, projectIds })
      setLedger(current => current && current.revision > updated.revision ? current : updated)
      setNow(Date.now())
      channel.current?.postMessage(updated.revision)
      if (command.kind === 'submit') go('review')
      else if (command.kind === 'save' && command.editId && updated.entries.some(e => e.day === day)) go(returnView)
      else go('day', day)
    } catch (reason) {
      if (reason instanceof TimeRequestError && reason.reload) setUnavailable(reason.message)
      else setError(reason instanceof Error && !(reason instanceof DOMException) ? reason.message : storageError)
      window.scrollTo(0, 0)
    } finally {
      setBusy(false)
    }
  }

  const report = <DayReport entries={entries} review={view === 'review'} submitted={submitted} demo={demo} projectName={projectName}
    edit={id => { setEditing(id); setReturnView(view); go('edit') }} />

  return <main className="gm">
    <fieldset disabled={busy}>
      <header>
        {screen !== 'day' && screen !== 'stop' && <button className="gm-back" aria-label="Tillbaka" type="button"
          onClick={() => go(view === 'edit' ? returnView : 'day')}><ChevronLeft size={28} /></button>}
        <strong>Gizmo</strong>
        <button className="gm-profile" type="button" disabled={screen !== 'day'} onClick={() => go('info')}
          aria-label={demo ? 'Om testläget och lokal lagring' : 'Om tidrapporteringen i ' + company}>
          {demo ? 'Lokal demo' : 'Mitt konto'}<span>{initials}</span>
        </button>
      </header>
      <h1 tabIndex={-1} ref={heading}>{stopped ? 'Granska tid' : headings[view]}</h1>
      {error && <p className="gm-error" role="alert">{error}</p>}
      {screen === 'day' ? <>
        <DatePicker day={day} today={today} ledger={ledger} pick={value => go('day', value)} />
        {!clockVisible && (day !== today || timer) && <button type="button" className="gm-link"
          onClick={() => go('day', timer?.day ?? today)}>
          {timer ? 'Till klockan · ' + projectName(timer.projectId) + ' sedan ' + time(timer.start) : 'Till idag'}
        </button>}
        {clockVisible && <ClockPanel key={[day, today, selected.projectId, selected.task, revision].join(':')}
          project={projectName(selected.projectId)} task={selected.task} timer={timer} now={now}
          start={() => run({ kind: 'start', work })} stop={() => run({ kind: 'stop' })}
          choose={go} />}
        {!clockVisible && entries.length > 0 && report}
        {!projects.length && <p className="gm-notice">Inga aktiva projekt i {company}. Kontakta din administratör för att kunna lägga till tid.</p>}
        {!submitted && projects.length > 0 && <button type="button" className={clockVisible ? 'gm-secondary' : 'gm-primary'}
          onClick={() => go('add')}><Plus size={21} strokeWidth={3} />Lägg till tid</button>}
        {clockVisible && entries.length > 0 && report}
        {entries.length > 0 && <button type="button" className="gm-secondary" onClick={() => go('review')}>
          Granska dagen <ChevronRight size={20} /></button>}
        {demo && <div className="gm-shortcuts">
          <div><ReceiptText />Fota kvitto <span>Kommer senare</span></div>
          <div><NotebookText />Dagbok <span>Kommer senare</span></div>
        </div>}
        {ledger.example && ledger.example !== day && <button type="button" className="gm-example"
          onClick={() => go('day', ledger.example)}>Visa exempeldag <ChevronRight size={18} /></button>}
      </> : screen === 'info' ? <div className="gm-info">
        <h2>{company}</h2>
        {demo ? <>
          <p>Fiktiva projekt för att prova tidrapportering.</p>
          <p>Tider och testattest sparas bara i den här webbläsaren. Rensar du webbplatsdata försvinner de. Ingenting skickas till någon annan.</p>
        </> : <>
          <p>Tider och projektval sparas på ditt konto i Gizmo. Du behöver uppkoppling för att spara ändringar.</p>
          <p>Du kan granska och rätta dina sparade tider på Min dag. Inga tider skickas vidare.</p>
        </>}
        <p>Alla klockslag visas i svensk tid.</p>
        <p>Klockan mäter projekttid. Den registrerar aldrig närvaro i personalliggare eller dagbok.</p>
        <button type="button" className="gm-primary" onClick={() => go('day')}>Till Min dag</button>
        {!demo && <button type="button" className="gm-secondary" onClick={signOut}>Logga ut från HusHub på enheten</button>}
      </div> : <>
        <p className="gm-date">{dateTitle(day, today)}</p>
        {screen === 'project' || screen === 'task' ? <div className="gm-choices">
          {(screen === 'project' ? projects : tasks.map(task => ({ id: task, title: task }))).map(({ id, title }) => {
            const current = id === (screen === 'project' ? work.projectId : work.task)
            const next = screen === 'project' ? { ...work, projectId: id } : { ...work, task: id }
            return <button key={id} type="button" aria-pressed={current}
              onClick={() => run({ kind: 'choose', work: next })}>
              {title}{current && <Check size={23} />}
            </button>
          })}
        </div> : screen === 'review' ? <>
          {report}
          <div className="gm-actions">
            {!demo && <>
              <p className="gm-hint">{active ? 'Pågående tid räknas med när du stoppar klockan och sparar.'
                : 'Tiden är sparad i Gizmo. Du kan gå tillbaka och rätta den senare.'}</p>
              <button type="button" className="gm-primary" onClick={() => go('day')}>Till Min dag</button>
            </>}
            {demo && (active ? <p className="gm-notice">Stoppa klockan och spara tiden före attest.</p>
              : <p className="gm-hint">Testläge · Ingen rapport skickas till någon annan.</p>)}
            {submitted && demo && <button className="gm-secondary" type="button"
              onClick={() => run({ kind: 'reopen', day })}>Öppna som utkast</button>}
            {demo && !submitted && <button className="gm-primary" type="button" disabled={active || !entries.length}
              onClick={() => run({ kind: 'submit', day })}>Skicka för attest</button>}
          </div>
        </> : screen === 'edit' && !edit ? <p className="gm-error">Tiden har tagits bort i ett annat fönster.</p> :
          <TimeEditor key={screen + day + (stopped ? revision : '')} ledger={ledger} now={now} projects={projects}
            day={day} work={selected} edit={screen === 'edit' ? edit : undefined} fromTimer={stopped} run={run} />}
      </>}
    </fieldset>
  </main>
}
