'use client'

import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react'
import { ArrowDownToLine, Check, LockKeyhole, LockKeyholeOpen, Trash2 } from 'lucide-react'
import InvoiceReviewFrame from './InvoiceReviewFrame'
import { editableProjectShares } from '@/lib/supplier-invoices/companyRegister'
import { parseSignedInvoiceAmount, signedInvoiceNet } from '@/lib/supplier-invoices/domain'
import type { ActionCaseView } from '@/lib/action-cases/contracts'
import InvoiceProjectPicker from './InvoiceProjectPicker'
import InvoiceDistributionTable from './InvoiceDistributionTable'
import InvoiceMomentDistribution, { invoiceProjectShares, type InvoiceProjectContext } from './InvoiceMomentDistribution'
import type { SupplierInvoice } from '@/lib/supplier-invoices/contracts'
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

export default function FortnoxSupplierInvoiceReview({ projectContext, cases, workspace, entry, onChange, onClose, onConflict, navigate, openRegistered, invoice, onMomentSaved, sessionParts }: {
  projectContext?: InvoiceProjectContext
  sessionParts?: FortnoxProjectPart[]
  invoice?: SupplierInvoice
  onMomentSaved: (invoice: SupplierInvoice) => void
  cases: readonly ActionCaseView[]
  workspace: Inbox
  entry: Entry
  onChange: (entry: Entry, parts?: FortnoxProjectPart[]) => void
  onClose: () => void
  onConflict: (message: string) => void
  navigate: (disabled: boolean) => ReactNode
  openRegistered?: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState('')
  const active = cases.filter(p => p.status !== 'completed' && p.status !== 'cancelled')
  const rowLimit = Math.min(100, active.length + 1)
  const savedParts = entry.status === 'project' ? sessionParts ?? (invoice ? invoiceProjectShares(invoice) : []) : []
  const [parts, setParts] = useState<Part[]>(() => {
    const rows = entry.reviewDraft?.map((p, key) => ({ ...p, key })) ??
      savedParts.map((p, key) => ({ key, project: p.caseId ?? 'outside', amount: inputAmount(p.amountOre) }))
    if (rows.length < rowLimit && rows.every(hasInput)) rows.push(blankPart(rows.length))
    return rows
  })
  const nextId = useRef(Math.max(2, parts.length))
  const [pending, setPending] = useState<Change | null>(null)
  const [momentBlocked, setMomentBlocked] = useState(false)
  const [keepSpareRow, setKeepSpareRow] = useState(false)
  const [momentCase, setMomentCase] = useState(projectContext?.caseId ?? '')
  const [detail, setDetail] = useState<Amounts | null>(null)
  const [amountError, setAmountError] = useState(false)
  const [discard, setDiscard] = useState(false)
  const [confirmUnlock, setConfirmUnlock] = useState(false)
  const [retry, setRetry] = useState(0)
  const invoiceRevision = Math.max(entry.invoiceRevision ?? 0, invoice?.revision ?? 0)
  const routed = invoice && !sessionParts && entry.status === 'project'
  const lockedByDistribution = routed && !editableProjectShares(invoice, entry.projectCaseId)
  const canRevise = Boolean(entry.invoiceId && invoiceRevision && !entry.needsAttention && !entry.detailIssue &&
    !entry.cancelled && entry.booked !== false && entry.currency === 'SEK' && entry.detailStatus !== 'pending' &&
    (sessionParts || (entry.status === 'review' && entry.invoiceRevision) || (invoice && editableProjectShares(invoice, entry.projectCaseId))) &&
    savedParts.every(p => !p.caseId || active.some(c => c.id === p.caseId)))
  const canManage = workspace.canManage && !projectContext?.locked && entry.canMove !== false && (entry.status === 'review' || canRevise)
  const canAssign = canManage && !entry.cancelled && entry.booked !== false && entry.detailStatus !== 'pending'
  const retryCost = workspace.canManage && entry.canMove && entry.status === 'project' && !entry.invoiceId &&
    !openRegistered && entry.projectCaseId && entry.detailStatus === 'stored' && !entry.detailIssue && !entry.cancelled
  const canSplit = canAssign && (!entry.invoiceId || canRevise) && entry.currency === 'SEK'
  const needDetail = canSplit && !entry.detailStatus && (entry.amountOre == null || entry.vatAmountOre == null)
  const totals = detail ?? entry
  const net = totals.currency === 'SEK' ? signedInvoiceNet(totals.amountOre, totals.vatAmountOre, entry.roundingOre) : null
  const dirty = pending !== null || momentBlocked
  const notifyDirty = useEffectEvent((value: boolean) => projectContext?.onDirty(value))
  useEffect(() => { notifyDirty(dirty || busy) }, [busy, dirty])
  const committing = busy && pending && (!('draft' in pending) || canRevise)
  const outside = pending ? 'reviewed' in pending && pending.reviewed : entry.status === 'review' && Boolean(entry.reviewedAt)
  const rows = outside ? [{ key: -1, project: 'outside', amount: net === null ? '' : inputAmount(net) }] : parts
  const amountsValid = rows.every(p => !p.amount.trim() || parseSignedInvoiceAmount(p.amount) !== null)
  const partsTotal = amountsValid ? rows.reduce((sum, p) => sum + (parseSignedInvoiceAmount(p.amount) ?? 0), 0) : null
  const remaining = net === null || partsTotal === null ? null : net - partsTotal
  const reviewNote = !entry.cancelled && entry.detailStatus !== 'pending' && !entry.detailIssue && !entry.reviewedAt && entry.reason
  const showSaved = savedParts.length > 0 && Boolean(entry.invoiceId || openRegistered)
  const editable = canManage && canSplit && net !== null && active.length > 0
  const projects = savedParts.filter(p => p.caseId)
  const canUnlock = lockedByDistribution && !projectContext?.locked && workspace.canManage && entry.canMove !== false &&
    entry.invoiceId === invoice.id && !entry.needsAttention && !entry.cancelled && !entry.detailIssue &&
    entry.detailStatus === 'stored' && entry.booked === true && !entry.reviewDraft &&
    ['registered', 'approved'].includes(invoice.approvalStatus) &&
    projects.every(part => active.some(c => c.id === part.caseId))
  const accessible = projects.filter(p => cases.some(c => c.id === p.caseId))
  const project = accessible.find(p => p.caseId === momentCase) ?? accessible[0]
  function requestClose() {
    if (busy || momentBlocked) return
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

  const save = useEffectEvent(async (change: Change) => {
    const assign = 'caseId' in change
    if (busy || (!canManage && !retryCost) || (assign && ((!canAssign && !retryCost) || !active.some(p => p.id === change.caseId)))) return
    setBusy(true)
    setError('')
    try {
      const shares = assign ? change.parts ?? (net !== null ? [{ caseId: change.caseId, amountOre: net }] : undefined) : undefined
      const request = canRevise ? { invoiceRevision, ...(assign ? { reviewed: false, parts: shares } : change) } : change
      const response = await fetch(endpoint, {
        method: assign && !canRevise ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ organizationId: workspace.organizationId, id: entry.id, expectedRevision: entry.revision, ...request }),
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
      if (assign && !parts.some(hasInput) && shares) {
        setParts([...shares.map(p => ({ key: nextId.current++, project: p.caseId ?? 'outside', amount: inputAmount(p.amountOre) })),
          blankPart(nextId.current++)])
      }
      onChange({ ...entry, reviewDraft: null, ...data.entry }, shares)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Ändringen kunde inte sparas.')
    } finally { setBusy(false) }
  })

  // Only edits enqueue saves. Loading an existing draft must never assign a project.
  useEffect(() => {
    if (!pending || busy || error || discard || searching) return
    const delay = (('draft' in pending && pending.draft) || 'caseId' in pending) ? 800 : 0
    const timer = window.setTimeout(() => void save(pending), delay)
    return () => window.clearTimeout(timer)
  }, [pending, busy, error, discard, searching])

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

  async function unlockDistribution() {
    if (!confirmUnlock || !canUnlock || busy || dirty) return
    setBusy(true)
    setError('')
    try {
      const response = await fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ organizationId: workspace.organizationId, id: entry.id,
          expectedRevision: entry.revision, invoiceRevision, reviewed: false, unlock: true }),
      })
      const data = await response.json().catch(() => null)
      const next = data?.entry
      if (!response.ok || next?.id !== entry.id || next.invoiceId !== entry.invoiceId ||
          next.revision !== entry.revision + 1 || next.invoiceRevision !== invoiceRevision + 1 ||
          next.status !== 'review' || next.projectCaseId !== null || next.reviewedAt !== null) {
        throw new Error(data?.error || 'Upplåsningen kunde inte bekräftas. Läs om fakturan.')
      }
      setParts([blankPart(nextId.current++)])
      setMomentCase('')
      setKeepSpareRow(false)
      onChange({ ...entry, ...next, reviewDraft: null })
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Läs om fakturan och försök igen.')
    } finally {
      setConfirmUnlock(false)
      setBusy(false)
    }
  }

  return <InvoiceReviewFrame
    supplier={entry.supplierName || ''} navigation={navigate(busy || dirty || confirmUnlock)}
    blocked={busy || momentBlocked} onClose={requestClose} onCancel={() => {
    if (confirmUnlock) { if (!busy) setConfirmUnlock(false) }
    else if (discard) setDiscard(false)
    else requestClose()
    }}
    fields={[
      ['Löpnummer', entry.givenNumber], ['Fakturanummer', entry.invoiceNumber], ['Fortnox-projekt', entry.projectNumber],
      ['Fakturadatum', entry.invoiceDate], ['Förfallodatum', entry.dueDate], ['Leverantörsnr', entry.supplierNumber],
      ['Exkl. moms', money(net)], ['Moms', money(totals.vatAmountOre)], ['Totalt inkl. moms', money(totals.amountOre)],
      ['OCR', entry.ocr],
      ...(entry.roundingOre ? [['Öresutjämning', money(entry.roundingOre)] as [string, string]] : []),
    ]}
    preview={<FortnoxSupplierInvoiceOriginals key={entry.id} entry={entry} />}
    footer={discard && <div className="sir-actions sir-discard" role="alert">Projektfördelningen är inte sparad.
      <button type="button" onClick={() => setDiscard(false)}>Fortsätt granska</button>
      <button type="button" onClick={onClose}>Stäng utan att spara</button>
    </div>}>
        <section className="sir-project-section">
          <h3>Projektfördelning exkl. moms</h3>
        {entry.cancelled ? <p role="alert">Fakturan är makulerad i Fortnox.</p>
          : entry.detailStatus === 'pending' ? <p>Väntar på fakturauppgifter från importen. Projektkostnaden är inte bekräftad.</p>
          : entry.detailIssue ? <p>{entry.detailIssue}</p>
          : !canManage && !showSaved && reviewNote && <p>{reviewNote}</p>}
        {entry.canMove === false && <p>Fakturan tillhör inte den aktiva Fortnox-anslutningen.</p>}
        {entry.status === 'project' && !showSaved && <div role="status">
          {entry.invoiceId || openRegistered ? <strong><Check size={16} aria-hidden /> Sparat</strong>
            : <strong>Projektet är valt. Kostnaden är inte registrerad.</strong>}
          <p>Kopplad till {cases.find(p => p.id === entry.projectCaseId)?.title || 'projekt'}.</p>
        </div>}
        {retryCost && <div className="sir-actions">
          <button type="button" disabled={busy || !active.some(p => p.id === entry.projectCaseId)}
            onClick={() => queue({ caseId: entry.projectCaseId! })}>{busy ? 'Sparar…' : 'Registrera kostnad i valt projekt'}</button>
          {error && <span role="alert">{error}</span>}
        </div>}
        {(canManage || showSaved) && <form onSubmit={event => event.preventDefault()}>
          <fieldset disabled={Boolean(committing) || discard || momentBlocked}>
            <legend className="sr-only">Projektfördelning exkl. moms</legend>
            <div className="sir-actions sir-distribution-heading">
              <span role="status" className="sir-project-save">
                {!error && (pending || busy ? 'Sparar…' : showSaved || entry.reviewedAt
                  ? <><Check size={15} aria-hidden /> Sparat</>
                  : entry.reviewDraft ? 'Utkast sparat · Att granska' : 'Att granska')}
              </span>
              {canUnlock ? <button type="button" disabled={busy || dirty} aria-expanded={confirmUnlock}
                onClick={() => { setError(''); setConfirmUnlock(!confirmUnlock) }}>
                <LockKeyholeOpen size={15} aria-hidden /> Lås upp
              </button> : lockedByDistribution ? <span role="status" title="Projektvalet är låst av en sparad fördelning, granskning eller kunddebitering.">
                <LockKeyhole size={15} aria-hidden /> Låst
              </span> : (!showSaved || editable) &&
                <button type="button" className="sir-outside" aria-pressed={outside} onClick={toggleOutside}>
                  {outside && <Check size={15} aria-hidden />}Ej projekt
                </button>}
            </div>
            {confirmUnlock && canUnlock && <div role="alert" className="sir-actions sir-discard">
              <p>Återställ faktura {entry.givenNumber} till Att granska? Alla projektval, moment, delbelopp utanför projekt och granskningsmarkeringen tas bort på den här fakturan. Original och historik finns kvar.</p>
              <button type="button" disabled={busy} onClick={() => setConfirmUnlock(false)}>Avbryt</button>
              <button type="button" disabled={busy} className="sir-primary" onClick={() => void unlockDistribution()}>
                {busy ? 'Låser upp…' : 'Lås upp och återställ'}
              </button>
            </div>}
            {canAssign && !active.length && <p>Det finns inga aktiva projekt att välja.</p>}
            {showSaved && !editable ? <InvoiceDistributionTable net={net} total={savedParts.reduce((sum, p) => sum + p.amountOre, 0)}>
              {savedParts.map(p => {
                const name = p.caseId ? cases.find(c => c.id === p.caseId)?.title || 'Projekt' : 'Ej projekt'
                return <tr key={p.caseId ?? 'outside'}>
                  <td className={keepSpareRow ? 'sir-saved-project' : undefined} title={name}>{name}</td>
                  <td>{amounts.format(p.amountOre / 100)}</td><td />
                </tr>
              })}
              {keepSpareRow && <tr aria-hidden="true"><td /><td /><td /></tr>}
            </InvoiceDistributionTable> : canAssign && active.length > 0 && (!canSplit ? <InvoiceProjectPicker
              label="Välj projekt" projects={active} value={pending && 'caseId' in pending ? pending.caseId : ''}
              onSearch={setSearching} onPick={caseId => queue({ caseId, confirmReview: true })} /> : net === null ? <div className="sir-actions">
              {needDetail && !amountError ? 'Hämtar belopp från Fortnox…' : 'Belopp exkl. moms kan inte bekräftas.'}
              {amountError && <button type="button" onClick={() => { setAmountError(false); setRetry(n => n + 1) }}>Försök igen</button>}
            </div> : <InvoiceDistributionTable net={net} total={partsTotal}>
              {rows.map((p, index) => {
                const update = (patch: Partial<Part>) => editParts(rows.map(row => row.key === p.key ? { ...row, ...patch } : row))
                const taken = (v: string) => rows.some(other => other !== p && other.project === v)
                const unavailable = p.project && p.project !== 'outside' && !active.some(c => c.id === p.project)
                const canFill = p.project && !unavailable && !p.amount.trim() && remaining !== null && remaining !== 0
                const fill = () => { if (canFill) update({ amount: inputAmount(remaining) }) }
                const invalidAmount = Boolean(p.amount.trim()) && !parseSignedInvoiceAmount(p.amount)
                return <tr key={p.key} className="sir-part">
                  <td>
                    <InvoiceProjectPicker label={'Projekt rad ' + (index + 1)} value={p.project}
                      projects={active.filter(c => !taken(c.id))} allowOutside={!taken('outside')} onSearch={setSearching}
                      onPick={(project, enter) => {
                        const firstProject = index === 0 && !rows.slice(1).some(hasInput)
                        if ((firstProject || enter) && !p.amount.trim() && remaining !== null && remaining !== 0) {
                          update({ project, amount: inputAmount(remaining) })
                        } else if (project !== p.project) update({ project })
                      }} />
                  </td>
                  <td>
                    <input className="sir-amount" aria-label={'Belopp rad ' + (index + 1)} inputMode="text" value={p.amount} aria-invalid={invalidAmount}
                      maxLength={24} onChange={e => update({ amount: e.target.value.replace(/\s/g, ' ').replace(/\u2212/g, '-') })} placeholder="0,00"
                      onKeyDown={event => {
                        if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
                        event.preventDefault()
                        if (event.repeat) return
                        const row = event.currentTarget.closest('tr')
                        if (!p.project || unavailable) row?.querySelector<HTMLInputElement>('[role=combobox]')?.focus()
                        else if (canFill) fill()
                        else if (!invalidAmount) row?.nextElementSibling?.querySelector<HTMLInputElement>('[role=combobox]')?.focus()
                      }} />
                    {canFill && <button type="button" className="sir-fill" title={'Fyll i resterande ' + money(remaining)}
                      aria-label={'Fyll i resterande på rad ' + (index + 1)} onClick={fill}><ArrowDownToLine size={15} /></button>}
                  </td>
                  <td>{hasInput(p) && <button type="button" aria-label={'Ta bort rad ' + (index + 1)} title="Ta bort rad"
                    onClick={() => editParts(rows.filter(row => row.key !== p.key))}><Trash2 size={15} /></button>}</td>
                </tr>
              })}
            </InvoiceDistributionTable>)}
          </fieldset>
          {canManage && reviewNote && <p>{reviewNote}</p>}
          {error && <div role="alert" className="sir-actions">{error}
            <button type="button" onClick={() => setError('')}>{pending ? 'Försök igen' : 'Stäng meddelande'}</button>
          </div>}
        </form>}
        </section>
        {showSaved && !pending && project?.caseId && entry.invoiceId && workspace.canManage && entry.canMove !== false &&
          !entry.cancelled && !entry.needsAttention && <section className="sir-moments" aria-label="Momentfördelning" inert={confirmUnlock}>
            <div className="sir-actions">
              <h3>Momentfördelning exkl. moms</h3>
              {accessible.length > 1 && <select aria-label="Projekt för momentfördelning" value={project.caseId}
                disabled={momentBlocked} onChange={event => setMomentCase(event.target.value)}>
                {accessible.map(p => <option key={p.caseId} value={p.caseId!}>{cases.find(c => c.id === p.caseId)?.title || 'Projekt'}</option>)}
              </select>}
            </div>
            <InvoiceMomentDistribution key={project.caseId + ':' + entry.revision} caseId={project.caseId} share={project.amountOre}
              invoiceId={entry.invoiceId} entryId={entry.id} basisBlocked={projectContext?.basisBlocked}
              onBasis={project.caseId === projectContext?.caseId ? projectContext.onBasis : undefined}
              onSaved={saved => {
                // Keep the moment controls still when the editable project table becomes read-only.
                if (editable) setKeepSpareRow(rows.some(row => !hasInput(row)))
                onMomentSaved(saved)
              }} onBlocked={setMomentBlocked} />
          </section>}
        {openRegistered && <div className="sir-actions"><button type="button" disabled={busy || dirty || confirmUnlock} onClick={openRegistered}>Öppna registrerad faktura</button></div>}
  </InvoiceReviewFrame>
}
