'use client'
import type { PurchaseSelection } from '@/lib/action-cases/billingFlow'
import ProjectInvoiceReview from './ProjectInvoiceReview'
import { InvoiceStatusNotice, refreshInvoiceStatus } from './InvoiceStatusNotice'
import { confirmedBasisKeys } from '@/lib/action-cases/billingFlow'
import { fileValid, invoiceJson as json } from './SupplierInvoicePanel'
import { InvoiceOriginalImage } from './InvoiceReviewFrame'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Unlink, FileText, Plus, RefreshCw, Search, Upload, X } from 'lucide-react'
import type { ProjectInvoiceWorkspace, SupplierInvoice } from '@/lib/supplier-invoices/contracts'
import { formatInvoiceAmount as money, invoiceSignedAmount } from '@/lib/supplier-invoices/domain'
import { FORTNOX_SUPPLIER_INVOICE_INBOX_ENDPOINT, type FortnoxSupplierInvoiceInboxEntry, type FortnoxSupplierInvoiceInboxWorkspace } from '@/lib/supplier-invoices/fortnoxImportContracts'
import FortnoxSupplierInvoiceOriginals from './FortnoxSupplierInvoiceOriginals'
import { invoiceContribution } from '@/lib/supplier-invoices/economy'
import SupplierInvoicePdfPreview from './SupplierInvoicePdfPreview'
import { DEFAULT_INVOICE_LIST_VIEW, invoiceWorkLabels, projectInvoiceWorkStatus, invoiceTargetKind, projectInvoiceDistribution, projectInvoiceGivenNumber, projectInvoiceHasOriginal, projectInvoiceTargetLabel, readInvoiceListView, sortProjectInvoices, type InvoiceListView, type InvoiceSortField } from '@/lib/supplier-invoices/listView'
import './supplier-invoice-register.css'
import './project-supplier-invoices.css'

function fortnoxTotal({ amountOre, currency }: FortnoxSupplierInvoiceInboxEntry) {
  if (amountOre === null || !/^[A-Z]{3}$/.test(currency)) return '–'
  return new Intl.NumberFormat('sv-SE', { style: 'currency', currency, maximumFractionDigits: 2 }).format(amountOre / 100)
}

export default function ProjectSupplierInvoices({ caseId, active, onDirty, onBasis, onCreate, openInvoiceId, onOpened, basisBlocked = false, items = [] }: { caseId: string; active: boolean; onDirty: (dirty: boolean) => void; onCreate?: (selection: PurchaseSelection) => void; onBasis: (id: string, basisId?: string | string[]) => void; openInvoiceId?: string; onOpened?: () => void; basisBlocked?: boolean; items?: { id: string; estimatedCost: number | null }[] }) {
  const [data, setData] = useState<ProjectInvoiceWorkspace | null>(null), [error, setError] = useState(''), [loading, setLoading] = useState(false)
  const [fortnox, setFortnox] = useState<FortnoxSupplierInvoiceInboxWorkspace | null>(null)
  const [fortnoxReadError, setFortnoxReadError] = useState(false)
  const [detachError, setDetachError] = useState(''), [detachNotice, setDetachNotice] = useState('')
  const [detaching, setDetaching] = useState(false)
  const detachRequest = useRef(false)
  const [search, setSearch] = useState(''), [filter, setFilter] = useState('all'), [page, setPage] = useState(0)
  const [billingFilter, setBillingFilter] = useState('all')
  const [picked, setPicked] = useState<string[]>([])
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
  const load = useCallback(async (force = false) => {
    const current = ++token.current; setLoading(true); setError('')
    try {
      const result = await json(await fetch(`/api/action-cases/${caseId}/supplier-invoices`, { cache: 'no-store', signal: AbortSignal.timeout(30_000) }))
      if (current !== token.current) return
      setData(result)
      if (result.confirmedBases && (force || (result.statusPending && !result.statusFailedAt))) {
        void refreshInvoiceStatus(caseId, force).then(status => {
          if (current !== token.current || !status) return
          setData(previous => previous && previous === result ? { ...previous, confirmedBases: Array.from(confirmedBasisKeys(caseId, status)),
            statusPending: status.pending, statusFailedAt: status.failedAt, statusLastCheck: status.lastCheck } : previous)
        }).catch(() => {
          if (current === token.current) setData(previous => previous && previous === result
            ? { ...previous, statusFailedAt: new Date().toISOString() } : previous)
        })
      }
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
  const refresh = useCallback((force = false) => {
    void load(force)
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
  const common = live.reduce((sum, i) => sum + invoiceSignedAmount(i, projectRows(i).filter(a => !a.itemId && !a.changeId && !a.otherTarget).reduce((s, a) => s + a.amountOre, 0)), 0)
  const otherTotal = live.reduce((sum, i) => sum + invoiceSignedAmount(i, projectRows(i).filter(a => a.otherTarget).reduce((s, a) => s + a.amountOre, 0)), 0)
  const pendingDistribution = live.filter(i => ['unassigned', 'partial'].includes(projectInvoiceDistribution(i, caseId).status)).length
  const confirmed = new Set(data?.confirmedBases)
  const stages = new Map(data?.invoices.map(i => [i.id, projectInvoiceWorkStatus(i, caseId, data.billingProgress?.[i.id], confirmed)]))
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
  }) ?? [], listView, caseId, targets, data?.billingProgress, data?.invoiceImports, confirmed)
  const lastPage = Math.max(0, Math.ceil(list.length / listView.pageSize) - 1), currentPage = Math.min(page, lastPage)
  const closed = data?.status === 'completed' || data?.status === 'cancelled'
  const choose = !!onCreate && !closed
  const billable = choose ? list.filter(i => stages.get(i.id)?.key === 'ready') : []
  const selected = billable.filter(i => picked.includes(i.id))
  const allPicked = !!billable.length && selected.length === billable.length
  const selection = selected.map(i => ({ invoiceId: i.id, revision: i.revision, availableOre: data!.billingProgress![i.id].availableOre ?? 0 }))
  const selectionTotal = selection.reduce((sum, p) => sum + p.availableOre, 0)
  const pickingBlocked = loading || !!editor || basisBlocked || detaching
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
  return <section className="psi sir" aria-label="Inköp" onDragOver={e => { if (!closed && !editor) e.preventDefault() }} onDrop={e => { e.preventDefault(); if (!closed) begin(Array.from(e.dataTransfer.files)) }}>
    <header className="psi-toolbar sir-bar">
      <h3>Inköp</h3>
      <label className="sir-search"><Search size={16} aria-hidden />
        <input type="search" aria-label="Sök leverantör, löpnummer eller fakturanummer" placeholder="Leverantör, löpnr eller fakturanr" value={search} onChange={e => { setPicked([]); setSearch(e.target.value); setPage(0) }} />
      </label>
      <label className="sir-project">
        <select aria-label="Fler fakturafilter" value={billingFilter} onChange={e => { setPicked([]); setBillingFilter(e.target.value); setPage(0) }}>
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
        <button type="button" className="gizmo-text-button" aria-label="Uppdatera leverantörsfakturor" title="Uppdatera" disabled={loading || detaching || !!editor} onClick={() => refresh(true)}><RefreshCw size={16} /></button>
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
    <InvoiceStatusNotice pending={data?.statusPending} failedAt={data?.statusFailedAt} lastCheck={data?.statusLastCheck} />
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
      {!data.billingProgress && <span role="status">Kundfaktureringsstatus är inte tillgänglig. Öppna Underlag och fakturor för kontroll.</span>}
      <div className="sir-tools">
        <div role="group" aria-label="Filtrera fakturor">
          {filterOptions.map(option => <button key={option.key} type="button" data-status={option.status} aria-pressed={filter === option.key}
            onClick={() => { setPicked([]); setFilter(option.key); setPage(0) }}>{option.label}</button>)}
        </div>
        {list.length > listView.pageSize && <nav className="sir-pages" aria-label="Sidindelning för projektets fakturor">
          <button type="button" title="Föregående sida" aria-label="Föregående sida" disabled={!currentPage} onClick={() => setPage(currentPage - 1)}><ChevronLeft size={17} /></button>
          <span>{currentPage + 1} / {lastPage + 1}</span>
          <button type="button" title="Nästa sida" aria-label="Nästa sida" disabled={currentPage >= lastPage} onClick={() => setPage(currentPage + 1)}><ChevronRight size={17} /></button>
        </nav>}
      </div>
      {!!selection.length && <div className="psi-batch" role="group" aria-label="Masshantering av inköp">
        <span role="status">{selection.length} valda · Kundbelopp {money(selectionTotal)} exkl. moms</span>
        <button type="button" className="gizmo-text-button" onClick={() => setPicked([])}>Avmarkera alla</button>
        <button type="button" className="gizmo-button gizmo-primary" disabled={pickingBlocked}
          onClick={() => onCreate?.(selection)}>Skapa fakturaunderlag</button>
      </div>}
      <div className="sir-scroll psi-invoice-list" role="region" aria-label="Projektets fakturalista" tabIndex={0}><table className="sir-table">
        <caption className="sr-only">Projektets leverantörsfakturor, belopp exklusive moms</caption>
        <thead><tr>
          {choose && <th className="psi-pick"><input type="checkbox" aria-label="Välj alla fakturerbara inköp i urvalet"
            checked={allPicked} disabled={pickingBlocked || !billable.length || billable.length > 100}
            ref={input => { if (input) input.indeterminate = !!selection.length && !allPicked }}
            onChange={e => setPicked(e.target.checked ? billable.map(i => i.id) : [])} /></th>}
          {sortHeading('given', 'Löpnr')}{sortHeading('supplier', 'Leverantör')}{sortHeading('number', 'Fakturanr')}{sortHeading('date', 'Fakturadatum')}
          {sortHeading('target', 'Moment / val / ÄTA')}{sortHeading('amount', 'Kostnad exkl. moms')}{sortHeading('billing', 'Status')}
          <th scope="col" title="Fakturans original"><FileText size={15} aria-hidden="true" /><span className="sr-only">Original</span></th>
        </tr></thead>
        <tbody>{list.slice(currentPage * listView.pageSize, (currentPage + 1) * listView.pageSize).map(i => {
        const targetLabel = projectInvoiceTargetLabel(i, caseId, targets)
        const stage = stages.get(i.id)!, status = i.approvalStatus === 'void' ? 'void' : i.approvalStatus === 'disputed' ? 'attention' : stage.key
        const original = hasOriginal(i)
        const reserved = stage.key === 'reserved' || stage.key === 'done'
          ? data.billingProgress?.[i.id]?.bases.filter(b => b.reserved).map(b => b.id) ?? [] : []
        return <tr key={i.id} data-status={status} data-invoice-id={i.id} onClick={() => { if (!detaching) { setDetachError(''); setEditor({ id: i.id, invoice: i, file: null }) } }}>
          {choose && <td className="psi-pick" onClick={e => e.stopPropagation()}>
            {stage.key === 'ready' && <input type="checkbox" aria-label={`Välj ${i.supplierName}, faktura ${i.invoiceNumber}`}
              checked={picked.includes(i.id)} disabled={pickingBlocked || selection.length >= 100 && !picked.includes(i.id)}
              onChange={e => setPicked(e.target.checked ? [...picked, i.id] : picked.filter(id => id !== i.id))} />}
          </td>}
          <td>{givenNumber(i) || '–'}</td>
          <td><button type="button" className="psi-open" title={i.supplierName} aria-label={`Öppna faktura ${i.invoiceNumber} från ${i.supplierName}`} disabled={detaching} onClick={e => { e.stopPropagation(); setDetachError(''); setEditor({ id: i.id, invoice: i, file: null }) }}>{i.supplierName}</button></td>
          <td title={`${i.documentKind === 'credit' ? 'Kreditfaktura ' : ''}${i.invoiceNumber}`}><span className="psi-list-truncate">{i.invoiceNumber}</span></td>
          <td>{i.invoiceDate}</td>
          <td title={targetLabel}><span className="psi-list-truncate">{targetLabel}</span></td>
          <td className="psi-money" title={money(cost(i))}>{money(cost(i))}</td>
          <td>{reserved.length && !basisBlocked && !detaching
            ? <button type="button" className="psi-basis-link" title="Öppna fakturaunderlag"
                aria-label={`${invoiceWorkLabels[stage.key]} · ${i.supplierName} ${i.invoiceNumber}`}
                onClick={event => { event.stopPropagation(); onBasis(i.id, reserved.length === 1 ? reserved[0] : reserved) }}>
                {invoiceWorkLabels[stage.key]}</button>
            : invoiceWorkLabels[stage.key]}</td>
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
        <div><dt>Ej momentfördelat</dt><dd>{money(common)}</dd></div>
        <div><dt>Original saknas</dt><dd>{missingCount} {missingCount === 1 ? 'faktura' : 'fakturor'}</dd></div>
      </dl>
      <details className="psi-economy"><summary>Kostnader per moment och ÄTA</summary><div className="psi-table-wrap"><table><thead><tr><th>Moment / val / ÄTA</th><th>Intern kalkyl exkl. moms</th><th>Kundpris exkl. moms</th><th>Leverantörskostnad exkl. moms</th><th>Skillnad kalkyl/utfall</th><th>Bidrag hittills exkl. moms</th><th>Marginal hittills</th></tr></thead><tbody>{targets.map(t => {
        const estimate = items.find(i => i.id === t.id)?.estimatedCost, estimateOre = estimate == null ? null : Math.round(estimate * 100)
        const actual = live.reduce((sum, i) => sum + invoiceSignedAmount(i, projectRows(i).filter(a => (a.changeId || a.itemId) === t.id).reduce((s, a) => s + a.amountOre, 0)), 0)
        const price = data.customerPrices?.[t.id]
        const hasCosts = live.some(i => projectRows(i).some(a => (a.changeId || a.itemId) === t.id))
        const contribution = invoiceContribution(price?.netOre, actual, hasCosts)
        return <tr key={`${t.kind}:${t.id}`}><th>{t.kind === 'change' ? 'ÄTA · ' : t.kind === 'choice' ? 'Val/tillval · ' : ''}{t.title}</th><td className="psi-money">{estimateOre === null ? '—' : money(estimateOre)}</td><td className="psi-money" title={price?.label}>{price?.netOre == null ? price?.label || 'Pris saknas' : <>{money(price.netOre)}<small className="psi-price-source">{price.label}</small></>}</td><td className="psi-money">{money(actual)}</td><td className="psi-money">{estimateOre === null ? '—' : money(estimateOre - actual)}</td><td className="psi-money">{contribution.contributionOre === null ? '—' : money(contribution.contributionOre)}</td><td className="psi-money">{contribution.marginPercent === null ? '—' : `${contribution.marginPercent.toLocaleString('sv-SE', { maximumFractionDigits: 1 })} %`}</td></tr>
      })}{live.some(i => projectRows(i).some(a => a.otherTarget)) && <tr><th>Övrigt</th><td /><td /><td className="psi-money">{money(otherTotal)}</td><td /><td /><td /></tr>}<tr><th>Ej momentfördelat</th><td /><td /><td className="psi-money">{money(common)}</td><td /><td /><td /></tr><tr><th>Summa projektkostnad</th><td /><td /><td className="psi-money">{money(total)}</td><td /><td /><td /></tr></tbody></table></div><p className="psi-muted">Bidrag och marginal jämför kundpriset med hittills registrerade leverantörskostnader, exklusive moms. Eget arbete och framtida kostnader ingår inte; detta är inte slutvinst. Saknade eller löpande kundpriser ger ingen marginal. Alternativa kundförslag summeras inte till ett gemensamt kundpris.</p></details>
    </>}
    {originalInvoice && <InvoiceOriginalDialog invoice={originalInvoice} entry={data?.invoiceImports?.[originalInvoice.id]} onClose={() => setOriginalInvoice(null)} />}
    {editor && data && <ProjectInvoiceReview key={editor.id} canManageRegister={fortnox || fortnoxReadError ? canDetach : undefined} {...editor} navigation={navigation} caseId={caseId} workspace={{ ...data, targets }} more={queued.length} basisBlocked={basisBlocked}
      onDetach={canDetach && editorFortnox && editorFortnox.canMove !== false ? () => detach(editorFortnox) : undefined} detaching={detaching} detachError={detachError}
      onDirty={value => { dirty.current = value; onDirty(value) }}
      onSaved={(invoice, fresh) => setData(d => fresh ?? (d ? { ...d, invoices: d.invoices.some(i => i.id === invoice.id) ? d.invoices.map(i => i.id === invoice.id ? invoice : i) : [invoice, ...d.invoices] } : d))}
      onBasis={(id, basisId) => { setEditor(null); onBasis(id, basisId); void load() }}
      onClose={() => { setEditor(null); dirty.current = false; onDirty(false); setDetachError(''); refresh() }}
      onNext={() => { const next = queued[0]; setQueued(q => q.slice(1)); setEditor({ id: crypto.randomUUID(), invoice: null, file: next }) }} />}
  </section>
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
        {files.length > 1 && <select aria-label="Välj original" className="psi-field" value={file.id} onChange={event => setFileId(event.target.value)}>
          {files.map(f => <option key={f.id} value={f.id}>{f.fileName}</option>)}
        </select>}
        {file.contentType === 'application/pdf' ? <SupplierInvoicePdfPreview key={file.id} source={source} />
          : <InvoiceOriginalImage key={file.id} source={source} name={file.fileName} />}
      </> : <p role="alert">Original saknas.</p>}
    </div>
  </dialog>
}
