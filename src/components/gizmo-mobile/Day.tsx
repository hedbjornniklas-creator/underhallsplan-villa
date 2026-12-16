import { useEffect, useState } from 'react'
import { CalendarDays, ChevronDown, ChevronRight, CircleCheck, Play, Square } from 'lucide-react'
import {
  addDays, duration, localDay, minutes, pad, summarize, time,
  type Entry, type Ledger, type Timer,
} from '@/lib/gizmo-mobile/time'

const weekday = new Intl.DateTimeFormat('sv-SE', { weekday: 'narrow' })
export function dateTitle(day: string, today: string) {
  const title = new Date(day + 'T12:00').toLocaleDateString('sv-SE', {
    day: 'numeric', month: 'long', weekday: 'long',
    year: day.slice(0, 4) === today.slice(0, 4) ? undefined : 'numeric',
  })
  return title[0].toLocaleUpperCase('sv-SE') + title.slice(1)
}

export function DatePicker({ day, today, ledger, pick }: {
  day: string
  today: string
  ledger: Ledger
  pick: (day: string) => void
}) {
  const index = (new Date(day + 'T12:00').getDay() + 6) % 7
  const first = addDays(day, -Math.min(index, 4))
  const days = Array.from({ length: 5 }, (_, i) => addDays(first, i))
  return <>
    <div className="gm-date">
      <span>{dateTitle(day, today)}</span>
      <label className="gm-calendar">
        <CalendarDays size={21} />
        <input aria-label="Välj datum" type="date" value={day} max={today}
          onClick={e => e.currentTarget.showPicker?.()}
          onChange={e => { if (e.target.value && e.target.value <= today) pick(e.target.value) }} />
      </label>
    </div>
    <div className="gm-week">
      {days.map(date => {
        const recorded = ledger.entries.some(e => e.day === date)
        return <button key={date} type="button" disabled={date > today} aria-pressed={day === date}
          aria-label={dateTitle(date, today) + (recorded ? ', rapporterad tid' : '')} onClick={() => pick(date)}>
          {weekday.format(new Date(date + 'T12:00'))}
          <span>{Number(date.slice(-2))}</span>
          {recorded && <i />}
        </button>
      })}
    </div>
  </>
}

function Clock({ timer, now }: { timer: Timer | null; now: number }) {
  const [stamp, setStamp] = useState(now)
  useEffect(() => {
    if (!timer) return
    const tick = () => setStamp(Date.now())
    const id = window.setInterval(tick, 1000)
    document.addEventListener('visibilitychange', tick)
    return () => {
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [timer])
  const seconds = timer ? Math.max(0, Math.floor((Math.max(now, stamp) - timer.startedAt) / 1000)) : 0
  return <div className="gm-clock" role="timer">
    {[Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map(pad).join(':')}
  </div>
}

export function ClockPanel({ project, task, timer, now, start, stop, choose }: {
  now: number
  project: string
  task: string
  timer: Timer | null
  start: () => void
  stop: () => void
  choose: (view: 'project' | 'task') => void
}) {
  const [confirming, setConfirming] = useState(false)
  useEffect(() => {
    if (!confirming) return
    const dismiss = () => setConfirming(false)
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') dismiss() }
    document.addEventListener('visibilitychange', dismiss)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('visibilitychange', dismiss)
      document.removeEventListener('keydown', escape)
    }
  }, [confirming])

  function confirm() {
    setConfirming(false)
    if (localDay(now) !== localDay(Date.now())) return
    if (timer) stop()
    else start()
  }

  return <section aria-label="Tidtagning" className="gm-clock-panel">
    <div className="gm-work">
      <button type="button" disabled={!!timer} aria-label={'Projekt, ' + project} onClick={() => choose('project')}>
        {project}{!timer && <ChevronDown />}
      </button>
      <button type="button" disabled={!!timer} aria-label={'Arbetsmoment, ' + task} onClick={() => choose('task')}>
        {task}{!timer && <ChevronDown size={21} />}
      </button>
    </div>
    <div className="gm-dial">
      {!confirming && <div className="gm-live" role="status">{timer && <><i />Pågår sedan {time(timer.start)}</>}</div>}
      <Clock timer={timer} now={now} />
      {confirming && <div className="gm-confirm" role="group" aria-label={project}>
        <button type="button" onClick={confirm}>{timer ? 'Bekräfta stopp' : 'Bekräfta start'}</button>
        <button type="button" onClick={() => setConfirming(false)}>Avbryt</button>
      </div>}
    </div>
    <button type="button" className="gm-primary gm-toggle" aria-expanded={confirming}
      onClick={() => setConfirming(true)}>
      {timer ? <><Square fill="currentColor" size={22} /> Stoppa</> : <><Play fill="currentColor" size={23} /> Starta</>}
    </button>
  </section>
}

export function DayReport({ entries, review, submitted, demo, projectName, edit }: {
  entries: Entry[]
  review: boolean
  submitted: boolean
  demo: boolean
  projectName: (id: string) => string
  edit: (id: string) => void
}) {
  const { total, projects } = summarize(entries)
  const rows = (items: Entry[]) => items.map(e => {
    const content = <>
      <span>
        <strong>{review ? e.task : projectName(e.projectId)}</strong>
        <span>{time(e.start)}–{time(e.end)}{!review && ' · ' + e.task}</span>
        <span>{e.pause ? 'Rast ' + e.pause + ' min' : 'Ingen rast'}</span>
        {e.source === 'manual' && <span className="gm-tag">Tillagd i efterhand</span>}
        {review && !submitted && <span className="gm-tag">Ändra</span>}
      </span>
      {(!review || items.length > 1) && <b>{duration(minutes(e))}</b>}
      {!review && !submitted && <ChevronRight size={20} />}
    </>
    return submitted ? <div className="gm-entry" key={e.id}>{content}</div> :
      <button key={e.id} className="gm-entry" type="button" onClick={() => edit(e.id)}>{content}</button>
  })
  return <section className={review ? 'gm-review' : 'gm-report'}>
    <div className="gm-total">
      <div><strong>{duration(total)}</strong>{review ? 'Total arbetstid' : 'Rapporterad tid'}</div>
      {!submitted && <span>{demo ? 'Utkast' : 'Sparad'}</span>}
    </div>
    {submitted && <p className="gm-source"><CircleCheck size={21} />
      {demo ? 'Skickad för attest · test' : 'Inlämnad för attest'}
    </p>}
    {review ? Array.from(projects, ([id, sum]) =>
      <div className="gm-group" key={id}>
        <h2>{projectName(id)} <strong>{duration(sum)}</strong></h2>
        {rows(entries.filter(e => e.projectId === id))}
      </div>
    ) : rows(entries)}
  </section>
}
