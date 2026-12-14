'use client'

import { useEffect, useState, type FormEvent } from 'react'
import { Download, Save } from 'lucide-react'
import ActionButton from '@/components/ui/ActionButton'
import { FORTNOX_HISTORICAL_IMPORT_END_DATE, MAX_FORTNOX_IMPORT_SELECTION, MAX_FORTNOX_PREVIEW_DAYS } from '@/lib/supplier-invoices/fortnoxImportContracts'
import type {
  FortnoxInvoiceImportResult, FortnoxInvoicePreview, FortnoxInvoicePreviewRow, FortnoxInvoiceSearch,
} from '@/lib/supplier-invoices/fortnoxImportContracts'
import FortnoxCompanyImport from './FortnoxCompanyImport'
import { invoiceToday } from './SupplierInvoiceEditor'
import { fortnoxInvoiceRequest, type FortnoxProjectWorkspace } from './FortnoxSupplierInvoiceProjects'

const endpoint = '/api/supplier-invoices/fortnox'
const historicalEndDate = FORTNOX_HISTORICAL_IMPORT_END_DATE
const historicalEndLabel = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(historicalEndDate))
const field = 'mt-1 block min-h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-sm text-slate-900'
const batchSize = MAX_FORTNOX_IMPORT_SELECTION
const destinations = { project: 'Till projekt', project_pending: 'Till projekt · fakturauppgifter behöver kontrolleras', review: 'Till Att granska' }
const savedDestinations = { project: 'I projektet', project_pending: 'I projektet · fakturauppgifter behöver kontrolleras', review: 'I Att granska' }
type Criteria = FortnoxInvoiceSearch & { organizationId: string; connectionVersion: number }
type Busy = 'links' | 'preview' | 'import'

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

export default function FortnoxSupplierInvoiceImport({ onQueued }: { onQueued: () => void }) {
  const [workspace, setWorkspace] = useState<FortnoxProjectWorkspace | null>(null)
  const [busy, setBusy] = useState<Busy | null>('links')
  const [reloadLinks, setReloadLinks] = useState(0)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [toDate, setToDate] = useState(() => invoiceToday() < historicalEndDate ? invoiceToday() : historicalEndDate)
  const [fromDate, setFromDate] = useState(() => daysBefore(toDate, 29))
  const [caseFilter, setCaseFilter] = useState('')
  const [preview, setPreview] = useState<(FortnoxInvoicePreview & { criteria: Criteria }) | null>(null)
  const [selected, setSelected] = useState<string[]>([])
  const activeLinks = workspace?.links.filter((link) => !link.isClosed) ?? []
  const projectNumber = activeLinks.find((link) => link.caseId === caseFilter)?.projectNumber
  const eligible = preview?.rows.filter((row) => row.canSave) ?? []

  function clearPreview() {
    setPreview(null)
    setSelected([])
    setNotice('')
    setError('')
  }

  useEffect(() => {
    const controller = new AbortController()
    void fortnoxInvoiceRequest<FortnoxProjectWorkspace>(`${endpoint}/projects`, 'GET', undefined, controller.signal)
      .then((fresh) => { if (!controller.signal.aborted) setWorkspace(fresh) })
      .catch((failure) => { if (!controller.signal.aborted) setError((failure as Error).message) })
      .finally(() => { if (!controller.signal.aborted) setBusy(null) })
    return () => controller.abort()
  }, [reloadLinks])

  async function loadPreview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !workspace?.connectionVersion || !projectNumber || !fromDate || !toDate || fromDate > toDate || toDate > historicalEndDate) return
    clearPreview()
    setBusy('preview')
    const criteria = { fromDate, toDate, projectNumber, organizationId: workspace.organizationId, connectionVersion: workspace.connectionVersion }
    try {
      const result = await fortnoxInvoiceRequest<FortnoxInvoicePreview>(endpoint, 'POST', { operation: 'preview', ...criteria })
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
      const result = await fortnoxInvoiceRequest<FortnoxInvoiceImportResult>(endpoint, 'POST', {
        operation: 'import', ...preview.criteria, previewToken: preview.previewToken, givenNumbers: selected,
      })
      const byId = new Map(result.rows.map((row) => [row.givenNumber, row]))
      // One confirmation uses one preview. Keep the results visible, with a fresh preview required for the next group.
      setPreview({ ...preview, previewToken: '', rows: preview.rows.map((row) => byId.get(row.givenNumber) ?? row) })
      setSelected([])
      const needsAttention = result.review - result.savedForReview
      setNotice([
        ...(result.placedInProject ? [`${result.placedInProject} till projekt`] : []),
        `${result.savedForReview} till Att granska`,
        `${result.existing} fanns redan`,
        ...(needsAttention > 0 ? [`${needsAttention} kunde inte sparas`] : []),
      ].join(' · '))
      if (result.placedInProject || result.savedForReview) onQueued()
    } catch (failure) {
      setError((failure as Error).message)
    } finally { setBusy(null) }
  }

  return <section id="fortnox-import" aria-label="Manuell hämtning från Fortnox"
      className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3">
      {busy === 'links' && <p role="status" className="text-sm text-slate-600">Läser Fortnox-anslutningen…</p>}
      {!workspace && !busy && <button type="button" className="text-sm font-semibold text-violet-800 underline" onClick={() => {
        setBusy('links'); setError(''); setReloadLinks((value) => value + 1)
      }}>Läs Fortnox-anslutningen igen</button>}
      {workspace && !workspace.connectionVersion && <p className="text-sm text-amber-900">Verifiera Fortnox under Organisation → Integrationer och öppna hämtningen igen.</p>}
      {workspace?.connectionVersion && <>
        <FortnoxCompanyImport key={`${workspace.organizationId}:${workspace.connectionVersion}`} workspace={{ organizationId: workspace.organizationId, connectionVersion: workspace.connectionVersion }} onQueued={onQueued} />
        <details className="rounded-md border border-slate-200 bg-white p-2.5">
          <summary className="w-fit cursor-pointer text-sm font-semibold text-slate-800">Äldre fakturor</summary>
          <div className="mt-2 space-y-2.5">
            <form onSubmit={loadPreview} className="flex flex-wrap items-end gap-2.5">
              <label className="text-xs font-semibold text-slate-700">Fakturadatum från
                <input type="date" required value={fromDate} max={toDate || undefined} disabled={Boolean(busy)} className={field}
                  onChange={(event) => { setFromDate(event.target.value); clearPreview() }} />
              </label>
              <label className="text-xs font-semibold text-slate-700">Fakturadatum till
                <input type="date" required value={toDate} min={fromDate || undefined} max={historicalEndDate} disabled={Boolean(busy)} className={field}
                  onChange={(event) => { setToDate(event.target.value); clearPreview() }} />
              </label>
              <label className="min-w-44 flex-1 text-xs font-semibold text-slate-700">Projekt
                <select required value={caseFilter} disabled={Boolean(busy)} className={field}
                  onChange={(event) => { setCaseFilter(event.target.value); clearPreview() }}>
                  <option value="">Välj projekt</option>
                  {activeLinks.map((link) => <option key={link.caseId} value={link.caseId}>{link.projectNumber} · {link.title}</option>)}
                </select>
              </label>
              <ActionButton type="submit" tone="secondary" busy={busy === 'preview'} disabled={Boolean(busy) || !projectNumber}
                busyLabel="Hämtar fakturor…" icon={<Download size={15} />} className="min-h-9 rounded-md px-3 text-sm font-semibold">
                Hämta fakturor
              </ActionButton>
            </form>
            {!preview && <p className="text-xs text-slate-600">{activeLinks.length
              ? `Välj projekt och en period på upp till ${MAX_FORTNOX_PREVIEW_DAYS} dagar, senast ${historicalEndLabel}. Välj vilka bokförda fakturor som ska sparas till Att granska.`
              : 'Koppla ett projektnummer under Fortnox-projekt för att hämta äldre fakturor.'}</p>}
            {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
            {notice && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">{notice}</p>}
            {preview && <section aria-label="Hämtade fakturor" className="space-y-2">
              {preview.previewToken && <p role="status" className="text-xs text-slate-600">
                {preview.rows.length} hittade · {eligible.length} till Att granska · {preview.rows.filter((row) => row.status === 'existing').length} finns redan
              </p>}
              {preview.truncated && <p role="status" className="text-sm text-amber-900">Fler fakturor finns. Välj en kortare period för projektet.</p>}
              {!preview.truncated && preview.previewToken && (eligible.length > 0 ? <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <ActionButton type="button" tone="slate" busy={busy === 'import'} disabled={Boolean(busy) || !selected.length}
                  busyLabel="Sparar fakturor…" icon={<Save size={15} />} onClick={() => void importSelected()} className="min-h-9 rounded-md px-3 text-sm font-semibold">
                  {selected.length ? `Spara valda (${selected.length})` : 'Spara valda'}
                </ActionButton>
                <button type="button" disabled={Boolean(busy)} className="min-h-9 text-sm font-semibold text-violet-800 underline"
                  onClick={() => setSelected(selected.length ? [] : eligible.slice(0, batchSize).map((row) => row.givenNumber))}>
                  {selected.length ? 'Rensa val' : eligible.length > batchSize ? `Välj första ${batchSize}` : 'Välj alla valbara'}
                </button>
                <p className="text-xs text-slate-600">Välj upp till {batchSize} fakturor. Kolumnen Vid sparning visar var de hamnar.</p>
              </div> : preview.rows.length > 0 && <p className="text-sm text-slate-600">Ingen av fakturorna i urvalet kan sparas på nytt.</p>)}
              {!preview.rows.length ? <p className="text-sm text-slate-600">Inga bokförda fakturor hittades för urvalet.</p> :
                <div className="max-h-96 overflow-auto rounded-lg border border-slate-200 bg-white" tabIndex={0} role="region" aria-label="Fakturor från Fortnox">
                  <table className="w-full min-w-[670px] text-left text-sm">
                    <thead className="sticky top-0 bg-slate-100 text-xs font-semibold text-slate-600">
                      <tr>{['Välj', 'Leverantör', 'Fakturadatum', 'Löpnummer', 'Projekt', 'Totalt inkl. moms', preview.previewToken ? 'Vid sparning' : 'Status'].map((column) =>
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
              {!preview.previewToken && eligible.length > 0 && <p className="text-xs text-slate-600">Klicka på Hämta fakturor igen för att välja nästa grupp.</p>}
            </section>}
          </div>
        </details>
      </>}
      {!workspace && error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
    </section>
}
