'use client'

import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Download } from 'lucide-react'
import ActionButton from '@/components/ui/ActionButton'
import { FORTNOX_COMPANY_IMPORT_START_DATE, type FortnoxCompanyImportBatch, type FortnoxCompanySyncWorkspace } from '@/lib/supplier-invoices/fortnoxImportContracts'
import { invoiceToday } from './SupplierInvoiceEditor'
import { fortnoxInvoiceRequest } from './FortnoxSupplierInvoiceProjects'

const endpoint = '/api/supplier-invoices/fortnox/company'
const companyStartDate = FORTNOX_COMPANY_IMPORT_START_DATE
const field = 'mt-1 block min-h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-sm text-slate-900'
const emptyCompanyImport: FortnoxCompanyImportBatch = { scanned: 0, savedForReview: 0, updated: 0, existing: 0, nextCursor: null }
const dateTime = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Stockholm' })
const companyStartLabel = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(companyStartDate))

type CompanyConnection = Pick<FortnoxCompanySyncWorkspace, 'organizationId' | 'connectionVersion'>

function FortnoxCompanySchedule({ organizationId, connectionVersion }: CompanyConnection) {
  const [schedule, setSchedule] = useState<FortnoxCompanySyncWorkspace | null>(null)
  const [saving, setSaving] = useState(false)
  const [retry, setRetry] = useState(0)
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    void fortnoxInvoiceRequest<FortnoxCompanySyncWorkspace>(endpoint, 'GET', undefined, controller.signal).then((result) => {
      if (controller.signal.aborted) return
      if (result.organizationId !== organizationId || result.connectionVersion !== connectionVersion) throw new Error('Fortnox-anslutningen har ändrats. Öppna hämtningen på nytt.')
      setSchedule(result)
      setError('')
    }).catch((failure) => {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'Inställningen kunde inte läsas.')
    })
    return () => controller.abort()
  }, [organizationId, connectionVersion, retry])

  async function setEnabled(enabled: boolean) {
    if (!schedule || saving) return
    setSaving(true)
    setError('')
    try {
      const result = await fortnoxInvoiceRequest<FortnoxCompanySyncWorkspace>(endpoint, 'PATCH', { organizationId, connectionVersion, expectedRevision: schedule.revision, enabled })
      if (result.organizationId !== organizationId || result.connectionVersion !== connectionVersion) throw new Error('Fortnox-anslutningen har ändrats.')
      setSchedule(result)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Inställningen kunde inte sparas.')
      setSchedule(null)
    } finally { setSaving(false) }
  }

  return <section aria-label="Automatisk Fortnox-hämtning" className="space-y-1 rounded-md border border-slate-200 bg-white p-2.5 text-sm">
    {schedule ? <>
      <label className="inline-flex min-h-8 items-center gap-2 font-semibold text-slate-900">
        <input type="checkbox" checked={schedule.enabled} disabled={saving} onChange={(event) => void setEnabled(event.target.checked)} />
        Hämta bokförda fakturor automatiskt
      </label>
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-600">
        {schedule.lastSuccessfulAt && <span>Senast klar {dateTime.format(new Date(schedule.lastSuccessfulAt))}</span>}
        {schedule.nextRunAt && schedule.enabled && <span>Nästa hämtning {dateTime.format(new Date(schedule.nextRunAt))}</span>}
        {schedule.lastRunAt && schedule.lastError && <span className="text-rose-800">Senaste hämtningen {dateTime.format(new Date(schedule.lastRunAt))}: {schedule.lastError}</span>}
      </div>
    </> : error ? <button type="button" className="min-h-8 font-semibold text-blue-800 underline" onClick={() => {
      setError(''); setRetry((value) => value + 1)
    }}>Läs inställningen igen</button> : <p role="status" className="text-slate-600">Läser inställningen för automatisk hämtning…</p>}
    {error && <p role="alert" className="text-rose-800">{error}</p>}
  </section>
}

export default function FortnoxCompanyImport({ workspace, onQueued }: {
  workspace: CompanyConnection
  onQueued: () => void
}) {
  const today = invoiceToday()
  const [toDate, setToDate] = useState(today)
  const [progress, setProgress] = useState<FortnoxCompanyImportBatch | null>(null)
  const [busy, setBusy] = useState(false)
  const [pausing, setPausing] = useState(false)
  const [error, setError] = useState('')
  const activeRun = useRef<{ controller: AbortController; stop: boolean } | null>(null)
  const skipped = progress ? progress.scanned - progress.savedForReview - progress.updated - progress.existing : 0

  useEffect(() => () => activeRun.current?.controller.abort(), [])

  async function importCompany(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (activeRun.current || toDate < companyStartDate || toDate > today) return

    const run = { controller: new AbortController(), stop: false }
    activeRun.current = run
    setBusy(true)
    setPausing(false)
    setError('')
    let totals = progress?.nextCursor ? progress : emptyCompanyImport
    let queueChanged = false
    setProgress(totals)

    try {
      do {
        const cursor = totals.nextCursor
        const batch = await fortnoxInvoiceRequest<FortnoxCompanyImportBatch>(endpoint, 'POST', {
          organizationId: workspace.organizationId,
          connectionVersion: workspace.connectionVersion,
          fromDate: companyStartDate,
          toDate,
          ...(cursor ? { cursor } : {}),
        }, run.controller.signal)
        if (run.controller.signal.aborted) return
        if (cursor && batch.nextCursor === cursor) throw new Error('Hämtningen kunde inte fortsätta. Försök igen.')
        totals = {
          scanned: totals.scanned + batch.scanned,
          savedForReview: totals.savedForReview + batch.savedForReview,
          updated: totals.updated + batch.updated,
          existing: totals.existing + batch.existing,
          nextCursor: batch.nextCursor,
        }
        queueChanged ||= batch.savedForReview > 0 || batch.updated > 0
        setProgress(totals)
      } while (totals.nextCursor && !run.stop)
    } catch (failure) {
      if (!run.controller.signal.aborted) setError((failure as Error).message)
    } finally {
      activeRun.current = null
      if (!run.controller.signal.aborted) {
        setBusy(false)
        setPausing(false)
        if (queueChanged) onQueued()
      }
    }
  }

  return <section aria-label="Hämta bokförda leverantörsfakturor" className="space-y-2">
    <p className="text-sm text-slate-700">Bokförda leverantörsfakturor med fakturadatum från {companyStartLabel} hämtas till Att granska, även fakturor utan projektnummer.</p>
    {today >= companyStartDate && <form onSubmit={importCompany} className="flex flex-wrap items-end gap-2.5">
      <label className="text-xs font-semibold text-slate-700">Fakturadatum till
        <input type="date" required min={companyStartDate} max={today} value={toDate} disabled={busy} className={field}
          onChange={(event) => { setToDate(event.target.value); setProgress(null); setError('') }} />
      </label>
      <ActionButton type="submit" tone="blue" busy={busy} disabled={toDate < companyStartDate || toDate > today}
        busyLabel="Hämtar fakturor…" icon={<Download size={15} aria-hidden />} className="min-h-9 rounded-md px-3 text-sm font-semibold">
        {progress?.nextCursor ? 'Fortsätt hämta' : 'Hämta bokförda till Att granska'}
      </ActionButton>
      {busy && <button type="button" disabled={pausing} className="min-h-9 px-2 text-sm font-semibold text-slate-700 disabled:opacity-50" onClick={() => {
        if (activeRun.current) activeRun.current.stop = true
        setPausing(true)
      }}>{pausing ? 'Pausar efter pågående hämtning…' : 'Pausa hämtningen'}</button>}
      {!busy && progress?.nextCursor && <button type="button" className="min-h-9 px-2 text-sm font-semibold text-slate-700" onClick={() => {
        setProgress(null)
        setError('')
      }}>Återställ perioden</button>}
    </form>}
    {progress && <p role="status" className="text-sm text-slate-700">
      {!busy && !error && (progress.nextCursor ? 'Hämtningen är pausad. ' : 'Hämtningen är klar. ')}
      {progress.scanned} kontrollerade · {progress.savedForReview} nya till Att granska · {progress.updated} uppdaterade · {progress.existing} fanns redan
      {skipped > 0 && ` · ${skipped} utan bekräftad bokföring eller giltigt datum`}
    </p>}
    {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
    <FortnoxCompanySchedule {...workspace} />
  </section>
}
