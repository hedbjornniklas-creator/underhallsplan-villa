'use client'

import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react'
import { ArrowDownToLine, Check, Trash2, X } from 'lucide-react'
import { parseSignedInvoiceAmount, signedInvoiceNet } from '@/lib/supplier-invoices/domain'
import type { ActionCaseView } from '@/lib/action-cases/contracts'
import { projectLabel } from '@/lib/action-cases/projectNavigation'
import {
  FORTNOX_SUPPLIER_INVOICE_INBOX_ENDPOINT as endpoint,
  type FortnoxReviewDraft, type FortnoxProjectPart, type FortnoxSupplierInvoiceInboxEntry as Entry,
  type FortnoxSupplierInvoiceInboxWorkspace as Inbox,
} from '@/lib/supplier-invoices/fortnoxImportContracts'
import FortnoxSupplierInvoiceOriginals from './FortnoxSupplierInvoiceOriginals'

const amounts = new Intl.NumberFormat('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

type Part = { key: number; project: string; amount: string }
type Assignment = { caseId: string; confirmReview?: true; parts?: FortnoxProjectPart[] }
type Change = Assignment | { reviewed: true } | { reviewed: false; draft: FortnoxReviewDraft | null }
type Amounts = Pick<Entry, 'amountOre' | 'vatAmountOre' | 'currency'>
const inputAmount = (ore: number) => (ore / 100).toFixed(2).replace('.', ',')

const blankPart = (key: number): Part => ({ key, project: '', amount: '' })
const hasInput = (row: Part) => Boolean(row.project || row.amount.trim())

function ProjectTable({ net, total, children }: { net: number | null; total: number | null; children: ReactNode }) {
  const difference = net === null || total === null ? null : net - total
  return <div className="sir-distribution">
    <table aria-label="Projektfördelning exkl. moms">
      <colgroup><col /><col /><col /></colgroup>
      <thead><tr><th scope="col">Projekt</th><th scope="col">Belopp (kr)</th><th scope="col"><span className="sr-only">Åtgärder</span></th></tr></thead>
      <tbody>{children}</tbody>
      <tfoot aria-live="polite">
        <tr><th scope="row">Summa</th><td>{total === null ? '–' : amounts.format(total / 100)}</td><td /></tr>
        <tr className="sir-difference" data-remainder={difference !== null && difference !== 0}>
          <th scope="row">Differens</th><td>{difference === null ? '–' : amounts.format(difference / 100)}</td><td />
        </tr>
      </tfoot>
    </table>
  </div>
}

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
  const active = cases.filter(p => p.status !== 'completed' && p.status !== 'cancelled')
  const rowLimit = Math.min(100, active.length + 1)
  const [parts, setParts] = useState<Part[]>(() => {
    const rows = entry.reviewDraft?.map((p, key) => ({ ...p, key })) ?? []
    if (rows.length < rowLimit && rows.every(hasInput)) rows.push(blankPart(rows.length))
    return rows
  })
  const nextId = useRef(Math.max(2, parts.length))
  const [pending, setPending] = useState<Change | null>(null)
  const [assigned, setAssigned] = useState<Assignment | null>(null)
  const [detail, setDetail] = useState<Amounts | null>(null)
  const [amountError, setAmountError] = useState(false)
  const [discard, setDiscard] = useState(false)
  const [retry, setRetry] = useState(0)
  const canManage = workspace.canManage && entry.canMove !== false && entry.status === 'review'
  const canAssign = canManage && !entry.cancelled && entry.booked !== false && entry.detailStatus !== 'pending'
  const retryCost = workspace.canManage && entry.canMove && entry.status === 'project' && !entry.invoiceId &&
    !openRegistered && entry.projectCaseId && entry.detailStatus === 'stored' && !entry.detailIssue && !entry.cancelled
  const canSplit = canAssign && !entry.invoiceId && entry.currency === 'SEK'
  const needDetail = canSplit && !entry.detailStatus && (entry.amountOre == null || entry.vatAmountOre == null)
  const totals = detail ?? entry
  const net = totals.currency === 'SEK' ? signedInvoiceNet(totals.amountOre, totals.vatAmountOre, entry.roundingOre) : null
  const dirty = pending !== null
  const committing = busy && pending && !('draft' in pending)
  const outside = pending ? 'reviewed' in pending && pending.reviewed : Boolean(entry.reviewedAt)
  const rows = outside ? [{ key: -1, project: 'outside', amount: net === null ? '' : inputAmount(net) }] : parts
  const amountsValid = rows.every(p => !p.amount.trim() || parseSignedInvoiceAmount(p.amount) !== null)
  const partsTotal = amountsValid ? rows.reduce((sum, p) => sum + (parseSignedInvoiceAmount(p.amount) ?? 0), 0) : null
  const remaining = net === null || partsTotal === null ? null : net - partsTotal
  const savedParts = assigned?.parts ?? (assigned && net !== null ? [{ caseId: assigned.caseId, amountOre: net }] : [])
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

  const save = useEffectEvent(async (change: Change) => {
    const assign = 'caseId' in change
    if (busy || (!canManage && !retryCost) || (assign && ((!canAssign && !retryCost) || !active.some(p => p.id === change.caseId)))) return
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
      if (!response.ok || data?.entry?.id !== entry.id || (assign ? data.entry.status !== 'project'
          : Boolean(data.entry.reviewedAt) !== change.reviewed)) {
        throw new Error(data?.error || 'Ändringen kunde inte bekräftas. Läs om listan och försök igen.')
      }
      setPending(current => current === change ? null : current)
      if (assign) setAssigned(change)
      onChange({ ...entry, reviewDraft: null, ...data.entry }, assign ? change.parts : undefined)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Ändringen kunde inte sparas.')
    } finally { setBusy(false) }
  })

  // Only edits enqueue saves. Loading an existing draft must never assign a project.
  useEffect(() => {
    if (!pending || busy || error || discard) return
    const delay = (('draft' in pending && pending.draft) || 'caseId' in pending) ? 800 : 0
    const timer = window.setTimeout(() => void save(pending), delay)
    return () => window.clearTimeout(timer)
  }, [pending, busy, error, discard])

  function queue(change: Change) {
    setError('')
    setPending(change)
  }

  function editParts(rows: Part[]) {
    const used = rows.filter(hasInput)
    if (rows.length < rowLimit && rows.every(hasInput)) rows = [...rows, blankPart(nextId.current++)]
    setParts(rows)
    if (!used.length) {
      queue({ reviewed: false, draft: null })
      return
    }

    const shares = used.map(p => ({ caseId: p.project === 'outside' ? null : p.project, amountOre: parseSignedInvoiceAmount(p.amount) ?? 0 }))
    const complete = net !== null && shares.every(p => p.amountOre !== 0 &&
      (p.caseId === null || active.some(c => c.id === p.caseId))) &&
      new Set(shares.map(p => p.caseId)).size === used.length && shares.reduce((sum, p) => sum + p.amountOre, 0) === net
    if (!complete) {
      // The draft contract expects at least two rows, even for one unfinished project.
      const draft = used.map(({ project, amount }) => ({ project, amount }))
      if (draft.length === 1) draft.push({ project: '', amount: '' })
      queue({ reviewed: false, draft })
      return
    }
    const first = shares.find(p => p.caseId)
    if (!first?.caseId) queue({ reviewed: true })
    else if (shares.length === 1) queue({ caseId: first.caseId, confirmReview: true })
    else queue({ caseId: first.caseId, confirmReview: true, parts: [first, ...shares.filter(p => p !== first)] })
  }

  function toggleOutside() {
    setParts([blankPart(nextId.current++)])
    queue(outside ? { reviewed: false, draft: null } : { reviewed: true })
  }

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
            ['Leverantörsnr', entry.supplierNumber], ['OCR', entry.ocr],
            ...(entry.roundingOre ? [['Öresutjämning', money(entry.roundingOre)]] : [])].map(([label, value]) =>
            <div key={label}><dt>{label}</dt><dd>{value || '–'}</dd></div>)}
        </dl>
        {entry.cancelled ? <p role="alert">Fakturan är makulerad i Fortnox.</p>
          : entry.detailStatus === 'pending' ? <p>Väntar på fakturauppgifter från importen. Projektkostnaden är inte bekräftad.</p>
          : entry.detailIssue ? <p>{entry.detailIssue}</p>
          : entry.reason && !entry.reviewedAt && <p>{entry.reason}</p>}
        {entry.canMove === false && <p>Fakturan tillhör inte den aktiva Fortnox-anslutningen.</p>}
        {entry.status === 'project' && <div role="status">
          {entry.invoiceId || openRegistered ? <strong><Check size={16} aria-hidden /> Sparat</strong>
            : <strong>Projektet är valt. Kostnaden är inte registrerad.</strong>}
          {assigned && savedParts.length > 0 && (entry.invoiceId || openRegistered) ?
            <ProjectTable net={net} total={savedParts.reduce((sum, p) => sum + p.amountOre, 0)}>
              {savedParts.map(p => <tr key={p.caseId ?? 'outside'}>
                <td>{p.caseId ? cases.find(c => c.id === p.caseId)?.title || 'Projekt' : 'Ej projekt'}</td>
                <td>{amounts.format(p.amountOre / 100)}</td><td />
              </tr>)}
            </ProjectTable> : <p>Kopplad till {cases.find(p => p.id === entry.projectCaseId)?.title || 'projekt'}.</p>}
        </div>}
        {retryCost && <div className="sir-actions">
          <button type="button" disabled={busy || !active.some(p => p.id === entry.projectCaseId)}
            onClick={() => queue({ caseId: entry.projectCaseId! })}>{busy ? 'Sparar…' : 'Registrera kostnad i valt projekt'}</button>
          {error && <span role="alert">{error}</span>}
        </div>}
        {openRegistered && <div className="sir-actions"><button type="button" disabled={busy || dirty} onClick={openRegistered}>Öppna registrerad faktura</button></div>}
        {canManage && <form onSubmit={event => event.preventDefault()}>
          <fieldset disabled={Boolean(committing) || discard}>
            <legend className="sr-only">Projektfördelning exkl. moms</legend>
            <div className="sir-actions sir-distribution-heading">
              <h3>Projektfördelning exkl. moms</h3>
              <button type="button" className="sir-outside" aria-pressed={outside} onClick={toggleOutside}>
                {outside && <Check size={15} aria-hidden />}Ej projekt
              </button>
            </div>
            {canAssign && !active.length && <p>Det finns inga aktiva projekt att välja.</p>}
            {canAssign && active.length > 0 && (!canSplit ? <select aria-label="Välj projekt" value={pending && 'caseId' in pending ? pending.caseId : ''}
              onChange={event => queue(event.target.value ? { caseId: event.target.value, confirmReview: true } : { reviewed: false, draft: null })}>
              <option value="">Välj projekt</option>
              {active.map(c => <option key={c.id} value={c.id}>{projectLabel(c)}</option>)}
            </select> : net === null ? <div className="sir-actions">
              {needDetail && !amountError ? 'Hämtar belopp från Fortnox…' : 'Belopp exkl. moms kan inte bekräftas.'}
              {amountError && <button type="button" onClick={() => { setAmountError(false); setRetry(n => n + 1) }}>Försök igen</button>}
            </div> : <ProjectTable net={net} total={partsTotal}>
              {rows.map((p, index) => {
                const update = (patch: Partial<Part>) => editParts(rows.map(row => row.key === p.key ? { ...row, ...patch } : row))
                const taken = (v: string) => rows.some(other => other !== p && other.project === v)
                const unavailable = p.project && p.project !== 'outside' && !active.some(c => c.id === p.project)
                const canFill = p.project && !unavailable && !p.amount.trim() && remaining !== null && remaining !== 0
                const fill = () => { if (canFill) update({ amount: inputAmount(remaining) }) }
                const invalidAmount = Boolean(p.amount.trim()) && !parseSignedInvoiceAmount(p.amount)
                return <tr key={p.key} className="sir-part">
                  <td>
                    <select aria-label={'Projekt rad ' + (index + 1)} value={p.project} aria-invalid={Boolean(unavailable)}
                      onChange={e => update({ project: e.target.value })}
                      onKeyDown={event => {
                        if (event.key !== 'Enter' || !p.project || event.nativeEvent.isComposing) return
                        event.preventDefault()
                        if (event.repeat) return
                        if (index > 0) fill()
                        event.currentTarget.closest('tr')?.querySelector('input')?.select()
                      }}>
                      <option value="">Välj projekt</option>
                      {unavailable && <option value={p.project} disabled>Inaktivt projekt</option>}
                      {active.map(c => <option key={c.id} value={c.id} disabled={taken(c.id)}>{projectLabel(c)}</option>)}
                      <option value="outside" disabled={taken('outside')}>Ej projekt</option>
                    </select>
                  </td>
                  <td>
                    <input aria-label={'Belopp rad ' + (index + 1)} inputMode="text" value={p.amount} aria-invalid={invalidAmount}
                      maxLength={24} onChange={e => update({ amount: e.target.value.replace(/\s/g, ' ').replace(/\u2212/g, '-') })} placeholder="0,00"
                      onKeyDown={event => {
                        if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
                        event.preventDefault()
                        if (event.repeat) return
                        const row = event.currentTarget.closest('tr')
                        if (!p.project || unavailable) row?.querySelector('select')?.focus()
                        else if (canFill) fill()
                        else if (!invalidAmount) row?.nextElementSibling?.querySelector('select')?.focus()
                      }} />
                    {canFill && <button type="button" className="sir-fill" title={'Fyll i resterande ' + money(remaining)}
                      aria-label={'Fyll i resterande på rad ' + (index + 1)} onClick={fill}><ArrowDownToLine size={15} /></button>}
                  </td>
                  <td>{hasInput(p) && <button type="button" aria-label={'Ta bort rad ' + (index + 1)} title="Ta bort rad"
                    onClick={() => editParts(rows.filter(row => row.key !== p.key))}><Trash2 size={15} /></button>}</td>
                </tr>
              })}
            </ProjectTable>)}
          </fieldset>
          {error ? <div role="alert" className="sir-actions">{error}
            <button type="button" onClick={() => setError('')}>Försök igen</button>
          </div> : <p role="status" className="sir-actions">
            {dirty || busy ? 'Sparar…' : entry.reviewedAt ? <><Check size={16} /> Sparat</>
              : entry.reviewDraft ? 'Utkast sparat · Att granska' : 'Att granska'}
          </p>}
        </form>}
      </div>
      <FortnoxSupplierInvoiceOriginals key={entry.id} entry={entry} />
    </div>
    {discard && <div className="sir-actions sir-discard" role="alert">Projektfördelningen är inte sparad.
      <button type="button" onClick={() => setDiscard(false)}>Fortsätt granska</button>
      <button type="button" onClick={onClose}>Stäng utan att spara</button>
    </div>}
  </dialog>
}
