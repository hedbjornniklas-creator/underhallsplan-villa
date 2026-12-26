'use client'

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AlertCircle, ArrowDown, ArrowUp, CheckCircle2, ChevronLeft, ChevronRight, Download, Ellipsis, Plus, RefreshCw, Search, Settings2, Wallet, X } from 'lucide-react'
import type { ActionCaseView } from '@/lib/action-cases/contracts'
import { projectLabel } from '@/lib/action-cases/projectNavigation'
import type { SupplierInvoice } from '@/lib/supplier-invoices/contracts'
import { confirmedBillingWork, type RegisterWork } from '@/lib/supplier-invoices/listView'
import { useConfirmedInvoiceBases } from './useConfirmedInvoiceBases'
import { formatInvoiceAmount, getProjectInvoiceEconomy, summarizeSupplierInvoices } from '@/lib/supplier-invoices/domain'
import { batchLockReason, companyInvoiceRows, registerFilters, selectCompanyInvoices, type RegisterRow, type RegisterFilter, type RegisterSort } from '@/lib/supplier-invoices/companyRegister'
import { FORTNOX_SUPPLIER_INVOICE_INBOX_ENDPOINT as inboxUrl, type FortnoxCompanySyncWorkspace as Sync, type FortnoxSupplierInvoiceInboxWorkspace as Inbox, type FortnoxProjectPart } from '@/lib/supplier-invoices/fortnoxImportContracts'
import { useToast } from '@/components/ui/AppToastProvider'
import SupplierInvoiceEditor, { invoiceToday } from './SupplierInvoiceEditor'
import RegisteredInvoiceReview from './RegisteredInvoiceReview'
import FortnoxSupplierInvoiceImport from './FortnoxSupplierInvoiceImport'
import FortnoxSupplierInvoiceReview from './FortnoxSupplierInvoiceReview'
import FortnoxSupplierInvoiceProjects from './FortnoxSupplierInvoiceProjects'
import './supplier-invoice-register.css'

type Props = { cases: ActionCaseView[]; caseId?: string; initialInvoices?: SupplierInvoice[]; canImportFortnox?: boolean }
const primary = ['all', 'review', 'ready', 'reserved', 'done', 'outside'] as const
const secondary = ['attention', 'unpaid', 'overdue', 'disputed', 'void'] as const
const headings = [['given', 'Löpnr'], ['date', 'Fakturadatum'], ['supplier', 'Leverantör'], ['number', 'Fakturanr'],
  ['project', 'Projekt'], ['amount', 'Exkl. moms'], ['label', 'Status']] as const
const money = new Intl.NumberFormat('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const dateTime = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Stockholm' })

function SyncSummary({ reload }: { reload: number }) {
  const [sync, setSync] = useState<Sync | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    void fetch('/api/supplier-invoices/fortnox/company', { cache: 'no-store', signal: controller.signal }).then(async response => {
      const result = await response.json()
      if (!response.ok || typeof result?.enabled !== 'boolean') throw new Error()
      if (!controller.signal.aborted) { setFailed(false); setSync(result) }
    }).catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => controller.abort()
  }, [reload])
  if (failed) return <span className="sir-sync">Fortnox · status saknas</span>
  if (!sync) return null
  const last = sync.lastSuccessfulAt && dateTime.format(new Date(sync.lastSuccessfulAt)).replace(invoiceToday(), 'Idag')
  return <span className="sir-sync" title={last ? 'Senaste lyckade automatiska hämtning: ' + last : undefined}>
    {sync.enabled && (sync.lastError ? <AlertCircle size={16} color="#a52820" /> : last && <CheckCircle2 size={16} color="#168131" />)}
    Fortnox · {!sync.enabled ? 'Automatik av' : sync.lastError ? 'Hämtning misslyckades' : last || 'Första körning inväntas'}
    {sync.enabled && !sync.lastError && last && sync.lastNewCount != null && ' · ' + sync.lastNewCount + ' nya'}
  </span>
}

function InvoiceTable({ rows, scoped, sort, onSort, onOpen, onBatch }: {
  rows: RegisterRow[]; scoped: boolean; sort: RegisterSort; onSort: (field: RegisterSort['field']) => void; onOpen: (row: RegisterRow) => void
  onBatch?: (rows: RegisterRow[], reviewed: boolean) => Promise<void>
}) {
  const [picked, setPicked] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const selectable = rows.filter(row => !batchLockReason(row))
  const selected = selectable.filter(row => picked.includes(row.key))
  const all = !!selectable.length && selected.length === selectable.length
  const canExclude = selected.some(row => row.status !== 'outside')
  const canReview = selected.some(row => row.status === 'outside' || row.entry?.status === 'project')
  async function apply(reviewed: boolean) {
    if (!selected.length || busy || !onBatch) return
    const changes = selected.filter(row => row.entry?.status === 'project' || Boolean(row.entry?.reviewedAt) !== reviewed)
    const linked = changes.filter(row => row.entry?.status === 'project')
    if (!changes.length || (linked.length && !window.confirm(
      'Ta bort samtliga projektkopplingar för ' + linked.length + (linked.length === 1 ? ' faktura' : ' fakturor') +
      ' och markera ' + changes.length + (changes.length === 1 ? ' faktura' : ' fakturor') +
      ' som ”' + (reviewed ? 'Ej projekt' : 'Att granska') + '”? Kostnaden tas bort från respektive projekt.'
    ))) return
    setBusy(true)
    setError('')
    try {
      await onBatch(changes, reviewed)
      setPicked([])
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ändringen kunde inte bekräftas. Läs om listan.')
    } finally { setBusy(false) }
  }
  return <>
    {error && selected.length > 0 && <p className="sir-message" role="alert">{error}</p>}
    <div className="sir-scroll" role="region" aria-label="Fakturaregister" tabIndex={0}>
    <table className="sir-table">
      <caption className="sr-only">Leverantörsfakturor. Belopp i SEK om inget annat anges.</caption>
      <thead><tr>{onBatch && <th className="sir-pick" scope="col">
        <input type="checkbox" aria-label="Markera valbara fakturor på sidan" title="Markera valbara fakturor på sidan"
          checked={all} disabled={busy || !selectable.length} ref={el => { if (el) el.indeterminate = !all && selected.length > 0 }}
          onChange={() => { setError(''); setPicked(all ? [] : selectable.map(row => row.key)) }} />
        {selected.length > 0 && <div className="sir-batch" role="group" aria-label="Masshantering">
          <strong aria-live="polite">{selected.length} <span>{selected.length === 1 ? 'markerad' : 'markerade'}</span></strong>
          {canExclude && <button type="button" className="sir-primary" aria-label="Markera som Ej projekt" disabled={busy}
            onClick={() => void apply(true)}>{canReview ? 'Ej projekt' : 'Markera som Ej projekt'}</button>}
          {canReview && <button type="button" className={canExclude ? undefined : 'sir-primary'} disabled={busy}
            aria-label="Flytta till Att granska" onClick={() => void apply(false)}>Att granska</button>}
          <button type="button" aria-label="Avmarkera" title="Avmarkera" disabled={busy} onClick={() => { setPicked([]); setError('') }}><X size={15} aria-hidden /></button>
        </div>}
      </th>}{headings.map(([field, label]) => {
        const sorted = sort.field === field
        const Icon = sort.descending ? ArrowDown : ArrowUp
        return <th key={field} scope="col" data-column={field} aria-sort={!sorted ? 'none' : sort.descending ? 'descending' : 'ascending'}>
          <button type="button" onClick={() => onSort(field)}>{field === 'amount' && scoped ? 'Projektandel exkl. moms' : label}{sorted && <Icon size={13} aria-hidden />}</button>
        </th>
      })}</tr></thead>
      <tbody>{rows.map(row => <tr key={row.key} data-invoice-id={row.invoice?.id} data-inbox-id={row.entry?.id} data-status={row.status}
        onClick={() => { if (!busy) onOpen(row) }}>
        {onBatch && <td className="sir-pick" onClick={event => event.stopPropagation()}>
          <input type="checkbox" disabled={busy || !selectable.includes(row)} title={batchLockReason(row) ?? undefined}
            aria-label={'Markera faktura ' + (row.given || row.number) + ' från ' + row.supplier} checked={picked.includes(row.key)}
            onChange={event => {
              setError('')
              setPicked(event.target.checked ? [...picked, row.key] : picked.filter(value => value !== row.key))
            }} />
        </td>}
        <td>{row.given || '–'}</td>
        <td>{row.date || '–'}</td>
        <td><button type="button" disabled={busy} aria-label={'Öppna faktura ' + (row.number || row.given) + ' från ' + row.supplier}
          title={row.supplier} onClick={event => { event.stopPropagation(); onOpen(row) }}>{row.supplier}</button></td>
        <td title={row.number}>{row.number || '–'}</td>
        <td title={row.project}>{row.project || '–'}</td>
        <td title={row.amount == null ? 'Nettobelopp saknas' : undefined}>
          {row.amount == null ? '–' : money.format(row.amount / 100) + (row.currency !== 'SEK' ? ' ' + row.currency : '')}
        </td>
        <td title={row.entry?.reason || row.label}>{row.label}</td>
      </tr>)}</tbody>
    </table>
  </div></>
}

const moneyOrDash = (value: number | null) => value === null ? '–' : formatInvoiceAmount(value)

function Metric({ label, value, detail, icon, tone = 'text-slate-950' }: { label: string; value: number | null; detail: string; icon?: ReactNode; tone?: string }) {
  return <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-4"><div className="flex items-start justify-between gap-2"><p className="text-xs font-semibold text-slate-500">{label}</p>{icon ? <span className="text-slate-400">{icon}</span> : null}</div><p className={`mt-2 break-words text-xl font-semibold tabular-nums ${tone}`}>{moneyOrDash(value)}</p><p className="mt-2 text-xs leading-5 text-slate-500">{detail}</p></div>
}

export function SupplierInvoiceProjectEconomy({ actionCase, invoices }: { actionCase: ActionCaseView; invoices: SupplierInvoice[] }) {
  const economy = getProjectInvoiceEconomy(actionCase, invoices)
  return <div className="mt-5">
    <div className="grid gap-3 sm:grid-cols-3">
      <Metric label="Intern kalkyl exkl. moms" value={economy.estimatedCostOre} detail="Projektets beräknade interna kostnad" />
      <Metric label="Leverantörskostnad exkl. moms" value={economy.actualCostOre} detail={`${economy.invoiceCount} registrerade fakturor och krediter`} icon={<Wallet size={17} />} />
      <Metric label="Skillnad mot kalkyl" value={economy.remainingEstimateOre} detail={economy.remainingEstimateOre !== null && economy.remainingEstimateOre < 0 ? 'Leverantörskostnaden överstiger kalkylen' : 'Kalkyl minus registrerade leverantörskostnader'} tone={economy.remainingEstimateOre !== null && economy.remainingEstimateOre < 0 ? 'text-rose-700' : 'text-slate-950'} />
    </div>
    <p className="mt-3 text-xs leading-5 text-slate-500">Kalkylen kan innehålla eget arbete. Utfallet här visar enbart fördelade leverantörsfakturor, inklusive bestridda fakturor och avdrag för krediter. Eget arbete och framtida kostnader behöver följas upp separat; skillnaden är ingen slutprognos.</p>
    <div className="mt-4 overflow-x-auto rounded-xl border border-slate-200"><table className="w-full min-w-[590px] border-collapse text-sm"><caption className="sr-only">Kalkyl och registrerade leverantörskostnader per åtgärd</caption><thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="px-3 py-1.5 text-left font-semibold">Åtgärd</th><th className="px-3 py-1.5 text-right font-semibold">Intern kalkyl</th><th className="px-3 py-1.5 text-right font-semibold">Leverantörskostnad</th><th className="px-3 py-1.5 text-right font-semibold">Skillnad</th></tr></thead><tbody>{economy.rows.map((row) => <tr key={row.itemId ?? 'project'} className="border-t border-slate-100"><th scope="row" className="px-3 py-1.5 text-left font-medium text-slate-800">{row.title}</th><td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums text-slate-600">{moneyOrDash(row.estimatedCostOre)}</td><td className="whitespace-nowrap px-3 py-1.5 text-right font-semibold tabular-nums text-slate-950">{formatInvoiceAmount(row.actualCostOre)}</td><td className={`whitespace-nowrap px-3 py-1.5 text-right tabular-nums ${row.remainingEstimateOre !== null && row.remainingEstimateOre < 0 ? 'text-rose-700' : 'text-slate-600'}`}>{moneyOrDash(row.remainingEstimateOre)}</td></tr>)}</tbody></table></div>
  </div>
}

export default function SupplierInvoiceWorkspace({ cases, caseId, initialInvoices, canImportFortnox }: Props) {
  const toast = useToast()
  const batchNotice = useRef('')
  const withInbox = Boolean(canImportFortnox && !caseId)
  const [invoices, setInvoices] = useState(initialInvoices ?? [])
  const [work, setWork] = useState<RegisterWork>({})
  const draftKeys = useMemo(() => Object.values(work).flatMap(row => Object.entries(row.drafts ?? {})
    .flatMap(([project, ids]) => ids.map(id => project + ':' + id))), [work])
  const confirmed = useConfirmedInvoiceBases(draftKeys, work)
  const [projectCases, setProjectCases] = useState<readonly ActionCaseView[]>(cases)
  const [inbox, setInbox] = useState<Inbox | null>(null)
  const [loading, setLoading] = useState(initialInvoices === undefined || withInbox)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [reload, setReload] = useState(0)
  const [search, setSearch] = useState('')
  const [projectFilter, setProjectFilter] = useState(caseId ?? '')
  const [filter, setFilter] = useState<RegisterFilter>('all')
  const [showOutside, setShowOutside] = useState(false)
  const [sort, setSort] = useState<RegisterSort>({ field: 'date', descending: true })
  const [pageSize, setPageSize] = useState(50)
  const [page, setPage] = useState(0)
  const [detail, setDetail] = useState<{ key: string; order: string[]; registered?: boolean; refreshOnClose?: boolean; shares?: Record<string, FortnoxProjectPart[]>; updated?: Record<string, SupplierInvoice> } | null>(null)
  const [panel, setPanel] = useState<'fetch' | 'projects' | null>(null)
  const menu = useRef<HTMLDetailsElement>(null)
  const today = invoiceToday()

  function refresh() {
    setLoading(true)
    setError('')
    setReload(n => n + 1)
  }

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    async function read(path: string, key: 'invoices' | 'entries') {
      const response = await fetch(path, { cache: 'no-store', signal })
      const data = await response.json().catch(() => null)
      if (!response.ok || !Array.isArray(data?.[key])) throw new Error(data?.error || 'Fakturorna kunde inte läsas. Försök igen.')
      return data
    }
    void Promise.allSettled([
      initialInvoices === undefined ? read('/api/supplier-invoices', 'invoices') : { invoices: initialInvoices },
      withInbox ? read(inboxUrl + '?view=register', 'entries') : null,
    ]).then(([ledger, queue]) => {
      if (signal.aborted) return
      if (ledger.status === 'fulfilled') {
        setInvoices(ledger.value.invoices)
        setWork(ledger.value.work ?? {})
      }
      setInbox(queue.status === 'fulfilled' ? queue.value : null)
      setError(ledger.status === 'rejected' ? ledger.reason.message : queue.status === 'rejected' ? 'Granskningskön saknas. ' + queue.reason.message : '')
      setLoading(false)
    })
    if (!caseId && initialInvoices === undefined) void fetch('/api/action-cases?view=register', { cache: 'no-store', signal }).then(async response => {
      if (!response.ok) return
      const result = await response.json()
      if (!signal.aborted && Array.isArray(result.workspace?.cases)) setProjectCases(result.workspace.cases)
    }).catch(() => undefined)
    return () => controller.abort()
  }, [reload, caseId, initialInvoices, withInbox])

  const availableCases = caseId ? cases : projectCases
  const selectedProjectId = caseId || projectFilter
  const actionCase = availableCases.find(p => p.id === selectedProjectId)
  const summary = useMemo(() => summarizeSupplierInvoices(invoices, today), [invoices, today])
  const rows = useMemo(() => companyInvoiceRows(invoices, withInbox ? inbox?.entries ?? [] : [],
    new Map(availableCases.map(p => [p.id, p.title])), selectedProjectId, confirmedBillingWork(work, confirmed)), [invoices, withInbox, inbox, availableCases, selectedProjectId, work, confirmed])
  const shown = useMemo(() => selectCompanyInvoices(rows, filter, search, sort, today, showOutside || !!caseId),
    [rows, filter, search, sort, today, showOutside, caseId])
  const lastPage = Math.max(0, Math.ceil(shown.length / pageSize) - 1)
  const currentPage = Math.min(page, lastPage)
  const start = currentPage * pageSize
  const current = rows.find(row => row.key === detail?.key)
  async function applyBatch(changes: RegisterRow[], reviewed: boolean) {
    if (!inbox?.canManage) return
    const batch = changes.map(({ entry, invoice }) => ({
      id: entry!.id, revision: entry!.revision, projectCaseId: entry!.projectCaseId, invoiceRevision: invoice?.revision ?? null,
    }))
    const response = await fetch(inboxUrl, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ organizationId: inbox.organizationId, batch, reviewed }),
    })
    const data = await response.json().catch(() => null)
    const saved = new Map<string, Inbox['entries'][number]>(Array.isArray(data?.entries) ? data.entries.map((e: Inbox['entries'][number]) => [e.id, e]) : [])
    if (!response.ok || saved.size !== batch.length || batch.some(({ id }) =>
      saved.get(id)?.status !== 'review' || Boolean(saved.get(id)?.reviewedAt) !== reviewed)) {
      throw new Error(data?.error || 'Ingen bekräftelse från servern. Läs om listan.')
    }
    if (changes.some(row => row.entry?.projectCaseId)) refresh()
    else setInbox(prev => prev && ({ ...prev, entries: prev.entries.map(e => saved.has(e.id) ? { ...e, ...saved.get(e.id) } : e) }))
    batchNotice.current = toast.success((changes.length === 1 ? 'En faktura markerad' : changes.length + ' fakturor markerade') +
      ' som ' + (reviewed ? 'Ej projekt.' : 'Att granska.'), { dedupeKey: 'supplier-invoice-batch' })
  }
  const freshInvoice = current?.entry && detail?.updated?.[current.entry.id]
  const currentInvoice = freshInvoice ?? current?.invoice
  const fortnoxDetail = current?.entry?.status === 'project' && currentInvoice?.source === 'fortnox' &&
    current.entry.invoiceId === currentInvoice.id
  const registered = detail?.registered || (current?.invoice && current.entry?.status !== 'review' && !fortnoxDetail)
  const closeMenu = () => { if (menu.current) menu.current.open = false }
  function openInvoice(key: string, order: string[]) {
    // The batch confirmation would otherwise cover the invoice controls on small screens.
    if (batchNotice.current) {
      toast.dismiss(batchNotice.current)
      batchNotice.current = ''
    }
    setNotice('')
    setDetail({ key, order })
  }
  function changeFilter(value: RegisterFilter) { setFilter(value); setPage(0); closeMenu() }
  function openPanel(value: 'fetch' | 'projects') { setPanel(panel === value ? null : value); closeMenu() }
  function sortBy(field: RegisterSort['field']) {
    setSort({ field, descending: field === sort.field ? !sort.descending : field === 'date' || field === 'amount' })
    setPage(0)
  }

  // A routed inbox item receives a ledger identity. Reconcile keys only after leaving the original selection.
  function closeDetail() {
    setDetail(null)
    if (detail?.refreshOnClose) refresh()
  }

  // Keep the open selection stable when reviewing a row removes it from the current filter.
  function navigate(disabled: boolean) {
    if (!detail || !current) return null
    const index = detail.order.indexOf(current.key)
    const move = (offset: number) => {
      const key = detail.order[index + offset]
      if (!key || disabled) return
      setDetail({ ...detail, key, registered: false })
      const position = shown.findIndex(row => row.key === key)
      if (position >= 0) setPage(Math.floor(position / pageSize))
    }
    const shares = current.entry && detail.shares?.[current.entry.id]
    const linked = currentInvoice && !shares && (registered || fortnoxDetail) ? new Set([
      ...currentInvoice.allocations.map(a => a.caseId),
      ...(currentInvoice.projectExclusions ?? []).map(a => a.caseId),
    ]) : new Set<string>()
    return <>
    {!disabled && availableCases.filter(p => linked.has(p.id)).map(project =>
      <a key={project.id} className="sir-project-link" href={'/uppdrag/' + project.id + '?view=payments&supplierInvoice=' + encodeURIComponent(current.entry?.invoiceId ?? currentInvoice!.id)}>
        Öppna i {project.title}
      </a>)}
    <nav className="sir-pages" aria-label="Bläddra mellan fakturor">
      <button type="button" aria-label="Föregående faktura" disabled={disabled || index <= 0} onClick={() => move(-1)}><ChevronLeft size={17} /></button>
      {index + 1} av {detail.order.length}
      <button type="button" aria-label="Nästa faktura" disabled={disabled || index >= detail.order.length - 1} onClick={() => move(1)}><ChevronRight size={17} /></button>
    </nav></>
  }
  const pager = <nav aria-label="Sidindelning för leverantörsfakturor" className="sir-pages">
    <button type="button" aria-label="Föregående sida" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}><ChevronLeft size={16} /></button>
    {currentPage + 1} av {lastPage + 1}
    <button type="button" aria-label="Nästa sida" disabled={currentPage >= lastPage} onClick={() => setPage(currentPage + 1)}><ChevronRight size={16} /></button>
  </nav>

  return <section id="supplier-register" className="sir" aria-label={caseId ? 'Projektekonomi och leverantörsfakturor' : 'Leverantörsfakturor'}>
    <header className="sir-bar">
      <h1>{caseId ? 'Projektekonomi och leverantörsfakturor' : 'Leverantörsfakturor'}</h1>
      <label className="sir-search"><span className="sr-only">Sök faktura</span><Search size={16} aria-hidden />
        <input aria-label="Sök faktura" value={search} onChange={event => { setSearch(event.target.value); setPage(0) }} placeholder="Sök faktura" />
        {search && <button type="button" aria-label="Rensa sökning" onClick={() => { setSearch(''); setPage(0) }}><X size={15} /></button>}
      </label>
      {!caseId && <label className="sir-project"><span className="sr-only">Projekt</span><select aria-label="Projekt" value={projectFilter}
        onChange={event => { setProjectFilter(event.target.value); setPage(0) }}>
        <option value="">Alla projekt</option>
        {availableCases.map(p => <option key={p.id} value={p.id}>{projectLabel(p)}</option>)}
      </select></label>}
      {withInbox && <SyncSummary reload={reload} key={String(Boolean(panel))} />}
      <details className="sir-more" ref={menu} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) closeMenu() }}
        onKeyDown={event => { if (event.key === 'Escape') { closeMenu(); menu.current?.querySelector('summary')?.focus() } }}>
        <summary>Mer <Ellipsis size={15} /></summary>
        <div>
          <button type="button" disabled={loading || Boolean(error)} onClick={() => { closeMenu(); openInvoice('new', []) }}><Plus /> Registrera manuellt</button>
          <button type="button" disabled={loading} onClick={() => { closeMenu(); setNotice(''); refresh() }}><RefreshCw /> Läs om listan</button>
          {withInbox && <>
            <button type="button" aria-expanded={panel === 'fetch'} onClick={() => openPanel('fetch')}><Download /> Hämta från Fortnox</button>
            <button type="button" aria-expanded={panel === 'projects'} onClick={() => openPanel('projects')}><Settings2 /> Fortnox-projekt</button>
          </>}
          <hr />
          {secondary.map(value => <button key={value} type="button" aria-pressed={filter === value} onClick={() => changeFilter(value)}>{registerFilters[value]}</button>)}
        </div>
      </details>
    </header>
    {withInbox && panel && <div className="sir-panel">
      <button className="sir-hide" type="button" onClick={() => setPanel(null)}><X size={15} /> Stäng</button>
      {panel === 'fetch' ? <FortnoxSupplierInvoiceImport onQueued={() => {
        setProjectFilter(''); setSearch(''); changeFilter('all'); refresh()
      }} /> : <FortnoxSupplierInvoiceProjects cases={availableCases} />}
    </div>}
    <div className="sir-tools">
      <div role="group" aria-label="Filtrera efter status">
        {primary.map(value => <button key={value} type="button" data-status={value} aria-pressed={value === filter}
          title={value === 'review' ? 'Inkluderar fakturor som kräver åtgärd' : undefined}
          onClick={() => changeFilter(value)}>{registerFilters[value]}</button>)}
        {secondary.map(value => value === filter && <button key={value} type="button" data-status={value} aria-pressed onClick={() => changeFilter('all')}>{registerFilters[value]} <X size={12} /></button>)}
        {!caseId && !selectedProjectId && filter === 'all' && <label className="sir-show-outside">
          <input type="checkbox" checked={showOutside} onChange={event => { setShowOutside(event.target.checked); setPage(0) }} />
          Visa även Ej projekt
        </label>}
      </div>
      {pager}
    </div>
    {notice && <p className="sir-message" role="status">{notice}</p>}
    {error && <p className="sir-message" role="alert">{error} <button type="button" onClick={refresh}>Försök igen</button></p>}
    {loading ? <p className="sir-message" role="status">Läser leverantörsfakturor…</p> : <>
      {shown.length ? <InvoiceTable rows={shown.slice(start, start + pageSize)} scoped={Boolean(selectedProjectId)}
        key={JSON.stringify([search, filter, showOutside, selectedProjectId, sort, pageSize, currentPage])}
        onBatch={withInbox && inbox?.canManage && !error ? applyBatch : undefined}
        sort={sort} onSort={sortBy} onOpen={row => openInvoice(row.key, shown.map(r => r.key))} />
        : !error && <p className="sir-message">{rows.length || search || filter !== 'all' || selectedProjectId ? 'Inga fakturor matchar urvalet' : 'Inga leverantörsfakturor'}</p>}
      <footer className="sir-footer">
        <span aria-live="polite">Visar {shown.length ? start + 1 : 0}–{Math.min(start + pageSize, shown.length)} av {shown.length}</span>
        <label>Rader per sida<select aria-label="Fakturor per sida" value={pageSize} onChange={event => { setPageSize(Number(event.target.value)); setPage(0) }}>
          {[25, 50, 100].map(size => <option key={size}>{size}</option>)}
        </select></label>
        {pager}
      </footer>
      {!error && <details className="sir-totals" open={Boolean(caseId)}>
        <summary>{actionCase ? 'Projektekonomi' : 'Summering av registrerade fakturor'}</summary>
        {actionCase ? <SupplierInvoiceProjectEconomy actionCase={actionCase} invoices={invoices} /> :
          <dl>{Object.entries({
            'Nettokostnad exkl. moms': summary.registeredNetCostOre, 'Obetalt inkl. moms (manuella)': summary.unpaidGrossOre,
            'Förfallet inkl. moms (manuella)': summary.overdueGrossOre, 'Ofördelat exkl. moms': summary.unallocatedNetOre,
          }).map(([label, amount]) => <div key={label}><dt>{label}</dt><dd>{formatInvoiceAmount(amount)}</dd></div>)}</dl>}
      </details>}
    </>}
    {detail && registered && currentInvoice && !detail.registered ? <RegisteredInvoiceReview key={detail.key}
      invoice={currentInvoice} entry={current?.entry} cases={availableCases} onClose={closeDetail} navigate={navigate}
      edit={() => setDetail({ ...detail, registered: true })}
      onSaved={saved => {
        setDetail({ ...detail, refreshOnClose: true })
        setInvoices(previous => previous.map(invoice => invoice.id === saved.id ? saved : invoice))
      }} />
      : detail && (registered || detail.key === 'new') ? <SupplierInvoiceEditor key={detail.key} initial={currentInvoice ?? null} entry={current?.entry}
      invoices={invoices} cases={availableCases} defaultCaseId={selectedProjectId || undefined} navigate={current ? navigate : undefined}
      onClose={closeDetail} onSaved={workspace => { setInvoices(workspace.invoices); refresh() }} />
      : detail && current?.entry && inbox && <FortnoxSupplierInvoiceReview key={detail.key} cases={availableCases} workspace={inbox} entry={current.entry}
        onClose={closeDetail} navigate={navigate} invoice={currentInvoice}
        onMomentSaved={saved => {
          const id = current.entry!.id
          const shares = { ...detail.shares }
          delete shares[id]
          setDetail({ ...detail, refreshOnClose: true, shares, updated: { ...detail.updated, [id]: saved } })
          setInvoices(previous => previous.map(invoice => invoice.id === saved.id ? saved : invoice))
        }}
        openRegistered={currentInvoice && (!current.entry.invoiceRevision || current.entry.invoiceRevision <= currentInvoice.revision) ? () => setDetail({ ...detail, registered: true }) : undefined}
        onConflict={message => { setDetail(null); setNotice(message); refresh() }}
        sessionParts={detail.shares?.[current.entry.id]}
        onChange={(entry, parts) => {
          if (entry.status === 'project' || entry.invoiceId) {
            const shares = { ...detail.shares }
            if (parts) shares[entry.id] = parts
            else delete shares[entry.id]
            setDetail({ ...detail, refreshOnClose: true, shares })
          }
          setInbox(current => current && ({ ...current, entries: current.entries.map(e => e.id === entry.id ? entry : e) }))
        }} />}
  </section>
}
