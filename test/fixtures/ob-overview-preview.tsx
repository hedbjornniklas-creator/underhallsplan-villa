import { createRoot } from 'react-dom/client'
import { StrictMode, useEffect, useState } from 'react'
import { AppToastProvider } from '../../src/components/ui/AppToastProvider'
import { homeTest } from './ob-overview-client'
import Page from '../../src/app/(dashboard)/ob/page'
import ActiveOrganizationSwitcher from '../../src/components/organizations/ActiveOrganizationSwitcher'
import OrganizationContextProvider from '../../src/components/organizations/OrganizationContextProvider'
import { overviewDemoItems } from './ob-overview-data'
import { emptyObInspectionBilling, unavailableObInspectionBilling } from '../../src/lib/ob/billing'
import { selectObOverview, type OverviewFilter, type OverviewSort } from '../../src/lib/ob/overview'
import type { OverviewAssignment } from '../../src/lib/ob/overview'
import type { InspectionLifecycle } from '../../src/lib/ob/inspectionLifecycle'

declare global {
  interface Window {
    __obOverviewTest: { fail: boolean; empty: boolean; delay: number; reads: number; writes: number; urls: string[]; pageLengths: number[]; clockOffset: number; contextReads: number }
    __obLifecycleQa: { requests: { url: string; body: Record<string, unknown> }[]; fail: boolean; conflict: boolean; delay: number }
  }
}
const state = new URL(location.href).searchParams.get('state')
const assignmentChanges: Record<string, Partial<OverviewAssignment>> = {}
const lifecycleChanges: Record<string, InspectionLifecycle> = {}
const deletedInspections = new Set<string>()
const previousStatus = new Map<string, string>()
window.__obLifecycleQa = { requests: [], fail: false, conflict: false, delay: 0 }
function demoLifecycle(id: string): InspectionLifecycle {
  if (lifecycleChanges[id]) return lifecycleChanges[id]
  const item = overviewDemoItems().find(item => item.id === `inspection:${id}`)
  const current = new URLSearchParams(location.search).has('lifecycle') && id === 'legacy-7' ? 'draft'
    : item?.inspection === 'Klar' ? 'completed' : item?.archived ? 'archived' : 'ongoing'
  return { status: current, lockedAt: current === 'completed' ? '2026-11-07T10:00:00Z' : null, revision: 0,
    canDeleteDraft: current === 'draft', deleteBlockedReason: current === 'draft' ? null : 'NOT_DRAFT',
    canArchive: ['ongoing', 'completed'].includes(current), canRestore: false,
    restoreBlockedReason: current === 'archived' ? 'PREVIOUS_STATUS_UNKNOWN' : null }
}
Object.assign(window, { overviewMutationQa: { requests: [], fail: false, delay: 0 } })
window.__obOverviewTest = { fail: state === 'error', empty: state === 'empty', delay: 0, reads: 0, writes: 0, urls: [], pageLengths: [], clockOffset: 0, contextReads: 0 }
const realNow = Date.now
Date.now = () => realNow() + window.__obOverviewTest.clockOffset
const organizations = [
  { id: '11111111-1111-4111-8111-111111111111', name: 'Besiktningsbolaget Stockholm · test', isDefault: true },
  { id: '22222222-2222-4222-8222-222222222222', name: 'Hushub 1 · test', isDefault: false },
]
window.fetch = async (input, init) => {
  const requestUrl = new URL(String(input), location.href)
  const selectedOrganization = organizations.find(row => row.id === requestUrl.searchParams.get('orgId')) ?? organizations[0]
  if (requestUrl.pathname === '/api/organizations/context') {
    window.__obOverviewTest.contextReads++
    window.dispatchEvent(new Event('ob-preview-context-read'))
    await new Promise(resolve => setTimeout(resolve, 350))
    if (requestUrl.searchParams.has('orgId') && !organizations.some(row => row.id === requestUrl.searchParams.get('orgId'))) return Response.json({ error: 'Du saknar tillgång till organisationen.' }, { status: 403 })
    return Response.json({ organization: selectedOrganization, organizations })
  }
  if (requestUrl.pathname === '/api/ob/profile-card') return Response.json({ workspace: {
    profileId: 'preview-user', organization: selectedOrganization,
    card: new URLSearchParams(location.search).has('missing-profile') ? { displayName: '', email: '', companyName: '' } :
      { displayName: 'Testperson', email: 'test@example.invalid', companyName: selectedOrganization.name },
  } })
  const lifecycleMatch = requestUrl.pathname.match(/^\/api\/ob\/inspections\/([^/]+)\/lifecycle$/)
  if (lifecycleMatch) {
    const id = lifecycleMatch[1]
    if ((init?.method ?? 'GET') === 'GET') return Response.json({ lifecycle: demoLifecycle(id) })
    if (init?.method !== 'POST' || !new URLSearchParams(location.search).has('lifecycle')) throw Error('Preview mutation blocked')
    const qa = window.__obLifecycleQa
    const body = JSON.parse(String(init.body))
    qa.requests.push({ url: String(input), body })
    await new Promise(resolve => setTimeout(resolve, qa.delay))
    if (qa.fail) return Response.json({ error: 'Syntetiskt arkivfel. Inget ändrades.' }, { status: 503 })
    if (qa.conflict) return Response.json({ error: 'Besiktningen har ändrats. Kontrollera åtgärden igen.' }, { status: 409 })
    const current = demoLifecycle(id)
    if (body.expectedRevision !== current.revision || body.expectedStatus !== current.status || body.expectedLockedAt !== current.lockedAt) {
      return Response.json({ error: 'Versionen har ändrats.' }, { status: 409 })
    }
    if (body.action === 'delete_draft' && current.canDeleteDraft) { deletedInspections.add(id); return Response.json({ deleted: true }) }
    if (body.action === 'archive' && current.canArchive) previousStatus.set(id, current.status!)
    else if (!(body.action === 'restore' && current.canRestore)) return Response.json({ error: 'Åtgärden är inte tillåten.' }, { status: 409 })
    const restoring = body.action === 'restore'
    const next = { ...current, status: restoring ? previousStatus.get(id)! : 'archived', revision: current.revision + 1,
      canArchive: restoring, canRestore: !restoring, restoreBlockedReason: null }
    lifecycleChanges[id] = next
    return Response.json({ deleted: false, lifecycle: next })
  }
  if (requestUrl.pathname === '/api/ob/inspections' && init?.method === 'POST' && new URLSearchParams(location.search).has('actions')) {
    homeTest.requests.push({ url: String(input), body: JSON.parse(String(init.body)) })
    await new Promise(resolve => setTimeout(resolve, homeTest.delay))
    if (homeTest.createFailAt) return Response.json({ error: 'Syntetiskt skapandefel. Inget har sparats.' }, { status: 503 })
    window.dispatchEvent(new CustomEvent('ob-preview-created', { detail: selectedOrganization }))
    return Response.json({ propertyId: 'new-property', inspectionId: 'new-inspection', orgId: selectedOrganization.id })
  }
  if (new URLSearchParams(location.search).has('actions') && requestUrl.pathname === '/api/ob/assignments/quick-send' && init?.method === 'POST') {
    homeTest.requests.push({ url: String(input), body: JSON.parse(String(init.body)) })
    await new Promise(resolve => setTimeout(resolve, homeTest.delay))
    return Response.json(homeTest.quickStatus === 200 ? { ok: true } :
      { error: 'Syntetiskt utskicksfel', acceptUrl: '/synthetic-customer-link' }, { status: homeTest.quickStatus })
  }
  const assignmentMatch = requestUrl.pathname.match(/^\/api\/ob\/assignments\/([^/]+)$/)
  if (assignmentMatch && init?.method === 'PATCH' && new URLSearchParams(location.search).has('manage')) {
    const qa = (window as unknown as { overviewMutationQa: { requests: unknown[]; fail: boolean; delay: number } }).overviewMutationQa
    const body = JSON.parse(String(init.body))
    qa.requests.push({ url: String(input), body })
    await new Promise(resolve => setTimeout(resolve, qa.delay))
    if (qa.fail) return Response.json({ error: 'Syntetiskt fel. Inget ändrades.' }, { status: 503 })
    assignmentChanges[assignmentMatch[1]] = { ...assignmentChanges[assignmentMatch[1]], ...body }
    return Response.json({ assignment: { id: assignmentMatch[1], ...body } })
  }
  if ((init?.method ?? 'GET') !== 'GET') {
    window.__obOverviewTest.writes++
    throw Error('This preview does not send or save anything')
  }
  const url = new URL(String(input), location.href)
  if (url.pathname !== '/api/ob/overview') return Response.json({}, { status: 404 })
  window.__obOverviewTest.reads++
  window.__obOverviewTest.urls.push(url.search)
  const responseState = { ...window.__obOverviewTest }
  await new Promise(resolve => setTimeout(resolve, responseState.delay))
  const billingOverrides = state === 'billing' ? new Map([
    ['inspection-3', { ...emptyObInspectionBilling(), invoiceNumber: 'MUST-NOT-SHOW-IN-LIST' }],
    ['legacy-0', emptyObInspectionBilling()], ['legacy-1', unavailableObInspectionBilling()],
  ]) : new Map()
  const items = (selectedOrganization.id === organizations[0].id ? overviewDemoItems(assignmentChanges, billingOverrides) : overviewDemoItems().slice(0, 1).map(item => ({ ...item, id: 'inspection:other-org', address: 'Hushub 1:s testuppdrag', customer: 'Testkund i Hushub 1' })))
    .filter(item => !deletedInspections.has(item.id.replace('inspection:', '')))
  if (new URLSearchParams(location.search).has('lifecycle')) for (const item of items) {
    if (!item.id.startsWith('inspection:')) continue
    const id = item.id.slice('inspection:'.length)
    const current = demoLifecycle(id)
    item.inspection = current.status === 'draft' ? 'Utkast' : current.status === 'completed' ? 'Klar' : current.status === 'archived' ? 'Arkiverad' : 'Pågår'
    item.archived = current.status === 'archived'; item.closed = item.archived || current.status === 'completed'
    if (id === 'legacy-6') item.canEdit = false
  }
  items.filter(item => item.inspection === 'Klar').forEach(item => {
    item.pdfHref = `/api/report-v2/${item.id.replace('inspection:', '')}/pdf`
  })
  if (new URL(location.href).searchParams.get('density') === 'stress') {
    Object.assign(items[0], {
      date: null, assignmentNumber: '', city: '',
      address: 'Södra Strandpromenaden vid Östra Långholmens allé 128 B, gårdshuset',
      customer: 'mycket-langt-kundnamn-for-att-testa-tabellens-fullstandiga-text@example.invalid',
      confirmation: 'Arkiverad · Godkännande behöver kontrolleras',
      attention: ['Arbetet är pausat. Uppdragsbekräftelsen behöver vara aktuell och skickad.', 'Stäm av kundens uppgifter i besiktningen'],
      marker: 'attention',
    })
  }
  if (responseState.fail) return Response.json({ error: 'Uppdragslistan kunde inte hämtas. Försök igen.' }, { status: 503 })
  const options = { search: url.searchParams.get('search') ?? '', filter: (url.searchParams.get('filter') ?? 'all') as OverviewFilter,
    sort: (url.searchParams.get('sort') ?? 'date-desc') as OverviewSort,
    attentionOnly: url.searchParams.get('attentionOnly') === 'true', showArchived: url.searchParams.get('showArchived') === 'true' }
  const available = responseState.empty ? [] : items
  const selected = selectObOverview(available, options)
  const counts = { all: selectObOverview(available, { ...options, filter: 'all' }).length,
    active: selectObOverview(available, { ...options, filter: 'active' }).length,
    closed: selectObOverview(available, { ...options, filter: 'closed' }).length,
    'to-invoice': selectObOverview(available, { ...options, filter: 'to-invoice' }).length }
  const pageSize = Number(url.searchParams.get('pageSize') ?? 10)
  const page = Math.max(1, Math.min(Number(url.searchParams.get('page') ?? 1), Math.max(1, Math.ceil(selected.length / pageSize))))
  const pageItems = selected.slice((page - 1) * pageSize, page * pageSize)
  window.__obOverviewTest.pageLengths.push(pageItems.length)
  return Response.json({ items: pageItems, total: selected.length, counts, page, pageSize, billingAvailable: state !== 'billing-unavailable' })
}

function SyntheticMutationReceipt() {
  const [created, setCreated] = useState<{ id: string; name: string } | null>(null)
  useEffect(() => {
    const onCreated = (event: Event) => setCreated((event as CustomEvent<{ id: string; name: string }>).detail)
    const clear = () => setCreated(null)
    window.addEventListener('ob-preview-created', onCreated)
    window.addEventListener('popstate', clear)
    return () => { window.removeEventListener('ob-preview-created', onCreated); window.removeEventListener('popstate', clear) }
  }, [])
  return created ? <aside role="status" style={{ overflowWrap: 'anywhere' }} className="mx-4 mt-4 rounded-xl border border-emerald-300 bg-emerald-50 p-4 text-emerald-950">
    <strong>Syntetisk besiktning skapad för {created.name}</strong>
    <p>Organisation i skapandebegäran: {created.id}</p>
    <p>Endast testdata i webbfönstret. Ingen riktig besiktning, kund eller faktura har skapats.</p>
  </aside> : null
}

function SyntheticContextCounter() {
  const [reads, setReads] = useState(0)
  useEffect(() => {
    const update = () => setReads(window.__obOverviewTest.contextReads)
    window.addEventListener('ob-preview-context-read', update)
    update()
    return () => window.removeEventListener('ob-preview-context-read', update)
  }, [])
  return <span>Organisationskontroller: {reads}</span>
}

createRoot(document.getElementById('root')!).render(<StrictMode><AppToastProvider><OrganizationContextProvider>
  <div className="preview-notice">Förhandsvisning med testdata · Inte publicerad · <SyntheticContextCounter /></div>
  <header className="preview-header">
    {/* Standalone fixture: no Next image optimizer is running. */}
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src="/report-assets/BesiktApp.png" alt="BesiktApp" /><ActiveOrganizationSwitcher isLoggedIn displayName="Testperson" email="test@example.invalid" compact={false} />
  </header>
  <SyntheticMutationReceipt />
  <Page />
</OrganizationContextProvider></AppToastProvider></StrictMode>)
