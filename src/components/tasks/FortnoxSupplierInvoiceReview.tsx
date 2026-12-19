'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Check, Plus, Trash2, X } from 'lucide-react'
import { parseInvoiceAmount } from '@/lib/supplier-invoices/domain'
import type { ActionCaseView } from '@/lib/action-cases/contracts'
import { projectLabel } from '@/lib/action-cases/projectNavigation'
import {
  FORTNOX_SUPPLIER_INVOICE_INBOX_ENDPOINT as endpoint,
  type FortnoxProjectPart, type FortnoxSupplierInvoiceInboxEntry as Entry,
  type FortnoxSupplierInvoiceInboxWorkspace as Inbox,
} from '@/lib/supplier-invoices/fortnoxImportContracts'
import FortnoxSupplierInvoiceOriginals from './FortnoxSupplierInvoiceOriginals'

const amounts = new Intl.NumberFormat('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

type Part = { key: number; project: string; amount: string }
type Assignment = { caseId: string; confirmReview: true; parts?: FortnoxProjectPart[] }
type Amounts = Pick<Entry, 'amountOre' | 'vatAmountOre' | 'currency'>
const inputAmount = (ore: number) => (ore / 100).toFixed(2).replace('.', ',')

export default function FortnoxSupplierInvoiceReview({ cases, workspace, entry, onChange, onClose, onConflict, navigate, openRegistered }: {
  cases: readonly ActionCaseView[]
  workspace: Inbox
  entry: Entry
  onChange: (entry: Entry, parts?: FortnoxProjectPart[]) => void
  onClose: () => void
  onConflict: (message: string) => void
  navigate: (disabled: boolean) => ReactNode
  openRegistered?: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [mode, setMode] = useState<'single' | 'split' | 'outside'>('single')
  const [parts, setParts] = useState<Part[]>([])
  const nextId = useRef(2)
  const [detail, setDetail] = useState<Amounts | null>(null)
  const [amountError, setAmountError] = useState(false)
  const [discard, setDiscard] = useState(false)
  const [retry, setRetry] = useState(0)
  const [caseId, setCaseId] = useState('')
  const active = cases.filter(p => p.status !== 'completed' && p.status !== 'cancelled')
  const canManage = workspace.canManage && entry.canMove !== false && entry.status === 'review'
  const canAssign = canManage && !entry.cancelled && entry.booked !== false
  const canSplit = canAssign && !entry.invoiceId && !entry.credit && entry.currency === 'SEK'
  const needDetail = canSplit && (entry.amountOre == null || entry.vatAmountOre == null)
  const totals = detail ?? entry
  const net = totals.currency === 'SEK' && totals.amountOre != null && totals.vatAmountOre != null &&
    totals.vatAmountOre >= 0 && totals.amountOre > totals.vatAmountOre ? totals.amountOre - totals.vatAmountOre : null
  const dirty = Boolean(mode !== 'single' || caseId)
  const partsTotal = parts.reduce((sum, p) => sum + (parseInvoiceAmount(p.amount) ?? 0), 0)
  const remaining = net === null ? null : net - partsTotal
  const splitReady = remaining === 0 && parts.length >= 2 && parts.every(p => p.project && (parseInvoiceAmount(p.amount) ?? 0) > 0) &&
    new Set(parts.map(p => p.project)).size === parts.length
  function requestClose() {
    if (busy) return
    if (dirty) setDiscard(true)
    else onClose()
  }
  useEffect(() => {
    if (!needDetail) return
    const controller = new AbortController()
    void fetch(endpoint + '?detail=' + encodeURIComponent(entry.id) + '&revision=' + entry.revision,
      { cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]) })
      .then(async response => {
        if (!response.ok) throw new Error()
        const data = await response.json()
        if (!Number.isSafeInteger(data.amountOre) || !Number.isSafeInteger(data.vatAmountOre) || data.currency !== 'SEK') throw new Error()
        if (!controller.signal.aborted) setDetail(data)
      }).catch(() => { if (!controller.signal.aborted) setAmountError(true) })
    return () => controller.abort()
  }, [entry.id, entry.revision, needDetail, retry])
  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])
  const money = (value: number | null | undefined) => value == null ? '–' : amounts.format(value / 100) + ' ' + entry.currency
  useEffect(() => {
    const element = dialog.current!
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    element.showModal()
    return () => { element.close(); document.body.style.overflow = overflow }
  }, [])

  async function save(change: { reviewed: boolean } | Assignment) {
    const assign = 'caseId' in change
    if (busy || !canManage || (assign && (!canAssign || !active.some(p => p.id === change.caseId)))) return
    setBusy(true)
    setError('')
    try {
      const response = await fetch(endpoint, {
        method: assign ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ organizationId: workspace.organizationId, id: entry.id, expectedRevision: entry.revision, ...change }),
      })
      const data = await response.json().catch(() => null)
      if (response.status === 409) {
        onConflict(data?.error || 'Fakturan har ändrats. Öppna den igen.')
        return
      }
      if (!response.ok || data?.entry?.id !== entry.id || (assign && data.entry.status !== 'project')) {
        throw new Error(data?.error || 'Ändringen kunde inte bekräftas. Läs om listan och försök igen.')
      }
      setMode('single')
      setCaseId('')
      setParts([])
      onChange({ ...entry, ...data.entry }, assign ? change.parts : undefined)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Ändringen kunde inte sparas.')
    } finally { setBusy(false) }
  }

  function changeMode(value: typeof mode) {
    if (value === 'split' && !parts.length) {
      setParts([{ key: 0, project: caseId, amount: '' }, { key: 1, project: '', amount: '' }])
    }
    setMode(value)
    setError('')
  }

  function submit() {
    if (mode === 'outside') return save({ reviewed: true })
    if (mode === 'single') return save({ caseId, confirmReview: true })
    if (!splitReady) return
    const shares = parts.map(p => ({ caseId: p.project === 'outside' ? null : p.project, amountOre: parseInvoiceAmount(p.amount)! }))
    const first = shares.find(p => p.caseId)
    if (first?.caseId) return save({ caseId: first.caseId, confirmReview: true, parts: [first, ...shares.filter(p => p !== first)] })
  }

  const options = active.map(p => <option key={p.id} value={p.id}>{projectLabel(p)}</option>)
  return <dialog className="sir-review" ref={dialog} aria-labelledby="sir-heading" onCancel={event => {
    event.preventDefault()
    if (discard) setDiscard(false)
    else requestClose()
  }}>
    <header>
      <div><p>Löpnr {entry.givenNumber} · Faktura {entry.invoiceNumber}</p><h2 id="sir-heading">{entry.supplierName || 'Leverantör saknas'}</h2></div>
      {navigate(busy || dirty)}
      <button type="button" aria-label="Stäng faktura" onClick={requestClose} disabled={busy}><X size={18} /></button>
    </header>
    <div className="sir-split-view">
      <div className="sir-review-body">
        <h3>Fakturauppgifter</h3>
        <dl>
          {[['Fakturadatum', entry.invoiceDate], ['Förfallodatum', entry.dueDate], ['Fortnox-projekt', entry.projectNumber],
            ['Exkl. moms', money(net)], ['Moms', money(totals.vatAmountOre)], ['Totalt inkl. moms', money(totals.amountOre)],
            ['Leverantörsnr', entry.supplierNumber], ['OCR', entry.ocr]].map(([label, value]) =>
            <div key={label}><dt>{label}</dt><dd>{value || '–'}</dd></div>)}
        </dl>
        {entry.cancelled ? <p role="alert">Fakturan är makulerad i Fortnox.</p>
          : entry.reason && <p>{entry.reason}</p>}
        {entry.canMove === false && <p>Fakturan tillhör inte den aktiva Fortnox-anslutningen.</p>}
        {entry.status === 'project' && <p>Kopplad till {cases.find(p => p.id === entry.projectCaseId)?.title || 'projekt'}. Kontrollera fakturauppgifterna under Ekonomi.</p>}
        {entry.status === 'review' && entry.reviewedAt && <div className="sir-actions"><strong>Granskad · Ej projekt</strong>
          {canManage && <button type="button" disabled={busy || dirty} onClick={() => void save({ reviewed: false })}>Återöppna</button>}
        </div>}
        {openRegistered && <div className="sir-actions"><button type="button" disabled={busy || dirty} onClick={openRegistered}>Öppna registrerad faktura</button></div>}
        {canManage && <form onSubmit={event => { event.preventDefault(); void submit() }}>
          <fieldset disabled={busy || discard}>
            <legend>Projektfördelning exkl. moms</legend>
            <div className="sir-actions sir-modes" role="group" aria-label="Projektfördelning">
              {canAssign && <button type="button" aria-pressed={mode === 'single'} onClick={() => changeMode('single')}>Ett projekt</button>}
              {canSplit && <button type="button" aria-pressed={mode === 'split'} onClick={() => changeMode('split')}>Dela mellan projekt</button>}
              {!entry.reviewedAt && <button type="button" aria-pressed={mode === 'outside'} onClick={() => changeMode('outside')}>Ej projekt</button>}
            </div>
            {mode === 'single' && canAssign && (active.length ? <label>Projekt
              <select aria-label="Välj projekt" required value={caseId} onChange={event => setCaseId(event.target.value)}>
                <option value="">Välj projekt</option>{options}
              </select>
            </label> : <p>Det finns inga aktiva projekt att välja.</p>)}
            {mode === 'outside' && <p>Hela fakturan lämnas utanför projektens kostnader och kunddebitering.</p>}
            {mode === 'split' && (net === null ? <div className="sir-actions">
              {needDetail && !amountError ? 'Hämtar belopp från Fortnox…' : 'Belopp exkl. moms kan inte bekräftas.'}
              {amountError && <button type="button" onClick={() => { setAmountError(false); setRetry(n => n + 1) }}>Försök igen</button>}
            </div> : <>
              {parts.map((p, index) => {
                const update = (patch: Partial<Part>) => setParts(rows => rows.map(row => row.key === p.key ? { ...row, ...patch } : row))
                const taken = (v: string) => parts.some(other => other !== p && other.project === v)
                return <div key={p.key} className="sir-part">
                  <label>Projekt {index + 1}
                    <select required value={p.project} onChange={e => update({ project: e.target.value })}>
                      <option value="">Välj projekt</option>
                      {active.map(c => <option key={c.id} value={c.id} disabled={taken(c.id)}>{projectLabel(c)}</option>)}
                      <option value="outside" disabled={taken('outside')}>Ej projekt</option>
                    </select>
                  </label>
                  <label>Belopp (kr)
                    <input aria-label={'Belopp rad ' + (index + 1)} required inputMode="decimal" value={p.amount}
                      onChange={e => update({ amount: e.target.value })} placeholder="0,00" />
                  </label>
                  <button disabled={parts.length <= 2} type="button" aria-label={'Ta bort rad ' + (index + 1)} title="Ta bort rad"
                    onClick={() => setParts(rows => rows.filter(row => row.key !== p.key))}><Trash2 size={16} /></button>
                </div>
              })}
              <div className="sir-actions">
                <button type="button" disabled={parts.length >= Math.min(100, active.length + 1)} onClick={() => {
                  const part = { key: nextId.current++, project: '', amount: '' }
                  setParts([...parts, part])
                }}><Plus size={16} /> Lägg till rad</button>
                {remaining !== null && remaining > 0 && parts.filter(p => !p.amount).length === 1 &&
                  <button type="button" onClick={() => setParts(parts.map(p => p.amount ? p : { ...p, amount: inputAmount(remaining) }))}>Fyll i resterande</button>}
              </div>
              <p className="sir-balance" role="status">Fördelat {money(partsTotal)} <strong>{remaining! < 0 ? 'För mycket' : 'Kvar'} {money(Math.abs(remaining!))}</strong></p>
            </>)}
            <div className="sir-actions">
              {dirty && <button type="button" onClick={() => { setCaseId(''); setParts([]); changeMode('single') }}>Ångra val</button>}
              {(canAssign || mode === 'outside') && <button type="submit" className="sir-primary"
                disabled={mode === 'split' ? !splitReady : mode === 'single' && !caseId}>
                <Check size={16} />{mode === 'outside' ? 'Bekräfta ej projekt' : mode === 'split' ? 'Spara fördelning' : 'Koppla till projekt'}
              </button>}
            </div>
          </fieldset>
        </form>}
        {busy && <p role="status">Sparar…</p>}
        {error && <p role="alert">{error}</p>}
      </div>
      <FortnoxSupplierInvoiceOriginals key={entry.id} entry={entry} />
    </div>
    {discard && <div className="sir-actions sir-discard" role="alert">Projektfördelningen är inte sparad.
      <button type="button" onClick={() => setDiscard(false)}>Fortsätt granska</button>
      <button type="button" onClick={onClose}>Stäng utan att spara</button>
    </div>}
  </dialog>
}
