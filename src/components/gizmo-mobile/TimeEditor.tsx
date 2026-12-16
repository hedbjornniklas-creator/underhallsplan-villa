import { useState } from 'react'
import { ChevronDown, History } from 'lucide-react'
import {
  dayEntries, duration, localDay, minute, minutes, periodError, tasks, time,
  type Command, type Entry, type Ledger, type Work,
} from '@/lib/gizmo-mobile/time'

export type Project = { id: string; title: string }

function WorkFields({ projects, work, onChange }: {
  projects: Project[]
  work: Work
  onChange: (work: Work) => void
}) {
  return <>
    <label>Projekt
      <span className="gm-select">
        <select value={work.projectId} required onChange={e => onChange({ ...work, projectId: e.target.value })}>
          {!projects.some(p => p.id === work.projectId) && <option value="">Välj aktivt projekt</option>}
          {projects.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}
        </select>
        <ChevronDown />
      </span>
    </label>
    <label>Arbetsmoment
      <span className="gm-select">
        <select value={work.task} onChange={e => onChange({ ...work, task: e.target.value })}>
          {tasks.map(task => <option key={task}>{task}</option>)}
        </select>
        <ChevronDown />
      </span>
    </label>
  </>
}

function toMinute(input: string) {
  const [hours, mins] = input.split(':')
  return Number(hours) * 60 + Number(mins)
}

export default function TimeEditor({ projects, ledger, day, now, work, edit, fromTimer, run }: {
  projects: Project[]
  ledger: Ledger
  day: string
  now: number
  work: Work
  edit?: Entry
  fromTimer: boolean
  run: (command: Command) => void
}) {
  const stopped = fromTimer ? ledger.timer : null
  const [openedAtRevision] = useState(ledger.revision)
  const stop = stopped?.stoppedAt
  const overnight = stop !== undefined && day < localDay(stop)
  const [selection, setSelection] = useState<Work>(() => ({
    projectId: edit?.projectId ?? stopped?.projectId ?? work.projectId,
    task: edit?.task ?? stopped?.task ?? work.task,
  }))
  const [end, setEnd] = useState(() => {
    if (edit) return edit.end
    if (stop !== undefined) return overnight ? 1440 : minute(stop)
    if (ledger.timer?.day === day) return ledger.timer.start
    return day === localDay(now) ? minute(now) : 960
  })
  const [start, setStart] = useState(() => {
    if (edit) return edit.start
    if (stopped) return stopped.start
    const previous = dayEntries(ledger, day).filter(e => e.end < end).at(-1)
    return previous?.end ?? (end > 420 ? 420 : Math.max(0, end - 60))
  })
  const [pause, setPause] = useState(String(edit?.pause ?? 0))
  const period = { ...selection, day, start, end, pause: pause === '' ? NaN : Number(pause) }
  const short = stopped && start === end
  const stale = openedAtRevision !== ledger.revision
  const error = !projects.some(p => p.id === selection.projectId)
    ? 'Projektet är inaktivt. Välj ett aktivt projekt för att spara eller kontakta din administratör.'
    : short
    ? 'Passet är kortare än en minut. Justera tiden eller fortsätt klockan.'
    : periodError(ledger, period, now, edit?.id, fromTimer)
  const manual = !fromTimer && (!edit || edit.source === 'manual')
  const long = minutes(period) > 720
  if (stale) return <p role="alert" className="gm-error">Tiden ändrades i ett annat fönster. Öppna formuläret igen.</p>
  return <form className="gm-editor" onSubmit={event => {
    event.preventDefault()
    if (!error && (!long || window.confirm('Passet är längre än 12 timmar. Stämmer tiden?'))) {
      run({ kind: 'save', period, editId: edit?.id, fromTimer })
    }
  }}>
    {manual && <p className="gm-source"><History size={22} /> Tillagd i efterhand</p>}
    {overnight && <p className="gm-notice">
      Klockan stoppades {localDay(stop)} kl. {time(minute(stop))}. Granska ett dygn i taget.
    </p>}
    {!edit && !stopped && ledger.timer?.day === day &&
      <p className="gm-hint">Klockan går sedan {time(ledger.timer.start)}.</p>}
    <WorkFields projects={projects} work={selection} onChange={setSelection} />
    <div className="gm-pair">
      <label>Från<input type="time" required value={time(start)} onChange={e => setStart(toMinute(e.target.value))} /></label>
      <label>Till{end === 1440
        ? <input readOnly value="24:00" />
        : <input type="time" required value={time(end)} onChange={e => setEnd(toMinute(e.target.value))} />}
      </label>
    </div>
    {day < localDay(now) && <label className="gm-check">
      <input type="checkbox" checked={end === 1440} onChange={e => setEnd(e.target.checked ? 1440 : 1439)} />
      Till midnatt
    </label>}
    <label>Rast
      <span className="gm-minutes">
        <input type="number" inputMode="numeric" min="0" step="1" required value={pause}
          onFocus={e => e.currentTarget.select()} onChange={e => setPause(e.target.value)} />
        <span>min</span>
      </span>
    </label>
    {error && <p className="gm-error" role="alert">{error}</p>}
    <div className="gm-net" aria-live="polite">Arbetstid <strong>{error ? '–' : duration(minutes(period))}</strong></div>
    <div className="gm-actions">
      <button className="gm-primary" disabled={!!error} type="submit">Spara tid</button>
      {stopped && stopped.day === localDay(stopped.startedAt) &&
        <button type="button" className="gm-link" onClick={() => run({ kind: 'resume' })}>Fortsätt klockan</button>}
      {(edit || stopped) && <button type="button" className="gm-delete" onClick={() => {
        if (window.confirm(edit ? 'Ta bort tidsraden?' : 'Släng den osparade tiden från klockan?')) {
          run(edit ? { kind: 'remove', id: edit.id } : { kind: 'discard' })
        }
      }}>{edit ? 'Ta bort tid' : 'Släng osparad tid'}</button>}
    </div>
  </form>
}
