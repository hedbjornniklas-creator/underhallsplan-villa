'use client'

import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ChevronLeft, ChevronRight, ClipboardList, FileText, Link2, Search } from 'lucide-react'
import ActionButton from '@/components/ui/ActionButton'
import type { ActionCaseView } from '@/lib/action-cases/contracts'
import { projectLabel } from '@/lib/action-cases/projectNavigation'
import type { SupplierInvoice } from '@/lib/supplier-invoices/contracts'
import {
  FORTNOX_SUPPLIER_INVOICE_INBOX_ENDPOINT as endpoint,
  type FortnoxSupplierInvoiceInboxEntry,
  type FortnoxSupplierInvoiceInboxWorkspace,
} from '@/lib/supplier-invoices/fortnoxImportContracts'
import FortnoxSupplierInvoiceOriginals from './FortnoxSupplierInvoiceOriginals'

const amountFormat = new Intl.NumberFormat('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const reviewPageSize = 50
const sourceFilters = {
  all: 'Alla',
  unbooked: 'Ej bokförda',
  unpaid: 'Obetalda',
  pending: 'Under betalning',
  paid: 'Slutbetalda',
  cancelled: 'Makulerade',
} as const
type SourceFilter = keyof typeof sourceFilters

function matchesSourceFilter(entry: FortnoxSupplierInvoiceInboxEntry, filter: SourceFilter) {
  if (filter === 'all') return true
  if (filter === 'cancelled') return entry.cancelled === true
  if (entry.cancelled !== false) return false
  if (filter === 'unbooked') return entry.booked === false
  if (filter === 'pending') return entry.paymentPending === true
  if (filter === 'unpaid') return typeof entry.balanceOre === 'number' && entry.balanceOre > 0
  return entry.booked === true && entry.balanceOre === 0 && entry.credit === false
}

function sourceStatus(entry: FortnoxSupplierInvoiceInboxEntry) {
  if (entry.cancelled) return 'Makulerad'
  if (entry.paymentPending) return 'Under betalning'
  if (entry.booked === false) return 'Ej bokförd'
  if (entry.booked === true) return 'Bokförd'
  return '–'
}

function formatAmount(amount: number | null | undefined, currency: string) {
  return typeof amount === 'number' ? `${amountFormat.format(amount / 100)} ${currency}`.trim() : '–'
}

export default function FortnoxSupplierInvoiceReview({ cases, invoices, reload, openRequest, onChanged, onOpenInvoice }: {
  cases: readonly ActionCaseView[]
  invoices: SupplierInvoice[]
  reload: number
  openRequest: number
  onChanged: () => void
  onOpenInvoice: (invoice: SupplierInvoice) => void
}) {
  const [workspace, setWorkspace] = useState<FortnoxSupplierInvoiceInboxWorkspace | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState<FortnoxSupplierInvoiceInboxEntry | null>(null)
  const [caseId, setCaseId] = useState('')
  const [loadError, setLoadError] = useState('')
  const [saveError, setSaveError] = useState('')
  const [notice, setNotice] = useState('')
  const [original, setOriginal] = useState<FortnoxSupplierInvoiceInboxEntry | null>(null)
  const [search, setSearch] = useState('')
  const [showReviewed, setShowReviewed] = useState(false)
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all')
  const [page, setPage] = useState(0)
  const disclosure = useRef<HTMLDetailsElement>(null)
  const projectPicker = useRef<HTMLSelectElement>(null)
  const activeCases = cases.filter((project) => project.status !== 'completed' && project.status !== 'cancelled')
  const invoiceById = new Map(invoices.map((invoice) => [invoice.id, invoice]))
  const entries = workspace?.entries ?? []
  const term = search.trim().toLocaleLowerCase('sv-SE')
  const visible = entries.filter((entry) => Boolean(entry.reviewedAt) === showReviewed && matchesSourceFilter(entry, sourceFilter) && (!term ||
    [entry.supplierName, entry.supplierNumber, entry.invoiceNumber, entry.ocr, entry.givenNumber, entry.invoiceDate, entry.projectNumber]
      .some((value) => value?.toLocaleLowerCase('sv-SE').includes(term))))
  const lastPage = Math.max(0, Math.ceil(visible.length / reviewPageSize) - 1)
  const currentPage = Math.min(page, lastPage)
  const visiblePage = visible.slice(currentPage * reviewPageSize, (currentPage + 1) * reviewPageSize)

  useEffect(() => {
    if (openRequest > 0) {
      disclosure.current?.setAttribute('open', '')
      setShowReviewed(false)
      setSourceFilter('all')
      setPage(0)
    }
  }, [openRequest])

  useEffect(() => {
    if (editing) projectPicker.current?.focus()
  }, [editing])

  useEffect(() => {
    const controller = new AbortController()
    void fetch(endpoint, { cache: 'no-store', signal: controller.signal }).then(async (response) => {
      const data = await response.json().catch(() => null)
      if (!response.ok || !Array.isArray(data?.entries)) {
        throw new Error(data?.error || 'Fakturorna för granskning kunde inte läsas.')
      }
      if (!controller.signal.aborted) {
        setWorkspace(data)
        setLoadError('')
      }
    }).catch((failure) => {
      if (!controller.signal.aborted) setLoadError(failure instanceof Error ? failure.message : 'Fakturorna för granskning kunde inte läsas.')
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false)
    })
    return () => controller.abort()
  }, [reload])

  async function assign(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const project = activeCases.find((item) => item.id === caseId)
    const currentEntry = workspace?.entries.find((entry) => entry.id === editing?.id)
    if (!editing || !currentEntry || currentEntry.canMove === false || !workspace?.canManage || !project || busy) return
    setBusy(true)
    setSaveError('')
    setNotice('')
    try {
      const response = await fetch(endpoint, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ organizationId: workspace.organizationId, id: editing.id, expectedRevision: editing.revision, caseId }),
      })
      const data = await response.json().catch(() => null)
      if (!response.ok || data?.entry?.status !== 'project') {
        if (response.status === 409) {
          setEditing(null)
          onChanged()
        }
        throw new Error(data?.error || 'Fakturan kunde inte kopplas till projektet.')
      }
      setWorkspace((previous) => previous ? { ...previous, entries: previous.entries.filter((entry) => entry.id !== editing.id) } : null)
      setNotice(`Fortnox-faktura ${editing.givenNumber} finns nu i ${project.title}.`)
      setEditing(null)
      setOriginal((shown) => shown?.id === editing.id ? null : shown)
      onChanged()
    } catch (failure) {
      setSaveError(failure instanceof Error ? failure.message : 'Fakturan kunde inte kopplas till projektet.')
    } finally {
      setBusy(false)
    }
  }

  async function markReviewed(entry: FortnoxSupplierInvoiceInboxEntry) {
    if (!workspace?.canManage || entry.canMove === false || busy) return
    setBusy(true)
    setSaveError('')
    setNotice('')
    const reviewed = !entry.reviewedAt
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ organizationId: workspace.organizationId, id: entry.id, expectedRevision: entry.revision, reviewed }),
      })
      const data = await response.json().catch(() => null)
      if (!response.ok || data?.entry?.id !== entry.id) {
        if (response.status === 409) onChanged()
        throw new Error(data?.error || 'Granskningsstatus kunde inte sparas.')
      }
      setWorkspace((previous) => previous ? { ...previous, entries: previous.entries.map((item) => item.id === entry.id ? data.entry : item) } : null)
      setOriginal((shown) => shown?.id === entry.id ? null : shown)
      setEditing((shown) => shown?.id === entry.id ? null : shown)
      setNotice(reviewed ? `Faktura ${entry.givenNumber} är granskad.` : `Faktura ${entry.givenNumber} ligger i Att granska igen.`)
      onChanged()
    } catch (failure) {
      setSaveError(failure instanceof Error ? failure.message : 'Granskningsstatus kunde inte sparas.')
    } finally {
      setBusy(false)
    }
  }

  return <details ref={disclosure} className="mt-2 rounded-md border border-slate-200 bg-white px-2.5 py-1.5">
    <summary className="w-fit cursor-pointer text-sm font-semibold text-slate-900">
      <span className="inline-flex items-center gap-2 align-middle"><ClipboardList size={17} aria-hidden /> Att granska {workspace ? `(${entries.filter((entry) => !entry.reviewedAt).length})` : ''}</span>
    </summary>
      <section aria-label="Fortnox-fakturor att granska" className="mt-2 space-y-2">
      {loading && <p role="status" className="text-sm text-slate-600">Läser fakturor för granskning…</p>}
      {loadError && <div>
        <p role="alert" className="text-sm text-rose-800">{loadError}</p>
        <button type="button" className="min-h-11 text-sm font-semibold text-violet-800 underline" onClick={onChanged}>Läs granskningslistan igen</button>
      </div>}
      {saveError && <p role="alert" className="text-sm text-rose-800">{saveError}</p>}
      {notice && <p role="status" className="text-sm text-emerald-800">{notice}</p>}
      {workspace && !loadError && <>
        {entries.length > 0 && <div className="flex flex-wrap items-end gap-2">
          <label className="min-w-40 flex-1 text-xs font-semibold text-slate-600">Sök i granskningskön
            <span className="relative mt-1 block"><Search size={15} aria-hidden className="absolute left-2.5 top-2.5 text-slate-400" />
              <input value={search} onChange={(event) => { setSearch(event.target.value); setPage(0) }} placeholder="Löpnummer, leverantör, OCR eller projekt"
                className="min-h-9 w-full rounded-md border border-slate-300 bg-white pl-8 pr-2.5 text-sm font-normal text-slate-900" />
            </span>
          </label>
          <label className="text-xs font-semibold text-slate-600">Fortnox-status
            <select className="mt-1 block min-h-9 rounded-md border border-slate-300 bg-white px-2.5 text-sm font-normal text-slate-900"
              value={sourceFilter} onChange={(event) => { setSourceFilter(event.target.value as SourceFilter); setPage(0); setOriginal(null); setEditing(null) }}>
              {Object.entries(sourceFilters).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
            </select>
          </label>
          <div role="group" aria-label="Granskningsstatus" className="flex gap-1">
            {[false, true].map((reviewed) => <button key={String(reviewed)} type="button" aria-pressed={showReviewed === reviewed}
              className="min-h-9 rounded-md border border-slate-200 px-2.5 text-sm font-semibold text-slate-700 aria-pressed:border-blue-200 aria-pressed:bg-blue-50 aria-pressed:text-blue-900"
              onClick={() => { setShowReviewed(reviewed); setPage(0); setOriginal(null); setEditing(null) }}>{reviewed ? 'Granskade' : 'Att granska'}</button>)}
          </div>
        </div>}
        {original && <FortnoxSupplierInvoiceOriginals key={original.id} entry={entries.find((entry) => entry.id === original.id) ?? original} onClose={() => setOriginal(null)} />}
        {visible.length > reviewPageSize && <nav aria-label="Sidor i granskningskön" className="flex items-center justify-end gap-2 text-sm text-slate-700">
          <button type="button" aria-label="Föregående granskningssida" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)} className="inline-flex min-h-9 items-center rounded-md border border-slate-200 px-2 disabled:opacity-40"><ChevronLeft size={16} aria-hidden /></button>
          <span>{currentPage + 1} av {lastPage + 1}</span>
          <button type="button" aria-label="Nästa granskningssida" disabled={currentPage === lastPage} onClick={() => setPage(currentPage + 1)} className="inline-flex min-h-9 items-center rounded-md border border-slate-200 px-2 disabled:opacity-40"><ChevronRight size={16} aria-hidden /></button>
        </nav>}
        {visible.length > 0 ? <div className="overflow-x-auto rounded-lg border border-slate-200" role="region" aria-label={showReviewed ? 'Granskade Fortnox-fakturor' : 'Fortnox-fakturor som väntar på granskning'} tabIndex={0}>
          <table className="w-full min-w-[880px] text-left text-sm">
            <thead className="bg-slate-50 text-xs font-semibold text-slate-600">
              <tr>{['Löpnr', 'Leverantör', 'Fakturadatum', 'Förfallodatum', 'Totalt inkl. moms', 'Saldo', 'Fortnox-status', 'Fortnox-projekt', 'Granskning', 'Åtgärder'].map((label) =>
                <th scope="col" key={label} className="px-3 py-2">{label}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-slate-100">{visiblePage.map((entry) => {
              const invoice = entry.invoiceId ? invoiceById.get(entry.invoiceId) : undefined
              const supplier = entry.supplierName || 'Leverantör saknas'
              const canReview = workspace.canManage && entry.canMove !== false
              return <tr key={entry.id} aria-current={original?.id === entry.id ? 'true' : undefined}>
                <td className="px-3 py-2 tabular-nums">{entry.givenNumber}</td>
                <th scope="row" className="px-3 py-2 font-medium text-slate-900">
                  {invoice ? <button type="button" className="text-left text-blue-800 underline" onClick={() => onOpenInvoice(invoice)}>{supplier}</button> : supplier}
                  {entry.invoiceNumber && <span className="block text-xs font-normal text-slate-500">{entry.invoiceNumber}</span>}
                </th>
                <td className="whitespace-nowrap px-3 py-2">{entry.invoiceDate || '–'}</td>
                <td className="whitespace-nowrap px-3 py-2">{entry.dueDate || '–'}</td>
                <td className="whitespace-nowrap px-3 py-2 tabular-nums">{formatAmount(entry.amountOre, entry.currency)}</td>
                <td className="whitespace-nowrap px-3 py-2 tabular-nums">{formatAmount(entry.balanceOre, entry.currency)}</td>
                <td className="px-3 py-2">{sourceStatus(entry)}</td>
                <td className="px-3 py-2">{entry.projectNumber || '–'}</td>
                <td className="px-3 py-2 text-slate-700">{entry.reviewedAt ? 'Granskad' : entry.reason || 'Att granska'}</td>
                <td className="px-3 py-2">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <button type="button" className="inline-flex min-h-8 items-center gap-1 whitespace-nowrap text-xs font-semibold text-blue-800 underline" aria-label={`Visa original för faktura ${entry.givenNumber}`} aria-expanded={original?.id === entry.id}
                      onClick={() => setOriginal((shown) => shown?.id === entry.id ? null : entry)}><FileText size={14} aria-hidden /> Visa original</button>
                    {canReview && <>
                      <button type="button" className="min-h-8 whitespace-nowrap text-xs font-semibold text-blue-800 underline disabled:opacity-50" disabled={busy}
                        aria-label={`${entry.reviewedAt ? 'Återöppna' : 'Markera granskad'} faktura ${entry.givenNumber}`} onClick={() => void markReviewed(entry)}>{entry.reviewedAt ? 'Återöppna' : 'Markera granskad'}</button>
                      {(!entry.companyIntake || entry.reviewedAt) && <button type="button" className="min-h-8 whitespace-nowrap text-xs font-semibold text-blue-800 underline disabled:opacity-50"
                        disabled={busy || !activeCases.length} aria-label={`Välj projekt för faktura ${entry.givenNumber}`} onClick={() => {
                          setEditing(entry)
                          setCaseId('')
                          setSaveError('')
                          setNotice('')
                        }}>Välj projekt</button>}
                    </>}
                  </div>
                </td>
              </tr>
            })}</tbody>
          </table>
        </div> : <p className="text-sm text-slate-600">{term || sourceFilter !== 'all' ? 'Inga fakturor matchar urvalet.' : showReviewed ? 'Inga granskade Fortnox-fakturor.' : 'Inga Fortnox-fakturor väntar på granskning.'}</p>}
        {visible.length > 0 && workspace.canManage && !activeCases.length && <p className="text-sm text-slate-600">Organisationen har inga aktiva projekt att välja.</p>}
        {editing && <form onSubmit={assign} className="flex flex-wrap items-end gap-3 rounded-lg bg-slate-50 p-3">
          <label className="min-w-0 flex-1 text-sm font-medium text-slate-800">Projekt för faktura {editing.givenNumber}
            <select ref={projectPicker} required disabled={busy} value={caseId} onChange={(event) => setCaseId(event.target.value)}
              className="mt-1 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900">
              <option value="">Välj projekt</option>
              {activeCases.map((project) => <option key={project.id} value={project.id}>{projectLabel(project)}</option>)}
            </select>
          </label>
          <ActionButton type="submit" tone="secondary" busy={busy} disabled={!caseId} busyLabel="Kopplar fakturan…"
            icon={<Link2 size={16} />} className="min-h-11 rounded-lg px-4 text-sm font-semibold">Koppla till projekt</ActionButton>
          <button type="button" disabled={busy} className="min-h-11 px-2 text-sm font-semibold text-slate-700" onClick={() => setEditing(null)}>Avbryt</button>
        </form>}
      </>}
    </section>
  </details>
}
