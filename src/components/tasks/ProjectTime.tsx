'use client'

import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { ChevronRight, RefreshCw, Trash2 } from 'lucide-react'
import { timeToday, timeFieldError, timeHundredths, timeLabel, type TimeEntry, type TimeCommand, type TimeReport, type TimeFields } from '@/lib/action-cases/projectTime'
import type { timeTargets } from '@/lib/action-cases/projectTime'
import { useProjectSaveProtection } from './ProjectSaveProtection'
import { useBillingSort } from './BillingListControls'
import './project-time.css'

type Props = {
  caseId: string; active: boolean; targets: ReturnType<typeof timeTargets>
  onDirty: (dirty: boolean) => void; onReport: (report: TimeReport) => void
}
type Row = TimeEntry & { dirty?: boolean; deleting?: boolean; error?: string; retry?: TimeCommand; conflict?: boolean }
const blank = (): Row => ({ id: crypto.randomUUID(), editable: true, revision: 0, date: timeToday(), target: '', title: '', note: '', hours: '' })
const empty = (r: Row) => !r.revision && !r.target && !r.note && !r.hours
const commandFor = (r: Row): TimeCommand => r.deleting ? { id:r.id, revision:r.revision, remove:true }
  : { id:r.id, revision:r.revision, remove:false, date:r.date, target:r.target, note:r.note, hours:r.hours }

export default function ProjectTime({ caseId, active, targets, onDirty, onReport }: Props) {
  const url = '/api/action-cases/' + caseId + '/time-entries'
  const [rows, setRows] = useState<Row[]>([])
  const order = useBillingSort<keyof TimeFields>('date', false)
  const [editingOrder, setEditingOrder] = useState<Map<string, number> | null>(null)
  const current = useRef<Row[]>([])
  const [loadError, setLoadError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [closed, setClosed] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [saving, setSaving] = useState('')
  const running = useRef<Promise<boolean> | null>(null)
  const dirty = rows.some(r => r.dirty)
  const [lastSaved, setLastSaved] = useState(false)
  const replace = useCallback((next: Row[]) => {
    current.current = next
    setRows(next)
  }, [])
  useEffect(() => { onDirty(dirty) }, [dirty, onDirty])
  useEffect(() => {
    if (!active || current.current.some(r => r.dirty)) return
    const controller = new AbortController()
    setLoaded(false); setLoadError(''); setLastSaved(false)
    void (async () => {
      try {
        const result = await fetch(url, { cache: 'no-store', signal: controller.signal })
        const report = await result.json()
        if (!result.ok) throw Error(report.error)
        if (controller.signal.aborted || current.current.some(r => r.dirty)) return
        replace(report.closed ? report.rows : [...report.rows, blank()])
        setClosed(report.closed); setLoaded(true); onReport(report)
      } catch {
        if (!controller.signal.aborted) setLoadError('Kunde inte hämta tidrapporten.')
      }
    })()
    return () => controller.abort()
  }, [active, refresh, replace, url, onReport])

  const flush = useCallback((): Promise<boolean> => {
    if (running.current) return running.current
    // Send only changed rows. Preserve newer keystrokes while a save is in flight.
    const send = async () => {
      for (;;) {
        const row = current.current.find(r => r.dirty && !r.error && (r.deleting || r.retry || !timeFieldError(r)))
        if (!row) return !current.current.some(r => r.dirty)
        const cmd = row.retry ?? commandFor(row)
        setSaving(row.id)
        let error = '', retry: TimeCommand | undefined, conflict = false
        try {
          const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cmd) })
          const reply = await res.json()
          if (!res.ok) {
            error = reply.error || 'Kunde inte spara raden.'
            conflict = res.status === 409 || res.status === 403
            if (res.status >= 500) retry = cmd
          } else if (reply.revision !== cmd.revision + 1) throw Error()
        } catch { error = 'Sparningen kunde inte bekräftas.'; retry = cmd }
        if (error) {
          replace(current.current.map(r => r.id === row.id ? { ...r, error, retry, conflict, deleting: retry ? r.deleting : false } : r))
          continue
        }
        const next = cmd.remove ? current.current.filter(r => r.id !== row.id) : current.current.map(r => {
          if (r.id !== row.id) return r
          const changed = cmd.note !== r.note || cmd.target !== r.target || cmd.date !== r.date || cmd.hours !== r.hours
          return { ...r, revision: cmd.revision + 1, dirty: changed, retry: undefined, error: '' }
        })
        replace(next)
        setLastSaved(true)
        if (!next.some(r => r.dirty)) onReport({ closed: false, rows: next.filter(r => r.revision > 0) })
      }
    }
    running.current = send().finally(() => { running.current = null; setSaving('') })
    return running.current
  }, [onReport, replace, url])
  useEffect(() => {
    if (!dirty) return
    const timer = setTimeout(() => void flush(), active ? 650 : 0)
    return () => clearTimeout(timer)
  }, [active, dirty, rows, flush])
  useProjectSaveProtection({ label: 'Tidrapport', view: 'payments', pending: dirty, flush })

  function edit(row: Row, fields: Partial<TimeFields>) {
    const next = current.current.map(r => {
      if (r.id !== row.id) return r
      const updated = { ...r, ...fields, error: '' }
      return { ...updated, dirty: !empty(updated) || saving === r.id || !!r.retry }
    })
    if (next.at(-1)?.dirty) next.push(blank())
    else if (next.length > 1 && !next.at(-2)?.dirty && empty(next[next.length-2])) next.pop()
    replace(next)
  }
  function remove(row: Row) {
    if (!row.revision) { replace(current.current.filter(r => r.id !== row.id)); return }
    if (!window.confirm('Ta bort tidraden för ' + row.date + '?')) return
    replace(current.current.map(r => r.id === row.id ? { ...r, dirty: true, deleting: true, error: '' } : r))
    void flush()
  }
  async function restore(row: Row) {
    if (!window.confirm('Hämta den sparade versionen och släng dina ändringar på den här raden?')) return
    try {
      const res = await fetch(url, { cache: 'no-store' })
      if (!res.ok) throw Error()
      const report: TimeReport = await res.json()
      const saved = report.rows.find(r => r.id === row.id)
      const next: Row[] = current.current.flatMap(r => r !== row ? [r] : saved ? [saved] : [])
      replace(next)
      if (!next.some(r => r.dirty)) setRefresh(n => n+1)
    } catch {
      replace(current.current.map(r => r === row ? {...r,error:'Kunde inte hämta den sparade raden.'} : r))
    }
  }
  const total = rows.reduce((sum,r) => sum + (timeHundredths(r.hours) ?? 0), 0) / 100
  const lines = targets.flatMap(t => t.lines.map(line => ({ ...line, target: t })))
  const budget = lines.reduce((s,l) => s + l.hours, 0)
  const reserve = lines.reduce((s,l) => s + l.reserve, 0)
  const status = saving ? 'Sparar…' : dirty ? 'Osparat' : lastSaved ? 'Sparat' : ''
  if (loadError) return <p role="alert">{loadError} <button type="button" onClick={() => setRefresh(n => n+1)}>Försök igen</button></p>
  if (!loaded) return <p role="status">Hämtar tidrapport…</p>
  const names = new Map(targets.map(t => [t.key, t.title]))
  function sortValue(row: Row) {
    switch (order.field) {
      case 'hours': return timeHundredths(row.hours)
      case 'target': return row.target ? names.get(row.target) || row.title || 'Tidigare moment' : 'Hela projektet'
      case 'note': return row.note.trim() || null
      case 'date': return row.date || null
    }
  }
  // Keep the storage order intact. Edits and save responses must not move a focused row.
  const visible = [...rows].sort((a,b) => {
    if (editingOrder) return (editingOrder.get(a.id) ?? rows.length) - (editingOrder.get(b.id) ?? rows.length)
    if (!a.revision || !b.revision) return Number(!a.revision) - Number(!b.revision)
    return order.compare(sortValue(a),sortValue(b))
  })
  return <section className="gizmo-time" aria-label="Tidrapport">
    <div className="gt-tools">
      <strong>Rapporterat {timeLabel(total)}</strong>
      {!!lines.length && <><span>Kalkyl {timeLabel(budget)}</span>{reserve > 0 && <span>Reserv {timeLabel(reserve)}</span>}
        <strong>Kvar inkl. reserv {timeLabel(budget + reserve - total)}</strong></>}
      <span className="gt-status" role="status">{closed ? 'Skrivskyddad' : status}</span>
      <button type="button" title="Uppdatera tidrapport" aria-label="Uppdatera tidrapport" disabled={dirty} onClick={() => setRefresh(n => n+1)}><RefreshCw size={16}/></button>
    </div>
    <table aria-label="Rapporterad arbetstid"><thead onClickCapture={() => setEditingOrder(null)}><tr>
      {order.heading('target','Moment')}{order.heading('date','Datum')}
      {order.heading('note','Fritext')}{order.heading('hours','Timmar',true)}<th aria-label="Åtgärder"/>
    </tr></thead><tbody
      onFocus={() => setEditingOrder(previous => previous ?? new Map(visible.map((row,i) => [row.id,i])))}
      onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setEditingOrder(null) }}>
      {visible.map((row,index) => {
        const disabled = !row.editable || row.deleting || !!row.retry || !!row.conflict
        const problem = row.error || (row.dirty && !row.deleting && (row.hours || !row.date || row.revision) ? timeFieldError(row) : '')
        return <Fragment key={row.id}><tr>
          <td><select disabled={disabled} aria-label={'Moment rad '+(index+1)} value={row.target} onChange={e => edit(row,{ target: e.target.value })}>
            <option value="">Hela projektet</option>
            {row.target && !targets.some(t => t.key === row.target) && <option value={row.target}>{row.title || 'Tidigare moment'}</option>}
            {targets.map(t => <option key={t.key} value={t.key}>{t.title}</option>)}
          </select></td>
          <td><input disabled={disabled} aria-label={'Datum rad '+(index+1)} type="date" value={row.date} onChange={e => edit(row,{date:e.target.value})}/></td>
          <td><input disabled={disabled} aria-label={'Fritext rad '+(index+1)} placeholder={row.revision ? '' : 'Fritext'} maxLength={1000} value={row.note} onChange={e => edit(row,{note:e.target.value})}/></td>
          <td><input disabled={disabled} aria-label={'Timmar rad '+(index+1)} placeholder="Timmar" inputMode="decimal" value={row.hours} maxLength={8}
            onChange={e => edit(row,{hours:e.target.value})} onKeyDown={e => {
              if (e.key !== 'Enter') return
              e.preventDefault()
              if (timeFieldError(row)) return
              void flush()
              e.currentTarget.closest('tbody')?.querySelector<HTMLSelectElement>('[aria-label="Moment rad '+(index+2)+'"]')?.focus()
            }}/></td>
          <td>{row.editable && (row.revision > 0 || row.dirty) && <button type="button" title="Ta bort tidrad" aria-label={'Ta bort rad '+(index+1)}
            disabled={disabled || saving === row.id} onClick={() => remove(row)}><Trash2 size={15}/></button>}</td>
        </tr>
        {problem && <tr className="gt-warning"><td colSpan={5} role="alert">{problem}
          {row.conflict ? <button type="button" onClick={() => void restore(row)}>Hämta sparad rad</button> : row.error && <button type="button" onClick={() => {
            replace(current.current.map(r => r.id===row.id ? {...r,error:''} : r))
            void flush()
          }}>Försök igen</button>}
        </td></tr>}
        </Fragment>
      })}
    </tbody><tfoot><tr><th colSpan={3}>Summa rapporterad tid</th><td>{timeLabel(total)}</td><td/></tr></tfoot></table>
    {!!lines.length && <details><summary><ChevronRight size={16}/>Timbudget för eget arbete</summary>
      <table aria-label="Timbudget"><thead><tr><th>Moment</th><th>Arbetsuppgift</th><th>Budget</th><th>Reserv</th></tr></thead>
        <tbody>{lines.map(l => <tr key={l.target.key+l.id}><td>{l.target.title}</td><td>{l.title}</td><td>{timeLabel(l.hours)}</td><td>{timeLabel(l.reserve)}</td></tr>)}</tbody>
        <tfoot><tr><th colSpan={2}>Hela projektet</th><td>{timeLabel(budget)}</td><td>{timeLabel(reserve)}</td></tr></tfoot></table>
    </details>}
  </section>
}
