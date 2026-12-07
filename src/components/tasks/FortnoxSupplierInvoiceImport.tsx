'use client'

import { useState, type FormEvent } from 'react'
import { Download, Link2, Search } from 'lucide-react'
import ActionButton from '@/components/ui/ActionButton'
import type { ActionCaseView } from '@/lib/action-cases/contracts'
import { MAX_FORTNOX_IMPORT_SELECTION, MAX_FORTNOX_PREVIEW_DAYS } from '@/lib/supplier-invoices/fortnoxImportContracts'
import type {
  FortnoxInvoiceImportResult, FortnoxInvoicePreview, FortnoxInvoicePreviewRow, FortnoxInvoiceSearch,
} from '@/lib/supplier-invoices/fortnoxImportContracts'
import type { GizmoFortnoxProjectLink } from '@/lib/supplier-invoices/fortnoxProjectLinks'
import { invoiceToday } from './SupplierInvoiceEditor'

const endpoint = '/api/supplier-invoices/fortnox'
const field = 'mt-1 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900'
const projectNumberPattern = String.raw`[A-Za-z0-9][A-Za-z0-9._\/\-]{0,49}`
const batchSize = MAX_FORTNOX_IMPORT_SELECTION
const destinations = { project: 'Till projekt', project_pending: 'Till projekt · fakturauppgifter behöver kontrolleras', review: 'Till Att granska' }
const savedDestinations = { project: 'I projektet', project_pending: 'I projektet · fakturauppgifter behöver kontrolleras', review: 'I Att granska' }
type Criteria = FortnoxInvoiceSearch & { organizationId: string; connectionVersion: number }
type ProjectLinks = { organizationId: string; links: GizmoFortnoxProjectLink[]; connectionVersion: number | null; companyName: string | null }
type Busy = 'links' | 'mapping' | 'preview' | 'import'

function daysBefore(date: string, days: number) {
  const parsed = new Date(`${date}T00:00:00.000Z`)
  parsed.setUTCDate(parsed.getUTCDate() - days)
  return parsed.toISOString().slice(0, 10)
}

function displayTotal(row: FortnoxInvoicePreviewRow) {
  if (row.totalAmountOre === null) return '–'
  const amount = new Intl.NumberFormat('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    .format(row.totalAmountOre / 100)
  return `${amount} ${row.currency}`.trim()
}

async function requestJson<T>(url: string, method = 'GET', body?: object): Promise<T> {
  const response = await fetch(url, {
    method, cache: 'no-store', credentials: 'same-origin',
    ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  })
  const data = await response.json().catch(() => null)
  if (!response.ok || !data) {
    throw new Error(typeof data?.error === 'string' ? data.error : 'Begäran kunde inte slutföras. Försök igen.')
  }
  return data as T
}

export default function FortnoxSupplierInvoiceImport({ cases, onImported }: { cases: ActionCaseView[]; onImported: () => void }) {
  const [open, setOpen] = useState(false)
  const [workspace, setWorkspace] = useState<ProjectLinks | null>(null)
  const [busy, setBusy] = useState<Busy | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [fromDate, setFromDate] = useState(() => daysBefore(invoiceToday(), 29))
  const [toDate, setToDate] = useState(invoiceToday)
  const [caseFilter, setCaseFilter] = useState('')
  const [mappingCase, setMappingCase] = useState('')
  const [mappingNumber, setMappingNumber] = useState('')
  const [preview, setPreview] = useState<(FortnoxInvoicePreview & { criteria: Criteria }) | null>(null)
  const [selected, setSelected] = useState<string[]>([])
  const links = workspace?.links
  const activeCases = cases.filter((project) => project.status !== 'completed' && project.status !== 'cancelled')
  const activeLinks = links?.filter((link) => !link.isClosed) ?? []
  const projectNumber = activeLinks.find((link) => link.caseId === caseFilter)?.projectNumber

  function clearPreview() {
    setPreview(null)
    setSelected([])
    setNotice('')
    setError('')
  }

  async function loadLinks() {
    setError('')
    setBusy('links')
    try {
      const fresh = await requestJson<ProjectLinks>(`${endpoint}/projects`)
      setWorkspace(fresh)
      if (caseFilter && !fresh.links.some((link) => !link.isClosed && link.caseId === caseFilter)) setCaseFilter('')
    } catch (failure) {
      setError((failure as Error).message)
    } finally { setBusy(null) }
  }

  async function saveMapping(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !links || !workspace?.connectionVersion || !mappingCase || !mappingNumber.trim()) return
    clearPreview()
    setBusy('mapping')
    try {
      const expectedNumber = links.find((link) => link.caseId === mappingCase)?.projectNumber ?? null
      const fresh = await requestJson<ProjectLinks>(`${endpoint}/projects`, 'PUT', {
        caseId: mappingCase, projectNumber: mappingNumber.trim(), expectedNumber,
        connectionVersion: workspace.connectionVersion,
        organizationId: workspace.organizationId,
      })
      setWorkspace(fresh)
      setCaseFilter(mappingCase)
      setNotice('Projektnumret är sparat.')
    } catch (failure) {
      setError((failure as Error).message)
    } finally { setBusy(null) }
  }

  async function loadPreview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !workspace?.connectionVersion || !fromDate || !toDate || fromDate > toDate || (caseFilter && !projectNumber)) return
    clearPreview()
    setBusy('preview')
    const criteria = {
      fromDate, toDate, organizationId: workspace.organizationId, connectionVersion: workspace.connectionVersion,
      ...(projectNumber ? { projectNumber } : {}),
    }
    try {
      const result = await requestJson<FortnoxInvoicePreview>(endpoint, 'POST', { operation: 'preview', ...criteria })
      setPreview({ ...result, criteria })
    } catch (failure) {
      setError((failure as Error).message)
    } finally { setBusy(null) }
  }

  async function importSelected() {
    if (busy || !preview || preview.truncated || !selected.length) return
    setError('')
    setNotice('')
    setBusy('import')
    try {
      const result = await requestJson<FortnoxInvoiceImportResult>(endpoint, 'POST', {
        operation: 'import', ...preview.criteria, previewToken: preview.previewToken, givenNumbers: selected,
      })
      const byId = new Map(result.rows.map((row) => [row.givenNumber, row]))
      // One confirmation uses one preview. Keep the results visible, with a fresh preview required for the next group.
      setPreview({ ...preview, previewToken: '', rows: preview.rows.map((row) => byId.get(row.givenNumber) ?? row) })
      setSelected([])
      const needsAttention = result.review - result.savedForReview
      setNotice([
        `${result.placedInProject} till projekt`,
        `${result.savedForReview} till Att granska`,
        `${result.existing} fanns redan`,
        ...(needsAttention > 0 ? [`${needsAttention} kunde inte sparas`] : []),
      ].join(' · '))
      if (result.placedInProject || result.savedForReview) onImported()
    } catch (failure) {
      setError((failure as Error).message)
    } finally { setBusy(null) }
  }

  function toggle() {
    if (busy) return
    setOpen(!open)
    if (!open) {
      clearPreview()
      void loadLinks()
    }
  }

  return <div className="mt-4">
    <button type="button" onClick={toggle} disabled={Boolean(busy)} aria-expanded={open} aria-controls="fortnox-import"
      className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-slate-300 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
      <Download size={17} aria-hidden /> Hämta från Fortnox
    </button>
    {open && <section id="fortnox-import" aria-label="Manuell hämtning från Fortnox"
      className="mt-3 space-y-4 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:p-5">
      <p className="text-sm text-slate-600">Välj en period på högst {MAX_FORTNOX_PREVIEW_DAYS} dagar efter fakturadatum. När du importerar hamnar fakturor med en entydig matchning i rätt projekt. Övriga fakturor som kan sparas hamnar under Att granska.</p>
      {busy === 'links' && <p role="status" className="text-sm text-slate-600">Läser projektkopplingar…</p>}
      {!workspace && !busy && <button type="button" className="text-sm font-semibold text-violet-800 underline" onClick={() => void loadLinks()}>Läs projektkopplingarna igen</button>}
      {workspace && !workspace.connectionVersion && <p className="text-sm text-amber-900">Verifiera Fortnox under Organisation → Integrationer och öppna hämtningen igen.</p>}
      {workspace?.connectionVersion && links && <>
        {workspace.companyName && <p className="text-sm text-slate-600">Fortnox-företag <strong>{workspace.companyName}</strong></p>}
        <form onSubmit={loadPreview} className="flex flex-wrap items-end gap-3">
          <label className="text-sm font-medium text-slate-700">Fakturadatum från
            <input type="date" required value={fromDate} max={toDate || undefined} disabled={Boolean(busy)} className={field}
              onChange={(event) => { setFromDate(event.target.value); clearPreview() }} />
          </label>
          <label className="text-sm font-medium text-slate-700">Fakturadatum till
            <input type="date" required value={toDate} min={fromDate || undefined} disabled={Boolean(busy)} className={field}
              onChange={(event) => { setToDate(event.target.value); clearPreview() }} />
          </label>
          <label className="min-w-52 flex-1 text-sm font-medium text-slate-700">Projekt
            <select value={caseFilter} disabled={Boolean(busy)} className={field}
              onChange={(event) => { setCaseFilter(event.target.value); clearPreview() }}>
              <option value="">Alla fakturor i perioden</option>
              {activeLinks.map((link) => <option key={link.caseId} value={link.caseId}>{link.projectNumber} · {link.title}</option>)}
            </select>
          </label>
          <ActionButton type="submit" tone="secondary" busy={busy === 'preview'} disabled={Boolean(busy)}
            busyLabel="Hämtar fakturor…" icon={<Search size={16} />} className="min-h-11 rounded-lg px-4 text-sm font-semibold">
            Förhandsgranska
          </ActionButton>
        </form>

        <details className="rounded-lg border border-slate-200 bg-white px-3 py-2">
          <summary className="w-fit cursor-pointer text-sm font-semibold text-slate-700">Koppla projektnummer</summary>
          <form onSubmit={saveMapping} className="mt-3 flex flex-wrap items-end gap-3">
            <label className="min-w-52 flex-1 text-sm font-medium text-slate-700">Gizmo-projekt
              <select value={mappingCase} required disabled={Boolean(busy)} className={field} onChange={(event) => {
                setMappingCase(event.target.value)
                setMappingNumber(links.find((link) => link.caseId === event.target.value)?.projectNumber ?? '')
              }}>
                <option value="">Välj projekt</option>
                {activeCases.map((project) => <option key={project.id} value={project.id}>{project.title}</option>)}
              </select>
            </label>
            <label className="min-w-36 text-sm font-medium text-slate-700">Projektnummer i Fortnox
              <input value={mappingNumber} autoComplete="off" disabled={Boolean(busy)} required maxLength={50}
                className={field} pattern={projectNumberPattern} onChange={(event) => setMappingNumber(event.target.value)} />
            </label>
            <ActionButton type="submit" tone="secondary" busy={busy === 'mapping'} busyLabel="Sparar koppling…"
              disabled={Boolean(busy)} icon={<Link2 size={16} />} className="min-h-11 rounded-lg px-4 text-sm font-semibold">
              Spara koppling
            </ActionButton>
          </form>
        </details>
      </>}

      {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
      {notice && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">{notice}</p>}
      {preview && <section aria-label="Förhandsgranskade fakturor" className="space-y-3">
        {preview.previewToken && <p className="text-sm text-slate-600">
          {preview.rows.filter((row) => row.canSave && (row.disposition === 'project' || row.disposition === 'project_pending')).length} till projekt · {preview.rows.filter((row) => row.canSave && row.disposition === 'review').length} till Att granska · {preview.rows.filter((row) => row.status === 'existing').length} finns redan
        </p>}
        {preview.truncated && <p role="status" className="text-sm text-amber-900">Fler fakturor finns. Välj en kortare period eller ett projekt för att importera.</p>}
        {!preview.rows.length ? <p className="text-sm text-slate-600">Fortnox returnerade inga fakturor för urvalet.</p> :
          <div className="max-h-96 overflow-auto rounded-lg border border-slate-200 bg-white" tabIndex={0} role="region" aria-label="Fakturor från Fortnox">
            <table className="w-full min-w-[670px] text-left text-sm">
              <thead className="sticky top-0 bg-slate-100 text-xs font-semibold text-slate-600">
                <tr>{['Välj', 'Leverantör', 'Fakturadatum', 'Löpnummer', 'Projekt', 'Totalt inkl. moms', 'Status'].map((column) =>
                  <th key={column} scope="col" className="px-3 py-2">{column}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-slate-100">{preview.rows.map((row) => {
                const checked = selected.includes(row.givenNumber)
                const status = row.disposition ? (row.canSave ? destinations : savedDestinations)[row.disposition]
                  : row.status === 'existing' ? 'Finns redan' : row.status === 'review' ? 'Behöver kontrolleras' : 'Ny'
                return <tr key={row.givenNumber}>
                  <td className="px-3 py-2">{row.canSave && <input type="checkbox" checked={checked}
                    aria-label={`Välj faktura ${row.givenNumber} från ${row.supplierName}`}
                    disabled={Boolean(busy) || preview.truncated || !preview.previewToken || (!checked && selected.length >= batchSize)}
                    onChange={() => setSelected((value) => checked ? value.filter((id) => id !== row.givenNumber) : [...value, row.givenNumber])} />}</td>
                  <td className="px-3 py-2 font-medium text-slate-900">{row.supplierName || 'Leverantör saknas'}
                    <span className="block text-xs font-normal text-slate-500">{row.invoiceNumber}</span></td>
                  <td className="whitespace-nowrap px-3 py-2 text-slate-600">{row.invoiceDate || '–'}</td>
                  <td className="px-3 py-2 text-slate-600">{row.givenNumber}</td>
                  <td className="px-3 py-2 text-slate-600">{[row.projectNumber, row.projectName].filter(Boolean).join(' · ') || '–'}</td>
                  <td className="whitespace-nowrap px-3 py-2 tabular-nums text-slate-700">{displayTotal(row)}</td>
                  <td className={`px-3 py-2 ${row.status === 'review' ? 'text-amber-900' : 'text-slate-700'}`}>
                    <span className="font-medium">{status}</span>
                    {row.reason && <span className="block text-xs leading-5">{row.reason}</span>}
                  </td>
                </tr>
              })}</tbody>
            </table>
          </div>}
        {!preview.truncated && (preview.rows.some((row) => row.canSave) || !preview.previewToken) &&
          (preview.previewToken ? <div className="flex flex-wrap items-center gap-3">
            <ActionButton type="button" tone="slate" busy={busy === 'import'} disabled={Boolean(busy) || !selected.length}
              busyLabel="Importerar…" onClick={() => void importSelected()} className="min-h-11 rounded-lg px-4 text-sm font-semibold">
              {selected.length ? `Importera valda (${selected.length})` : 'Importera valda'}
            </ActionButton>
            <p className="text-xs text-slate-500">Välj upp till {batchSize} fakturor åt gången.</p>
          </div> : <p className="text-sm text-slate-600">Förhandsgranska igen för att importera fler fakturor.</p>)}
      </section>}
    </section>}
  </div>
}
