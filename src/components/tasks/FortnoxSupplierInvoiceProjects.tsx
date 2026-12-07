'use client'

import { useEffect, useState, type FormEvent } from 'react'
import { Link2 } from 'lucide-react'
import ActionButton from '@/components/ui/ActionButton'
import type { ActionCaseView } from '@/lib/action-cases/contracts'
import {
  FORTNOX_AUTOMATIC_ENDPOINT,
  type FortnoxAutomaticPreview,
  type FortnoxAutomaticProject,
  type FortnoxAutomaticWorkspace,
} from '@/lib/supplier-invoices/fortnoxAutomaticContracts'
import type { GizmoFortnoxProjectLink } from '@/lib/supplier-invoices/fortnoxProjectLinks'

export type FortnoxProjectWorkspace = {
  organizationId: string
  links: GizmoFortnoxProjectLink[]
  connectionVersion: number | null
}

const projectsEndpoint = '/api/supplier-invoices/fortnox/projects'
const field = 'mt-1 block min-h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-sm text-slate-900'
const projectNumberPattern = String.raw`[A-Za-z0-9][A-Za-z0-9._\/\-]{0,49}`
const dateTime = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Stockholm' })

export async function fortnoxInvoiceRequest<T>(url: string, method = 'GET', body?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, {
    method, cache: 'no-store', credentials: 'same-origin', signal,
    ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  })
  const data = await response.json().catch(() => null)
  if (!response.ok || !data) {
    throw new Error(typeof data?.error === 'string' ? data.error : 'Begäran kunde inte slutföras. Försök igen.')
  }
  return data as T
}

export default function FortnoxSupplierInvoiceProjects({ cases }: { cases: readonly ActionCaseView[] }) {
  const [workspace, setWorkspace] = useState<FortnoxAutomaticWorkspace | null>(null)
  const [busy, setBusy] = useState('load')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [editing, setEditing] = useState('')
  const [projectNumber, setProjectNumber] = useState('')
  const [preview, setPreview] = useState<FortnoxAutomaticPreview | null>(null)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    void fortnoxInvoiceRequest<FortnoxAutomaticWorkspace>(FORTNOX_AUTOMATIC_ENDPOINT, 'GET', undefined, controller.signal)
      .then((fresh) => { if (!controller.signal.aborted) setWorkspace(fresh) })
      .catch((failure) => { if (!controller.signal.aborted) setError((failure as Error).message) })
      .finally(() => { if (!controller.signal.aborted) setBusy('') })
    return () => controller.abort()
  }, [reload])

  async function saveNumber(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!workspace?.connectionVersion || busy || !editing) return
    const expectedNumber = workspace.projects.find((project) => project.caseId === editing)?.projectNumber ?? null
    if (expectedNumber === projectNumber.trim()) { setEditing(''); return }
    setBusy(editing)
    setError('')
    setNotice('')
    setPreview(null)
    try {
      await fortnoxInvoiceRequest<FortnoxProjectWorkspace>(projectsEndpoint, 'PUT', {
        caseId: editing, projectNumber: projectNumber.trim(), expectedNumber,
        connectionVersion: workspace.connectionVersion, organizationId: workspace.organizationId,
      })
      setWorkspace(await fortnoxInvoiceRequest<FortnoxAutomaticWorkspace>(FORTNOX_AUTOMATIC_ENDPOINT))
      setNotice('Projektnumret är sparat.')
      setEditing('')
    } catch (failure) { setError((failure as Error).message) }
    finally { setBusy('') }
  }

  async function runProjectAction(project: FortnoxAutomaticProject, action: 'toggle' | 'test') {
    if (!workspace?.connectionVersion || busy) return
    setBusy(project.caseId)
    setError('')
    setNotice('')
    setPreview(null)
    const scope = {
      organizationId: workspace.organizationId, connectionVersion: workspace.connectionVersion,
      caseId: project.caseId, projectNumber: project.projectNumber,
    }
    try {
      if (action === 'test') {
        setPreview(await fortnoxInvoiceRequest<FortnoxAutomaticPreview>(FORTNOX_AUTOMATIC_ENDPOINT, 'POST', scope))
      } else {
        setWorkspace(await fortnoxInvoiceRequest<FortnoxAutomaticWorkspace>(FORTNOX_AUTOMATIC_ENDPOINT, 'PATCH', {
          ...scope, expectedRevision: project.revision, enabled: !project.enabled,
        }))
        setNotice(`${project.title}: automatisk hämtning ${project.enabled ? 'av' : 'på'}.`)
      }
    } catch (failure) { setError((failure as Error).message) }
    finally { setBusy('') }
  }

  const linked = workspace?.projects ?? []
  const linkedIds = new Set(linked.map((project) => project.caseId))
  const rows = [
    ...linked.map((project) => ({ caseId: project.caseId, title: project.title, isClosed: project.isClosed, project })),
    ...cases.filter((project) => !linkedIds.has(project.id) && project.status !== 'completed' && project.status !== 'cancelled')
      .map((project) => ({ caseId: project.id, title: project.title, isClosed: false, project: null })),
  ].sort((a, b) => a.title.localeCompare(b.title, 'sv-SE'))
  const previewProject = linked.find((project) => project.projectNumber === preview?.projectNumber)

  return <section id="fortnox-projects" aria-label="Projektkopplingar och automatisk hämtning" className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3">
    {workspace?.connectionVersion ? <p className="text-sm text-slate-600">Aktivera hämtning för de projekt som ska ingå i nattkörningen. Provkörning visar vad Fortnox hittar för ett projekt.</p> : null}
    {busy === 'load' && <p role="status" className="text-sm text-slate-600">Läser projektinställningar…</p>}
    {error && <div role="alert" className="rounded-md bg-rose-50 p-2 text-sm text-rose-900">{error}{!workspace &&
      <button type="button" className="ml-2 underline" disabled={Boolean(busy)} onClick={() => { setBusy('load'); setError(''); setReload((value) => value + 1) }}>Försök igen</button>}
    </div>}
    {notice && <p role="status" className="text-sm text-emerald-800">{notice}</p>}
    {workspace && !workspace.connectionVersion && <p className="text-sm text-amber-900">Verifiera Fortnox under Organisation → Integrationer för att hantera projektkopplingar.</p>}
    {workspace?.connectionVersion && (rows.length ? <div className="relative w-full min-w-0 overflow-auto rounded-md border border-slate-200 bg-white" role="region" aria-label="Fortnox-projekt" tabIndex={0}>
      <table className="w-full min-w-[690px] text-left text-sm">
        <thead className="bg-slate-50 text-xs font-semibold text-slate-600">
          <tr>{['Projekt', 'Fortnox-projektnr', 'Hämta automatiskt', 'Senaste körning', 'Åtgärder'].map((column) =>
            <th key={column} scope="col" className="px-3 py-1.5">{column}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-slate-100">{rows.map((row) => {
          const project = row.project
          const rowBusy = busy === row.caseId
          const lastCounts = project?.lastCounts
          return <tr key={row.caseId}>
            <th scope="row" className="px-3 py-1.5 font-medium text-slate-900">{row.title}
              {row.isClosed && <span className="ml-2 text-xs font-normal text-slate-500">Stängt</span>}
            </th>
            <td className="px-3 py-1.5 text-slate-700">
              <button type="button" disabled={Boolean(busy) || row.isClosed} className="min-h-8 whitespace-nowrap text-left font-semibold text-violet-800 underline disabled:text-slate-500" aria-label={`Projektnummer för ${row.title}`} onClick={() => {
                setEditing(row.caseId); setProjectNumber(project?.projectNumber ?? ''); setNotice(''); setError('')
              }}>{project?.projectNumber ?? 'Koppla projektnummer'}</button>
            </td>
            <td className="px-3 py-1.5 text-slate-700">
              {project ? <label className="inline-flex min-h-8 items-center gap-2 whitespace-nowrap">
                <input type="checkbox" checked={project.enabled} disabled={Boolean(busy) || (row.isClosed && !project.enabled)}
                  aria-label={`Hämta automatiskt för ${row.title}`} onChange={() => void runProjectAction(project, 'toggle')} />
                {rowBusy ? 'Arbetar…' : project.enabled ? row.isClosed ? 'Pausad' : 'På' : 'Av'}
              </label> : <span className="text-xs text-slate-500">Kräver projektnummer</span>}
            </td>
            <td className="px-3 py-1.5 text-xs text-slate-600">
              {project?.lastSuccessfulAt ? dateTime.format(new Date(project.lastSuccessfulAt)) : '–'}
              {lastCounts && <span className="block">{lastCounts.matched} till projekt · {lastCounts.pending} väntar · {lastCounts.review} behöver kontrolleras</span>}
              {project?.lastError && <span className="block text-rose-800">{project.lastError}</span>}
              {project?.nextRunAt && project.enabled && !row.isClosed && <span className="block">Nästa {dateTime.format(new Date(project.nextRunAt))}</span>}
            </td>
            <td className="px-3 py-1.5">{project && <button type="button" disabled={Boolean(busy) || row.isClosed}
              className="min-h-8 whitespace-nowrap font-semibold text-violet-800 underline disabled:opacity-50"
              onClick={() => void runProjectAction(project, 'test')} aria-label={`Provkör hämtning för ${row.title}`}>Provkör</button>}</td>
          </tr>
        })}</tbody>
      </table>
    </div> : <p className="text-sm text-slate-600">Organisationen har inga projekt att koppla.</p>)}
    {editing && <form onSubmit={saveNumber} className="flex flex-wrap items-end gap-2 rounded-md border border-slate-200 bg-white p-2.5">
      <label className="min-w-40 flex-1 text-xs font-semibold text-slate-700">Projektnummer i Fortnox
        <span className="ml-2 font-normal">{rows.find((row) => row.caseId === editing)?.title}</span>
        <input aria-label="Projektnummer i Fortnox" required maxLength={50} autoComplete="off" disabled={Boolean(busy)}
          value={projectNumber} pattern={projectNumberPattern} className={field} onChange={(event) => setProjectNumber(event.target.value)} />
      </label>
      <ActionButton type="submit" tone="secondary" busy={busy === editing} disabled={Boolean(busy)} busyLabel="Sparar…" icon={<Link2 size={15} />}
        className="min-h-9 rounded-md px-3 text-sm font-semibold">Spara projektnummer</ActionButton>
      <button type="button" disabled={Boolean(busy)} className="min-h-9 px-2 text-sm font-semibold text-slate-700" onClick={() => setEditing('')}>Avbryt</button>
    </form>}
    {preview && <section aria-label="Resultat av provkörning" className="rounded-md border border-slate-200 bg-white p-2.5 text-sm">
      <p role="status" className="font-semibold text-slate-900">{previewProject?.title || preview.projectNumber} · Provkörning klar. Inga fakturor sparades.</p>
      <p className="text-xs leading-5 text-slate-600">Ändrade sedan {preview.fromModifiedDate} · {preview.counts.matched} till projekt · {preview.counts.pending} väntar på fakturauppgifter · {preview.counts.existing} finns redan · {preview.counts.review} behöver kontrolleras · {preview.counts.skipped} hoppades över</p>
      {preview.rows.length > 0 && <ul className="mt-1.5 max-h-40 divide-y divide-slate-100 overflow-auto text-xs text-slate-700">
        {preview.rows.map((row) => <li key={row.givenNumber} className="py-1">
          <strong>{row.givenNumber}</strong> · {row.supplierName || 'Leverantör saknas'} · {row.invoiceDate || 'Datum saknas'}{row.reason ? ` · ${row.reason}` : ''}
        </li>)}
      </ul>}
    </section>}
  </section>
}
