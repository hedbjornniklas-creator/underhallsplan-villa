'use client'
import { useProjectSaveProtection } from './ProjectSaveProtection'
import { Fragment, useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Check, Download, ExternalLink, FileText, PanelRightClose, PanelRightOpen, Plus, RefreshCw, Search, Trash2, Unlink, Upload, X } from 'lucide-react'
import { createPortal } from 'react-dom'
import type { ProjectInvoiceWorkspace, SupplierInvoice } from '@/lib/supplier-invoices/contracts'
import { formatInvoiceAmount as money, parseInvoiceAmount, parseSignedInvoiceAmount, invoiceSignedAmount } from '@/lib/supplier-invoices/domain'
import { FORTNOX_SUPPLIER_INVOICE_INBOX_ENDPOINT, type FortnoxSupplierInvoiceInboxEntry, type FortnoxSupplierInvoiceInboxWorkspace } from '@/lib/supplier-invoices/fortnoxImportContracts'
import FortnoxSupplierInvoiceOriginals from './FortnoxSupplierInvoiceOriginals'
import { projectInvoiceForm as formOf, signedProjectForm, parseProjectInvoice, projectInvoiceWholeAmount, projectInvoiceRecoveryLabel, type ProjectInvoiceForm as Form, type ProjectInvoiceRow as Row } from '@/lib/supplier-invoices/projectDistribution'
import { invoiceContribution } from '@/lib/supplier-invoices/economy'
import { supplierBillingLabels, type SupplierBillingProgress } from '@/lib/supplier-invoices/billingProgress'
import { useQuestionAutosave } from './useQuestionAutosave'
import { supplierCustomerBillingIssues, type SupplierCustomerBilling } from '@/lib/supplier-invoices/customerBilling'
import { SupplierRowBillingSelect, SupplierRowBillingDetails } from './SupplierAllocationBilling'
import SupplierInvoicePdfPreview from './SupplierInvoicePdfPreview'
import { InvoiceReviewFields, InvoiceReviewHeader } from './InvoiceReviewFrame'
import { DEFAULT_INVOICE_LIST_VIEW, invoiceWorkLabels, projectInvoiceWorkStatus, invoiceTargetKind, projectInvoiceDistribution, projectInvoiceGivenNumber, projectInvoiceHasOriginal, projectInvoiceTargetLabel, readInvoiceListView, sortProjectInvoices, type InvoiceListView, type InvoiceSortField } from '@/lib/supplier-invoices/listView'
import './supplier-invoice-register.css'
import './project-supplier-invoices.css'

const field = 'psi-field'
const amountText = (ore: number) => String(ore / 100).replace('.', ',')
const categories = { material: 'Material', subcontractor: 'Underentreprenör', waste: 'Avfall', transport: 'Transport', other: 'Övrigt' }
async function json(response: Response) {
  let result
  try { result = await response.json() } catch { throw new Error('Svaret kunde inte läsas. Dina uppgifter finns kvar. Försök igen.') }
  if (!response.ok) throw new Error(result.error || 'Åtgärden kunde inte bekräftas. Försök igen.')
  return result
}
const fileValid = (file: File) => file.size > 0 && file.size <= 4 * 1024 * 1024 && /\.(pdf|jpe?g|png|webp)$/i.test(file.name)
function fortnoxTotal({ amountOre, currency }: FortnoxSupplierInvoiceInboxEntry) {
  if (amountOre === null || !/^[A-Z]{3}$/.test(currency)) return '–'
  return new Intl.NumberFormat('sv-SE', { style: 'currency', currency, maximumFractionDigits: 2 }).format(amountOre / 100)
}

function SupplierBillingStatus({ value }: { value?: SupplierBillingProgress }) {
  return <span className={`psi-billing-status psi-billing-status-${value?.status || 'unknown'}`} title={value ? `${supplierBillingLabels[value.status]}. Kundbelopp exkl. moms: kvar ${value.availableOre === null ? 'ej fastställt' : money(value.availableOre)}, i underlag ${money(value.reservedOre)}, fakturerat netto ${money(value.invoicedOre)}.` : 'Kundfaktureringsstatus kunde inte hämtas.'}>{value ? value.hasCredits && value.status === 'invoiced' ? 'Fakturerad / krediterad' : supplierBillingLabels[value.status] : 'Status saknas'}</span>
}

export default function ProjectSupplierInvoices({ caseId, active, onDirty, onBasis, openInvoiceId, onOpened, basisBlocked = false, items = [] }: { caseId: string; active: boolean; onDirty: (dirty: boolean) => void; onBasis: (id: string, basisId?: string) => void; openInvoiceId?: string; onOpened?: () => void; basisBlocked?: boolean; items?: { id: string; estimatedCost: number | null }[] }) {
  const [data, setData] = useState<ProjectInvoiceWorkspace | null>(null), [error, setError] = useState(''), [loading, setLoading] = useState(false)
  const [fortnox, setFortnox] = useState<FortnoxSupplierInvoiceInboxWorkspace | null>(null)
  const [fortnoxReadError, setFortnoxReadError] = useState(false)
  const [detachError, setDetachError] = useState(''), [detachNotice, setDetachNotice] = useState('')
  const [detaching, setDetaching] = useState(false)
  const detachRequest = useRef(false)
  const [search, setSearch] = useState(''), [filter, setFilter] = useState('all'), [page, setPage] = useState(0)
  const [billingFilter, setBillingFilter] = useState('all')
  const [listView, setListView] = useState<InvoiceListView>(DEFAULT_INVOICE_LIST_VIEW)
  const listKey = data ? `gizmo:project-invoice-list:${data.userId}:${caseId}:v1` : null
  useEffect(() => {
    if (!listKey) return
    try { setListView(readInvoiceListView(JSON.parse(localStorage.getItem(listKey) || 'null'))) } catch { setListView(DEFAULT_INVOICE_LIST_VIEW) }
    setPage(0)
  }, [listKey])
  function changeView(next: InvoiceListView) {
    setListView(next); setPage(0)
    if (listKey) try { localStorage.setItem(listKey, JSON.stringify(next)) } catch { /* Sorting remains usable without local preferences. */ }
  }
  function sortBy(field: InvoiceSortField) { changeView({ ...listView, field, direction: listView.field === field ? listView.direction === 'asc' ? 'desc' : 'asc' : ['given', 'date', 'amount'].includes(field) ? 'desc' : 'asc' }) }
  function sortHeading(key: InvoiceSortField, label: string) {
    const sorted = listView.field === key
    const Icon = sorted ? listView.direction === 'asc' ? ArrowUp : ArrowDown : ArrowUpDown
    const short = key === 'supplier' ? 'Lev.' : key === 'amount' ? 'Exkl. moms' : null
    return <th data-field={key} scope="col" aria-sort={sorted ? listView.direction === 'asc' ? 'ascending' : 'descending' : 'none'}>
      <button type="button" className="psi-sort" onClick={() => sortBy(key)} aria-label={label} title={`Sortera efter ${label.toLocaleLowerCase('sv')}`}>
        <span>{label}</span>{short && <span className="psi-short">{short}</span>}<Icon size={13} aria-hidden="true" />
      </button>
    </th>
  }
  const [recovery, setRecovery] = useState<string | null>(null)
  const [originalInvoice, setOriginalInvoice] = useState<SupplierInvoice | null>(null)
  const [editor, setEditor] = useState<{ id: string; invoice: SupplierInvoice | null; file: File | null } | null>(null), [queued, setQueued] = useState<File[]>([])
  useEffect(() => {
    if (!active || !data || editor || recovery || loading || openInvoiceId) return
    const url = new URL(window.location.href)
    const id = url.searchParams.get('supplierInvoice')
    if (!id || url.searchParams.get('view') !== 'payments') return
    // Resolve only within the authorized project's current invoice list.
    const invoice = data.invoices.find(item => item.id === id)
    url.searchParams.delete('supplierInvoice')
    window.history.replaceState(window.history.state, '', url.pathname + url.search)
    if (invoice) setEditor({ id: invoice.id, invoice, file: null })
  }, [active, data, editor, recovery, loading, openInvoiceId])
  const requested = useRef({ openInvoiceId, onOpened })
  useEffect(() => { requested.current = { openInvoiceId, onOpened } }, [openInvoiceId, onOpened])
  const token = useRef(0), input = useRef<HTMLInputElement>(null), dirty = useRef(false)
  useEffect(() => { if (!editor) { dirty.current = false; onDirty(false) } }, [editor, onDirty])
  const load = useCallback(async () => {
    const current = ++token.current; setLoading(true); setError('')
    try {
      const result = await json(await fetch(`/api/action-cases/${caseId}/supplier-invoices`, { cache: 'no-store', signal: AbortSignal.timeout(30_000) }))
      if (current !== token.current) return
      setData(result)
      if (requested.current.openInvoiceId) {
        const invoice = result.invoices.find((i: SupplierInvoice) => i.id === requested.current.openInvoiceId)
        if (invoice) setEditor({ id: invoice.id, invoice, file: null })
        else setError('Fakturan finns inte längre i projektet.')
        requested.current.onOpened?.()
      }
      try { setRecovery(localStorage.getItem(`supplier-invoice:${result.userId}:${caseId}:pending`)) } catch { /* Local draft support is optional. */ }
    }
    catch (e) { if (current === token.current) setError((e as Error).message) } finally { if (current === token.current) setLoading(false) }
  }, [caseId])
  const fortnoxToken = useRef(0)
  const loadFortnox = useCallback(async () => {
    const current = ++fortnoxToken.current
    try {
      const workspace: FortnoxSupplierInvoiceInboxWorkspace = await json(await fetch(`${FORTNOX_SUPPLIER_INVOICE_INBOX_ENDPOINT}?caseId=${encodeURIComponent(caseId)}`, { cache: 'no-store', signal: AbortSignal.timeout(30_000) }))
      if (current !== fortnoxToken.current) return
      setFortnox(workspace)
      setFortnoxReadError(false)
    } catch {
      if (current === fortnoxToken.current) setFortnoxReadError(true)
    }
  }, [caseId])
  const refresh = useCallback(() => {
    void load()
    void loadFortnox()
  }, [load, loadFortnox])
  const invalidateLoads = useCallback(() => { token.current++; fortnoxToken.current++ }, [])
  useEffect(() => {
    if (active && !dirty.current) refresh()
    return invalidateLoads
  }, [active, refresh, invalidateLoads])
  function begin(files: File[] = []) {
    if (editor || !data || detachRequest.current) return
    if (recovery) { setError('Det finns ett osparat fakturautkast. Öppna utkastet innan du registrerar en ny faktura.'); return }
    if (files.some(f => !fileValid(f))) { setError('Välj PDF, JPG, PNG eller WebP, högst 4 MB per fil. Inga filer har lagts till.'); return }
    setQueued(files.slice(1)); setEditor({ id: crypto.randomUUID(), invoice: null, file: files[0] ?? null })
  }
  const live = data?.invoices.filter(i => i.approvalStatus !== 'void') ?? []
  const targets = data?.targets.map(t => ({ ...t, kind: invoiceTargetKind(t) })) || []
  const projectRows = (invoice: SupplierInvoice) => invoice.allocations.filter(a => a.caseId === caseId)
  const cost = (invoice: SupplierInvoice) => invoiceSignedAmount(invoice, projectRows(invoice).reduce((sum, a) => sum + a.amountOre, 0))
  const total = live.reduce((sum, i) => sum + cost(i), 0)
  const common = live.reduce((sum, i) => sum + invoiceSignedAmount(i, projectRows(i).filter(a => !a.itemId && !a.changeId).reduce((s, a) => s + a.amountOre, 0)), 0)
  const pendingDistribution = live.filter(i => ['unassigned', 'partial'].includes(projectInvoiceDistribution(i, caseId).status)).length
  const stages = new Map(data?.invoices.map(i => [i.id, projectInvoiceWorkStatus(i, caseId, data.billingProgress?.[i.id])]))
  const pendingBilling = live.filter(i => stages.get(i.id)?.key !== 'done').length
  const hasOriginal = (invoice: SupplierInvoice) => projectInvoiceHasOriginal(invoice, data?.invoiceImports)
  const givenNumber = (invoice: SupplierInvoice) => projectInvoiceGivenNumber(invoice, data?.invoiceImports)
  const missingCount = live.filter(i => !hasOriginal(i)).length
  const filterOptions = [
    { key: 'all', label: 'Alla', status: 'all' },
    ...Object.entries(invoiceWorkLabels).map(([key, label]) => ({ key, label, status: key })),
  ]
  const list = sortProjectInvoices(data?.invoices.filter(i => {
    const distribution = projectInvoiceDistribution(i, caseId).status
    const stage = stages.get(i.id)!.key
    if (filter !== 'all' && filter !== stage) return false
    if (!`${i.supplierName} ${i.invoiceNumber} ${givenNumber(i)}`.toLocaleLowerCase('sv').includes(search.trim().toLocaleLowerCase('sv'))) return false
    if (billingFilter === 'all') return true
    if (billingFilter === 'credit') return i.documentKind === 'credit'
    if (i.approvalStatus === 'void') return false
    if (billingFilter === 'todo') return stage !== 'done'
    if (billingFilter === 'missing') return !hasOriginal(i)
    if (billingFilter === 'unassigned') return distribution === 'unassigned' || distribution === 'partial'
    return distribution === billingFilter
  }) ?? [], listView, caseId, targets, data?.billingProgress, data?.invoiceImports)
  const lastPage = Math.max(0, Math.ceil(list.length / listView.pageSize) - 1), currentPage = Math.min(page, lastPage)
  const closed = data?.status === 'completed' || data?.status === 'cancelled'
  const routed = fortnox?.entries.filter(entry => entry.status === 'project' && entry.projectCaseId === caseId) ?? []
  const pendingFortnox = routed.filter(entry => !entry.invoiceId)
  const editorFortnox = editor?.invoice?.source === 'fortnox' ? routed.find(entry => entry.invoiceId === editor.id) : undefined
  const canDetach = !!fortnox?.canManage && !fortnoxReadError
  async function detach(entry: FortnoxSupplierInvoiceInboxEntry) {
    if (!fortnox || !canDetach || entry.canMove === false || detachRequest.current) return
    const name = entry.invoiceNumber || entry.givenNumber
    const costChange = entry.invoiceId ? ' Projektkostnaden uppdateras.' : ''
    if (!window.confirm(`Koppla loss faktura ${name} från projektet? Den flyttas till Att granska bland leverantörsfakturorna i Gizmo.${costChange}`)) return
    detachRequest.current = true
    setDetaching(true)
    setDetachError('')
    setDetachNotice('')
    try {
      const result = await json(await fetch(FORTNOX_SUPPLIER_INVOICE_INBOX_ENDPOINT, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ organizationId: fortnox.organizationId, id: entry.id, expectedRevision: entry.revision, caseId: null }),
        signal: AbortSignal.timeout(30_000),
      }))
      if (result.entry?.id !== entry.id || result.entry?.status !== 'review' || result.entry?.projectCaseId !== null) {
        throw new Error('Projektkopplingen kunde inte bekräftas. Kontrollera listan och försök igen.')
      }
      setFortnox(previous => previous ? { ...previous, entries: previous.entries.filter(item => item.id !== entry.id) } : previous)
      if (entry.invoiceId) {
        setData(previous => previous ? { ...previous, invoices: previous.invoices.filter(invoice => invoice.id !== entry.invoiceId) } : previous)
        setEditor(previous => previous?.id === entry.invoiceId ? null : previous)
      }
      setDetachNotice(`Faktura ${name} flyttades till Att granska.`)
      refresh()
    } catch (e) {
      setDetachError((e as Error).message)
      void loadFortnox()
    } finally {
      detachRequest.current = false
      setDetaching(false)
    }
  }
  const invoiceIndex = editor?.invoice ? list.findIndex(i => i.id === editor.id) : -1
  const navigation = invoiceIndex < 0 ? undefined : {
    position: invoiceIndex + 1, total: list.length,
    previous: list[invoiceIndex - 1]?.id, next: list[invoiceIndex + 1]?.id,
    open: (id: string) => {
      const invoice = data?.invoices.find(i => i.id === id)
      if (!invoice) return
      dirty.current = false; onDirty(false)
      setDetachError('')
      setPage(Math.floor(list.findIndex(i => i.id === id) / listView.pageSize))
      setEditor({ id, invoice, file: null })
    },
  }
  return <section className="psi sir" aria-label="Leverantörsfakturor" onDragOver={e => { if (!closed && !editor) e.preventDefault() }} onDrop={e => { e.preventDefault(); if (!closed) begin(Array.from(e.dataTransfer.files)) }}>
    <header className="psi-toolbar sir-bar">
      <h3>Leverantörsfakturor</h3>
      <label className="sir-search"><Search size={16} aria-hidden />
        <input type="search" aria-label="Sök leverantör, löpnummer eller fakturanummer" placeholder="Leverantör, löpnr eller fakturanr" value={search} onChange={e => { setSearch(e.target.value); setPage(0) }} />
      </label>
      <label className="sir-project">
        <select aria-label="Fler fakturafilter" value={billingFilter} onChange={e => { setBillingFilter(e.target.value); setPage(0) }}>
          <option value="all">Alla fakturor</option>
          <option value="todo">Kvar att hantera ({pendingBilling})</option>
          <option value="unassigned">Kvar att fördela</option>
          <option value="partial">Delvis fördelade</option>
          <option value="assigned">Fördelade</option>
          <option value="missing">Original saknas</option>
          <option value="credit">Kreditfakturor</option>
        </select>
      </label>
      <div className="psi-list-actions">
        <button type="button" className="gizmo-text-button" aria-label="Uppdatera leverantörsfakturor" title="Uppdatera" disabled={loading || detaching || !!editor} onClick={refresh}><RefreshCw size={16} /></button>
        <button type="button" className="gizmo-button" disabled={!data || !!editor || closed || detaching} onClick={() => input.current?.click()}><Upload size={16} />Lägg till fakturor</button>
        <button type="button" className="gizmo-text-button" disabled={!data || !!editor || closed || detaching} onClick={() => begin()}><Plus size={16} />Registrera</button>
      </div>
    </header>
    <input ref={input} type="file" accept=".pdf,.jpg,.jpeg,.png,.webp" multiple hidden onChange={e => { begin(Array.from(e.target.files ?? [])); e.target.value = '' }} />
    {recovery && data && !editor && <button type="button" className="gizmo-button" disabled={detaching} onClick={() => { setEditor({ id: recovery, invoice: data.invoices.find(i => i.id === recovery) ?? null, file: null }); setRecovery(null); setError('') }}>Öppna osparat fakturautkast</button>}
    {error && <p role="alert" className="psi-error">{error}<button type="button" className="gizmo-text-button" onClick={() => void load()}>Försök igen</button></p>}
    {data && fortnoxReadError && <p role="alert" className="psi-error">Projektets Fortnox-kopplingar kunde inte hämtas.<button type="button" className="gizmo-text-button" onClick={() => void loadFortnox()}>Försök igen</button></p>}
    {!editor && detachError && <p role="alert" className="psi-error">{detachError}</p>}
    {detachNotice && <p role="status">{detachNotice}</p>}
    {loading && !data && <p role="status">Hämtar fakturor…</p>}
    {pendingFortnox.length > 0 && <section className="psi-fortnox-pending" aria-label="Fortnox-fakturor som väntar på uppgifter">
        <h3>Fortnox-fakturor som väntar på uppgifter</h3>
        <p className="psi-muted">De här fakturorna ingår ännu inte i projektkostnaden. När uppgifterna finns i Fortnox kan du hämta fakturorna igen.</p>
        <div className="psi-table-wrap" role="region" aria-label="Väntande Fortnox-fakturor" tabIndex={0}><table>
          <thead><tr><th scope="col">Leverantör</th><th scope="col">Fakturanr</th><th scope="col">Fortnox löpnr</th><th scope="col">Fakturadatum</th><th scope="col" className="psi-money">Totalt inkl. moms</th><th scope="col">Att komplettera</th>{canDetach && <th scope="col"><span className="sr-only">Åtgärder</span></th>}</tr></thead>
          <tbody>{pendingFortnox.map(entry => <tr key={entry.id}>
            <td>{entry.supplierName || 'Saknas'}</td>
            <td>{entry.invoiceNumber || '–'}</td>
            <td>{entry.givenNumber}</td>
            <td>{entry.invoiceDate || 'Saknas'}</td>
            <td className="psi-money">{fortnoxTotal(entry)}</td>
            <td>{entry.reason || 'Fakturauppgifter från Fortnox'}</td>
            {canDetach && <td>{entry.canMove !== false && <button type="button" className="gizmo-text-button" aria-label={`Koppla loss faktura ${entry.invoiceNumber || entry.givenNumber}`} disabled={detaching || !!editor} onClick={() => void detach(entry)}><Unlink size={16} aria-hidden="true" />Koppla loss</button>}</td>}
          </tr>)}</tbody>
        </table></div>
    </section>}
    {data && <>
      {!data.billingProgress && <span role="status">Kundfaktureringsstatus är inte tillgänglig. Öppna Fakturering för kontroll.</span>}
      <div className="sir-tools">
        <div role="group" aria-label="Filtrera fakturor">
          {filterOptions.map(option => <button key={option.key} type="button" data-status={option.status} aria-pressed={filter === option.key}
            onClick={() => { setFilter(option.key); setPage(0) }}>{option.label}</button>)}
        </div>
        {list.length > listView.pageSize && <nav className="sir-pages" aria-label="Sidindelning för projektets fakturor">
          <button type="button" title="Föregående sida" aria-label="Föregående sida" disabled={!currentPage} onClick={() => setPage(currentPage - 1)}><ChevronLeft size={17} /></button>
          <span>{currentPage + 1} / {lastPage + 1}</span>
          <button type="button" title="Nästa sida" aria-label="Nästa sida" disabled={currentPage >= lastPage} onClick={() => setPage(currentPage + 1)}><ChevronRight size={17} /></button>
        </nav>}
      </div>
      <div className="sir-scroll psi-invoice-list" role="region" aria-label="Projektets fakturalista" tabIndex={0}><table className="sir-table">
        <caption className="sr-only">Projektets leverantörsfakturor, belopp exklusive moms</caption>
        <thead><tr>
          {sortHeading('given', 'Löpnr')}{sortHeading('supplier', 'Leverantör')}{sortHeading('number', 'Fakturanr')}{sortHeading('date', 'Fakturadatum')}
          {sortHeading('target', 'Moment / val / ÄTA')}{sortHeading('amount', 'Kostnad exkl. moms')}{sortHeading('billing', 'Status')}
          <th scope="col" title="Fakturans original"><FileText size={15} aria-hidden="true" /><span className="sr-only">Original</span></th>
        </tr></thead>
        <tbody>{list.slice(currentPage * listView.pageSize, (currentPage + 1) * listView.pageSize).map(i => {
        const targetLabel = projectInvoiceTargetLabel(i, caseId, targets)
        const stage = stages.get(i.id)!, status = i.approvalStatus === 'void' ? 'void' : i.approvalStatus === 'disputed' ? 'attention' : stage.key
        const original = hasOriginal(i)
        return <tr key={i.id} data-status={status} data-invoice-id={i.id} onClick={() => { if (!detaching) { setDetachError(''); setEditor({ id: i.id, invoice: i, file: null }) } }}>
          <td>{givenNumber(i) || '–'}</td>
          <td><button type="button" className="psi-open" title={i.supplierName} aria-label={`Öppna faktura ${i.invoiceNumber} från ${i.supplierName}`} disabled={detaching} onClick={e => { e.stopPropagation(); setDetachError(''); setEditor({ id: i.id, invoice: i, file: null }) }}>{i.supplierName}</button></td>
          <td title={`${i.documentKind === 'credit' ? 'Kreditfaktura ' : ''}${i.invoiceNumber}`}><span className="psi-list-truncate">{i.invoiceNumber}</span></td>
          <td>{i.invoiceDate}</td>
          <td title={targetLabel}><span className="psi-list-truncate">{targetLabel}</span></td>
          <td className="psi-money" title={money(cost(i))}>{money(cost(i))}</td>
          <td>{invoiceWorkLabels[stage.key]}</td>
          <td className="psi-original-cell">{original
            ? <button type="button" aria-label={`Visa original för ${i.supplierName}, faktura ${i.invoiceNumber}`} aria-haspopup="dialog"
                title="Visa original" onClick={event => { event.stopPropagation(); setOriginalInvoice(i) }}>
                <FileText size={16} aria-hidden="true" />
              </button>
            : <span title="Original saknas" aria-label="Original saknas">–</span>}</td>
        </tr>
      })}</tbody></table></div>
      <footer className="sir-footer">
        <span role="status">{list.length} fakturor · {pendingDistribution} kvar att fördela</span>
        <label>Rader per sida<select aria-label="Fakturor per sida" value={listView.pageSize} onChange={e => changeView({ ...listView, pageSize: Number(e.target.value) as InvoiceListView['pageSize'] })}>
          {[25, 50, 100].map(n => <option key={n} value={n}>{n}</option>)}
        </select></label>
      </footer>
      {!list.length && <p className="psi-empty">{search || filter !== 'all' || billingFilter !== 'all' ? 'Inga fakturor matchar urvalet.' : pendingFortnox.length ? 'Inga leverantörsfakturor att räkna in i projektkostnaden ännu.' : 'Inga leverantörsfakturor registrerade.'}</p>}
      <dl className="psi-summary">
        <div><dt>Leverantörskostnad exkl. moms</dt><dd>{money(total)}</dd></div>
        <div><dt>Gemensamt / ej momentfördelat</dt><dd>{money(common)}</dd></div>
        <div><dt>Original saknas</dt><dd>{missingCount} {missingCount === 1 ? 'faktura' : 'fakturor'}</dd></div>
      </dl>
      <details className="psi-economy"><summary>Kostnader per moment och ÄTA</summary><div className="psi-table-wrap"><table><thead><tr><th>Moment / val / ÄTA</th><th>Intern kalkyl exkl. moms</th><th>Kundpris exkl. moms</th><th>Leverantörskostnad exkl. moms</th><th>Skillnad kalkyl/utfall</th><th>Bidrag hittills exkl. moms</th><th>Marginal hittills</th></tr></thead><tbody>{targets.map(t => {
        const estimate = items.find(i => i.id === t.id)?.estimatedCost, estimateOre = estimate == null ? null : Math.round(estimate * 100)
        const actual = live.reduce((sum, i) => sum + invoiceSignedAmount(i, projectRows(i).filter(a => (a.changeId || a.itemId) === t.id).reduce((s, a) => s + a.amountOre, 0)), 0)
        const price = data.customerPrices?.[t.id]
        const hasCosts = live.some(i => projectRows(i).some(a => (a.changeId || a.itemId) === t.id))
        const contribution = invoiceContribution(price?.netOre, actual, hasCosts)
        return <tr key={`${t.kind}:${t.id}`}><th>{t.kind === 'change' ? 'ÄTA · ' : t.kind === 'choice' ? 'Val/tillval · ' : ''}{t.title}</th><td className="psi-money">{estimateOre === null ? '—' : money(estimateOre)}</td><td className="psi-money" title={price?.label}>{price?.netOre == null ? price?.label || 'Pris saknas' : <>{money(price.netOre)}<small className="psi-price-source">{price.label}</small></>}</td><td className="psi-money">{money(actual)}</td><td className="psi-money">{estimateOre === null ? '—' : money(estimateOre - actual)}</td><td className="psi-money">{contribution.contributionOre === null ? '—' : money(contribution.contributionOre)}</td><td className="psi-money">{contribution.marginPercent === null ? '—' : `${contribution.marginPercent.toLocaleString('sv-SE', { maximumFractionDigits: 1 })} %`}</td></tr>
      })}<tr><th>Gemensamt / ej momentfördelat</th><td /><td /><td className="psi-money">{money(common)}</td><td /><td /><td /></tr><tr><th>Summa projektkostnad</th><td /><td /><td className="psi-money">{money(total)}</td><td /><td /><td /></tr></tbody></table></div><p className="psi-muted">Bidrag och marginal jämför kundpriset med hittills registrerade leverantörskostnader, exklusive moms. Eget arbete och framtida kostnader ingår inte; detta är inte slutvinst. Saknade eller löpande kundpriser ger ingen marginal. Alternativa kundförslag summeras inte till ett gemensamt kundpris.</p></details>
    </>}
    {originalInvoice && <InvoiceOriginalDialog invoice={originalInvoice} entry={data?.invoiceImports?.[originalInvoice.id]} onClose={() => setOriginalInvoice(null)} />}
    {editor && data && <ProjectSupplierInvoicePanel key={editor.id} {...editor} navigation={navigation} caseId={caseId} workspace={{ ...data, targets }} more={queued.length} basisBlocked={basisBlocked}
      onDetach={canDetach && editorFortnox && editorFortnox.canMove !== false ? () => detach(editorFortnox) : undefined} detaching={detaching} detachError={detachError}
      onDirty={value => { dirty.current = value; onDirty(value) }}
      onSaved={(invoice, fresh) => setData(d => fresh ?? (d ? { ...d, invoices: d.invoices.some(i => i.id === invoice.id) ? d.invoices.map(i => i.id === invoice.id ? invoice : i) : [invoice, ...d.invoices] } : d))}
      onBasis={(id, basisId) => { setEditor(null); onBasis(id, basisId); void load() }}
      onClose={() => { setEditor(null); dirty.current = false; onDirty(false); setDetachError(''); refresh() }}
      onNext={() => { const next = queued[0]; setQueued(q => q.slice(1)); setEditor({ id: crypto.randomUUID(), invoice: null, file: next }) }} />}
  </section>
}

function InvoiceOriginalImage({ source, name }: { source: string; name: string }) {
  const [failed, setFailed] = useState(false)
  if (!source) return null
  if (failed) return <p role="alert">Bilden kunde inte visas. Prova att öppna originalet igen.</p>
  // eslint-disable-next-line @next/next/no-img-element -- Local blobs and private attachments require the user's browser session.
  return <img src={source} alt={name} onError={() => setFailed(true)} />
}

function InvoiceOriginalDialog({ invoice, entry, onClose }: {
  invoice: SupplierInvoice; entry?: NonNullable<ProjectInvoiceWorkspace['invoiceImports']>[string]; onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [fileId, setFileId] = useState('')
  const files = invoice.attachments
  const file = files.find(f => f.id === fileId) ?? files.find(f => f.contentType === 'application/pdf') ?? files[0]
  const source = file ? `/api/supplier-invoices/${invoice.id}/attachments/${file.id}?inline=1` : ''
  useEffect(() => {
    const node = dialog.current!
    const previous = document.activeElement
    node.showModal()
    return () => {
      node.close()
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true })
    }
  }, [])
  return <dialog ref={dialog} className="psi-original-dialog" aria-labelledby="psi-original-title"
    onCancel={event => { event.preventDefault(); onClose() }} onKeyDown={event => event.stopPropagation()}
    onDrop={event => { event.preventDefault(); event.stopPropagation() }}
    onClick={event => { if (event.target === event.currentTarget) onClose() }}>
    <div className="psi-original-body">
      <header>
        <h3 id="psi-original-title">{invoice.supplierName} · {invoice.invoiceNumber}</h3>
        <button type="button" className="gizmo-text-button" aria-label="Stäng original" title="Stäng original" onClick={onClose}><X size={19} /></button>
      </header>
      {entry?.original ? <FortnoxSupplierInvoiceOriginals entry={entry} /> : file ? <>
        {files.length > 1 && <select aria-label="Välj original" className={field} value={file.id} onChange={event => setFileId(event.target.value)}>
          {files.map(f => <option key={f.id} value={f.id}>{f.fileName}</option>)}
        </select>}
        {file.contentType === 'application/pdf' ? <SupplierInvoicePdfPreview key={file.id} source={source} />
          : <InvoiceOriginalImage key={file.id} source={source} name={file.fileName} />}
      </> : <p role="alert">Original saknas.</p>}
    </div>
  </dialog>
}

function ProjectSupplierInvoicePanel({ id, invoice, file, caseId, workspace, more, basisBlocked, onDirty, onSaved, onClose, onNext, onBasis, navigation, onDetach, detaching, detachError }: {
  id: string; invoice: SupplierInvoice | null; file: File | null; caseId: string; workspace: ProjectInvoiceWorkspace; more: number; basisBlocked: boolean
  onDirty: (value: boolean) => void; onSaved: (invoice: SupplierInvoice, fresh?: ProjectInvoiceWorkspace) => void; onClose: () => void; onNext: () => void
  onBasis: (id: string, basisId?: string) => void; navigation?: { position: number; total: number; previous?: string; next?: string; open: (id: string) => void }
  onDetach?: () => Promise<void>; detaching: boolean; detachError: string
}) {
  const parsed = (value: Form) => parseProjectInvoice(value, caseId)
  const [form, setForm] = useState<Form>(() => formOf(invoice, caseId)), [files, setFiles] = useState(invoice?.attachments ?? [])
  const [pendingFile, setPendingFile] = useState<File | null>(file), [uploading, setUploading] = useState(false), [uploadError, setUploadError] = useState(''), [error, setError] = useState('')
  const [preview, setPreview] = useState(''), [basisBusy, setBasisBusy] = useState(false)
  const [navigating, setNavigating] = useState(false)
  const [originalOpen, setOriginalOpen] = useState(true), [editShare, setEditShare] = useState(48)
  const [emptyId, setEmptyId] = useState(() => crypto.randomUUID())
  const [billingDetailsId, setBillingDetailsId] = useState<string | null>(null)
  const body = useRef<HTMLDivElement>(null)
  const navigationBusy = useRef(false)
  async function navigate(target: string | undefined) {
    if (!target || !navigation || navigationBusy.current || uploadingRef.current || basisBusy || pendingFile || more || detaching) return
    navigationBusy.current = true; setNavigating(true)
    try {
      if (!await autosave.flush()) { setError('Spara fakturans ändringar innan du byter faktura.'); return }
      clearPendingDraft()
      navigation.open(target)
    } finally { navigationBusy.current = false; setNavigating(false) }
  }
  const panel = useRef<HTMLDivElement>(null), fileInput = useRef<HTMLInputElement>(null), uploadingRef = useRef(false)
  const valid = (value: Form) => { try { parsed(value); return true } catch { return false } }
  const autosave = useQuestionAutosave<Form>({ valid, staleMessage: 'Fakturan har ändrats i en annan flik. Hämta sparad faktura innan du fortsätter.', save: async attempt => {
    const result = await json(await fetch('/api/supplier-invoices', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ operation: 'save', id, expectedRevision: attempt.revision, invoice: parsed(attempt.value) }), signal: AbortSignal.timeout(45_000) }))
    if (result.saved?.id !== id || result.saved?.revision !== attempt.revision + 1) throw new Error('Sparningen kunde inte bekräftas.')
  }, onSaved: (value, revision) => onSaved({ ...parsed(value), id, revision, source: invoice?.source ?? 'manual', externalId: invoice?.externalId ?? null, createdAt: invoice?.createdAt ?? new Date().toISOString(), updatedAt: new Date().toISOString(), attachments: files }) })
  const close = useRef<() => void>(() => {}), aRef = useRef(autosave); aRef.current = autosave
  useEffect(() => { const restored = aRef.current.seed(`supplier-invoice:${workspace.userId}:${caseId}:${id}`, formOf(invoice, caseId), invoice?.revision ?? 0); if (restored) setForm(signedProjectForm(restored)) }, [caseId, id, invoice, workspace.userId])
  // Existing rows acquire stable identifiers only when the invoice is actually edited.
  useEffect(() => { onDirty(autosave.dirty || autosave.busy || uploading || !!pendingFile || basisBusy) }, [autosave.dirty, autosave.busy, uploading, pendingFile, basisBusy, onDirty])
  useEffect(() => {
    const key = `supplier-invoice:${workspace.userId}:${caseId}:pending`
    try { if (autosave.dirty) localStorage.setItem(key, id); else if (localStorage.getItem(key) === id) localStorage.removeItem(key) } catch { /* The queue reports local persistence failures separately. */ }
  }, [autosave.dirty, caseId, id, workspace.userId])
  useEffect(() => {
    const old = document.body.style.overflow, focus = document.activeElement as HTMLElement | null
    document.body.style.overflow = 'hidden'; panel.current?.querySelector<HTMLElement>('[aria-label="Stäng faktura"]')?.focus()
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); close.current() }
      if (e.key !== 'Tab') return
      const nodes = Array.from(panel.current?.querySelectorAll<HTMLElement>('button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),a[href]') ?? []).filter(n => n.offsetParent !== null)
      if (e.shiftKey && document.activeElement === nodes[0]) { e.preventDefault(); nodes.at(-1)?.focus() }
      else if (!e.shiftKey && document.activeElement === nodes.at(-1)) { e.preventDefault(); nodes[0]?.focus() }
    }
    document.addEventListener('keydown', key); return () => { document.body.style.overflow = old; document.removeEventListener('keydown', key); focus?.focus() }
  }, [])
  useProjectSaveProtection({ label: `Betalning och fakturering · Leverantörsfaktura${invoice?.invoiceNumber ? ` ${invoice.invoiceNumber}` : ''}`,
    pending: autosave.dirty || Boolean(pendingFile) || uploading || basisBusy || more > 0, lossRisk: Boolean(pendingFile) || uploading || basisBusy || more > 0 || !autosave.local,
    detail: pendingFile ? `${pendingFile.name} är inte uppladdad.` : more ? `${more} filer återstår i uppladdningskön.` : autosave.error || 'Fakturautkastet finns på den här enheten.', view: 'payments',
    flush: async () => !uploadingRef.current && !basisBusy && !pendingFile && more === 0 && await aRef.current.flush() })
  useEffect(() => { if (!pendingFile) { setPreview(''); return }; const url = URL.createObjectURL(pendingFile); setPreview(url); return () => URL.revokeObjectURL(url) }, [pendingFile])
  const imported = invoice?.source === 'fortnox'
  const importedFile = imported ? workspace.invoiceImports?.[id] : undefined
  const readOnly = workspace.status === 'completed' || workspace.status === 'cancelled'
    || (imported && (!importedFile || invoice.approvalStatus === 'void' || invoice.approvalStatus === 'disputed'))
  const linked = workspace.links.filter(l => l.invoiceId === id), claims = workspace.billingClaims?.filter(c => c.invoiceId === id && c.protected) ?? []
  const protectedIds = new Set([...linked, ...claims].map(l => l.allocationId)), financialLocked = linked.length > 0 || claims.length > 0
  function edit(next: Form) {
    if (readOnly) return
    next = { ...next, identityVersion: 1 }
    if (next.distribution === 'whole') {
      next = { ...next, rows: next.rows.map(r => r.caseId === caseId ? { ...r, amount: projectInvoiceWholeAmount(next, caseId) } : r) }
    }
    setForm(next); autosave.change(next)
  }
  async function leave(next = false) {
    if (uploadingRef.current || basisBusy || detaching) return
    const saved = await autosave.flush()
    if (saved) clearPendingDraft()
    if ((!saved && !autosave.isLocal() || pendingFile || more && !next) && !window.confirm(pendingFile ? 'Filen är inte uppladdad. Stäng ändå? Filen måste väljas på nytt.' : more && !next ? `${more} filer återstår att registrera. Stäng kön?` : 'Fakturans textändringar är inte sparade och kunde inte lagras lokalt. Stäng ändå?')) return
    if (next) onNext(); else onClose()
  }
  function clearPendingDraft() {
    const key = `supplier-invoice:${workspace.userId}:${caseId}:pending`
    try { if (localStorage.getItem(key) === id) localStorage.removeItem(key) } catch { /* Server confirmation remains authoritative. */ }
  }
  close.current = () => { void leave() }
  async function reloadSaved() {
    if (autosave.busy || uploading || basisBusy || !window.confirm('Hämta sparad faktura och kasta lokala textändringar?')) return
    setError('')
    try {
      const fresh = await json(await fetch(`/api/action-cases/${caseId}/supplier-invoices`, { cache: 'no-store', signal: AbortSignal.timeout(30_000) })) as ProjectInvoiceWorkspace
      const saved = fresh.invoices.find(i => i.id === id) ?? null
      const value = autosave.seed(`supplier-invoice:${workspace.userId}:${caseId}:${id}`, formOf(saved, caseId), saved?.revision ?? 0, true)
      if (value) setForm(value)
      setFiles(saved?.attachments ?? [])
      if (saved) onSaved(saved, fresh)
    } catch (e) { setError((e as Error).message) }
  }
  async function upload() {
    if (!pendingFile || uploadingRef.current) return
    uploadingRef.current = true; setUploading(true); setUploadError('')
    try {
      if (!(await autosave.flush()) || !autosave.revision()) return
      const body = new FormData(); body.set('file', pendingFile)
      await json(await fetch(`/api/supplier-invoices/${id}/attachments`, { method: 'POST', body, signal: AbortSignal.timeout(60_000) }))
      const fresh = await json(await fetch(`/api/action-cases/${caseId}/supplier-invoices`, { cache: 'no-store' })), saved = fresh.invoices.find((i: SupplierInvoice) => i.id === id)
      if (!saved) throw new Error('Filen laddades upp, men fakturan kunde inte läsas. Uppdatera listan innan du försöker igen.')
      setFiles(saved.attachments); setPendingFile(null); onSaved(saved)
    } catch (e) { setUploadError((e as Error).message) } finally { uploadingRef.current = false; setUploading(false) }
  }
  const uploadRef = useRef(upload); uploadRef.current = upload
  const revision = autosave.revision()
  useEffect(() => { if (pendingFile && revision > 0 && !autosave.dirty && !autosave.busy && !uploadError && !readOnly) void uploadRef.current() }, [pendingFile, revision, autosave.dirty, autosave.busy, uploadError, readOnly])
  const net = parseInvoiceAmount(form.net), vat = parseInvoiceAmount(form.vat)
  const missing = [!form.supplierName.trim() && 'leverantör', !form.invoiceNumber.trim() && 'fakturanummer', !form.invoiceDate && 'datum', net === null && 'belopp exkl. moms', vat === null && 'momsbelopp'].filter(Boolean)
  const excluded = parseSignedInvoiceAmount(form.excluded ?? '0') ?? 0
    - (form.projectExclusions ?? []).filter(e => e.caseId !== caseId).reduce((sum, e) => sum + invoiceSignedAmount(form, e.amountOre), 0)
  const rows = form.rows.filter(r => r.caseId === caseId)
  const projectAmount = rows.reduce((s, r) => s + (parseSignedInvoiceAmount(r.amount) ?? 0), 0)
  const share = parseSignedInvoiceAmount(projectInvoiceWholeAmount(form, caseId))
  const remaining = share === null ? null : share - projectAmount
  const empty: Row = { id: emptyId, caseId, itemId: null, changeId: null, category: 'other', description: '', amount: '' }
  const visibleRows = readOnly || form.rows.length >= 100 || rows.every(r => protectedIds.has(r.id)) ? rows : [...rows, empty]
  function updateRow(row: Row, patch: Partial<Row>) {
    if (protectedIds.has(row.id)) return
    // The trailing row only joins the draft on input. Keep its key so focus stays in the edited cell.
    if (row === empty) {
      if (patch.amount !== undefined && !patch.amount.trim()) return
      setEmptyId(crypto.randomUUID())
      const amount = remaining && rows.every(r => parseSignedInvoiceAmount(r.amount) !== null) ? amountText(remaining) : ''
      edit({ ...form, distribution: 'split', rows: [...form.rows, { ...row, amount, ...patch }] })
    } else {
      edit({ ...form, distribution: patch.amount === undefined ? form.distribution : 'split',
        rows: form.rows.map(r => r.id === row.id ? { ...r, ...patch } : r) })
    }
  }
  const target = (row: Row) => workspace.targets.find(t => t.id === (row.changeId || row.itemId))
  const formValid = valid(form)
  const recoveryLabel = projectInvoiceRecoveryLabel(autosave.error, autosave.dirty, formValid)
  const saved = autosave.revision() > 0 && !autosave.dirty && !autosave.busy && !autosave.error && !pendingFile && !uploading && !uploadError
  const assigned = rows.every(r => r.itemId || r.changeId)
  const fixedOnly = rows.length > 0 && rows.every(r => r.customerBilling?.mode === 'fixed' || (!r.customerBilling || r.customerBilling.version === 1 && r.customerBilling.mode === 'agreement') && target(r)?.mode === 'fixed')
  function billingDefault(row: Row) {
    return workspace.billingDefaults?.[row.changeId ? 'change:' + row.changeId : 'base:' + row.itemId]
  }
  function changeTarget(row: Row, value: string) {
    const [kind, id] = value.split(':')
    const next: Pick<Row, 'itemId' | 'changeId' | 'customerBilling'> = { itemId: kind === 'item' ? id : null, changeId: kind === 'change' ? id : null }
    const defaults = billingDefault({ ...row, ...next }), previous = billingDefault(row), choice = row.customerBilling
    const wasPreset = previous && choice?.mode === 'separate' && choice.evidence === previous.evidence &&
      choice.vatRate === previous.vatRate && choice.markupPercent === previous.markupPercent
    if (defaults && (!choice || choice.mode === 'agreement' && choice.version === 1 || wasPreset)) {
      next.customerBilling = { version: 2, mode: 'separate', description: row.description || `${form.supplierName} / ${form.invoiceNumber}`, ...defaults }
      setBillingDetailsId(row.id)
    } else if (wasPreset) {
      next.customerBilling = { version: 2, mode: 'pending' }
      setBillingDetailsId(row.id)
    }
    updateRow(row, next)
  }
  function changeBilling(row: Row, customerBilling: SupplierCustomerBilling) {
    if (customerBilling.mode === 'separate') {
      if (row.customerBilling?.mode !== 'separate') customerBilling = { ...customerBilling, ...billingDefault(row) }
      setBillingDetailsId(row.id)
    }
    updateRow(row, { customerBilling })
  }
  const billingIssues = rows.flatMap(row => supplierCustomerBillingIssues(row.customerBilling))
  const blockers = missing.length ? `Fyll i ${missing.join(', ')}.` : excluded !== 0 && !form.exclusionDescription?.trim() ? 'Beskriv den del som inte avser projektet.' : !formValid ? 'Projektets fördelning och belopp utanför projektet ska tillsammans stämma med fakturans netto.' : billingIssues[0] || uploadError || autosave.error || (uploading ? 'Originalet laddas upp.' : autosave.busy || autosave.dirty ? 'Vänta tills fakturan är sparad.' : pendingFile ? 'Originalet väntar på uppladdning.' : !files.length && !importedFile?.original ? 'Lägg till fakturans original före kunddebitering.' : basisBlocked ? 'Spara pågående ändringar i faktureringen först.' : '')
  const reference = [importedFile && `Löpnr ${importedFile.givenNumber}`, form.invoiceNumber ? `Faktura ${form.invoiceNumber}` : 'Leverantörsfaktura',
    form.approvalStatus === 'void' ? 'Makulerad' : form.approvalStatus === 'disputed' ? 'Bestridd' : '', more && `${more} filer i kö`].filter(Boolean).join(' · ')
  async function reviewBasis(basisId?: string) {
    if (basisBlocked) { setError('Spara eller återställ pågående ändringar i Fakturaunderlag först.'); return }
    setBasisBusy(true); setError('')
    try {
      if (form.identityVersion === 0) {
        const upgraded = { ...form, identityVersion: 1 }
        setForm(upgraded); autosave.change(upgraded)
      }
      if (await autosave.flush()) { clearPendingDraft(); onBasis(id, basisId) }
    } catch (e) { setError((e as Error).message) } finally { setBasisBusy(false) }
  }
  const original = preview || (files[0] ? `/api/supplier-invoices/${id}/attachments/${files[0].id}?inline=1` : '')
  const originalPdf = pendingFile ? /\.pdf$/i.test(pendingFile.name) : files[0]?.contentType === 'application/pdf'
  const originalPane = importedFile ? <aside className="psi-original" id={`psi-original-${id}`} aria-label="Fakturans original" hidden={!originalOpen}>
    {originalOpen && <FortnoxSupplierInvoiceOriginals entry={importedFile} />}
  </aside> : <aside className="psi-original" id={`psi-original-${id}`} aria-label="Fakturans original" hidden={!originalOpen}>
      <header><strong>Fakturans original</strong><div>{original && <><a href={files[0] && !pendingFile ? `/api/supplier-invoices/${id}/attachments/${files[0].id}` : original} download={pendingFile?.name} className="gizmo-text-button" title="Ladda ner original" aria-label="Ladda ner original"><Download size={17} /></a><a href={original} target="_blank" rel="noreferrer" className="gizmo-text-button" title="Öppna original" aria-label="Öppna original"><ExternalLink size={17} /></a></>}</div></header>
      {pendingFile || original ? originalPdf ? <SupplierInvoicePdfPreview source={pendingFile || original} /> : <InvoiceOriginalImage key={original} source={original} name="Fakturans original" /> : <div className="psi-no-original"><FileText size={32} /><p>Original saknas</p></div>}
      <input type="file" ref={fileInput} accept=".pdf,.jpg,.jpeg,.png,.webp" hidden onChange={e => { const f = e.target.files?.[0]; if (f && fileValid(f)) { setPendingFile(f); setUploadError('') } else if (f) setUploadError('Välj PDF eller bild, högst 4 MB.'); e.target.value = '' }} />
      <button type="button" className="gizmo-text-button" disabled={readOnly || uploading || files.length >= 20} onClick={() => fileInput.current?.click()}><Upload size={17} />{files.length ? 'Lägg till bilaga' : 'Välj original'}</button>
      {pendingFile && <p role="status">{pendingFile.name} · {uploading ? 'Laddar upp…' : 'Vald fil, inte uppladdad'}{!uploading && <span className="psi-pending-details">{missing.length > 0 ? `Fyll i ${missing.join(', ')}. ` : ''}Originalet laddas upp när fakturauppgifterna och fördelningen är sparade.</span>}</p>}
      {!pendingFile && files.length > 0 && <p className="psi-linked"><Check size={15} /> Original uppladdat</p>}
      {uploadError && <p role="alert" className="psi-error">{uploadError}<button type="button" className="gizmo-text-button" disabled={uploading || autosave.busy} onClick={() => void upload()}>Försök ladda upp igen</button></p>}
      {files.map(f => <a key={f.id} href={`/api/supplier-invoices/${id}/attachments/${f.id}`} target="_blank" rel="noreferrer">{f.fileName}</a>)}
    </aside>
  return createPortal(<div className="psi-overlay uppdrag-scope sir"><div ref={panel} className="psi-panel gizmo-workspace sir-review" role="dialog" aria-modal="true" aria-labelledby={`psi-title-${id}`}>
    <InvoiceReviewHeader reference={reference} supplier={form.supplierName || pendingFile?.name || 'Ny faktura'}
      titleId={`psi-title-${id}`} onClose={() => void leave()} blocked={uploading || basisBusy || navigating || detaching}
      navigation={<section className="psi-invoice-navigation">{navigation && <nav aria-label="Bläddra mellan leverantörsfakturor"><button type="button" className="gizmo-text-button" aria-label="Föregående faktura" title="Föregående faktura" disabled={!navigation.previous || navigating || uploading || basisBusy || !!pendingFile || more > 0} onClick={() => void navigate(navigation.previous)}><ChevronLeft size={20} /></button><span aria-live="polite">{navigation.position} / {navigation.total}</span><button type="button" className="gizmo-text-button" aria-label="Nästa faktura" title="Nästa faktura" disabled={!navigation.next || navigating || uploading || basisBusy || !!pendingFile || more > 0} onClick={() => void navigate(navigation.next)}><ChevronRight size={20} /></button></nav>}<button type="button" className="gizmo-text-button" aria-label={originalOpen ? 'Dölj original' : 'Visa original'} title={originalOpen ? 'Dölj original' : 'Visa original'} aria-expanded={originalOpen} aria-controls={`psi-original-${id}`} onClick={() => setOriginalOpen(value => !value)}>{originalOpen ? <PanelRightClose size={19} /> : <PanelRightOpen size={19} />}<span>Original</span></button></section>} />
    <div ref={body} className={`psi-panel-body${originalOpen ? '' : ' psi-original-hidden'}`} style={{ '--psi-edit-share': `${editShare}%` } as CSSProperties}>
    <div className="psi-edit">
      {imported && <section className="sir-review-body psi-facts"><InvoiceReviewFields fields={[
        ['Fakturadatum', form.invoiceDate], ['Förfallodatum', form.dueDate], ['Fakturanummer', form.invoiceNumber],
        ['Exkl. moms', net === null ? null : money(invoiceSignedAmount(form, net))],
        ['Moms', vat === null ? null : money(invoiceSignedAmount(form, vat))],
        ['Totalt inkl. moms', net === null || vat === null ? null : money(importedFile?.grossOre ?? invoiceSignedAmount(form, net + vat))],
      ]} /></section>}
      <fieldset disabled={readOnly || basisBusy || navigating}>
      <legend className={imported ? 'sr-only' : undefined}>Fakturauppgifter</legend>
      {!imported && <fieldset className="psi-fields"><label>Leverantör<input className={field} maxLength={200} disabled={financialLocked} value={form.supplierName} onChange={e => edit({ ...form, supplierName: e.target.value })} /></label><label>Fakturanummer<input className={field} maxLength={100} disabled={financialLocked} value={form.invoiceNumber} onChange={e => edit({ ...form, invoiceNumber: e.target.value })} /></label><label>Fakturadatum<input className={field} type="date" disabled={financialLocked} value={form.invoiceDate} onChange={e => edit({ ...form, invoiceDate: e.target.value })} /></label><label>Belopp exkl. moms<input className={field} inputMode="decimal" disabled={financialLocked} value={form.net} onChange={e => edit({ ...form, net: e.target.value })} /></label><label>Momsbelopp<input className={field} inputMode="decimal" disabled={financialLocked} value={form.vat} onChange={e => edit({ ...form, vat: e.target.value })} /></label><div className="psi-gross"><small>Totalt inkl. moms</small><strong>{net === null || vat === null ? 'Belopp saknas' : money(invoiceSignedAmount(form, net + vat))}</strong></div></fieldset>}
      {!imported && <details><summary>Fakturatyp och rättning</summary><label>Typ<select className={field} value={form.documentKind} disabled={financialLocked} onChange={e => edit({ ...form, documentKind: e.target.value as Form['documentKind'], creditReferenceInvoiceId: null })}><option value="invoice">Faktura</option><option value="credit">Kreditfaktura</option></select></label>{form.documentKind === 'credit' && <label>Krediterar faktura<select className={field} disabled={financialLocked} value={form.creditReferenceInvoiceId ?? ''} onChange={e => edit({ ...form, creditReferenceInvoiceId: e.target.value || null })}><option value="">Ingen referens vald</option>{workspace.invoices.filter(i => i.id !== id && i.documentKind === 'invoice' && i.approvalStatus !== 'void').map(i => <option key={i.id} value={i.id}>{i.supplierName} · {i.invoiceNumber}</option>)}</select></label>}<label>Granskning<select className={field} disabled={financialLocked} value={form.approvalStatus} onChange={e => edit({ ...form, approvalStatus: e.target.value as Form['approvalStatus'] })}><option value="registered">Registrerad</option><option value="approved">Granskad</option><option value="disputed">Bestridd</option><option value="void">Makulerad</option></select></label></details>}
      <div className="psi-allocation-heading"><h3>Momentfördelning <small>exkl. moms</small></h3></div>
      {!imported && (workspace.projectExclusionsAvailable || form.projectExclusions?.length) ? <details className="psi-exclusion"><summary>Avser inte detta projekt{excluded !== 0 ? ` · ${money(excluded)}` : ''}</summary><div className="psi-fields"><label>Belopp utanför projektet exkl. moms<input className={field} inputMode="text" disabled={financialLocked || !workspace.projectExclusionsAvailable} value={form.excluded ?? '0'} onChange={e => edit({ ...form, excluded: e.target.value || '0' })} /></label><label>Vad avser beloppet?<input className={field} maxLength={500} disabled={financialLocked || !workspace.projectExclusionsAvailable} value={form.exclusionDescription ?? ''} onChange={e => edit({ ...form, exclusionDescription: e.target.value })} /></label></div></details> : null}
      {excluded !== 0 && <p className="psi-muted">{money(excluded)} ligger utanför projektets kostnader och kunddebitering. Ingen fördelning till ett annat projekt görs.</p>}
      {!assigned && projectAmount !== 0 && <p className="psi-muted">Gemensam kostnad räknas i projektets utfall, men inte på ett särskilt moment eller ÄTA.</p>}
      {form.rows.some(r => r.caseId !== caseId) && <p className="psi-muted">{money(form.rows.filter(r => r.caseId !== caseId).reduce((sum, r) => sum + (parseSignedInvoiceAmount(r.amount) ?? 0), 0))} är fördelat till andra projekt och lämnas oförändrat.</p>}
      <div className="psi-allocation-wrap"><table className="psi-allocation-table" aria-label="Kostnadsfördelning exklusive moms"><colgroup><col className="psi-description-column" /><col className="psi-target-column" /><col className="psi-category-column" /><col className="psi-amount-column" /><col className="psi-billing-column" /><col className="psi-progress-column" /><col className="psi-action-column" /></colgroup><thead><tr><th scope="col">Beskrivning</th><th scope="col">Moment / val / ÄTA</th><th scope="col">Kostnadsslag</th><th scope="col">Belopp</th><th scope="col">Kunddebitering</th><th scope="col">Kundfakturering</th><th scope="col"><span className="sr-only">Åtgärder</span></th></tr></thead><tbody>{visibleRows.map((row, index) => {
        const placeholder = row === empty
        const oldLink = linked.find(l => l.allocationId === row.id)
        const progress = workspace.billingProgress?.[id]?.rows[row.id]
        const notice = oldLink ? `Ingår i fakturaunderlag · ${money(oldLink.customerNetOre)} exkl. moms` : protectedIds.has(row.id) ? 'Kopplad till granskad fakturering. Rättning hanteras under Fakturering.' : target(row)?.kind === 'choice' ? 'Val/tillval · kostnadsfördelningen godkänner inte kunddebitering.' : undefined
        return <Fragment key={row.id}><tr className="psi-allocation" data-empty={placeholder || undefined}>
          <td className="psi-description-cell"><label><span className="psi-cell-label">Beskrivning</span><input className={field} maxLength={500} disabled={protectedIds.has(row.id)} value={row.description} onChange={e => updateRow(row, { description: e.target.value })} /></label></td>
          <td><label><span className="psi-cell-label">Moment, val eller ÄTA</span><select className={field} value={row.changeId ? `change:${row.changeId}` : row.itemId ? `item:${row.itemId}` : ''} disabled={protectedIds.has(row.id)} onChange={e => changeTarget(row, e.target.value)}><option value="">{placeholder ? '' : 'Gemensamt / ej momentfördelat'}</option>{row.itemId && !target(row) && <option value={`item:${row.itemId}`}>Tidigare moment</option>}{row.changeId && !target(row) && <option value={`change:${row.changeId}`}>Tidigare val/tillval eller ÄTA</option>}{([['item', 'Moment'], ['choice', 'Val och tillval'], ['change', 'ÄTA-arbeten']] as const).map(([kind, label]) => workspace.targets.some(t => t.kind === kind) && <optgroup key={kind} label={label}>{workspace.targets.filter(t => t.kind === kind).map(t => <option key={t.id} value={`${kind === 'item' ? 'item' : 'change'}:${t.id}`}>{t.title}</option>)}</optgroup>)}</select></label>
          </td>
          <td><label><span className="psi-cell-label">Kostnadsslag</span><select className={field} value={placeholder ? '' : row.category} disabled={protectedIds.has(row.id)} onChange={e => updateRow(row, { category: e.target.value as Row['category'] })}>{placeholder && <option value="" disabled />}{Object.entries(categories).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label></td>
          <td><label><span className="psi-cell-label">Belopp exkl. moms</span><input className={field} inputMode="text" value={row.amount}
            disabled={protectedIds.has(row.id)} onChange={e => updateRow(row, { amount: e.target.value })}
            onKeyDown={event => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
              event.preventDefault()
              if (!row.amount.trim() && remaining && rows.every(r => r === row || parseSignedInvoiceAmount(r.amount) !== null)) {
                updateRow(row, { amount: amountText(remaining) })
              } else event.currentTarget.closest('tbody')?.querySelectorAll<HTMLSelectElement>('.psi-allocation td:nth-child(2) select')[index + 1]?.focus()
            }} /></label></td>
          <td className="psi-billing-cell">{!placeholder && <SupplierRowBillingSelect row={row} candidates={workspace.billingCandidates || []} available={!!workspace.rowBillingAvailable} disabled={protectedIds.has(row.id)} expanded={billingDetailsId === row.id} defaultDescription={row.description || `${form.supplierName} / ${form.invoiceNumber}`} onToggle={() => setBillingDetailsId(billingDetailsId === row.id ? null : row.id)} onChange={value => changeBilling(row, value)} />}</td>
          <td className="psi-progress-cell">{!placeholder && <button type="button" className="gizmo-text-button" title="Visa sparad kundfakturering" aria-label={`Visa kundfakturering för ${row.description || 'kostnadsdelen'}`} aria-expanded={billingDetailsId === row.id} onClick={() => setBillingDetailsId(billingDetailsId === row.id ? null : row.id)}><SupplierBillingStatus value={progress} /></button>}</td>
          <td>{!placeholder && rows.length > 1 && <button type="button" className="gizmo-text-button" title="Ta bort fördelning" aria-label="Ta bort fördelning" disabled={protectedIds.has(row.id)} onClick={() => edit({ ...form, rows: form.rows.filter(r => r.id !== row.id) })}><Trash2 size={17} /></button>}</td>
        </tr>{billingDetailsId === row.id && <tr className="psi-billing-detail-row"><td colSpan={7}><SupplierRowBillingDetails row={row} candidates={workspace.billingCandidates || []} disabled={protectedIds.has(row.id)} notice={notice} onChange={value => changeBilling(row, value)} />{progress && <section className="psi-billing-progress" aria-label={`Sparad kundfakturering för ${row.description || 'kostnadsdelen'}`}><dl><div><dt>Kvar att debitera</dt><dd>{progress.availableOre === null ? 'Ej fastställt' : money(progress.availableOre)}</dd></div><div><dt>I underlag</dt><dd>{money(progress.reservedOre)}</dd></div><div><dt>Fakturerat netto</dt><dd>{money(progress.invoicedOre)}</dd></div></dl><small>Kundbelopp inklusive arvode, exklusive moms. PDF-underlag är inte en registrerad kundfaktura.</small>{progress.bases.map(b => <div key={b.id} className="psi-billing-reference"><button type="button" className="gizmo-text-button" disabled={!saved || basisBlocked || basisBusy} onClick={() => void reviewBasis(oldLink ? undefined : b.id)}><FileText size={14} />{b.title}</button>{b.invoices.map((i, n) => <span key={`${i.number}:${n}`}>{i.kind === 'credit' ? 'Kredit ' : 'Kundfaktura '}{i.number} · {i.date}</span>)}</div>)}</section>}</td></tr>}</Fragment>
      })}</tbody>
        <tfoot>
          <tr><th colSpan={3} scope="row">Summa</th><td colSpan={4}>{money(projectAmount)}</td></tr>
          <tr data-remainder={remaining !== null && remaining !== 0}><th colSpan={3} scope="row">Differens</th><td colSpan={4}>{remaining === null ? '–' : money(remaining)}</td></tr>
        </tfoot>
      </table></div>
      {share !== null && (form.rows.some(r => r.caseId !== caseId) || excluded !== 0) && <p className="psi-muted">Projektets andel exkl. moms: {money(share)}</p>}
      <details className="psi-notes"><summary>Intern anteckning{form.notes.trim() ? ' · finns' : ''}</summary><label>Intern anteckning<textarea className={field} rows={2} maxLength={5000} disabled={imported} value={form.notes} onChange={e => edit({ ...form, notes: e.target.value })} /></label></details>
    </fieldset>
    {error && <p role="alert" className="psi-error">{error}</p>}
    {detachError && <p role="alert" className="psi-error">{detachError}</p>}
    {onDetach && financialLocked && <p className="psi-muted" id={`psi-detach-unavailable-${id}`}>Projektkopplingen kan inte tas bort eftersom fakturan används i kundfaktureringen.</p>}
    {recoveryLabel && <button type="button" className="gizmo-text-button" disabled={autosave.busy || uploading || basisBusy} onClick={() => void reloadSaved()}><RefreshCw size={17} />{recoveryLabel}</button>}
    <section className="psi-result" aria-label="Sammanfattning och nästa steg">
      {projectAmount === 0 && excluded !== 0 ? <p>Fakturan belastar inte detta projekt.</p>
        : rows.every(row => row.customerBilling?.mode === 'none') ? <p>Intern projektkostnad utan kunddebitering.</p>
        : fixedOnly ? <p>Kostnaden ingår i fast pris och ger ingen extra kunddebitering.</p> : null}
      {blockers && <p id={`psi-next-${id}`} className="psi-next-status">{blockers}</p>}
    </section>
    </div>
    {originalOpen && <div className="psi-splitter" role="separator" aria-label="Bredd på fakturauppgifter" aria-orientation="vertical" aria-valuemin={35} aria-valuemax={65} aria-valuenow={editShare} tabIndex={0} onKeyDown={e => {
      if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) { e.preventDefault(); setEditShare(value => e.key === 'Home' ? 35 : e.key === 'End' ? 65 : Math.max(35, Math.min(65, value + (e.key === 'ArrowLeft' ? -2 : 2)))) }
    }} onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId) }} onPointerMove={e => {
      if (!e.currentTarget.hasPointerCapture(e.pointerId) || !body.current) return
      const rect = body.current.getBoundingClientRect()
      setEditShare(Math.round(Math.max(35, Math.min(65, (e.clientX - rect.left) / rect.width * 100))))
    }} onPointerUp={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId) }} />}
    {originalPane}</div>
    <footer className="psi-panel-footer">
      {form.identityVersion === 0 && <button type="button" className="gizmo-button" disabled={readOnly || !formValid || financialLocked || basisBusy || uploading} onClick={() => edit({ ...form, identityVersion: 1 })}>Spara fördelning</button>}
      <div role="status" aria-live="polite">{uploading ? 'Laddar upp original…' : autosave.busy ? 'Sparar…' : uploadError || autosave.error || (pendingFile && missing.length ? `Inte uppladdad. Saknas: ${missing.join(', ')}.` : autosave.dirty ? valid(form) ? 'Väntar på sparning…' : 'Fyll i leverantör, nummer, datum och giltiga belopp. Inte sparat.' : pendingFile ? 'Filen väntar på uppladdning.' : autosave.revision() ? 'Sparat' : 'Nytt utkast')}{!autosave.local && <strong> Kan inte lagra lokalt. Lämna inte sidan.</strong>}{autosave.error && <button type="button" className="gizmo-text-button" onClick={() => void autosave.retry()}>Försök igen</button>}</div>
      <div>
        {onDetach && <button type="button" className="gizmo-text-button" disabled={financialLocked || detaching || navigating}
          aria-describedby={financialLocked ? `psi-detach-unavailable-${id}` : undefined} onClick={() => void onDetach()}><Unlink size={17} aria-hidden="true" />{detaching ? 'Kopplar loss…' : 'Koppla loss från projektet'}</button>}
        <button type="button" className="gizmo-text-button" disabled={uploading || basisBusy || detaching} onClick={() => void leave()}>Stäng</button>{more > 0 && <button type="button" className="gizmo-button" disabled={uploading || !!pendingFile || !autosave.revision() || basisBusy} onClick={() => void leave(true)}>Nästa fil ({more})</button>}
      </div>
    </footer>
    </div></div>, document.body)
}
