'use client'
import { useProjectSaveProtection } from './ProjectSaveProtection'
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Check, Download, ExternalLink, FileText, PanelRightClose, PanelRightOpen, Plus, RefreshCw, Search, Trash2, Upload } from 'lucide-react'
import { createPortal } from 'react-dom'
import type { ProjectInvoiceWorkspace, SupplierInvoice } from '@/lib/supplier-invoices/contracts'
import { formatInvoiceAmount as money, parseInvoiceAmount, invoiceSignedAmount } from '@/lib/supplier-invoices/domain'
import { projectInvoiceForm as formOf, parseProjectInvoice, projectInvoiceWholeAmount, projectInvoiceRecoveryLabel, type ProjectInvoiceForm as Form, type ProjectInvoiceRow as Row } from '@/lib/supplier-invoices/projectDistribution'
import { invoiceContribution } from '@/lib/supplier-invoices/economy'
import { useQuestionAutosave } from './useQuestionAutosave'
import { supplierCustomerBillingIssues, type SupplierCustomerBilling } from '@/lib/supplier-invoices/customerBilling'
import SupplierInvoicePdfPreview from './SupplierInvoicePdfPreview'
import { DEFAULT_INVOICE_LIST_VIEW, distributionLabels, invoiceApprovalLabels, invoiceTargetKind, projectInvoiceDistribution, projectInvoiceTargetLabel, readInvoiceListView, sortProjectInvoices, type InvoiceListView, type InvoiceSortField } from '@/lib/supplier-invoices/listView'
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

export default function ProjectSupplierInvoices({ caseId, active, onDirty, onBasis, basisBlocked = false, items = [] }: { caseId: string; active: boolean; onDirty: (dirty: boolean) => void; onBasis: (id: string) => void; basisBlocked?: boolean; items?: { id: string; estimatedCost: number | null }[] }) {
  const [data, setData] = useState<ProjectInvoiceWorkspace | null>(null), [error, setError] = useState(''), [loading, setLoading] = useState(false)
  const [search, setSearch] = useState(''), [filter, setFilter] = useState('all'), [page, setPage] = useState(0)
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
  function sortBy(field: InvoiceSortField) { changeView({ ...listView, field, direction: listView.field === field ? listView.direction === 'asc' ? 'desc' : 'asc' : ['date', 'amount'].includes(field) ? 'desc' : 'asc' }) }
  function sortHeading(key: InvoiceSortField, label: string) {
    const sorted = listView.field === key
    const Icon = sorted ? listView.direction === 'asc' ? ArrowUp : ArrowDown : ArrowUpDown
    return <th scope="col" aria-sort={sorted ? listView.direction === 'asc' ? 'ascending' : 'descending' : 'none'}><button type="button" className="psi-sort" onClick={() => sortBy(key)} title={`Sortera efter ${label.toLocaleLowerCase('sv')}`}><span>{label}</span><Icon size={13} aria-hidden="true" /></button></th>
  }
  const [recovery, setRecovery] = useState<string | null>(null)
  const [editor, setEditor] = useState<{ id: string; invoice: SupplierInvoice | null; file: File | null } | null>(null), [queued, setQueued] = useState<File[]>([])
  const token = useRef(0), input = useRef<HTMLInputElement>(null), dirty = useRef(false)
  useEffect(() => { if (!editor) { dirty.current = false; onDirty(false) } }, [editor, onDirty])
  const load = useCallback(async () => {
    const current = ++token.current; setLoading(true); setError('')
    try {
      const result = await json(await fetch(`/api/action-cases/${caseId}/supplier-invoices`, { cache: 'no-store', signal: AbortSignal.timeout(30_000) }))
      if (current !== token.current) return
      setData(result)
      try { setRecovery(localStorage.getItem(`supplier-invoice:${result.userId}:${caseId}:pending`)) } catch { /* Local draft support is optional. */ }
    }
    catch (e) { if (current === token.current) setError((e as Error).message) } finally { if (current === token.current) setLoading(false) }
  }, [caseId])
  useEffect(() => { if (active && !dirty.current) void load(); return () => { token.current++ } }, [active, load])
  function begin(files: File[] = []) {
    if (editor || !data) return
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
  const list = sortProjectInvoices(data?.invoices.filter(i => {
    const distribution = projectInvoiceDistribution(i, caseId).status
    return `${i.supplierName} ${i.invoiceNumber}`.toLocaleLowerCase('sv').includes(search.trim().toLocaleLowerCase('sv')) &&
      (filter === 'all' || filter === 'unassigned' && i.approvalStatus !== 'void' && ['unassigned', 'partial'].includes(distribution) || filter === 'partial' && i.approvalStatus !== 'void' && distribution === 'partial'
        || filter === 'assigned' && i.approvalStatus !== 'void' && distribution === 'assigned' || filter === 'missing' && !i.attachments.length || filter === 'credit' && i.documentKind === 'credit')
  }) ?? [], listView, caseId, targets)
  const lastPage = Math.max(0, Math.ceil(list.length / listView.pageSize) - 1), currentPage = Math.min(page, lastPage)
  const closed = data?.status === 'completed' || data?.status === 'cancelled'
  const invoiceIndex = editor?.invoice ? list.findIndex(i => i.id === editor.id) : -1
  const navigation = invoiceIndex < 0 ? undefined : {
    position: invoiceIndex + 1, total: list.length,
    previous: list[invoiceIndex - 1]?.id, next: list[invoiceIndex + 1]?.id,
    open: (id: string) => {
      const invoice = data?.invoices.find(i => i.id === id)
      if (!invoice) return
      dirty.current = false; onDirty(false)
      setPage(Math.floor(list.findIndex(i => i.id === id) / listView.pageSize))
      setEditor({ id, invoice, file: null })
    },
  }
  return <section className="psi" aria-label="Leverantörsfakturor" onDragOver={e => { if (!closed && !editor) e.preventDefault() }} onDrop={e => { e.preventDefault(); if (!closed) begin(Array.from(e.dataTransfer.files)) }}>
    <header className="psi-toolbar"><h3>Leverantörsfakturor</h3><div><button type="button" className="gizmo-text-button" aria-label="Uppdatera leverantörsfakturor" title="Uppdatera" disabled={loading || !!editor} onClick={() => void load()}><RefreshCw size={17} /></button><button type="button" className="gizmo-button" disabled={!data || !!editor || closed} onClick={() => input.current?.click()}><Upload size={17} />Lägg till fakturor</button><button type="button" className="gizmo-text-button" disabled={!data || !!editor || closed} onClick={() => begin()}><Plus size={17} />Registrera</button></div></header>
    <input ref={input} type="file" accept=".pdf,.jpg,.jpeg,.png,.webp" multiple hidden onChange={e => { begin(Array.from(e.target.files ?? [])); e.target.value = '' }} />
    {recovery && data && !editor && <button type="button" className="gizmo-button" onClick={() => { setEditor({ id: recovery, invoice: data.invoices.find(i => i.id === recovery) ?? null, file: null }); setRecovery(null); setError('') }}>Öppna osparat fakturautkast</button>}
    {error && <p role="alert" className="psi-error">{error}<button type="button" className="gizmo-text-button" onClick={() => void load()}>Försök igen</button></p>}
    {loading && !data && <p role="status">Hämtar fakturor…</p>}
    {data && <>
      <dl className="psi-summary"><div><dt>Leverantörskostnad exkl. moms</dt><dd>{money(total)}</dd></div><div><dt>Gemensamt / ej momentfördelat</dt><dd>{money(common)}</dd></div><div><dt>Original saknas</dt><dd>{live.filter(i => !i.attachments.length).length} fakturor</dd></div></dl>
      <div className="psi-filters"><label><Search size={17} /><input aria-label="Sök leverantör eller fakturanummer" placeholder="Leverantör eller fakturanummer" value={search} onChange={e => { setSearch(e.target.value); setPage(0) }} /></label><select aria-label="Filtrera fakturor" className={field} value={filter} onChange={e => { setFilter(e.target.value); setPage(0) }}><option value="all">Alla fakturor</option><option value="unassigned">Kvar att fördela ({pendingDistribution})</option><option value="partial">Delvis fördelade</option><option value="assigned">Fördelade</option><option value="missing">Original saknas</option><option value="credit">Kreditfakturor</option></select></div>
      <div className="psi-list-meta"><span role="status">{list.length} fakturor · {pendingDistribution} kvar att fördela</span><label>Rader per sida<select className={field} aria-label="Fakturor per sida" value={listView.pageSize} onChange={e => changeView({ ...listView, pageSize: Number(e.target.value) as InvoiceListView['pageSize'] })}>{[25, 50, 100].map(n => <option key={n} value={n}>{n}</option>)}</select></label></div>
      <div className="psi-table-wrap psi-invoice-list" role="region" aria-label="Projektets fakturalista" tabIndex={0}><table>
        <caption className="sr-only">Projektets leverantörsfakturor, belopp exklusive moms</caption>
        <colgroup><col className="psi-list-supplier" /><col className="psi-list-number" /><col className="psi-list-date" /><col className="psi-list-amount" /><col className="psi-list-status" /><col /><col className="psi-list-review" /><col className="psi-list-original" /></colgroup>
        <thead><tr>{sortHeading('supplier', 'Leverantör')}{sortHeading('number', 'Fakturanr')}{sortHeading('date', 'Fakturadatum')}{sortHeading('amount', 'Projektkostnad exkl. moms')}{sortHeading('distribution', 'Fördelning')}{sortHeading('target', 'Moment / val / ÄTA')}{sortHeading('review', 'Granskning')}<th scope="col" title="Fakturans original"><FileText size={15} aria-hidden="true" /><span className="sr-only">Original</span></th></tr></thead>
        <tbody>{list.slice(currentPage * listView.pageSize, (currentPage + 1) * listView.pageSize).map(i => {
        const distribution = projectInvoiceDistribution(i, caseId), targetLabel = projectInvoiceTargetLabel(i, caseId, targets)
        return <tr key={i.id} data-invoice-id={i.id} onClick={() => setEditor({ id: i.id, invoice: i, file: null })}>
          <td><button type="button" className="psi-open" title={i.supplierName} aria-label={`Öppna faktura ${i.invoiceNumber} från ${i.supplierName}`} onClick={e => { e.stopPropagation(); setEditor({ id: i.id, invoice: i, file: null }) }}>{i.supplierName}</button></td>
          <td title={`${i.documentKind === 'credit' ? 'Kreditfaktura ' : ''}${i.invoiceNumber}`}><span className="psi-list-truncate">{i.documentKind === 'credit' ? 'K · ' : ''}{i.invoiceNumber}</span></td>
          <td>{i.invoiceDate}</td><td className="psi-money">{money(cost(i))}</td>
          <td><span className={`psi-distribution psi-distribution-${distribution.status}`} title={`${money(distribution.remainingOre)} exkl. moms saknar moment, val/tillval eller ÄTA i detta projekt. Fördelning är inte granskning eller kunddebitering.`}>{distributionLabels[distribution.status]}</span></td>
          <td title={targetLabel}><span className="psi-list-truncate">{targetLabel}</span></td>
          <td className={`psi-review-${i.approvalStatus}`}>{invoiceApprovalLabels[i.approvalStatus]}</td>
          <td title={i.attachments.length ? 'Original finns' : 'Original saknas'}>{i.attachments.length ? <FileText size={15} aria-label="Original finns" /> : <span aria-label="Original saknas">–</span>}</td>
        </tr>
      })}</tbody></table></div>
      {!list.length && <p className="psi-empty">{search || filter !== 'all' ? 'Inga fakturor matchar urvalet.' : 'Inga leverantörsfakturor registrerade.'}</p>}
      {list.length > listView.pageSize && <nav className="psi-pagination" aria-label="Sidindelning för projektets fakturor"><span>{currentPage * listView.pageSize + 1}–{Math.min((currentPage + 1) * listView.pageSize, list.length)} av {list.length}</span><div><button type="button" className="gizmo-text-button" title="Föregående sida" aria-label="Föregående sida" disabled={!currentPage} onClick={() => setPage(currentPage - 1)}><ChevronLeft size={17} /></button><span>{currentPage + 1} / {lastPage + 1}</span><button type="button" className="gizmo-text-button" title="Nästa sida" aria-label="Nästa sida" disabled={currentPage >= lastPage} onClick={() => setPage(currentPage + 1)}><ChevronRight size={17} /></button></div></nav>}
      <details className="psi-economy"><summary>Kostnader per moment och ÄTA</summary><div className="psi-table-wrap"><table><thead><tr><th>Moment / val / ÄTA</th><th>Intern kalkyl exkl. moms</th><th>Kundpris exkl. moms</th><th>Leverantörskostnad exkl. moms</th><th>Skillnad kalkyl/utfall</th><th>Bidrag hittills exkl. moms</th><th>Marginal hittills</th></tr></thead><tbody>{targets.map(t => {
        const estimate = items.find(i => i.id === t.id)?.estimatedCost, estimateOre = estimate == null ? null : Math.round(estimate * 100)
        const actual = live.reduce((sum, i) => sum + invoiceSignedAmount(i, projectRows(i).filter(a => (a.changeId || a.itemId) === t.id).reduce((s, a) => s + a.amountOre, 0)), 0)
        const price = data.customerPrices?.[t.id]
        const hasCosts = live.some(i => projectRows(i).some(a => (a.changeId || a.itemId) === t.id))
        const contribution = invoiceContribution(price?.netOre, actual, hasCosts)
        return <tr key={`${t.kind}:${t.id}`}><th>{t.kind === 'change' ? 'ÄTA · ' : t.kind === 'choice' ? 'Val/tillval · ' : ''}{t.title}</th><td className="psi-money">{estimateOre === null ? '—' : money(estimateOre)}</td><td className="psi-money" title={price?.label}>{price?.netOre == null ? price?.label || 'Pris saknas' : <>{money(price.netOre)}<small className="psi-price-source">{price.label}</small></>}</td><td className="psi-money">{money(actual)}</td><td className="psi-money">{estimateOre === null ? '—' : money(estimateOre - actual)}</td><td className="psi-money">{contribution.contributionOre === null ? '—' : money(contribution.contributionOre)}</td><td className="psi-money">{contribution.marginPercent === null ? '—' : `${contribution.marginPercent.toLocaleString('sv-SE', { maximumFractionDigits: 1 })} %`}</td></tr>
      })}<tr><th>Gemensamt / ej momentfördelat</th><td /><td /><td className="psi-money">{money(common)}</td><td /><td /><td /></tr><tr><th>Summa projektkostnad</th><td /><td /><td className="psi-money">{money(total)}</td><td /><td /><td /></tr></tbody></table></div><p className="psi-muted">Bidrag och marginal jämför kundpriset med hittills registrerade leverantörskostnader, exklusive moms. Eget arbete och framtida kostnader ingår inte; detta är inte slutvinst. Saknade eller löpande kundpriser ger ingen marginal. Alternativa kundförslag summeras inte till ett gemensamt kundpris.</p></details>
    </>}
    {editor && data && <ProjectSupplierInvoicePanel key={editor.id} {...editor} navigation={navigation} caseId={caseId} workspace={{ ...data, targets }} more={queued.length} basisBlocked={basisBlocked} onDirty={value => { dirty.current = value; onDirty(value) }} onSaved={(invoice, fresh) => setData(d => fresh ?? (d ? { ...d, invoices: d.invoices.some(i => i.id === invoice.id) ? d.invoices.map(i => i.id === invoice.id ? invoice : i) : [invoice, ...d.invoices] } : d))} onBasis={id => { setEditor(null); onBasis(id); void load() }} onClose={() => { setEditor(null); dirty.current = false; onDirty(false); void load() }} onNext={() => { const next = queued[0]; setQueued(q => q.slice(1)); setEditor({ id: crypto.randomUUID(), invoice: null, file: next }) }} />}
  </section>
}

function ProjectSupplierInvoicePanel({ id, invoice, file, caseId, workspace, more, basisBlocked, onDirty, onSaved, onClose, onNext, onBasis, navigation }: { id: string; invoice: SupplierInvoice | null; file: File | null; caseId: string; workspace: ProjectInvoiceWorkspace; more: number; basisBlocked: boolean; onDirty: (value: boolean) => void; onSaved: (invoice: SupplierInvoice, fresh?: ProjectInvoiceWorkspace) => void; onClose: () => void; onNext: () => void; onBasis: (id: string) => void; navigation?: { position: number; total: number; previous?: string; next?: string; open: (id: string) => void } }) {
  const parsed = (value: Form) => parseProjectInvoice(value, caseId)
  const [form, setForm] = useState<Form>(() => formOf(invoice, caseId)), [files, setFiles] = useState(invoice?.attachments ?? [])
  const [pendingFile, setPendingFile] = useState<File | null>(file), [uploading, setUploading] = useState(false), [uploadError, setUploadError] = useState(''), [error, setError] = useState('')
  const [preview, setPreview] = useState(''), [basisBusy, setBasisBusy] = useState(false)
  const [navigating, setNavigating] = useState(false)
  const [originalOpen, setOriginalOpen] = useState(true), [editShare, setEditShare] = useState(46)
  const body = useRef<HTMLDivElement>(null)
  const navigationBusy = useRef(false)
  async function navigate(target: string | undefined) {
    if (!target || !navigation || navigationBusy.current || uploadingRef.current || basisBusy || pendingFile || more) return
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
  useEffect(() => { const restored = aRef.current.seed(`supplier-invoice:${workspace.userId}:${caseId}:${id}`, formOf(invoice, caseId), invoice?.revision ?? 0); if (restored) setForm(restored) }, [caseId, id, invoice, workspace.userId])
  // Existing rows acquire stable identifiers only when the invoice is actually edited.
  useEffect(() => { onDirty(autosave.dirty || autosave.busy || uploading || !!pendingFile || basisBusy) }, [autosave.dirty, autosave.busy, uploading, pendingFile, basisBusy, onDirty])
  useEffect(() => {
    const key = `supplier-invoice:${workspace.userId}:${caseId}:pending`
    try { if (autosave.dirty) localStorage.setItem(key, id); else if (localStorage.getItem(key) === id) localStorage.removeItem(key) } catch { /* The queue reports local persistence failures separately. */ }
  }, [autosave.dirty, caseId, id, workspace.userId])
  useEffect(() => {
    const old = document.body.style.overflow, focus = document.activeElement as HTMLElement | null
    document.body.style.overflow = 'hidden'; panel.current?.querySelector<HTMLElement>('button')?.focus()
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
  const readOnly = workspace.status === 'completed' || workspace.status === 'cancelled' || invoice?.source === 'fortnox'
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
    if (uploadingRef.current || basisBusy) return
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
  const excluded = parseInvoiceAmount(form.excluded ?? '0') ?? 0
  const remaining = (net ?? 0) - form.rows.reduce((sum, r) => sum + (parseInvoiceAmount(r.amount) ?? 0), 0) - excluded
    - (form.projectExclusions ?? []).filter(e => e.caseId !== caseId).reduce((sum, e) => sum + e.amountOre, 0)
  const rows = form.rows.filter(r => r.caseId === caseId)
  const projectAmount = rows.reduce((s, r) => s + (parseInvoiceAmount(r.amount) ?? 0), 0)
  const target = (row: Row) => workspace.targets.find(t => t.id === (row.changeId || row.itemId))
  const formValid = valid(form)
  const recoveryLabel = projectInvoiceRecoveryLabel(autosave.error, autosave.dirty, formValid)
  const saved = autosave.revision() > 0 && !autosave.dirty && !autosave.busy && !autosave.error && !pendingFile && !uploading && !uploadError
  const assigned = rows.every(r => r.itemId || r.changeId)
  const fixedOnly = rows.length > 0 && rows.every(r => target(r)?.mode === 'fixed')
  const billingIssues = rows.flatMap(row => supplierCustomerBillingIssues(row.customerBilling))
  const blockers = missing.length ? `Fyll i ${missing.join(', ')}.` : excluded > 0 && !form.exclusionDescription?.trim() ? 'Beskriv den del som inte avser projektet.' : !formValid ? 'Projektets fördelning och belopp utanför projektet ska tillsammans stämma med fakturans netto.' : billingIssues[0] || uploadError || autosave.error || (uploading ? 'Originalet laddas upp.' : autosave.busy || autosave.dirty ? 'Vänta tills fakturan är sparad.' : pendingFile ? 'Originalet väntar på uppladdning.' : !files.length ? 'Lägg till fakturans original före kunddebitering.' : basisBlocked ? 'Spara pågående ändringar i faktureringen först.' : '')
  const registrationStatus = form.approvalStatus === 'approved' ? 'Granskad' : form.approvalStatus === 'void' ? 'Makulerad' : form.approvalStatus === 'disputed' ? 'Bestridd' : 'Registrerad'
  async function reviewBasis() {
    if (basisBlocked) { setError('Spara eller återställ pågående ändringar i Fakturaunderlag först.'); return }
    setBasisBusy(true); setError('')
    try {
      if (form.identityVersion === 0) {
        const upgraded = { ...form, identityVersion: 1 }
        setForm(upgraded); autosave.change(upgraded)
      }
      if (await autosave.flush()) { clearPendingDraft(); onBasis(id) }
    } catch (e) { setError((e as Error).message) } finally { setBasisBusy(false) }
  }
  const original = preview || (files[0] ? `/api/supplier-invoices/${id}/attachments/${files[0].id}?inline=1` : '')
  const originalPdf = pendingFile ? /\.pdf$/i.test(pendingFile.name) : files[0]?.contentType === 'application/pdf'
  const originalPane = <aside className="psi-original" id={`psi-original-${id}`} aria-label="Fakturans original" hidden={!originalOpen}>
      <header><strong>Fakturans original</strong><div>{original && <><a href={files[0] && !pendingFile ? `/api/supplier-invoices/${id}/attachments/${files[0].id}` : original} download={pendingFile?.name} className="gizmo-text-button" title="Ladda ner original" aria-label="Ladda ner original"><Download size={17} /></a><a href={original} target="_blank" rel="noreferrer" className="gizmo-text-button" title="Öppna original" aria-label="Öppna original"><ExternalLink size={17} /></a></>}</div></header>
      {pendingFile || original ? originalPdf ? <SupplierInvoicePdfPreview source={pendingFile || original} /> : <img src={original} alt="Fakturans original" /> : <div className="psi-no-original"><FileText size={32} /><p>Original saknas</p></div>}
      <input type="file" ref={fileInput} accept=".pdf,.jpg,.jpeg,.png,.webp" hidden onChange={e => { const f = e.target.files?.[0]; if (f && fileValid(f)) { setPendingFile(f); setUploadError('') } else if (f) setUploadError('Välj PDF eller bild, högst 4 MB.'); e.target.value = '' }} />
      <button type="button" className="gizmo-text-button" disabled={readOnly || uploading || files.length >= 20} onClick={() => fileInput.current?.click()}><Upload size={17} />{files.length ? 'Lägg till bilaga' : 'Välj original'}</button>
      {pendingFile && <p role="status">{pendingFile.name} · {uploading ? 'Laddar upp…' : 'Vald fil, inte uppladdad'}{!uploading && <span className="psi-pending-details">{missing.length > 0 ? `Fyll i ${missing.join(', ')}. ` : ''}Originalet laddas upp när fakturauppgifterna och fördelningen är sparade.</span>}</p>}
      {!pendingFile && files.length > 0 && <p className="psi-linked"><Check size={15} /> Original uppladdat</p>}
      {uploadError && <p role="alert" className="psi-error">{uploadError}<button type="button" className="gizmo-text-button" disabled={uploading || autosave.busy} onClick={() => void upload()}>Försök ladda upp igen</button></p>}
      {files.map(f => <a key={f.id} href={`/api/supplier-invoices/${id}/attachments/${f.id}`} target="_blank" rel="noreferrer">{f.fileName}</a>)}
    </aside>
  return createPortal(<div className="psi-overlay uppdrag-scope"><div ref={panel} className="psi-panel gizmo-workspace" role="dialog" aria-modal="true" aria-labelledby={`psi-title-${id}`}>
    <header className="psi-panel-header"><button type="button" className="gizmo-text-button psi-back" aria-label="Stäng faktura" title="Till fakturalistan" onClick={() => void leave()} disabled={uploading || basisBusy || navigating}><ArrowLeft size={19} /><span>Fakturalista</span></button><div className="psi-invoice-title"><small>Gizmo · Leverantörsfaktura{form.invoiceNumber ? ` · ${form.invoiceNumber}` : ''}{more ? ` · ${more} filer i kö` : ''}</small><h2 id={`psi-title-${id}`}>{form.supplierName || pendingFile?.name || 'Ny faktura'}</h2></div><span className="psi-registration-status">{autosave.revision() ? registrationStatus : 'Nytt utkast'}</span><div className="psi-invoice-navigation">{navigation && <nav aria-label="Bläddra mellan leverantörsfakturor"><button type="button" className="gizmo-text-button" aria-label="Föregående faktura" title="Föregående faktura" disabled={!navigation.previous || navigating || uploading || basisBusy || !!pendingFile || more > 0} onClick={() => void navigate(navigation.previous)}><ChevronLeft size={20} /></button><span aria-live="polite">{navigation.position} / {navigation.total}</span><button type="button" className="gizmo-text-button" aria-label="Nästa faktura" title="Nästa faktura" disabled={!navigation.next || navigating || uploading || basisBusy || !!pendingFile || more > 0} onClick={() => void navigate(navigation.next)}><ChevronRight size={20} /></button></nav>}<button type="button" className="gizmo-text-button" aria-label={originalOpen ? 'Dölj original' : 'Visa original'} title={originalOpen ? 'Dölj original' : 'Visa original'} aria-expanded={originalOpen} aria-controls={`psi-original-${id}`} onClick={() => setOriginalOpen(value => !value)}>{originalOpen ? <PanelRightClose size={19} /> : <PanelRightOpen size={19} />}<span>Original</span></button></div></header>
    <div ref={body} className={`psi-panel-body${originalOpen ? '' : ' psi-original-hidden'}`} style={{ '--psi-edit-share': `${editShare}%` } as CSSProperties}>
    <div className="psi-edit"><fieldset disabled={readOnly || basisBusy || navigating}><legend>Fakturauppgifter</legend><div className="psi-fields"><label>Leverantör<input className={field} maxLength={200} disabled={financialLocked} value={form.supplierName} onChange={e => edit({ ...form, supplierName: e.target.value })} /></label><label>Fakturanummer<input className={field} maxLength={100} disabled={financialLocked} value={form.invoiceNumber} onChange={e => edit({ ...form, invoiceNumber: e.target.value })} /></label><label>Fakturadatum<input className={field} type="date" disabled={financialLocked} value={form.invoiceDate} onChange={e => edit({ ...form, invoiceDate: e.target.value })} /></label><label>Belopp exkl. moms<input className={field} inputMode="decimal" disabled={financialLocked} value={form.net} onChange={e => edit({ ...form, net: e.target.value })} /></label><label>Momsbelopp<input className={field} inputMode="decimal" disabled={financialLocked} value={form.vat} onChange={e => edit({ ...form, vat: e.target.value })} /></label><div className="psi-gross"><small>Totalt inkl. moms</small><strong>{net === null || vat === null ? 'Belopp saknas' : money((net + vat) * (form.documentKind === 'credit' ? -1 : 1))}</strong></div></div>
      <details><summary>Fakturatyp och rättning</summary><label>Typ<select className={field} value={form.documentKind} disabled={financialLocked} onChange={e => edit({ ...form, documentKind: e.target.value as Form['documentKind'], creditReferenceInvoiceId: null })}><option value="invoice">Faktura</option><option value="credit">Kreditfaktura</option></select></label>{form.documentKind === 'credit' && <label>Krediterar faktura<select className={field} disabled={financialLocked} value={form.creditReferenceInvoiceId ?? ''} onChange={e => edit({ ...form, creditReferenceInvoiceId: e.target.value || null })}><option value="">Ingen referens vald</option>{workspace.invoices.filter(i => i.id !== id && i.documentKind === 'invoice' && i.approvalStatus !== 'void').map(i => <option key={i.id} value={i.id}>{i.supplierName} · {i.invoiceNumber}</option>)}</select></label>}<label>Granskning<select className={field} disabled={financialLocked} value={form.approvalStatus} onChange={e => edit({ ...form, approvalStatus: e.target.value as Form['approvalStatus'] })}><option value="registered">Registrerad</option><option value="approved">Granskad</option><option value="disputed">Bestridd</option><option value="void">Makulerad</option></select></label></details>
      <div className="psi-allocation-heading"><h3>Fördelning <small>exkl. moms</small></h3><div className="psi-segment" role="group" aria-label="Fördelningssätt">{(['whole', 'split'] as const).map(value => <button type="button" key={value} aria-pressed={form.distribution === value} disabled={financialLocked || value === 'whole' && rows.length > 1} onClick={() => edit({ ...form, distribution: value })}>{value === 'whole' ? 'Hela projektbeloppet' : 'Dela upp beloppet'}</button>)}</div></div>
      {(workspace.projectExclusionsAvailable || form.projectExclusions?.length) ? <details className="psi-exclusion"><summary>Avser inte detta projekt{excluded > 0 ? ` · ${money(excluded)}` : ''}</summary><div className="psi-fields"><label>Belopp utanför projektet exkl. moms<input className={field} inputMode="decimal" disabled={financialLocked || !workspace.projectExclusionsAvailable} value={form.excluded ?? '0'} onChange={e => edit({ ...form, excluded: e.target.value || '0' })} /></label><label>Vad avser beloppet?<input className={field} maxLength={500} disabled={financialLocked || !workspace.projectExclusionsAvailable} value={form.exclusionDescription ?? ''} onChange={e => edit({ ...form, exclusionDescription: e.target.value })} /></label></div></details> : null}
      {excluded > 0 && <p className="psi-muted">{money(excluded)} ligger utanför projektets kostnader och kunddebitering. Ingen fördelning till ett annat projekt görs.</p>}
      {!assigned && projectAmount > 0 && <p className="psi-muted">Gemensam kostnad räknas i projektets utfall, men inte på ett särskilt moment eller ÄTA.</p>}
      {form.rows.some(r => r.caseId !== caseId) && <p className="psi-muted">{money(form.rows.filter(r => r.caseId !== caseId).reduce((sum, r) => sum + (parseInvoiceAmount(r.amount) ?? 0), 0))} är fördelat till andra projekt och lämnas oförändrat.</p>}
      <table className="psi-allocation-table" aria-label="Kostnadsfördelning exklusive moms"><colgroup><col className="psi-target-column" /><col className="psi-category-column" /><col className="psi-description-column" /><col className="psi-amount-column" /><col className="psi-action-column" /></colgroup><thead><tr><th scope="col">Moment eller ÄTA</th><th scope="col">Kostnadsslag</th><th scope="col">Beskrivning</th><th scope="col">Belopp exkl. moms</th><th scope="col"><span className="sr-only">Åtgärder</span></th></tr></thead><tbody>{rows.map(row => {
        const oldLink = linked.find(l => l.allocationId === row.id)
        return <tr className="psi-allocation" key={row.id}>
          <td><label><span className="psi-cell-label">Moment, val eller ÄTA</span><select className={field} value={row.changeId ? `change:${row.changeId}` : row.itemId ? `item:${row.itemId}` : ''} disabled={protectedIds.has(row.id)} onChange={e => { const [kind, id] = e.target.value.split(':'); edit({ ...form, rows: form.rows.map(r => r.id === row.id ? { ...r, itemId: kind === 'item' ? id : null, changeId: kind === 'change' ? id : null } : r) }) }}><option value="">Gemensamt / ej momentfördelat</option>{row.itemId && !target(row) && <option value={`item:${row.itemId}`}>Tidigare moment</option>}{row.changeId && !target(row) && <option value={`change:${row.changeId}`}>Tidigare val/tillval eller ÄTA</option>}{([['item', 'Moment'], ['choice', 'Val och tillval'], ['change', 'ÄTA-arbeten']] as const).map(([kind, label]) => workspace.targets.some(t => t.kind === kind) && <optgroup key={kind} label={label}>{workspace.targets.filter(t => t.kind === kind).map(t => <option key={t.id} value={`${kind === 'item' ? 'item' : 'change'}:${t.id}`}>{t.title}</option>)}</optgroup>)}</select></label>
          {oldLink ? <p className="psi-linked">Ingår i fakturaunderlag · {money(oldLink.customerNetOre)} exkl. moms</p> : protectedIds.has(row.id) ? <p className="psi-linked">Kopplad till granskad fakturering. Rättning hanteras under Fakturering.</p> : target(row)?.kind === 'choice' ? <p className="psi-muted">Val/tillval · kostnadsfördelningen godkänner inte kunddebitering</p> : target(row)?.mode === 'fixed' ? <p className="psi-muted">Fast pris · intern kostnad, inte extra kunddebitering</p> : row.changeId ? <p className="psi-muted">ÄTA · kundens godkännande måste kontrolleras före fakturaunderlag</p> : null}</td>
          <td><label><span className="psi-cell-label">Kostnadsslag</span><select className={field} value={row.category} disabled={protectedIds.has(row.id)} onChange={e => edit({ ...form, rows: form.rows.map(r => r.id === row.id ? { ...r, category: e.target.value as Row['category'] } : r) })}>{Object.entries(categories).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label></td>
          <td><label><span className="psi-cell-label">Beskrivning</span><input className={field} maxLength={500} disabled={protectedIds.has(row.id)} value={row.description} onChange={e => edit({ ...form, rows: form.rows.map(r => r.id === row.id ? { ...r, description: e.target.value } : r) })} /></label></td>
          <td><label><span className="psi-cell-label">Belopp exkl. moms</span><input className={field} inputMode="decimal" value={row.amount} disabled={form.distribution === 'whole' || protectedIds.has(row.id)} onChange={e => edit({ ...form, rows: form.rows.map(r => r.id === row.id ? { ...r, amount: e.target.value } : r) })} /></label></td>
          <td>{form.distribution === 'split' && <button type="button" className="gizmo-text-button" title="Ta bort fördelning" aria-label="Ta bort fördelning" disabled={protectedIds.has(row.id) || rows.length === 1} onClick={() => edit({ ...form, rows: form.rows.filter(r => r.id !== row.id) })}><Trash2 size={17} /></button>}</td>
        </tr>
      })}</tbody></table>
      {form.distribution === 'split' && <button type="button" className="gizmo-text-button" disabled={form.rows.length >= 100} onClick={() => edit({ ...form, rows: [...form.rows, { id: crypto.randomUUID(), caseId, itemId: null, changeId: null, category: 'other', description: '', amount: remaining > 0 ? amountText(remaining) : '' }] })}><Plus size={17} />Lägg till fördelning</button>}
      <p className="psi-balance">Projektets andel exkl. moms: <strong>{money(projectAmount)}</strong></p>
      <p className={remaining < 0 ? 'psi-error' : 'psi-balance'}>Kvar att fördela: <strong>{money(remaining)}</strong></p><details className="psi-notes"><summary>Intern anteckning{form.notes.trim() ? ' · finns' : ''}</summary><label>Intern anteckning<textarea className={field} rows={2} maxLength={5000} value={form.notes} onChange={e => edit({ ...form, notes: e.target.value })} /></label></details>
      {projectAmount > 0 && <section className="psi-customer-billing" aria-label="Kunddebitering"><h3>Kunddebitering</h3>{rows.filter(row => (parseInvoiceAmount(row.amount) ?? 0) > 0).map(row => <SupplierCustomerBillingEditor key={row.id} title={rows.length > 1 ? target(row)?.title || row.description || 'Gemensamt' : ''} value={row.customerBilling} disabled={protectedIds.has(row.id)} defaultDescription={row.description || `${form.supplierName} / ${form.invoiceNumber}`} onChange={customerBilling => edit({ ...form, rows: form.rows.map(r => r.id === row.id ? { ...r, customerBilling } : r) })} />)}</section>}
    </fieldset>
    {error && <p role="alert" className="psi-error">{error}</p>}
    {recoveryLabel && <button type="button" className="gizmo-text-button" disabled={autosave.busy || uploading || basisBusy} onClick={() => void reloadSaved()}><RefreshCw size={17} />{recoveryLabel}</button>}
    <section className="psi-result" aria-label="Sammanfattning och nästa steg">
      <p>{projectAmount === 0 && excluded > 0 ? 'Fakturan belastar inte detta projekt och ger inget fakturaunderlag här.' : rows.every(row => row.customerBilling?.mode === 'none') ? 'Kostnaden följs upp i projektet men ska inte kunddebiteras.' : rows.some(row => row.customerBilling?.mode === 'separate') ? 'Separat vidarefakturering granskas mot överenskommelsen i Fakturering. Grundavtalets priser ändras inte.' : fixedOnly ? 'Kostnaden ingår i en fastprisdel och ger inte extra kunddebitering. Fakturering följer den avtalade betalningsplanen.' : 'Kostnaden är intern. Kunddebitering och uppföljning mot kundens budget sker separat i Fakturering, efter kontroll av överenskommelsen.'}</p>
      <label className="psi-check"><input type="checkbox" disabled={readOnly || financialLocked || basisBusy || !formValid || ['void', 'disputed'].includes(form.approvalStatus)} checked={form.approvalStatus === 'approved'} onChange={e => edit({ ...form, approvalStatus: e.target.checked ? 'approved' : 'registered' })} />Fakturauppgifter och kostnadsfördelning är granskade</label>
      <p className="psi-muted">Granskning skapar ingen kundfaktura eller betalning.</p>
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
      <div role="status" aria-live="polite">{uploading ? 'Laddar upp original…' : autosave.busy ? 'Sparar…' : uploadError || autosave.error || (pendingFile && missing.length ? `Inte uppladdad. Saknas: ${missing.join(', ')}.` : autosave.dirty ? valid(form) ? 'Väntar på sparning…' : 'Fyll i leverantör, nummer, datum och giltiga belopp. Inte sparat.' : pendingFile ? 'Filen väntar på uppladdning.' : autosave.revision() ? 'Sparat' : 'Nytt utkast')}{!autosave.local && <strong> Kan inte lagra lokalt. Lämna inte sidan.</strong>}{autosave.error && <button type="button" className="gizmo-text-button" onClick={() => void autosave.retry()}>Försök igen</button>}</div>
      <div><button type="button" className="gizmo-text-button" disabled={uploading || basisBusy} onClick={() => void leave()}>Stäng</button>{more > 0 && <button type="button" className="gizmo-button" disabled={uploading || !!pendingFile || !autosave.revision() || basisBusy} onClick={() => void leave(true)}>Nästa fil ({more})</button>}
        <button type="button" className="gizmo-button" aria-describedby={blockers ? `psi-next-${id}` : undefined} disabled={readOnly || !saved || projectAmount <= 0 || basisBusy || basisBlocked || billingIssues.length > 0 || more > 0 || form.approvalStatus === 'void' || form.approvalStatus === 'disputed'} onClick={() => void reviewBasis()}><ArrowRight size={17} />Fortsätt till fakturering</button>
      </div>
    </footer>
    </div></div>, document.body)
}

function SupplierCustomerBillingEditor({ title, value, disabled, defaultDescription, onChange }: {
  title: string; value?: SupplierCustomerBilling; disabled: boolean; defaultDescription: string; onChange: (value: SupplierCustomerBilling) => void
}) {
  return <fieldset className="psi-billing-row" disabled={disabled}>{title && <legend>{title}</legend>}
    <label>Kunddebitering<select className={field} value={value?.mode || 'agreement'} onChange={e => onChange(e.target.value === 'separate' ? { version: 1, mode: 'separate', description: defaultDescription, markupPercent: null, vatRate: null, evidence: '' } : { version: 1, mode: e.target.value as 'agreement' | 'none' })}><option value="agreement">Enligt avtal eller ÄTA</option><option value="separate">Separat vidarefakturering</option><option value="none">Ingen kunddebitering</option></select></label>
    {value?.mode === 'separate' && <div className="psi-separate-fields">
      <label className="psi-billing-wide">Kundtext<input className={field} maxLength={1500} value={value.description} onChange={e => onChange({ ...value, description: e.target.value })} /></label>
      <label>Entreprenörsarvode (%)<input className={field} type="number" inputMode="decimal" min={0} max={1000} step="0.01" value={value.markupPercent ?? ''} onChange={e => onChange({ ...value, markupPercent: e.target.value && Number.isFinite(e.target.valueAsNumber) && e.target.valueAsNumber >= 0 && e.target.valueAsNumber <= 1000 ? e.target.valueAsNumber : null })} /></label>
      <label>Kundmoms<select className={field} value={value.vatRate ?? ''} onChange={e => onChange({ ...value, vatRate: e.target.value === '' ? null : Number(e.target.value) as 0 | 6 | 12 | 25 })}><option value="">Välj kundmoms</option>{[0, 6, 12, 25].map(rate => <option key={rate} value={rate}>{rate} %</option>)}</select></label>
      <label className="psi-billing-wide">Överenskommelse med kunden<textarea className={field} rows={2} maxLength={2000} value={value.evidence} onChange={e => onChange({ ...value, evidence: e.target.value })} /></label>
      <p className="psi-muted psi-billing-wide">Separat debitering utanför fastpriset. Kundmoms och entreprenörsarvode anges var för sig. Hänvisa till avtal, beställning eller mejl.</p>
    </div>}
  </fieldset>
}
