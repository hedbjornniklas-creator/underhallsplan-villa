'use client'
import { useProjectSaveProtection } from './ProjectSaveProtection'
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import Drawer from './BillingDrawer'
import BillingBasisReview, { type BasisDecision } from './BillingBasisReview'
import BillingBasisRegister, { type DraftStatus } from './BillingBasisRegister'
import type { OriginalOption } from '@/lib/action-cases/billingOriginals'
import SupplierBillingQueue, { SupplierConfirmation } from './SupplierBillingQueue'
import { Check, FileDown, Link2, LockKeyhole, Pencil, Plus, RefreshCw, Undo2, X } from 'lucide-react'
import { billingBasisSuppliers, billingDraftEligible, billingBasisRemaining, billingBudget, billingCostCharge, billingEntryBalance, billingErrors, billingFixedRemaining, billingMatchesTarget, billingMoney as money, billingParseAmount, billingPriceAdjustment, billingSameSource,
  billingSupplierLabel, billingWorklist, supplierBudgetChecks, type DraftCheck, type BillingRate, type BillingPriceMode, type BillingAgreement, type BillingBasis, type BillingWorkspace } from '@/lib/action-cases/billingFlow'
import { useQuestionAutosave } from './useQuestionAutosave'
import ProjectInvoiceBasis from './ProjectInvoiceBasis'
import { billingPendingBases } from '@/lib/supplier-invoices/billingProgress'
import './project-billing-flow.css'

type Command = Record<string, unknown>
const draftEvents: Record<string, string> = {
  fortnox_draft_uploading: 'PDF förbereds för Fortnox', fortnox_draft_upload_failed: 'PDF kunde inte laddas upp',
  fortnox_draft_creating: 'Utkast inväntar bekräftelse', fortnox_draft_attaching: 'Fortnox-utkast skapat',
  fortnox_draft_year_rejected: 'Fortnox nekade utkastet: räkenskapsår saknades',
  fortnox_draft_invoice_rejected: 'Fortnox avvisade utkastet (2002378)',
  fortnox_draft_retry: 'Utkast kontrolleras på nytt', fortnox_draft_attachment_failed: 'Bilagan behöver kontrolleras',
  fortnox_draft_ready: 'Fortnox-utkast med PDF bekräftat',
  fortnox_draft_reconciled: 'Fakturan avstämd mot Fortnox',
}
export type DraftPreview = {
  destination: string
  companyName: string; previousRecipient?: string
  selection: string; customerName: string; customerNumber: string; description: string
  projectNumber: string; projectLinked: boolean
  retry: boolean; resume: boolean; netOre: number; vatOre: number; grossOre: number; vatRate: number
}
export type BillingPayload = { requestId: string; revision: number; contextHash: string; command: Command }
type Pane = { kind: 'agreement' | 'cost' | 'fixed' | 'basis' | 'invoice' | 'opening' | 'budget' | 'match' | 'credit' | 'waive' | 'legacy' | 'cancel' | 'release' | 'reopen' | 'waiveCost'; id: string; supplierKey?: string; candidateKey?: string }
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' })
const amountText = (ore: number) => String(ore / 100).replace('.', ',')
const originalSelectionKey = (userId: string, caseId: string, basisId: string) => `billing-originals:${userId}:${caseId}:${basisId}`

function rememberOriginals(key: string, originals: string[]) {
  try { sessionStorage.setItem(key, JSON.stringify(originals)) } catch { /* Storage is optional. */ }
}

function initialOriginals(key: string, options: OriginalOption[]) {
  // Never restore a shared, ambiguous or replaced file from a previous export.
  const eligible = options.flatMap(o => !o.warning && o.files.length === 1 && o.files[0].supported ? [o.files[0].key] : [])
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem(key) ?? 'null')
    if (Array.isArray(saved) && saved.every(k => typeof k === 'string')) {
      const selected = eligible.filter(k => saved.includes(k))
      return { selected, needsReview: selected.length !== saved.length }
    }
  } catch { /* Use the same defaults in both dialogs. */ }
  return { selected: eligible, needsReview: false }
}

function draftActionLabel(data: BillingWorkspace, basis: BillingBasis, check?: DraftStatus) {
  if (!data.fortnoxDraftEnabled || data.cancelled || data.flow.economyClosed) return
  if (billingDraftEligible(data.flow, basis)) return 'Skapa utkast i Fortnox'
  const draft = data.flow.fortnoxDrafts?.find(d => d.basisId === basis.id)
  if (!draft || draft.stage === 'ready') return
  if (draft.stage === 'year_rejected' || draft.stage === 'invoice_rejected' || draft.stage === 'uploading') return 'Försök igen'
  if (!check || check === 'unavailable') return 'Stäm av igen'
  if (check !== 'checking' && check.state === 'draft' && !check.amountChanged && check.attachment === 'missing') return 'Koppla PDF'
}
async function json(response: Response) {
  const result = await response.json()
  if (!response.ok) throw Object.assign(new Error(result.error || 'Åtgärden kunde inte bekräftas.'), { status: response.status, code: result.code })
  return result
}

const pendingCommandKey = (user: string, project: string) => `billing-command:${user}:${project}`

export async function readBillingWorkspace(caseId: string): Promise<BillingWorkspace> {
  return json(await fetch(`/api/action-cases/${caseId}/billing-flow`,
    { cache: 'no-store', signal: AbortSignal.timeout(30_000) }))
}

// A lost response must retry the same request, including from the supplier invoice.
export async function saveBillingCommand(caseId: string, userId: string, payload: BillingPayload) {
  const key = pendingCommandKey(userId, caseId)
  let previous: string | null = null
  try { previous = localStorage.getItem(key) } catch { /* Storage is optional. */ }
  if (previous && JSON.parse(previous).requestId !== payload.requestId)
    throw Object.assign(new Error('Bekräfta den tidigare sparningen under Fakturering först.'), { status: 409 })
  const encoded = JSON.stringify(payload)
  try { localStorage.setItem(key, encoded) } catch { /* The same request remains in memory. */ }
  const clear = () => {
    try { if (localStorage.getItem(key) === encoded) localStorage.removeItem(key) } catch { /* Remote state is authoritative. */ }
  }
  try {
    const result = await json(await fetch(`/api/action-cases/${caseId}/billing-flow`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: encoded, signal: AbortSignal.timeout(45_000),
    }))
    if (result.revision !== payload.revision + 1) throw new Error('Sparningen kunde inte bekräftas.')
    clear()
  } catch (e) {
    if (((e as { status?: number }).status ?? 500) < 500) clear()
    throw e
  }
}

export default function ProjectBillingFlow({ caseId, active, onDirty, onActivated, supplierInvoiceId, basisId, onBillingCustomer, onOpenSupplier }: {
  caseId: string; active: boolean; onDirty: (value: boolean) => void; onActivated?: (active: boolean) => void; supplierInvoiceId?: string; basisId?: string | string[]; onBillingCustomer?: () => void; onOpenSupplier?: (invoiceId: string) => void
}) {
  const [data, setData] = useState<BillingWorkspace | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false), [unavailable, setUnavailable] = useState(false)
  const [tab, setActiveTab] = useState(basisId ? 'bases' : 'queue'), [selected, setSelected] = useState(''), [checked, setChecked] = useState<Record<string, string>>({}), [pane, setPane] = useState<Pane | null>(null)
  const [receipt, setReceipt] = useState('')
  function setTab(key: string) {
    setReceipt('')
    setActiveTab(key)
  }
  const [basisFilter, setBasisFilter] = useState(basisId ? 'selected' : 'all')
  const [basisSearch, setBasisSearch] = useState('')
  const [historySearch, setHistorySearch] = useState('')
  const [pdfBasisId, setPdfBasisId] = useState('')
  const [draftPreview, setDraftPreview] = useState<DraftPreview | null>(null)
  const [draftChecks, setDraftChecks] = useState<Record<string, DraftStatus>>({})
  const [legacyOpen, setLegacyOpen] = useState(false)
  const [pending, setPending] = useState<BillingPayload | null>(null), [costDirty, setCostDirty] = useState(false), [legacyDirty, setLegacyDirty] = useState(false), [resume, setResume] = useState<string | null>(null), [readRequired, setReadRequired] = useState(false)
  const dataRef = useRef(data), pendingRef = useRef(pending), running = useRef(false), loadToken = useRef(0)
  dataRef.current = data; pendingRef.current = pending
  const costKey = (user: string) => `billing-cost:${user}:${caseId}:selected`
  const readWorkspace = useCallback(() => readBillingWorkspace(caseId), [caseId])
  const reconcile = useCallback(async (workspace: BillingWorkspace, token: number) => {
    const drafts = workspace.flow.fortnoxDrafts?.filter(d => workspace.fortnoxDraftEnabled &&
      ['creating', 'attaching', 'ready'].includes(d.stage) &&
      !workspace.flow.invoices.some(i => i.lines.some(l => l.basisId === d.basisId))) ?? []
    setDraftChecks(Object.fromEntries(drafts.map(d => [d.basisId, 'checking'])))
    // Checks can resolve a lost receipt. Use the resulting revision for the next draft.
    for (const { basisId: id } of drafts) {
      if (token !== loadToken.current) return
      try {
        const check: DraftCheck = await json(await fetch(`/api/action-cases/${caseId}/billing-flow/${id}/fortnox-draft`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(60_000),
          body: JSON.stringify({ operation: 'reconcile', revision: workspace.revision, contextHash: workspace.contextHash }),
        }))
        if (token !== loadToken.current) return
        if (check.updated) {
          const fresh = await readWorkspace()
          if (token !== loadToken.current) return
          if (fresh.revision !== workspace.revision + 1 || fresh.contextHash !== workspace.contextHash) {
            setReadRequired(true); setDraftChecks({}); return
          }
          workspace = fresh
          dataRef.current = fresh; setData(fresh)
        }
        setDraftChecks(prev => ({ ...prev, [id]: check }))
      } catch {
        if (token === loadToken.current) setDraftChecks(prev => ({ ...prev, [id]: 'unavailable' }))
      }
    }
  }, [caseId, readWorkspace])
  const load = useCallback(async (checkDrafts = true) => {
    const token = ++loadToken.current
    const result = await readWorkspace()
    if (token !== loadToken.current) return result
    if (!running.current && dataRef.current && (result.contextHash !== dataRef.current.contextHash || result.revision !== dataRef.current.revision)) {
      setChecked({})
      setPane(current => current?.kind === 'basis' || current?.kind === 'waive' ? null : current)
    }
    setError('')
    dataRef.current = result; setData(result); setReadRequired(false); setUnavailable(false)
    setSelected(s => result.flow.agreements.some(a => a.id === s) ? s : result.flow.agreements.at(-1)?.id || '')
    onActivated?.(result.revision > 0)
    try {
      setResume(localStorage.getItem(costKey(result.userId)))
      if (!pendingRef.current) {
        const saved = JSON.parse(localStorage.getItem(pendingCommandKey(result.userId, caseId)) || 'null')
        if (saved?.requestId && Number.isInteger(saved.revision) && saved.command && saved.contextHash) { pendingRef.current = saved; setPending(saved) }
      }
    } catch { /* Remote state remains authoritative. */ }
    if (pendingRef.current || !result.canManage || result.cancelled || result.flow.economyClosed) setDraftChecks({})
    else if (checkDrafts) void reconcile(result, token)
    else setDraftChecks(prev => Object.fromEntries(Object.entries(prev).filter(([, value]) => value !== 'checking')))
    return result
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caseId, onActivated, readWorkspace, reconcile])
  const invalidateLoad = useCallback(() => { loadToken.current++ }, [])
  const [wasActive, setWasActive] = useState(active)
  const [visited, setVisited] = useState(active)
  if (active !== wasActive) {
    setWasActive(active)
    // Keep a direct basis link on first open, then return to the project queue.
    if (active && visited && !pane && !pending && !costDirty) {
      setTab('queue')
      setBasisFilter('all')
      setBasisSearch('')
    }
    if (active) setVisited(true)
  }
  useEffect(() => {
    if (!active || running.current || costDirty || pendingRef.current) return
    setError(''); void load().catch(e => { setError(e.message); setUnavailable(e.code === 'BILLING_SCHEMA_REQUIRED') })
    return invalidateLoad
  }, [active, load, costDirty, invalidateLoad])
  useEffect(() => { onDirty(busy || !!pending || costDirty || legacyDirty) }, [busy, pending, costDirty, legacyDirty, onDirty])
  useProjectSaveProtection({ label: 'Betalning och fakturering · Faktureringsåtgärd', pending: Boolean(pending) || busy, view: 'payments', detail: 'Åtgärden behöver bekräftas innan du lämnar sidan.' })

  async function perform(command: Command, attempt?: BillingPayload) {
    if (running.current || !dataRef.current) throw new Error('En sparning pågår. Vänta tills den är bekräftad.')
    if (readRequired) throw new Error('Hämta aktuella uppgifter innan du fortsätter.')
    const d = dataRef.current, payload = attempt ?? { requestId: crypto.randomUUID(), revision: d.revision, contextHash: d.contextHash, command }
    if (pendingRef.current && pendingRef.current.requestId !== payload.requestId) throw new Error('Bekräfta den tidigare sparningen med Försök igen först.')
    running.current = true; setBusy(true); setError(''); pendingRef.current = payload; setPending(payload)
    try {
      await saveBillingCommand(caseId, d.userId, payload)
      pendingRef.current = null; setPending(null)
      setReadRequired(true)
      const fresh = await load(false)
      return fresh
    } catch (e) {
      const failure = e as Error & { status?: number }
      if (failure.status && failure.status < 500) {
        pendingRef.current = null; setPending(null); setReadRequired(true)
      }
      setError(failure.message); throw e
    } finally { running.current = false; setBusy(false) }
  }
  const tryCommand = async (command: Command) => {
    try {
      const fresh = await perform(command)
      if (command.operation === 'cancel_basis' || command.operation === 'reserve_basis') {
        setBasisFilter('all')
        setBasisSearch('')
      }
      setPane(null)
      if (command.operation === 'waive_entry') {
        const updated = fresh.flow.entries.find(e => e.id === command.id)
        const key = updated && fresh.flow.costs.find(c => c.id === updated.costId)?.supplier?.key
        const checkedId = updated && key && command.supplierReview ? 'supplier:' + key : updated?.id
        if (updated && checkedId && checkedId in checked) {
          const remaining = billingEntryBalance(fresh.flow, updated).availableOre
          const next = { ...checked }
          delete next[checkedId]
          let before: number | null = null
          try { before = billingParseAmount(checked[checkedId]) } catch { /* Leave an unfinished partial amount for the user to correct. */ }
          if (remaining) next[updated.id] = before !== null && Math.abs(before) > Math.abs(remaining) ? amountText(remaining) : checked[checkedId]
          setChecked(next)
        }
      } else setChecked({})
      return fresh
    } catch { return null }
  }
  function open(kind: Pane['kind'], id = crypto.randomUUID()) {
    if (busy || costDirty || pending || readRequired) return
    setReceipt(''); setError(''); setPane({ kind, id })
  }
  async function requestDraft(workspace: BillingWorkspace, id: string, command: Command) {
    return json(await fetch(`/api/action-cases/${caseId}/billing-flow/${id}/fortnox-draft`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(125_000),
      body: JSON.stringify({ ...command, revision: workspace.revision, contextHash: workspace.contextHash }),
    }))
  }
  async function reserve(command: Command, decision: BasisDecision) {
    if (running.current || !data || pending || readRequired || busy) return
    const id = String(command.id)
    const fresh = await tryCommand(command)
    if (!fresh) return
    rememberOriginals(originalSelectionKey(fresh.userId, caseId, id), decision.originals)
    const transfer = decision.transfer
    if (!transfer) {
      setReceipt('Fakturaunderlaget är sparat.')
      return
    }
    // A failed transfer must recover on the saved basis, never reserve the selection twice.
    setReceipt('Underlaget är sparat. Skapar utkast i Fortnox…')
    running.current = true; setBusy(true); setError('')
    let failure = ''
    try {
      if (fresh.revision !== data.revision + 1 || fresh.contextHash !== data.contextHash) throw new Error('Uppgifterna har ändrats.')
      const current: DraftPreview = await requestDraft(fresh, id, { operation: 'preview' })
      const before = transfer.preview
      if (!current.destination || before.destination !== current.destination || current.previousRecipient ||
        current.retry || current.netOre !== before.netOre || current.vatOre !== before.vatOre || current.vatRate !== before.vatRate)
        throw new Error('Kontrollera kund, projekt och belopp på det sparade underlaget.')
      await requestDraft(fresh, id, { operation: 'create', selection: current.selection, confirmed: true,
        description: transfer.description, projectNumber: transfer.projectNumber, originals: decision.originals })
    } catch (e) {
      failure = (e as Error).message || 'Kontrollera statusen i Fortnox.'
    } finally {
      setReadRequired(true)
      try { await load() } catch { failure ||= 'Hämta aktuella uppgifter för att se utkastets status.' }
      running.current = false; setBusy(false)
      setReceipt(failure ? '' : 'Fakturautkastet med PDF-bilagan är sparat i Fortnox.')
      if (failure) setError('Underlaget är sparat. Fortsätt under Underlag och fakturor. ' + failure)
    }
  }
  async function draftAction(id: string, command: Command) {
    if (running.current || !data || busy || pending || readRequired) return
    const preview = command.operation === 'preview'
    running.current = true; setBusy(true); setError('')
    let failure = ''
    try {
      const result = await requestDraft(data, id, command)
      if (preview) { setDraftPreview(result); setPdfBasisId(id) }
      if (command.operation === 'create' && Array.isArray(command.originals)) {
        rememberOriginals(originalSelectionKey(data.userId, caseId, id), command.originals)
      }
    } catch (e) {
      failure = (e as { status?: number }).status ? (e as Error).message : 'Svaret saknas. Kontrollera statusen i Fortnox innan du fortsätter.'
    } finally {
      if (!preview) {
        setPdfBasisId(''); setDraftPreview(null); setReadRequired(true)
        try { await load() } catch { failure ||= 'Hämta aktuella uppgifter för att kontrollera utkastet.' }
      }
      setError(failure); running.current = false; setBusy(false)
    }
  }
  async function print(b: BillingBasis, originals?: string[]) {
    setError('')
    try {
      if (b.status !== 'exported') await perform({ operation: 'export_basis', id: b.id })
      setBusy(true)
      const query = new URLSearchParams(originals?.map(key => ['original', key]))
      const response = await fetch(`/api/action-cases/${caseId}/billing-flow/${b.id}/pdf${originals?.length ? '?' + query.toString() : ''}`, { cache: 'no-store', signal: AbortSignal.timeout(60_000) })
      if (!response.ok) { await json(response); return }
      const url = URL.createObjectURL(await response.blob()), a = document.createElement('a')
      a.href = url; a.download = `Fakturaunderlag-${b.date.replaceAll('-', '')}-${b.id.slice(0, 8)}.pdf`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 30_000)
      if (originals && data) rememberOriginals(originalSelectionKey(data.userId, caseId, b.id), originals)
      setPdfBasisId('')
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  const tabId = useId(), agreement = data?.flow.agreements.find(a => a.id === selected), flow = data?.flow
  const list = useMemo(() => data ? billingWorklist(data.flow, data) : null, [data])
  const available = list?.items ?? []
  const editable = !!data?.canManage && !data.cancelled && !busy && !pending && !costDirty && !legacyDirty && !readRequired
  const costs = flow?.costs.filter(c => c.agreementId === selected) ?? []
  const pendingBases = flow ? billingPendingBases(flow) : []
  const canNavigate = !busy && !pending && !costDirty && !legacyDirty
  const budget = agreement && flow ? billingBudget(flow, agreement.key) : null
  const recovery = pending && pending.command.operation !== 'save_cost' ? <button type="button" className="gizmo-text-button" disabled={busy} onClick={() => void perform(pending.command, pending).then(() => { setPane(null); setCostDirty(false) }).catch(() => undefined)}>Bekräfta tidigare försök</button> : readRequired && !pending ? <button type="button" className="gizmo-text-button" disabled={busy} onClick={() => void load().catch(e => setError(e.message))}>Hämta aktuella uppgifter</button> : null
  const note = (operation: string) => ({ review_suppliers: 'Leverantörskostnader granskade tillsammans', forget_supplier_default: 'Förval för moment borttaget', register_agreement: 'Överenskommelse registrerad', save_cost: 'Kostnad sparad', review_cost: 'Kostnad granskad', create_entry: 'Faktureringspost skapad', reserve_basis: 'Underlag reserverat', register_invoice: 'Faktura registrerad', record_opening_invoice: 'Tidigare kundfaktura registrerad', match_supplier: 'Leverantörsfaktura kopplad', credit_entry: 'Kreditpost skapad', confirm_legacy: 'Tidigare fakturering avstämd', budget_review: 'Budgetavstämning', close_economy: 'Faktureringsavstämning klar', reopen_economy: 'Faktureringsavstämning återöppnad', cancel_basis: 'Underlag makulerat', export_basis: 'PDF-underlag fryst', waive_entry: 'Debitering avstådd', waive_cost: 'Kostnad undantagen från debitering', unreview_cost: 'Kostnad öppnad för rättning' }[operation] || operation)
  return <section className="gbf" aria-label="Projektets fakturering">
    <header className="gbf-toolbar"><h3>Fakturering</h3>
      {data && <div className="gbf-customer"><span>Fakturakund: <strong>{data.billingCustomerName || 'Inte vald'}</strong></span>
        {onBillingCustomer && <button className="gizmo-text-button" type="button" disabled={!canNavigate} onClick={onBillingCustomer}>
          {data.billingCustomerName ? 'Ändra fakturakund' : 'Välj fakturakund'}</button>}</div>}
      <button type="button" className="gizmo-text-button" title="Hämta aktuella uppgifter" aria-label="Uppdatera fakturering" disabled={busy || costDirty || !!pending} onClick={() => void load().catch(e => setError(e.message))}><RefreshCw size={17} /></button></header>
    {error && <div role="alert" className="gbf-error">{error}{pending && <button type="button" className="gizmo-text-button" disabled={busy} onClick={() => void perform(pending.command, pending).catch(() => undefined)}>Försök igen</button>}{readRequired && !pending && <button type="button" className="gizmo-text-button" onClick={() => void load().catch(e => setError(e.message))}>Hämta aktuellt</button>}</div>}
    {receipt && !error && <div role="status" className="gbf-status">{receipt}
      {!busy && <button type="button" className="gizmo-text-button" onClick={() => setTab('bases')}>Visa underlag</button>}
    </div>}
    {pending && !error && <p role="status">{busy ? 'Sparar…' : 'En tidigare sparning behöver bekräftas.'}{!busy && <button type="button" className="gizmo-text-button" onClick={() => void perform(pending.command, pending).catch(() => undefined)}>Försök igen</button>}</p>}
    {!data && !error && <p role="status">Hämtar fakturering…</p>}
    {data && flow && list && <>
      {!data.canManage && <p className="gbf-status">Skrivskyddat. Projektansvarig hanterar faktureringen.</p>}
      {flow.economyClosed && <div className="gbf-status"><LockKeyhole size={16} />Faktureringsavstämning klar{editable && <button type="button" className="gizmo-text-button" onClick={() => open('reopen')}>Öppna avstämningen igen</button>}</div>}
      {data.legacyCount > 0 && !flow.legacyConfirmed && <div className="gbf-warning">{data.legacyCount} tidigare fakturaunderlag behöver stämmas av.{editable && <button type="button" className="gizmo-button" onClick={() => open('legacy')}>Stäm av tidigare fakturering</button>}</div>}
      <dl className="gbf-summary"><div><dt>Att debitera exkl. moms</dt><dd>{money(available.reduce((s, e) => s + Math.max(0, e.availableOre), 0))}</dd></div><div><dt>Att kreditera exkl. moms</dt><dd>{money(-available.reduce((s, e) => s + Math.min(0, e.availableOre), 0))}</dd></div><div><dt>Fakturerat netto exkl. moms</dt><dd>{money(available.reduce((s, e) => s + e.invoicedOre, 0))}</dd></div></dl>
      {pendingBases.length > 0 && <div className="gbf-pending" role="status"><span><strong>{pendingBases.length} underlag</strong> väntar på fullständig Fortnox-registrering.</span><button type="button" className="gizmo-text-button" onClick={() => { setTab('bases'); setBasisSearch(''); setBasisFilter('pending') }}>Visa väntande underlag</button></div>}
      <div role="tablist" aria-label="Faktureringsvyer" className="gizmo-register-tabs gizmo-payment-tabs gbf-tabs" onKeyDown={e => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
        const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role=tab]')], index = buttons.indexOf(document.activeElement as HTMLButtonElement)
        e.preventDefault(); buttons[e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1 : (index + (e.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length]?.click()
        buttons.find(b => b.getAttribute('aria-selected') === 'true')?.blur()
        setTimeout(() => buttons.find(b => b.getAttribute('aria-selected') === 'true')?.focus(), 0)
      }}>{[['queue', 'Att fakturera'], ['bases', 'Underlag och fakturor'], ['history', 'Historik']].map(([key, label]) => <button key={key} id={`${tabId}-${key}`} type="button" role="tab" tabIndex={tab === key ? 0 : -1} aria-controls={`${tabId}-panel`} aria-selected={tab === key} className="gizmo-register-tab" onClick={() => setTab(key)}>{label}</button>)}</div>
      <div id={`${tabId}-panel`} role="tabpanel" aria-labelledby={`${tabId}-${tab}`}>
      {tab === 'queue' && <>
        <SupplierBillingQueue key={data.contextHash + ':' + data.revision} data={data} editable={editable && !flow.economyClosed}
          selected={agreement} focusInvoice={supplierInvoiceId} onOpenSupplier={onOpenSupplier}
          list={list} checked={checked} onSelect={setChecked} onAction={open}
          onCost={(agreementId, supplierKey, costId) => {
            setSelected(agreementId)
            setPane({ kind: 'cost', id: costId ?? crypto.randomUUID(), supplierKey: costId ? undefined : supplierKey })
          }}
          onCommand={tryCommand} />
        <details className="gbf-other" open={!!resume || !data.suppliers.some(s => s.customerBilling) || !!budget?.needsReview && !budget.covered}>
          <summary>Överenskommelser, egna timmar och övriga poster</summary>
        <div className="gbf-toolbar"><label className="gbf-choice">Överenskommelse<select value={selected} onChange={e => setSelected(e.target.value)}><option value="">Välj överenskommelse</option>{flow.agreements.map(a => <option key={a.id} value={a.id}>{a.title}{a.group === 'separate' ? ' / separat vidarefakturering' : ''}{a.version > 1 ? ` / version ${a.version}` : ''}</option>)}</select></label><button type="button" className="gizmo-button" disabled={!editable || flow.economyClosed} onClick={() => open('agreement')}><Plus size={16} />Hämta överenskommelse</button></div>
        {agreement && <>
          <div className="gbf-status"><strong>{agreement.mode === 'fixed' ? 'Fast pris' : agreement.mode === 'budget' ? 'Löpande med planeringsbudget' : 'Löpande räkning'}</strong><span>{agreement.reference}</span>{agreement.mode === 'fixed' && <span>{money(agreement.fixedGrossOre!)} inkl. moms</span>}</div>
          {budget && <div className={budget.needsReview && !budget.covered ? 'gbf-warning' : 'gbf-status'} aria-label="Kundens budgetuppföljning"><span>Planeringsbudget {money(budget.budgetOre)} exkl. moms</span><span>{budget.remainingKnown ? 'Bedömd kunddebitering' : 'Granskad kunddebitering'} {money(budget.forecastOre)} exkl. moms</span>{!budget.remainingKnown && <span>Återstående arbete ej bedömt</span>}<small>Avser kunddebitering, inte intern kostnadsbudget. Okopplade och ogranskade kostnader ingår inte i beloppet.</small>{budget.needsReview && !budget.covered && <strong>Avstämning krävs</strong>}<button type="button" className="gizmo-text-button" disabled={!editable} onClick={() => open('budget')}>Dokumentera avstämning</button></div>}
          <div className="gbf-toolbar"><h4>Kostnader</h4><div><button type="button" className="gizmo-button" disabled={!editable} onClick={() => {
            if (agreement.group === 'separate') {
              const used = flow.costs.find(c => c.supplier?.key === agreement.supplierKey)
              setPane({ kind: 'cost', id: used?.id || crypto.randomUUID(), supplierKey: used ? undefined : agreement.supplierKey })
            } else open('cost')
          }}><Plus size={16} />{agreement.group === 'separate' ? 'Öppna fakturakostnad' : 'Lägg till kostnad'}</button>{agreement.mode === 'fixed' && <button type="button" className="gizmo-text-button" disabled={!editable || flow.economyClosed} onClick={() => open('fixed')}>Gör avtalad del fakturerbar</button>}</div></div>
          {resume && !pane && <button type="button" className="gizmo-text-button" disabled={!editable} onClick={() => open('cost', resume)}>Återuppta kostnadsutkast</button>}
          <div className="gbf-table"><table><thead><tr><th>Kostnad / källa</th><th>Datum</th><th>Internt exkl. moms</th><th>Kund exkl. moms</th><th>Granskning</th><th /></tr></thead><tbody>{costs.map(c => {
            let customer: number | null = null
            try { if (agreement.mode !== 'fixed') customer = billingCostCharge(c, agreement) } catch { /* Missing contractual rate stays unknown. */ }
            const stale = c.supplier && !billingSameSource(data.suppliers.find(s => s.key === c.supplier!.key), c.supplier)
            return <tr key={c.id}><td>{c.description}<small>{c.supplier?.title || (c.kind === 'hours' ? `${c.hoursUnits! / 10000} timmar` : 'Manuell kostnad')}</small></td><td>{c.date}</td><td>{c.internalNetOre === null ? 'Okänd' : money(c.internalNetOre)}</td><td>{c.waived ? 'Ej kunddebitering' : agreement.mode === 'fixed' ? 'Ingår i fast pris' : customer === null ? 'Prisgrund saknas' : money(customer)}</td><td>{stale ? 'Källan ändrad' : c.waived ? 'Undantagen' : c.reviewed ? 'Granskad' : 'Ej granskad'}</td><td><div className="gbf-row-actions"><button type="button" className="gizmo-text-button" title="Öppna kostnad" aria-label={`Öppna ${c.description}`} disabled={!editable} onClick={() => open('cost', c.id)}><Pencil size={16} /></button><button type="button" className="gizmo-text-button" title="Koppla eller uppdatera leverantörsfaktura" aria-label={`Koppla faktura till ${c.description}`} disabled={!editable || c.kind !== 'purchase'} onClick={() => open('match', c.id)}><Link2 size={16} /></button></div></td></tr>
          })}</tbody></table></div>
          {!costs.length && <p className="gbf-empty">Inga registrerade kostnader på denna överenskommelse.</p>}
        </>}
        </details>
      </>}
      {tab === 'bases' && <>
        <div className="gbf-toolbar"><h4>Fakturaunderlag</h4><div><button type="button" className="gizmo-text-button" disabled={!editable || !flow.agreements.some(a => a.mode === 'fixed') || flow.economyClosed} onClick={() => open('opening')}>Registrera tidigare fastprisfaktura</button><button type="button" className="gizmo-button" disabled={!editable || flow.economyClosed || !flow.bases.some(b => b.lines.some(l => billingBasisRemaining(flow, b.id, l.id)))} onClick={() => open('invoice')}>Registrera Fortnox-faktura</button></div></div>
        <div className="gbf-filters">
          <input type="search" aria-label="Sök fakturaunderlag" placeholder="Sök underlag, inköp eller kundfaktura" value={basisSearch} onChange={e => setBasisSearch(e.target.value)} />
          <select aria-label="Filtrera fakturaunderlag" value={basisFilter} onChange={e => setBasisFilter(e.target.value)}>
            <option value="all">Alla aktiva</option>
            <option value="pending">Väntar på Fortnox-registrering ({pendingBases.length})</option>
            {basisId && <option value="selected">{typeof basisId === 'string' ? 'Valt underlag' : 'Inköpets underlag'}</option>}
          </select>
        </div>
        <BillingBasisRegister data={data} checks={draftChecks} selection={basisId} filter={basisFilter} search={basisSearch}
          onOpenSupplier={canNavigate ? onOpenSupplier : undefined} actions={b => {
          const action = draftActionLabel(data, b, draftChecks[b.id])
          return <div className="gbf-row-actions"><button type="button" className="gizmo-text-button" title="Hämta PDF" aria-label={`PDF ${b.title}`} disabled={busy || !!pending || costDirty || b.historical || b.status === 'cancelled' || !data.canManage && b.status !== 'exported'} onClick={() => {
              if (data.canManage && billingBasisSuppliers(flow, b).size) { setError(''); setPdfBasisId(b.id) }
              else void print(b)
            }}><FileDown size={17} /></button>
            {action &&
              <button type="button" className="gizmo-text-button gbf-adjust-price" disabled={!editable}
                onClick={() => action === 'Stäm av igen' ? void load().catch(e => setError(e.message)) : void draftAction(b.id, { operation: 'preview' })}>
                {action}
              </button>}
            {!flow.fortnoxDrafts?.some(d => d.basisId === b.id) && b.lines.some(l => billingBasisRemaining(flow, b.id, l.id)) &&
              <button type="button" className="gizmo-text-button" disabled={!editable} title="Frigör rest"
                aria-label={`Frigör rest: ${b.title}`} onClick={() => open('release', b.id)}><Undo2 size={16} /></button>}
            <button type="button" className="gizmo-text-button" title="Makulera ofakturerat underlag" aria-label={`Makulera ${b.title}`} disabled={!editable || b.status === 'cancelled' || flow.fortnoxDrafts?.some(d => d.basisId === b.id) || flow.invoices.some(i => i.lines.some(l => l.basisId === b.id))} onClick={() => open('cancel', b.id)}><X size={16} /></button></div>
        }} />
        {!!flow.invoices.length && <details className="gbf-other"><summary>Registrerade kundfakturor ({flow.invoices.length})</summary>
          <div className="gbf-table"><table><thead><tr><th>Fakturanummer</th><th>Datum</th><th>Gizmo-poster exkl. moms</th><th>Övrigt på fakturan exkl. moms</th></tr></thead><tbody>{flow.invoices.map(i => <tr key={i.id}><td>{i.kind === 'credit' ? 'Kredit ' : ''}{i.number}</td><td>{i.date}</td><td>{money(i.lines.reduce((s, l) => s + l.netOre, 0))}</td><td>{money(i.externalNetOre)}</td></tr>)}</tbody></table></div>
        </details>}
      </>}
      {tab === 'history' && <>
        <div className="gbf-filters">
          <input type="search" aria-label="Sök i historik" placeholder="Sök underlag, faktura eller händelse" value={historySearch} onChange={e => setHistorySearch(e.target.value)} />
        </div>
        <h4>Äldre och makulerade underlag</h4>
        <BillingBasisRegister data={data} checks={draftChecks} filter="history" search={historySearch}
          onOpenSupplier={canNavigate ? onOpenSupplier : undefined} />
        <h4>Händelser</h4>
        <div className="gbf-table gbf-register"><table><thead><tr><th>Händelse</th><th>Utförd av</th><th>Tid</th></tr></thead>
          <tbody>{data.history.map(e => {
            const event = draftEvents[e.operation] || note(e.operation)
            const at = new Date(e.at).toLocaleString('sv-SE', { timeZone: 'Europe/Stockholm' })
            return [event, e.actor, at].join(' ').toLocaleLowerCase('sv-SE').includes(historySearch.trim().toLocaleLowerCase('sv-SE'))
              ? <tr key={e.id}><td>{event}</td><td>{e.actor}</td><td>{at}</td></tr> : null
          })}</tbody></table></div>
      </>}
      </div>
      <div className="gbf-close"><button type="button" className="gizmo-text-button" disabled={!editable || flow.economyClosed} onClick={() => void tryCommand({ operation: 'close_economy', confirmed: true })}><Check size={16} />Bekräfta faktureringsavstämning klar</button></div>
      {pdfBasisId && active && <BillingPdfDrawer key={pdfBasisId} caseId={caseId} basisId={pdfBasisId} busy={busy || !!pending || readRequired}
        selectionKey={originalSelectionKey(data.userId, caseId, pdfBasisId)}
        error={error} recovery={recovery} onClose={() => { if (!busy) { setPdfBasisId(''); setDraftPreview(null); setError('') } }}
        draft={draftPreview} onDraft={(description, originals, confirmRecipient, projectNumber) => void draftAction(pdfBasisId, {
          confirmRecipient, projectNumber,
          operation: draftPreview?.resume ? 'resume' : draftPreview?.retry ? 'retry' : 'create', selection: draftPreview?.selection, confirmed: true, description, originals,
        })}
        onDownload={keys => { const basis = flow.bases.find(b => b.id === pdfBasisId); if (basis) void print(basis, keys) }} />}
      {pane?.kind === 'cost' && <CostDrawer key={pane.id} caseId={caseId} id={pane.id} data={data} agreementId={selected} supplierKey={pane.supplierKey} perform={perform} recovery={recovery} readRequired={readRequired} onReload={load} onDirty={setCostDirty} onClose={() => { setPane(null); setCostDirty(false); void load().catch(e => setError(e.message)) }} />}
      {pane && pane.kind !== 'cost' && <BillingCommandDrawer caseId={caseId} onReserve={reserve} key={`${pane.kind}:${pane.id}`} pane={pane} data={data} agreement={agreement} selection={checked} list={list} busy={busy || !!pending || readRequired} error={error} recovery={recovery} onSubmit={tryCommand} onClose={() => { if (!running.current) setPane(null) }} />}
    </>}
    {(data?.legacyCount || unavailable) && <details className="gbf-legacy" onToggle={e => setLegacyOpen(e.currentTarget.open)}><summary>{unavailable ? 'Befintliga fakturaunderlag' : 'Tidigare manuella fakturaunderlag'}</summary>{legacyOpen && <ProjectInvoiceBasis caseId={caseId} active={active} onDirty={setLegacyDirty} readOnly={!!data?.revision} />}</details>}
  </section>
}

type CostForm = { id: string; agreementId: string; description: string; date: string; kind: 'purchase' | 'hours'; internal: string; hours: string; evidence: string; missingEvidenceReason: string; supplierKey: string; contextHash: string }
function CostDrawer({ caseId, id, data, agreementId, supplierKey, perform, readRequired, recovery, onReload, onDirty, onClose }: { caseId: string; id: string; data: BillingWorkspace; agreementId: string; supplierKey?: string; perform: (command: Command, attempt?: BillingPayload) => Promise<BillingWorkspace>; readRequired: boolean; recovery: ReactNode; onReload: () => Promise<BillingWorkspace>; onDirty: (v: boolean) => void; onClose: () => void }) {
  const saved = data.flow.costs.find(c => c.id === id)
  const key = `billing-cost:${data.userId}:${caseId}:${id}`, [form, setForm] = useState<CostForm | null>(null), [finishing, setFinishing] = useState(false), [error, setError] = useState(''), [closeQuestion, setCloseQuestion] = useState(false), [reason, setReason] = useState('')
  const [waiveConfirm, setWaiveConfirm] = useState(false)
  const a = data.flow.agreements.find(a => a.id === (form?.agreementId || saved?.agreementId || agreementId))
  function command(f: CostForm) {
    const hours = f.hours.trim().replace(',', '.')
    if (f.kind === 'hours' && !/^\d{1,6}(?:\.\d{1,4})?$/.test(hours)) throw new Error('Ange antal timmar, högst fyra decimaler.')
    return { operation: 'save_cost', id: f.id, agreementId: f.agreementId, description: f.description, date: f.date, kind: f.kind, internalNetOre: billingParseAmount(f.internal),
      hoursUnits: f.kind === 'hours' ? Math.round(Number(hours) * 10000) : null, evidence: f.evidence, missingEvidenceReason: f.missingEvidenceReason, ...(f.supplierKey ? { supplierKey: f.supplierKey } : {}) }
  }
  const autosave = useQuestionAutosave<CostForm>({ valid: f => { try { const c = command(f); return !!f.description.trim() && !!f.agreementId && /^20\d{2}-\d{2}-\d{2}$/.test(f.date) && (f.kind === 'hours' ? Number(c.hoursUnits) > 0 : c.internalNetOre !== null || !!f.supplierKey) } catch { return false } },
    save: async attempt => { const f = attempt.value; await perform(command(f), { command: command(f), requestId: attempt.requestId, revision: attempt.revision, contextHash: f.contextHash }) }, onSaved: () => undefined,
    staleMessage: 'Kostnadsutkastet är äldre än den sparade versionen. Hämta aktuella uppgifter.' })
  const queue = useRef(autosave); queue.current = autosave
  useEffect(() => {
    const source = !saved && supplierKey ? data.suppliers.find(s => s.key === supplierKey) : undefined
    const seed: CostForm = { id, agreementId: saved?.agreementId || agreementId, description: saved?.description || '', date: saved?.date || today(), kind: saved?.kind || 'purchase', internal: saved?.internalNetOre == null ? '' : amountText(saved.internalNetOre), hours: saved?.hoursUnits == null ? '' : String(saved.hoursUnits / 10000), evidence: saved?.evidence || '', missingEvidenceReason: saved?.missingEvidenceReason || '', supplierKey: saved?.supplier?.key || '', contextHash: data.contextHash }
    const value = queue.current.seed(key, seed, data.revision)
    const next = source && value && !value.description && !value.supplierKey ? { ...value, description: source.customerBilling?.mode === 'separate' ? source.customerBilling.description : source.title, date: source.date, internal: amountText(source.netOre), supplierKey: source.key } : value
    setForm(next)
    if (source && next) queue.current.change(next)
    try { localStorage.setItem(`billing-cost:${data.userId}:${caseId}:selected`, id) } catch { /* Local fallback is optional. */ }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])
  useEffect(() => { queue.current.acknowledge(data.revision) }, [data.revision])
  useEffect(() => { onDirty(autosave.busy || autosave.dirty) }, [autosave.busy, autosave.dirty, onDirty])
  useProjectSaveProtection({ label: 'Betalning och fakturering · Kostnad', pending: autosave.dirty || autosave.busy, lossRisk: !autosave.local, view: 'payments', detail: autosave.error || 'Kostnadsutkastet finns på den här enheten.', flush: autosave.flush })
  function edit(next: CostForm) { setForm(next); autosave.change(next) }
  async function leave() {
    if (finishing || autosave.busy) return
    if (await autosave.flush()) { clearResume(); onClose() } else setCloseQuestion(true)
  }
  function clearResume() { try { localStorage.removeItem(`billing-cost:${data.userId}:${caseId}:selected`) } catch { /* Optional local recovery. */ } }
  async function finish() {
    if (!form || !a || !(await autosave.flush())) return
    setFinishing(true); setError('')
    try {
      let fresh = data
      if (!fresh.flow.costs.find(c => c.id === id)?.reviewed) fresh = await perform({ operation: 'review_cost', id, confirmed: true })
      if (a.mode !== 'fixed' && !fresh.flow.costs.find(c => c.id === id)?.waived) {
        const current = fresh.flow.costs.find(c => c.id === id)!, rows = fresh.flow.entries.filter(e => e.costId === id && !e.superseded)
        if (!rows.length || rows.reduce((s, e) => s + e.netOre - (e.adjustedOre ?? 0), 0) !== billingCostCharge(current, a)) await perform({ operation: 'create_entry', id: crypto.randomUUID(), costId: id, agreementId: a.id, date: today(), reason: reason || 'Avstämning mot dokumenterad faktisk kostnad' })
      }
      try { localStorage.removeItem(`billing-cost:${data.userId}:${caseId}:selected`) } catch { /* No server effect. */ }
      onClose()
    } catch (e) { setError((e as Error).message) } finally { setFinishing(false) }
  }
  const customer = saved && a && a.mode !== 'fixed' ? (() => { try { return billingCostCharge(saved, a) } catch { return null } })() : null
  const rows = data.flow.entries.filter(e => e.costId === id && !e.superseded)
  const complete = saved?.reviewed && (a?.mode === 'fixed' || rows.length > 0 && rows.reduce((s, e) => s + e.netOre - (e.adjustedOre ?? 0), 0) === customer)
  const close = useCallback(() => { void leave() }, [finishing, autosave.busy, onClose]) // eslint-disable-line react-hooks/exhaustive-deps
  return <Drawer title={saved ? 'Kostnad' : 'Ny kostnad'} onClose={close} footer={<><span role="status">{autosave.busy ? 'Sparar…' : autosave.error || (autosave.dirty ? 'Ej sparat' : saved ? 'Sparat' : 'Nytt utkast')}</span><button type="button" className="gizmo-text-button" disabled={finishing || autosave.busy} onClick={() => void leave()}>Stäng</button><button type="button" className="gizmo-button" disabled={!form || finishing || autosave.busy || !!autosave.error || saved?.waived || complete || readRequired} onClick={() => void finish()}><Check size={16} />{complete ? a?.mode === 'fixed' ? 'Granskad' : 'Faktureringspost skapad' : a?.mode === 'fixed' ? 'Bekräfta granskning' : 'Granska och gör fakturerbart'}</button></>}>
    {(error || autosave.error) && <p role="alert" className="gbf-error">{error || autosave.error}{autosave.error && <button type="button" className="gizmo-text-button" onClick={() => void autosave.retry()}>Försök igen</button>}</p>}
    {recovery}
    {readRequired && <div className="gbf-warning">Hämta den sparade versionen efter en konflikt. Lokala ändringar i denna kostnad ersätts.<button type="button" className="gizmo-button" onClick={async () => {
      try { const fresh = await onReload(), c = fresh.flow.costs.find(c => c.id === id), next: CostForm = { id, agreementId: c?.agreementId || agreementId, description: c?.description || '', date: c?.date || today(), kind: c?.kind || 'purchase', internal: c?.internalNetOre == null ? '' : amountText(c.internalNetOre), hours: c?.hoursUnits == null ? '' : String(c.hoursUnits / 10000), evidence: c?.evidence || '', missingEvidenceReason: c?.missingEvidenceReason || '', supplierKey: c?.supplier?.key || '', contextHash: fresh.contextHash }; setForm(autosave.seed(key, next, fresh.revision, true)); setError('') } catch (e) { setError((e as Error).message) }
    }}>Ersätt med sparad kostnad</button></div>}
    {closeQuestion && <div className="gbf-warning">Utkastet är inte sparat på servern.<button type="button" className="gizmo-text-button" onClick={() => setCloseQuestion(false)}>Fortsätt redigera</button><button type="button" className="gizmo-button" onClick={onClose}>Stäng och behåll utkast</button></div>}
    {form && <fieldset disabled={finishing || saved?.reviewed || saved?.waived} className="gbf-fields">
      {a?.group === 'separate' ? <label className="gbf-wide">Överenskommelse<select value={form.agreementId} onChange={e => { const next = data.flow.agreements.find(v => v.id === e.target.value); if (next) edit({ ...form, agreementId: next.id, description: next.title }) }}>{data.flow.agreements.filter(v => v.key === a.key).map(v => <option key={v.id} value={v.id}>{v.title} / version {v.version}</option>)}</select></label> : <label className="gbf-wide">Överenskommelse<input readOnly value={a?.title || ''} /></label>}
      <label className="gbf-wide">Källa<select disabled={!!saved?.supplier} value={form.supplierKey} onChange={e => { const s = data.suppliers.find(s => s.key === e.target.value); edit({ ...form, supplierKey: e.target.value, description: s?.customerBilling?.mode === 'separate' ? s.customerBilling.description : s?.title || form.description, date: s?.date || form.date, internal: s ? amountText(s.netOre) : form.internal, kind: 'purchase' }) }}><option value="">Manuell registrering</option>{data.suppliers.filter(s => !s.legacy && !data.flow.costs.some(c => c.id !== id && c.supplier?.key === s.key) && a && billingMatchesTarget(s, a)).map(s => <option key={s.key} value={s.key}>{s.title} / {money(s.netOre)} exkl. moms{s.reviewed ? '' : ' / ej granskad'}</option>)}</select></label>
      <label>Typ<select disabled={!!form.supplierKey} value={form.kind} onChange={e => edit({ ...form, kind: e.target.value as CostForm['kind'] })}><option value="purchase">Inköp / UE / övrigt</option><option value="hours">Eget arbete</option></select></label><label>Datum<input type="date" value={form.date} onChange={e => edit({ ...form, date: e.target.value })} /></label>
      <label className="gbf-wide">Beskrivning<textarea rows={3} maxLength={1500} readOnly={a?.group === 'separate'} value={form.description} onChange={e => edit({ ...form, description: e.target.value })} /></label>
      <label>{form.kind === 'hours' ? 'Intern kostnad exkl. moms, valfri' : 'Faktisk kostnad exkl. moms'}<input inputMode="decimal" disabled={!!form.supplierKey} value={form.internal} onChange={e => edit({ ...form, internal: e.target.value })} /></label>
      {form.kind === 'hours' && <label>Antal timmar<input inputMode="decimal" value={form.hours} onChange={e => edit({ ...form, hours: e.target.value })} /></label>}
      <label className="gbf-wide">Underlag / hänvisning<textarea rows={2} maxLength={2000} value={form.evidence} onChange={e => edit({ ...form, evidence: e.target.value })} /></label>
      {!form.evidence && !data.suppliers.find(s => s.key === form.supplierKey)?.original && <label className="gbf-wide">Förklaring när originalunderlag saknas<textarea rows={2} maxLength={2000} value={form.missingEvidenceReason} onChange={e => edit({ ...form, missingEvidenceReason: e.target.value })} /></label>}
    </fieldset>}
    {saved && a && <dl className="gbf-summary"><div><dt>Prisgrund till kund</dt><dd>{a.mode === 'fixed' ? 'Ingår i fast pris' : saved.kind === 'hours' ? a.hourlyGrossOre === null ? 'Saknas' : `${money(a.hourlyGrossOre)} / tim inkl. moms` : a.markupPercent === null ? 'Saknas' : `Självkostnad + ${a.markupPercent} %`}</dd></div><div><dt>Kundbelopp exkl. moms</dt><dd>{customer === null ? a.mode === 'fixed' ? 'Fast pris' : 'Ej fastställt' : money(customer)}</dd></div></dl>}
    {(saved?.reviewed || saved?.waived) && <div className="gbf-fields"><label className="gbf-wide">Skäl till rättning<input value={reason} onChange={e => setReason(e.target.value)} /></label><button type="button" className="gizmo-text-button" disabled={!reason.trim() || finishing} onClick={async () => { try { await perform({ operation: 'unreview_cost', id, reason }); } catch (e) { setError((e as Error).message) } }}>Öppna för rättning</button></div>}
    {saved && !saved.waived && <button type="button" className="gizmo-text-button" disabled={finishing} onClick={() => setWaiveConfirm(true)}>Ingen kunddebitering för denna kostnad</button>}
    {waiveConfirm && <div className="gbf-warning"><label>Skäl att inte kunddebitera<textarea rows={2} value={reason} maxLength={2000} onChange={e => setReason(e.target.value)} /></label><button type="button" className="gizmo-text-button" disabled={finishing} onClick={() => setWaiveConfirm(false)}>Avbryt</button><button type="button" className="gizmo-button" disabled={!reason.trim() || finishing} onClick={async () => {
      setFinishing(true)
      try { if (!(await autosave.flush())) return; await perform({ operation: 'waive_cost', id, reason }); clearResume(); onClose() } catch (e) { setError((e as Error).message) } finally { setFinishing(false) }
    }}>Bekräfta ingen kunddebitering</button></div>}
  </Drawer>
}

function BillingPdfDrawer({ caseId, basisId, selectionKey, busy, error, recovery, onClose, onDownload, draft, onDraft }: {
  draft: DraftPreview | null; onDraft: (description: string, keys: string[], confirmRecipient: boolean, projectNumber: string) => void
  caseId: string; basisId: string; selectionKey: string; busy: boolean; error: string; recovery: ReactNode; onClose: () => void; onDownload: (keys?: string[]) => void
}) {
  const [options, setOptions] = useState<OriginalOption[] | null>(null)
  const [chosen, setChosen] = useState<string[]>([])
  const [needsReview, setNeedsReview] = useState(false)
  const attachmentText = chosen.length ? `med ${chosen.length} ${chosen.length === 1 ? 'bilaga' : 'bilagor'}` : 'utan bilagor'
  const [description, setDescription] = useState(draft?.description ?? '')
  const [projectNumber, setProjectNumber] = useState(draft?.projectNumber ?? '')
  const [confirmed, setConfirmed] = useState(false)
  const [confirmRecipient, setConfirmRecipient] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)])
    if (draft?.retry) return
    void fetch(`/api/action-cases/${caseId}/billing-flow/${basisId}/pdf?options=1`, { cache: 'no-store', signal })
      .then(json).then(({ options }: { options: OriginalOption[] }) => {
        if (controller.signal.aborted) return
        const selection = initialOriginals(selectionKey, options)
        setChosen(selection.selected)
        setNeedsReview(selection.needsReview)
        setConfirmed(false)
        setOptions(options)
      }).catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => controller.abort()
  }, [basisId, caseId, draft, selectionKey])
  return <Drawer title={draft ? 'Fortnox-utkast · ' + draft.companyName : 'Bilagor till fakturaunderlaget'} onClose={onClose} footer={<>
    <button type="button" className="gizmo-text-button" disabled={busy} onClick={onClose}>Avbryt</button>
    {draft ? <button type="button" className="gizmo-button" disabled={busy || (needsReview && !confirmed) || !description.trim() || (!draft.retry && !options) || (!!draft.previousRecipient && !confirmRecipient)}
      onClick={() => onDraft(description, chosen, confirmRecipient, projectNumber.trim())}>
      {busy ? 'Kontrollerar utkast…' : draft.retry && !draft.resume ? 'Koppla PDF igen' : 'Skapa utkast i Fortnox'}
    </button> : <button type="button" className="gizmo-button" disabled={busy || (!options && !failed)} onClick={() => onDownload(options ? chosen : undefined)}>
      <FileDown size={16} />{busy ? 'Förbereder PDF…' : `Hämta PDF ${attachmentText}`}
    </button>}
  </>}>
    {recovery}
    {error && <p className="gbf-error" role="alert">{error}</p>}
    {draft && <div className="gbf-fields">
      <strong className="gbf-wide">{draft.customerName} · Kundnr {draft.customerNumber}</strong>
      {draft.previousRecipient && <label className="gbf-wide gbf-check">
        <input type="checkbox" checked={confirmRecipient} disabled={busy} onChange={e => setConfirmRecipient(e.target.checked)} />
        Jag bekräftar att {draft.previousRecipient} är samma kund som {draft.customerName}. Använd {draft.customerName} i utkastet och PDF-kopian.
      </label>}
      {(!draft.retry || draft.resume) && <label className="gbf-wide">Projektnummer i Fortnox
        <input maxLength={50} readOnly={draft.projectLinked} disabled={busy} value={projectNumber}
          onChange={ev => setProjectNumber(ev.target.value)} />
      </label>}
      <label className="gbf-wide">Fakturarad<input maxLength={200} disabled={busy || draft.retry} value={description}
        onChange={ev => { setDescription(ev.target.value); setConfirmed(false) }} /></label>
      <span>Exkl. moms: {money(draft.netOre)}</span><span>Moms {draft.vatRate} %: {money(draft.vatOre)}</span>
      <strong className="gbf-wide">Inkl. moms: {money(draft.grossOre)}</strong>
      <p className="gbf-wide">{draft.resume
        ? 'Den uppladdade PDF-filen återanvänds. Utkast skapas bara om det inte redan finns. Inget bokförs eller skickas.'
        : draft.retry ? 'Samma utkast och uppladdade PDF. Ingen ny faktura.' : options && `Fakturaunderlag ${attachmentText}. Inget bokförs eller skickas.`}</p>
    </div>}
    {needsReview && <p role="alert">Alla tidigare bilagor kunde inte förväljas. Kontrollera bilagevalet.</p>}
    {draft?.retry ? null : failed ? <p className="gbf-error" role="alert">Det gick inte att läsa bilagorna. Öppna bilagevalet igen.</p>
      : !options ? <p role="status">Hämtar bilageval…</p> : options.map(o => <fieldset disabled={busy} className="gbf-original" key={o.invoiceId}>
        <legend>{o.title}</legend>
        {o.warning && <p>{o.warning}</p>}
        {!o.files.length && !o.warning && <p>Original saknas</p>}
        {o.files.map(f => <div key={f.key}>
          <label><input type="checkbox" disabled={!f.supported} checked={chosen.includes(f.key)}
            onChange={ev => { setChosen(ev.target.checked ? [...chosen, f.key] : chosen.filter(k => k !== f.key)); setConfirmed(false) }} />
            <span>{f.supported ? 'Bifoga original' : 'Filformatet kan inte bifogas'}<small>{f.name}</small></span>
          </label>
          <a href={f.href} target="_blank" rel="noopener noreferrer" aria-label={`Förhandsgranska ${f.name}`}>Förhandsgranska</a>
        </div>)}
      </fieldset>)}
    {draft && needsReview && <label className="gbf-check"><input type="checkbox" checked={confirmed} disabled={busy}
      onChange={e => setConfirmed(e.target.checked)} /> Jag har kontrollerat det ändrade bilagevalet.</label>}
  </Drawer>
}

export function BillingCommandDrawer({ caseId, onReserve, pane, data, agreement, selection, list, busy, error, recovery, onSubmit, onClose }: { caseId?: string; onReserve?: (command: Command, decision: BasisDecision) => Promise<void>; pane: Pane; data: BillingWorkspace; agreement?: BillingAgreement; selection: Record<string, string>; list: ReturnType<typeof billingWorklist>; busy: boolean; error: string; recovery: ReactNode; onSubmit: (c: Command) => Promise<BillingWorkspace | null>; onClose: () => void }) {
  const suggested = data.candidates.find(c => pane.candidateKey ? c.key === pane.candidateKey : c.supplierKey === pane.supplierKey && c.group === 'separate')
  const [form, setForm] = useState<Record<string, string>>({ date: today(), vatRate: String(suggested?.customerVatRate ?? 25), key: suggested?.key || '', evidence: suggested?.conditions || '', title: 'Fakturaunderlag', external: '0', remaining: '0', kind: 'invoice', net: agreement?.mode === 'fixed' ? amountText(Math.max(0, billingFixedRemaining(data.flow, agreement))) : '', approvedBy: '' })
  const [invoiceAmounts, setInvoiceAmounts] = useState<Record<string, string>>({}), [localError, setLocalError] = useState(''), [confirmed, setConfirmed] = useState(false), [rebill, setRebill] = useState(false)
  const [ids] = useState(() => ({ action: crypto.randomUUID(), replacement: crypto.randomUUID(), basis: crypto.randomUUID() }))
  const field = (key: string, label: string, props: { type?: string; multiline?: boolean; required?: boolean; readOnly?: boolean } = {}) => <label className={props.multiline ? 'gbf-wide' : ''}>{label}{props.multiline ? <textarea rows={3} maxLength={2000} required={props.required} value={form[key] || ''} onChange={e => setForm(s => ({ ...s, [key]: e.target.value }))} /> : <input type={props.type || 'text'} maxLength={2000} required={props.required} readOnly={props.readOnly} value={form[key] || ''} onChange={e => setForm(s => ({ ...s, [key]: e.target.value }))} />}</label>
  const [rates, setRates] = useState<Record<string, BillingRate>>({})
  const items = useMemo(() => Object.keys(rates).length ? billingWorklist(data.flow, data, rates).items : list.items, [list, data, rates])
  const adjustment = pane.kind === 'waive' ? items.find(i => i.entry.id === pane.id) : undefined
  const priceEntry = adjustment?.entry
  const selectedItems = adjustment ? [adjustment] : pane.kind === 'basis' ? items.filter(i => i.entry.id in selection) : []
  const supplierRows = selectedItems.flatMap(i => i.draft && i.supplier ? [i.supplier] : [])
  const [agreementIds] = useState(() => new Map(supplierRows.map(r => [r.candidate!.key, crypto.randomUUID()])))
  const [lineIds] = useState(() => new Map(selectedItems.map(({ entry }) => [entry.id, {
    line: crypto.randomUUID(), entry: crypto.randomUUID(), cost: crypto.randomUUID(),
  }])))
  const budgetChecks = pane.kind === 'basis' ? supplierBudgetChecks(data.flow, supplierRows, agreementIds) : []
  const previewBase = adjustment?.draft && adjustment.supplier ? {
    baseOre: adjustment.supplier.source.netOre, markupBps: Math.round(adjustment.supplier.candidate!.markupPercent! * 100),
  } : undefined
  const [priceMode, setPriceMode] = useState<BillingPriceMode>('final')
  const priceSource = adjustment?.supplier?.source
  const priceInput = { mode: priceMode, value: form.price || '', includingVat: priceMode === 'final' && form.includesVat === 'yes' }
  const price = priceEntry && billingPriceAdjustment(data.flow, priceEntry, priceInput.value, priceInput.includingVat, priceInput.mode, previewBase)
  const breakdown = price?.change?.details ?? price?.savedDetails
  const candidate = data.candidates.find(c => c.key === form.key), selectedCost = data.flow.costs.find(c => c.id === pane.id)
  const selectedAgreement = data.flow.agreements.find(a => a.id === selectedCost?.agreementId)
  const invoiceNet = (() => { try { return Object.values(invoiceAmounts).reduce((s, v) => s + (billingParseAmount(v) ?? 0), 0) + (billingParseAmount(form.external || '') ?? 0) } catch { return null } })()
  const titles = { agreement: 'Registrera överenskommelse', fixed: 'Gör avtalad del fakturerbar', basis: 'Skapa fakturaunderlag', invoice: 'Registrera Fortnox-faktura', opening: 'Registrera tidigare kundfaktura', budget: 'Budgetavstämning', match: 'Koppla leverantörsfaktura', credit: 'Kredit eller omfakturering', waive: 'Justera kundpris', legacy: 'Stäm av tidigare fakturering', cancel: 'Makulera fakturaunderlag', release: 'Frigör ofakturerad rest', reopen: 'Återöppna faktureringsavstämning', waiveCost: 'Undanta kostnad från debitering', cost: 'Kostnad' }
  function buildCommand(fields: FormData) {
    let command: Command
    const n = (key: string) => billingParseAmount(form[key] || '')
    const entries = new Map(supplierRows.map(r => [r.preview!.id, lineIds.get(r.preview!.id)!.entry]))
    const supplierReview = supplierRows.length ? {
      confirmed: fields.has('confirm'), date: today(), supplierDecision: true, rates, reason: fields.get('reason'),
      lines: supplierRows.map(r => ({
        key: r.source.key, revision: r.source.revision, charge: r.charge, availableOre: r.charge! - r.preview!.waivedOre,
        costId: r.used?.id ?? lineIds.get(r.preview!.id)!.cost, agreementId: agreementIds.get(r.candidate!.key), entryId: entries.get(r.preview!.id),
        replaces: r.replace?.id, remember: fields.has('remember:' + r.source.key),
      })),
    } : undefined
    if (pane.kind === 'agreement') command = { operation: 'register_agreement', id: pane.id, key: candidate?.key, fingerprint: candidate?.fingerprint, vatRate: Number(form.vatRate), evidence: form.evidence || '', approvedBy: form.approvedBy, approvedOn: form.date }
    else if (pane.kind === 'fixed') command = { operation: 'create_entry', id: pane.id, agreementId: agreement?.id, costId: null, description: agreement?.title, netOre: n('net'), fulfilled: form.reason, date: form.date }
    else if (pane.kind === 'basis') command = { operation: 'reserve_basis', id: pane.id, title: form.title, date: form.date, note: form.note || '', lines: Object.entries(selection).map(([entryId, value]) => ({ id: lineIds.get(entryId)!.line, entryId: entries.get(entryId) ?? entryId, netOre: billingParseAmount(value) })) }
    else if (pane.kind === 'invoice') command = { operation: 'register_invoice', id: pane.id, number: form.number, issuer: data.issuer, date: form.date, kind: form.kind, confirmed, note: form.note || '', externalNetOre: n('external'), lines: data.flow.bases.filter(b => b.status !== 'cancelled').flatMap(b => b.lines.filter(l => `${b.id}:${l.id}` in invoiceAmounts).map(l => ({ basisId: b.id, lineId: l.id, netOre: billingParseAmount(invoiceAmounts[`${b.id}:${l.id}`]) }))) }
    else if (pane.kind === 'opening') command = { operation: 'record_opening_invoice', id: pane.id, basisId: ids.basis, number: form.number, date: form.date, confirmed, note: form.note || '', externalNetOre: n('external'), lines: Object.entries(invoiceAmounts).map(([agreementId, value]) => ({ id: crypto.randomUUID(), entryId: crypto.randomUUID(), agreementId, netOre: billingParseAmount(value) })) }
    else if (pane.kind === 'budget') command = { operation: 'budget_review', agreementId: agreement?.id, date: form.date, remainingOre: n('remaining'), participants: form.participants, decision: form.reason, evidence: form.evidence }
    else if (pane.kind === 'match') command = { operation: 'match_supplier', id: pane.id, supplierKey: form.supplierKey, reason: form.reason }
    else if (pane.kind === 'credit') command = { operation: 'credit_entry', id: ids.action, replacementId: ids.replacement, entryId: pane.id, netOre: n('net'), reason: form.reason, rebill, date: form.date }
    else if (pane.kind === 'waive') command = { operation: 'waive_entry', id: entries.get(pane.id) ?? pane.id, netOre: price?.change?.waiver, price: priceInput, reason: form.reason }
    else if (pane.kind === 'legacy') command = { operation: 'confirm_legacy', note: form.reason }
    else if (pane.kind === 'cancel') command = { operation: 'cancel_basis', id: pane.id, confirmed, reason: form.reason }
    else if (pane.kind === 'release') command = { operation: 'release_basis', id: pane.id, confirmed, reason: form.reason, date: today(), releaseIds: data.flow.bases.find(b => b.id === pane.id)?.lines.filter(l => billingBasisRemaining(data.flow, pane.id, l.id)).map(() => crypto.randomUUID()) }
    else if (pane.kind === 'reopen') command = { operation: 'reopen_economy', reason: form.reason }
    else command = { operation: 'waive_cost', id: pane.id, reason: form.reason }
    if (supplierReview) command.supplierReview = supplierReview
    if (budgetChecks.length) command.budgetChecks = budgetChecks.map(({ agreement: a }) => ({
      agreementId: a.id, remainingOre: n('remaining:' + a.id), participants: form['participants:' + a.id],
      decision: form['decision:' + a.id], evidence: form['evidence:' + a.id],
    }))
    return command
  }
  const submit = async (e: React.FormEvent<HTMLFormElement>, decision?: BasisDecision) => {
    e.preventDefault(); setLocalError('')
    try {
      const command = buildCommand(new FormData(e.currentTarget))
      if (pane.kind === 'basis' && decision && onReserve) await onReserve(command, decision)
      else await onSubmit(command)
    } catch (error) { const e = error as Error; setLocalError(billingErrors[e.message] || e.message) }
  }
  const formId = useId()
  const reviewFields = <>
      {!!supplierRows.length && <SupplierConfirmation rows={supplierRows} onRate={(key, value) => setRates(s => ({ ...s, [key]: value }))} />}
      {budgetChecks.map(({ agreement: a, budget }) => <div key={a.id} className="gbf-wide gbf-fields">
        <strong className="gbf-wide">Budgetavstämning: {a.title} · {money(budget.accruedOre)} av {money(budget.budgetOre)} exkl. moms</strong>
        {field('remaining:' + a.id, 'Återstående arbete exkl. moms', { required: true })}
        {field('participants:' + a.id, 'Deltagare i avstämningen', { required: true })}
        {field('decision:' + a.id, 'Besked om omfattning, kostnader och fortsatt arbete', { multiline: true, required: true })}
        {field('evidence:' + a.id, 'Hänvisning till kundens besked', { multiline: true, required: true })}
      </div>)}
  </>
  if (pane.kind === 'basis' && caseId && onReserve) return <BillingBasisReview
    caseId={caseId} data={data} busy={busy} buildCommand={buildCommand} onSubmit={submit}
    count={selectedItems.length} onClose={onClose} error={localError || error} recovery={recovery}>
    {field('title', 'Rubrik', { required: true })}
    {field('date', 'Datum', { type: 'date', required: true })}
    {field('note', 'Notering till kundens underlag', { multiline: true })}
    {reviewFields}
  </BillingBasisReview>
  return <Drawer title={titles[pane.kind]} onClose={onClose} footer={<><button type="button" className="gizmo-text-button" disabled={busy} onClick={onClose}>Avbryt</button><button type="submit" form={formId} className="gizmo-button" disabled={busy || (pane.kind === 'waive' && !price?.change)}>{busy ? 'Sparar…' : pane.kind === 'waive' ? 'Bekräfta nytt kundpris' : pane.kind === 'invoice' ? 'Bekräfta fakturering' : 'Bekräfta'}</button></>}>
    {(localError || error) && <p className="gbf-error" role="alert">{localError || error}</p>}
    {recovery}
    <form id={formId} onSubmit={e => void submit(e)}><fieldset disabled={busy} className="gbf-fields">
      {reviewFields}
      {pane.kind === 'agreement' && <>
        <label className="gbf-wide">Överenskommelse att hämta<select required value={form.key || ''} onChange={e => { const c = data.candidates.find(c => c.key === e.target.value); setForm(s => ({ ...s, key: e.target.value, ...(c?.group === 'separate' ? { vatRate: String(c.customerVatRate), evidence: c.conditions } : {}) })) }}><option value="">Välj</option>{data.candidates.filter(c => !c.key.startsWith('base:other:')).map(c => <option key={c.key} value={c.key}>{c.title} / {c.group === 'change' ? 'ÄTA' : c.group === 'separate' ? 'Separat vidarefakturering' : 'Grundavtal'}</option>)}</select></label>
        {candidate && <div className="gbf-wide gbf-status"><span>{candidate.mode === 'fixed' ? 'Fast pris' : candidate.mode === 'budget' ? 'Löpande med planeringsbudget' : 'Löpande räkning'}</span>{candidate.fixedGrossOre !== null && <strong>{money(candidate.fixedGrossOre)} inkl. moms</strong>}<span>{candidate.reference}</span></div>}
        <label>Kundmoms<select disabled={candidate?.group === 'separate'} value={form.vatRate} onChange={e => setForm(s => ({ ...s, vatRate: e.target.value }))}>{[0, 6, 12, 25].map(r => <option key={r} value={r}>{r} %</option>)}</select></label>{candidate?.group === 'separate' && <p className="gbf-wide gbf-status">Separat vidarefakturering · självkostnad + {candidate.markupPercent} % entreprenörsarvode. Grundavtalet ändras inte.</p>}{field('date', 'Datum för godkännande', { type: 'date', required: true })}{field('approvedBy', 'Godkänt av beställare', { required: true })}{field('evidence', 'Hänvisning till beställning / avtal / mejl', { multiline: true, required: true })}
      </>}
      {['fixed', 'basis', 'invoice', 'opening', 'budget', 'credit'].includes(pane.kind) && field('date', 'Datum', { type: 'date', required: true })}
      {pane.kind === 'fixed' && <>{field('net', 'Fakturerbart belopp exkl. moms', { required: true })}{field('reason', 'Utfört arbete och uppfyllda faktureringsvillkor', { multiline: true, required: true })}{agreement?.conditions && <p className="gbf-wide gbf-status">{agreement.conditions}</p>}</>}
      {pane.kind === 'invoice' && <>
        {field('number', 'Fortnox fakturanummer', { required: true })}<label>Typ<select value={form.kind} onChange={e => { setForm(s => ({ ...s, kind: e.target.value })); setInvoiceAmounts({}) }}><option value="invoice">Kundfaktura</option><option value="credit">Kreditfaktura</option></select></label>
        <div className="gbf-wide"><strong>{data.issuer.split('\n')[0]}</strong></div>
        <div className="gbf-wide gbf-table"><table><thead><tr><th>Välj</th><th>Underlag / post</th><th>Fakturerat nu exkl. moms</th></tr></thead><tbody>{data.flow.bases.filter(b => b.status !== 'cancelled' && b.issuer === data.issuer).flatMap(b => b.lines.map(l => ({ b, l, remaining: billingBasisRemaining(data.flow, b.id, l.id) }))).filter(({ remaining }) => form.kind === 'credit' ? remaining < 0 : remaining > 0).map(({ b, l, remaining }) => {
          const key = `${b.id}:${l.id}`
          return <tr key={key}><td><input type="checkbox" aria-label={`Fakturera ${l.description}`} checked={key in invoiceAmounts} onChange={e => setInvoiceAmounts(s => { const next = { ...s }; if (e.target.checked) next[key] = amountText(remaining); else delete next[key]; return next })} /></td><td>{l.description}<small>{b.title} / {b.id.slice(0, 8)}</small></td><td>{key in invoiceAmounts ? <input className="gbf-amount" aria-label={`Fakturerat belopp ${l.description}`} inputMode="decimal" value={invoiceAmounts[key]} onChange={e => setInvoiceAmounts(s => ({ ...s, [key]: e.target.value }))} /> : money(remaining)}</td></tr>
        })}</tbody></table></div>
        {field('external', 'Övrigt på samma faktura, exkl. moms')}{field('note', 'Förklaring för övrigt belopp', { multiline: true })}<output className="gbf-wide gbf-status">Totalt registrerat på fakturan exkl. moms: {invoiceNet === null ? 'Kontrollera beloppen' : money(invoiceNet)}</output><label className="gbf-wide gbf-check"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} required />Jag har kontrollerat den verkliga fakturan och de valda beloppen.</label>
      </>}
      {pane.kind === 'opening' && <>
        {field('number', 'Tidigare Fortnox fakturanummer', { required: true })}
        <div className="gbf-wide gbf-table"><table><thead><tr><th>Välj</th><th>Överenskommelse</th><th>Tidigare fakturerat exkl. moms</th></tr></thead><tbody>{data.flow.agreements.filter(a => a.mode === 'fixed' && data.flow.agreements.filter(v => v.key === a.key).at(-1)?.id === a.id).map(a => <tr key={a.id}><td><input type="checkbox" aria-label={`Tidigare fakturerat ${a.title}`} checked={a.id in invoiceAmounts} onChange={e => setInvoiceAmounts(s => { const next = { ...s }; if (e.target.checked) next[a.id] = ''; else delete next[a.id]; return next })} /></td><td>{a.title}</td><td>{a.id in invoiceAmounts && <input required className="gbf-amount" inputMode="decimal" aria-label={`Tidigare belopp ${a.title}`} value={invoiceAmounts[a.id]} onChange={e => setInvoiceAmounts(s => ({ ...s, [a.id]: e.target.value }))} />}</td></tr>)}</tbody></table></div>
        {field('external', 'Övrigt på den tidigare fakturan exkl. moms')}{field('note', 'Hänvisning till tidigare faktura och avstämning', { multiline: true, required: true })}
        <label className="gbf-wide gbf-check"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} required />Beloppen är redan fakturerade och ska räknas av, inte debiteras igen.</label>
      </>}
      {pane.kind === 'budget' && <>{field('remaining', 'Bedömd återstående kunddebitering exkl. moms', { required: true })}{field('participants', 'Deltagare i avstämningen', { required: true })}{field('reason', 'Besked om omfattning, kostnader och fortsatt arbete', { multiline: true, required: true })}{field('evidence', 'Hänvisning till kundens besked', { multiline: true, required: true })}</>}
      {pane.kind === 'match' && <><div className="gbf-wide gbf-status">{selectedCost?.description}</div><label className="gbf-wide">Leverantörsfaktura / fördelad del<select required value={form.supplierKey || ''} onChange={e => setForm(s => ({ ...s, supplierKey: e.target.value }))}><option value="">Välj</option>{data.suppliers.filter(s => !s.legacy && selectedAgreement && billingMatchesTarget(s, selectedAgreement) && !data.flow.costs.some(c => c.id !== pane.id && c.supplier?.key === s.key)).map(s => <option key={s.key} value={s.key}>{s.title} / {money(s.netOre)} exkl. moms</option>)}</select></label>{field('reason', 'Bekräftelse att detta avser samma kostnad', { multiline: true, required: true })}</>}
      {price && priceEntry && <>
        <strong className="gbf-wide">{priceSource ? billingSupplierLabel(priceSource) : priceEntry.description}</strong>
        <div className="gbf-wide gbf-price-mode" role="group" aria-label="Prisjustering">
          {([['final', 'Slutpris'], ['amount', 'Rabatt i kr'], ['percent', 'Rabatt i %']] as const).map(([mode, label]) =>
            <button type="button" key={mode} aria-pressed={priceMode === mode} onClick={() => {
              if (priceMode !== mode) { setPriceMode(mode); setForm({ ...form, price: '' }) }
            }}>{label}</button>)}
        </div>
        {priceMode === 'final' && <label>Pris anges<select value={form.includesVat || 'no'} onChange={ev => setForm({ ...form, includesVat: ev.target.value, price: '' })}>
          <option value="no">Exklusive moms</option><option value="yes">Inklusive moms ({priceEntry.vatRate} %)</option>
        </select></label>}
        <label className={priceMode !== 'final' ? 'gbf-wide' : ''}>
          {priceMode === 'final' ? 'Nytt slutpris (kr)' : priceMode === 'amount' ? 'Total rabatt (kr exkl. moms)' : 'Total rabatt (%)'}
          <input inputMode="decimal" maxLength={40} required value={form.price || ''} onChange={ev => setForm({ ...form, price: ev.target.value })} />
        </label>
        <div className="gbf-wide gbf-table gbf-prices" aria-live="polite">
          <table><thead><tr><th>Prisberäkning</th><th>Exkl. moms</th><th>Inkl. moms</th></tr></thead><tbody>
            <tr><td>{price.base.markupBps ? 'Kundpris med arvode före rabatt' : 'Kundpris före rabatt'}</td><td>{money(price.original.netOre)}</td><td>{money(price.original.grossOre)}</td></tr>
            {price.change && price.current.netOre !== price.original.netOre && <tr><td>Sparat kundpris efter rabatt</td><td>{money(price.current.netOre)}</td><td>{money(price.current.grossOre)}</td></tr>}
            {price.base.markupBps !== null && <tr><td>Inköpspris från leverantören</td><td>{money(price.base.baseOre)}</td><td /></tr>}
            {breakdown && <>
              {!!breakdown.discountOre && <tr><td>{priceEntry.netOre < 0 ? 'Minskad kreditering' : price.change ? 'Ny total rabatt' : 'Sparad rabatt'}</td><td>{money(-breakdown.discountOre)}</td><td /></tr>}
              {breakdown.markupBps !== null && <tr><td>Entreprenörsarvode {amountText(breakdown.markupBps)} %</td><td>{money(breakdown.feeOre)}</td><td /></tr>}
              {!!breakdown.roundingOre && <tr><td>Öresutjämning</td><td>{money(breakdown.roundingOre)}</td><td /></tr>}
            </>}
            {!price.change && (price.base.markupBps !== null || price.current.netOre !== price.original.netOre) && <tr><th>Kundpris som gäller nu</th><th>{money(price.current.netOre)}</th><th>{money(price.current.grossOre)}</th></tr>}
            {price.change && <>
              <tr><th>Nytt slutpris</th><th>{money(price.change.next.netOre)}</th><th>{money(price.change.next.grossOre)}</th></tr>
              <tr><td>{priceEntry.netOre > 0 ? 'Prissänkning nu' : 'Ändring nu'}</td><td>{money(Math.abs(price.change.waiver))}</td><td>{money(Math.abs(price.change.grossDifference))}</td></tr>
            </>}
          </tbody></table>
        </div>
        {!!price.committed && <p className="gbf-wide">Redan reserverat eller fakturerat: {money(price.committed)} exkl. moms.</p>}
        {price.unchanged && <p className="gbf-wide gbf-status" role="status">Priset är redan det angivna.</p>}
        {price.error && <p className="gbf-error gbf-wide" role="alert">{price.error}</p>}
        {field('reason', 'Skäl / överenskommelse (frivilligt)', { multiline: true })}
      </>}
      {pane.kind === 'credit' && <>{field('net', 'Kreditbelopp exkl. moms, positivt belopp', { required: true })}{field('reason', 'Skäl / överenskommelse', { multiline: true, required: true })}{pane.kind === 'credit' && <label className="gbf-wide gbf-check"><input type="checkbox" checked={rebill} onChange={e => setRebill(e.target.checked)} />Fakturan ska ersättas, inte prisminskas. Ny debitering öppnas först när krediten registrerats.</label>}</>}
      {['legacy', 'cancel', 'release', 'reopen', 'waiveCost'].includes(pane.kind) && field('reason', pane.kind === 'legacy' ? 'Avstämning av tidigare underlag och redan utfärdade fakturor' : 'Skäl', { multiline: true, required: true })}
      {pane.kind === 'cancel' && <label className="gbf-wide gbf-check"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} required />Underlaget har inte använts för en verklig faktura.</label>}
      {pane.kind === 'release' && <label className="gbf-wide gbf-check"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} required />Endast den ofakturerade resten frigörs. Gamla PDF:er och registrerade fakturabelopp behålls.</label>}
    </fieldset></form>
  </Drawer>
}
