'use client'

import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ClipboardList, Link2 } from 'lucide-react'
import ActionButton from '@/components/ui/ActionButton'
import type { ActionCaseView } from '@/lib/action-cases/contracts'
import type { SupplierInvoice } from '@/lib/supplier-invoices/contracts'
import {
  FORTNOX_SUPPLIER_INVOICE_INBOX_ENDPOINT as endpoint,
  type FortnoxSupplierInvoiceInboxEntry,
  type FortnoxSupplierInvoiceInboxWorkspace,
} from '@/lib/supplier-invoices/fortnoxImportContracts'

const amountFormat = new Intl.NumberFormat('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export default function FortnoxSupplierInvoiceReview({ cases, invoices, reload, onChanged, onOpenInvoice }: {
  cases: readonly ActionCaseView[]
  invoices: SupplierInvoice[]
  reload: number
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
  const projectPicker = useRef<HTMLSelectElement>(null)
  const activeCases = cases.filter((project) => project.status !== 'completed' && project.status !== 'cancelled')
  const invoiceById = new Map(invoices.map((invoice) => [invoice.id, invoice]))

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
      onChanged()
    } catch (failure) {
      setSaveError(failure instanceof Error ? failure.message : 'Fakturan kunde inte kopplas till projektet.')
    } finally {
      setBusy(false)
    }
  }

  return <details className="mt-2 rounded-md border border-slate-200 bg-white px-2.5 py-1.5">
    <summary className="w-fit cursor-pointer text-sm font-semibold text-slate-900">
      <span className="inline-flex items-center gap-2 align-middle"><ClipboardList size={17} aria-hidden /> Att granska {workspace ? `(${workspace.entries.length})` : ''}</span>
    </summary>
    <section aria-label="Fortnox-fakturor att granska" className="mt-2 space-y-2">
      {loading && <p role="status" className="text-sm text-slate-600">Läser fakturor för granskning…</p>}
      {loadError && <div>
        <p role="alert" className="text-sm text-rose-800">{loadError}</p>
        <button type="button" className="min-h-11 text-sm font-semibold text-violet-800 underline" onClick={onChanged}>Läs granskningslistan igen</button>
      </div>}
      {saveError && <p role="alert" className="text-sm text-rose-800">{saveError}</p>}
      {notice && <p role="status" className="text-sm text-emerald-800">{notice}</p>}
      {workspace && !loadError && (workspace.entries.length ? <>
        {workspace.canManage && <p className="text-sm text-slate-600">Välj projekt för fakturor som behöver kopplas manuellt.</p>}
        <div className="overflow-x-auto rounded-lg border border-slate-200" role="region" aria-label="Fakturor som saknar projekt" tabIndex={0}>
          <table className="w-full min-w-[690px] text-left text-sm">
            <thead className="bg-slate-50 text-xs font-semibold text-slate-600">
              <tr>{['Leverantör', 'Löpnummer', 'Datum', 'Totalt inkl. moms', 'Fortnox-projekt', 'Granskning', 'Åtgärd'].map((label) =>
                <th scope="col" key={label} className="px-3 py-2">{label}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-slate-100">{workspace.entries.map((entry) => {
              const invoice = entry.invoiceId ? invoiceById.get(entry.invoiceId) : undefined
              const supplier = entry.supplierName || 'Leverantör saknas'
              return <tr key={entry.id}>
                <th scope="row" className="px-3 py-2 font-medium text-slate-900">
                  {invoice ? <button type="button" className="text-left text-violet-800 underline" onClick={() => onOpenInvoice(invoice)}>{supplier}</button> : supplier}
                  {entry.invoiceNumber && <span className="block text-xs font-normal text-slate-500">{entry.invoiceNumber}</span>}
                </th>
                <td className="px-3 py-2">{entry.givenNumber}</td>
                <td className="whitespace-nowrap px-3 py-2">{entry.invoiceDate || '–'}</td>
                <td className="whitespace-nowrap px-3 py-2 tabular-nums">{entry.amountOre === null ? '–' : `${amountFormat.format(entry.amountOre / 100)} ${entry.currency}`}</td>
                <td className="px-3 py-2">{entry.projectNumber || '–'}</td>
                <td className="px-3 py-2 text-slate-700">{entry.reason || 'Projekt saknas.'}</td>
                <td className="px-3 py-2">
                  {workspace.canManage && entry.canMove !== false ? <button type="button" className="min-h-11 whitespace-nowrap font-semibold text-violet-800 underline disabled:opacity-50"
                    disabled={busy || !activeCases.length} aria-label={`Välj projekt för faktura ${entry.givenNumber}`} onClick={() => {
                      setEditing(entry)
                      setCaseId('')
                      setSaveError('')
                      setNotice('')
                    }}>Välj projekt</button> : <span className="text-xs text-slate-600">Projektval kräver en aktiv koppling till fakturans Fortnox-företag.</span>}
                </td>
              </tr>
            })}</tbody>
          </table>
        </div>
        {workspace.canManage && !activeCases.length && <p className="text-sm text-slate-600">Organisationen har inga aktiva projekt att välja.</p>}
        {editing && <form onSubmit={assign} className="flex flex-wrap items-end gap-3 rounded-lg bg-slate-50 p-3">
          <label className="min-w-0 flex-1 text-sm font-medium text-slate-800">Projekt för faktura {editing.givenNumber}
            <select ref={projectPicker} required disabled={busy} value={caseId} onChange={(event) => setCaseId(event.target.value)}
              className="mt-1 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900">
              <option value="">Välj projekt</option>
              {activeCases.map((project) => <option key={project.id} value={project.id}>{project.title}</option>)}
            </select>
          </label>
          <ActionButton type="submit" tone="secondary" busy={busy} disabled={!caseId} busyLabel="Kopplar fakturan…"
            icon={<Link2 size={16} />} className="min-h-11 rounded-lg px-4 text-sm font-semibold">Koppla till projekt</ActionButton>
          <button type="button" disabled={busy} className="min-h-11 px-2 text-sm font-semibold text-slate-700" onClick={() => setEditing(null)}>Avbryt</button>
        </form>}
      </> : <p className="text-sm text-slate-600">Inga Fortnox-fakturor väntar på granskning.</p>)}
    </section>
  </details>
}
