import { createRoot } from 'react-dom/client'
import { AppToastProvider } from '@/components/ui/AppToastProvider'
import SupplierInvoiceWorkspace from '@/components/tasks/SupplierInvoiceWorkspace'
import type { SupplierInvoice } from '@/lib/supplier-invoices/contracts'
import type { ActionCaseView } from '@/lib/action-cases/contracts'
import { normalizeSupplierInvoiceDraft } from '@/lib/supplier-invoices/domain'
import type { FortnoxSupplierInvoiceInboxEntry } from '@/lib/supplier-invoices/fortnoxImportContracts'
import { FORTNOX_AUTOMATIC_ENDPOINT } from '@/lib/supplier-invoices/fortnoxAutomaticContracts'

// Synthetic local UI fixture. Every request is intercepted in memory; no service or account is used.
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const item = (n: number, title: string, estimatedCost: number) => ({ id: id(n), title, estimatedCost, scope: 'Syntetiskt testarbete', status: 'in_progress', sortOrder: n, ownLaborReady: true, materialPriceReady: true, subcontractorPriceReady: true, wasteSolutionReady: true, requiresSubcontractor: false, customerPrice: estimatedCost * 1.2, costLines: [], updatedAt: '2026-11-01T12:00:00Z', costSuggestion: null })
const baseCase = { isBuildingProject: true, customerName: 'Testkund', customerEmail: null, customerPhone: null, propertyAddress: 'Exempelvägen 1', sourceKind: 'manual', sourceReference: null, description: 'Syntetiskt projekt', status: 'in_progress', siteVisitAt: null, createdAt: '2026-11-01T12:00:00Z', updatedAt: '2026-11-01T12:00:00Z', participants: [], attachments: [] }
const state = new URLSearchParams(location.search).get('state')
const cases = [
  { ...baseCase, id: id(1), projectNumber: 1, title: state === 'fortnox' ? 'Lokevägen 6' : 'Renovering · Exempelvillan', items: [item(2, 'Kök och snickerier', 10000), item(3, 'Elinstallation', 5000)] },
  { ...baseCase, id: id(4), projectNumber: 2, title: state === 'fortnox' ? 'Gåshaga brygga (test)' : 'Garage · Testprojekt', items: [item(5, 'Tak', 4000)] },
] as ActionCaseView[]
const base = { supplierName: 'Exempelmaterial AB', supplierOrgNumber: '556123-4567', invoiceNumber: 'F-100', invoiceDate: '2026-11-01', dueDate: '2026-11-02', documentKind: 'invoice', creditReferenceInvoiceId: null, currency: 'SEK', netAmountOre: 100000, vatAmountOre: 25000, approvalStatus: 'registered', paymentStatus: 'unpaid', paidOn: null, notes: '', sourceText: '', allocations: [{ caseId: id(1), itemId: id(2), category: 'material', description: 'Skivmaterial', amountOre: 60000 }, { caseId: id(4), itemId: null, category: 'material', description: 'Virke', amountOre: 20000 }], revision: 1, source: 'manual', externalId: null, createdAt: '2026-11-01T12:00:00Z', updatedAt: '2026-11-01T12:00:00Z', attachments: [] }
let invoices = (state === 'empty' ? [] : [
  { ...base, id: id(10) },
  { ...base, id: id(11), invoiceNumber: 'K-101', documentKind: 'credit', creditReferenceInvoiceId: id(10), netAmountOre: 10000, vatAmountOre: 2500, allocations: [{ caseId: id(1), itemId: id(2), category: 'material', description: 'Retur', amountOre: 10000 }] },
  { ...base, id: id(12), invoiceNumber: 'F-102', supplierName: 'Exempel UE AB', netAmountOre: 200000, vatAmountOre: 50000, approvalStatus: 'approved', paymentStatus: 'paid', paidOn: '2026-11-03', allocations: [{ caseId: id(1), itemId: id(3), category: 'subcontractor', description: '', amountOre: 200000 }] },
  { ...base, id: id(13), invoiceNumber: 'F-VOID', approvalStatus: 'void' },
]) as SupplierInvoice[]
if (state === 'many') invoices = Array.from({ length: 250 }, (_, index) => ({
  ...base, id: id(1000 + index), invoiceNumber: `SERIE-${String(index + 1).padStart(4, '0')}`,
  supplierName: index % 3 === 0 ? 'Exempelleverantör med ett långt företagsnamn AB' : `Leverantör ${index + 1} AB`,
  approvalStatus: index % 9 === 0 ? 'disputed' : index % 2 === 0 ? 'approved' : 'registered',
  documentKind: index % 7 === 0 ? 'credit' : 'invoice',
  paymentStatus: index % 4 === 0 ? 'paid' : 'unpaid', paidOn: index % 4 === 0 ? '2026-11-03' : null,
})) as SupplierInvoice[]

const fixture = { requests: [] as string[], saves: [] as unknown[], attempts: [] as unknown[], fortnox: [] as unknown[], company: [] as unknown[], companySchedule: [] as unknown[], reviews: [] as unknown[], schedule: [] as unknown[], routes: [] as unknown[], concurrentAfterSave: false, failSave: false, failUpload: false, failLoad: state === 'error', delay: 0, uploaded: 0 }
const fortnoxWorkspace = { organizationId: id(50), companyName: 'Testföretaget AB', connectionVersion: 1,
  links: [{ caseId: cases[0].id, title: cases[0].title, projectNumber: '3111', isClosed: false }] }
let inbox: FortnoxSupplierInvoiceInboxEntry[] = []
let companySettings = { organizationId: id(50), connectionVersion: 1, enabled: false, revision: 0, lastSuccessfulAt: null, lastRunAt: null, lastError: null, nextRunAt: '2026-12-15T02:00:00Z' }
Object.assign(window, { __invoiceTest: fixture })
const nativeFetch = window.fetch.bind(window)
window.fetch = async (input, init) => {
  const path = new URL(String(input), location.href).pathname, method = init?.method ?? 'GET'
  fixture.requests.push(`${method} ${path}`)
  await new Promise((resolve) => setTimeout(resolve, fixture.delay))
  if (path === '/api/supplier-invoices/fortnox/inbox' && String(input).includes('?detail=')) {
    return Response.json({ amountOre: 125000, vatAmountOre: 25000, currency: 'SEK' })
  }
  if (path === `/api/supplier-invoices/fortnox/inbox/${id(1702)}/originals`) {
    return Response.json({ files: [{ id: 'pdf', name: 'Faktura-1702.pdf' }] })
  }
  if (path.endsWith('/originals/pdf') || path.includes('/attachments/')) return nativeFetch('/invoice.pdf')
  if (state === 'fortnox' && path === '/api/supplier-invoices/fortnox/projects') {
    if (method === 'PUT') {
      const { caseId, projectNumber } = JSON.parse(String(init?.body))
      fortnoxWorkspace.links = [...fortnoxWorkspace.links.filter((link) => link.caseId !== caseId),
        { caseId, projectNumber, title: cases.find((project) => project.id === caseId)?.title || '', isClosed: false }]
    }
    return Response.json(fortnoxWorkspace)
  }
  if (state === 'fortnox' && path === FORTNOX_AUTOMATIC_ENDPOINT) {
    if (method === 'POST') {
      const body = JSON.parse(String(init?.body))
      fixture.schedule.push({ method, ...body })
      const link = fortnoxWorkspace.links.find((row) => row.caseId === body.caseId && row.projectNumber === body.projectNumber)
      if (body.organizationId !== fortnoxWorkspace.organizationId || body.connectionVersion !== 1 || !link) {
        return Response.json({ error: 'Projektkopplingen har ändrats.' }, { status: 409 })
      }
      return Response.json({ projectNumber: body.projectNumber, fromModifiedDate: '2026-11-30',
        counts: { matched: 1, pending: 0, existing: 0, review: 0, skipped: 0 }, rows: [] })
    }
    return Response.json({ organizationId: fortnoxWorkspace.organizationId, connectionVersion: 1,
      projects: fortnoxWorkspace.links.map((link) => ({ ...link, enabled: false, revision: 0, lastSuccessfulAt: null, lastRunAt: null,
        lastError: null, lastCounts: null, nextRunAt: null })) })
  }
  if (state === 'fortnox' && path === '/api/supplier-invoices/fortnox/company') {
    if (method === 'GET') return Response.json(companySettings)
    const body = JSON.parse(String(init?.body))
    if (method === 'PATCH') {
      fixture.companySchedule.push(body)
      companySettings = { ...companySettings, enabled: body.enabled, revision: companySettings.revision + 1 }
      return Response.json(companySettings)
    }
    fixture.company.push(body)
    const secondPage = body.cursor === 'test-page-2'
    const givenNumber = secondPage ? '1702' : '1701'
    const exists = inbox.some((row) => row.givenNumber === givenNumber)
    if (!exists) inbox = [...inbox, { id: id(Number(givenNumber)), givenNumber, projectCaseId: null, invoiceId: null, status: 'review', revision: 1,
      reason: 'Ny faktura från Fortnox.', supplierName: secondPage ? 'Projektlös Test AB' : 'Kontrollerad Test AB', invoiceNumber: `TEST-${givenNumber}`, invoiceDate: body.fromDate,
      projectNumber: secondPage ? null : '3111', amountOre: secondPage ? 125000 : 87500, currency: 'SEK', updatedAt: new Date().toISOString(), companyIntake: true,
      dueDate: '2026-12-31', vatAmountOre: secondPage ? 25000 : 17500, booked: true, cancelled: false, credit: false }]
    return Response.json({ scanned: secondPage ? 1 : 2, savedForReview: Number(!exists), existing: Number(exists), updated: 0, nextCursor: secondPage ? null : 'test-page-2' })
  }
  if (state === 'fortnox' && path === '/api/supplier-invoices/fortnox/inbox') {
    if (method === 'PATCH' || method === 'POST') {
      const body = JSON.parse(String(init?.body))
      if (body.batch) {
        const ids = new Set(body.batch.map((item: { id: string }) => item.id))
        inbox = inbox.map(row => {
          if (!ids.has(row.id)) return row
          const ledger = invoices.find(i => i.id === row.invoiceId)
          if (ledger && row.projectCaseId) {
            ledger.revision++
            ledger.allocations = []
            ledger.projectExclusions = []
          }
          return { ...row, status: 'review', projectCaseId: null, invoiceRevision: ledger?.revision,
            reviewedAt: body.reviewed ? new Date().toISOString() : null, revision: row.revision + 1 }
        })
        return Response.json({ entries: inbox.filter(row => ids.has(row.id)) })
      }
      const entry = inbox.find((row) => row.id === body.id && row.revision === body.expectedRevision)
      if (!entry || body.organizationId !== fortnoxWorkspace.organizationId) return Response.json({ error: 'Fakturan har ändrats.' }, { status: 409 })
      if (body.invoiceRevision) {
        const ledger = invoices.find(i => i.id === entry.invoiceId)
        if (!ledger || ledger.revision !== body.invoiceRevision) return Response.json({ error: 'Ändrad' }, { status: 409 })
        if (ledger.allocations.some(a => a.itemId || a.changeId) && !body.unlock)
          return Response.json({ error: 'Momentfördelningen är låst.' }, { status: 409 })
        const shares: { caseId: string | null; amountOre: number }[] = body.parts ?? []
        ledger.revision++
        ledger.allocations = shares.flatMap(p => p.caseId ? [{ id: crypto.randomUUID(), caseId: p.caseId, amountOre: p.amountOre,
          category: 'other' as const, itemId: null, description: '' }] : [])
        const updated: FortnoxSupplierInvoiceInboxEntry = { ...entry, status: shares.length ? 'project' : 'review',
          projectCaseId: shares[0]?.caseId ?? null, invoiceRevision: ledger.revision, reviewDraft: body.draft ?? null,
          reviewedAt: body.reviewed || shares.length ? new Date().toISOString() : null, revision: entry.revision + 1 }
        inbox = inbox.map(row => row.id === entry.id ? updated : row)
        return Response.json({ entry: updated })
      }
      if (method === 'POST') {
        fixture.reviews.push(body)
        const updated = { ...entry, revision: entry.revision + 1, reviewDraft: body.draft ?? null, reviewedAt: body.reviewed ? new Date().toISOString() : null }
        inbox = inbox.map((row) => row.id === entry.id ? updated : row)
        return Response.json({ entry: updated })
      }
      fixture.routes.push(body)
      const invoiceId = id(Number(entry.givenNumber) + 10000)
      const vatAmountOre = entry.vatAmountOre ?? 25000
      const netAmountOre = entry.amountOre! - vatAmountOre
      const shares: { caseId: string | null; amountOre: number }[] = body.parts ?? [{ caseId: body.caseId, amountOre: netAmountOre }]
      const routed = { ...entry, status: 'project' as const, reason: null, reviewDraft: null, invoiceId, invoiceRevision: 1, detailStatus: 'stored' as const, booked: true, reviewedAt: new Date().toISOString(), vatAmountOre,
        revision: entry.revision + 1, projectCaseId: body.caseId }
      inbox = inbox.map(row => row.id === entry.id ? routed : row)
      invoices.push({ ...base, id: invoiceId, externalId: '51:' + entry.givenNumber, source: 'fortnox',
        invoiceNumber: entry.invoiceNumber!, supplierName: entry.supplierName!, netAmountOre, vatAmountOre,
        allocations: shares.flatMap((p, index) => p.caseId ? [{ id: id(100000 + Number(entry.givenNumber) * 10 + index),
          caseId: p.caseId, itemId: null, category: 'other', description: '', amountOre: p.amountOre }] : []),
        projectExclusions: shares.filter(p => !p.caseId).map(p => ({ caseId: body.caseId, description: 'Ej projekt · Fortnox', amountOre: p.amountOre })),
      } as SupplierInvoice)
      return Response.json({ entry: routed })
    }
    return Response.json({ organizationId: fortnoxWorkspace.organizationId, canManage: true,
      entries: inbox })
  }
  if (state === 'fortnox' && path === `/api/supplier-invoices/fortnox/inbox/${id(1701)}/originals`) {
    return Response.json({ files: [{ id: 'test-original', name: 'Faktura-1701.tiff' }] })
  }
  if (state === 'fortnox' && path === `/api/supplier-invoices/fortnox/inbox/${id(1701)}/originals/test-original`) {
    return new Response('syntetisk bilaga', { headers: { 'Content-Type': 'application/octet-stream' } })
  }
  if (path.endsWith('/originals')) return Response.json({ files: [] })
  if (state === 'fortnox' && path === '/api/supplier-invoices/fortnox' && method === 'POST') {
    const body = JSON.parse(String(init?.body))
    fixture.fortnox.push(body)
    const row = { givenNumber: '1560', invoiceNumber: 'FORT-100', supplierName: 'Fortnox exempelmaterial AB', invoiceDate: body.fromDate,
      projectNumber: body.projectNumber, currency: 'SEK', totalAmountOre: 125000, projectName: cases[0].title,
      invoiceId: null, status: 'new', reason: null, canSave: true, disposition: 'review' }
    const pending = { ...row, givenNumber: '1561', status: 'review', reason: 'Kreditfakturan behöver granskas separat.' }
    const another = { ...row, givenNumber: '1562', supplierName: 'Exempelmaterial två AB' }
    const duplicate = { ...row, givenNumber: '1563', status: 'review', disposition: 'review', reason: 'Möjlig dubblett.' }
    const changed = { ...row, givenNumber: '1564', status: 'review', canSave: false, disposition: undefined, reason: 'Fakturan har ändrats.' }
    if (body.operation === 'preview') return Response.json({
      projectNumber: body.projectNumber, rows: [row, pending, another, duplicate, changed],
      truncated: false, previewToken: 'test-preview-token',
    })
    const imported = { ...base, id: id(90), invoiceNumber: row.invoiceNumber, supplierName: row.supplierName, source: 'fortnox' as const, externalId: '51:1560' }
    if (!invoices.some((invoice) => invoice.id === imported.id)) invoices = [...invoices, imported] as SupplierInvoice[]
    const selected = [row, pending, another].filter((candidate) => body.givenNumbers.includes(candidate.givenNumber))
    inbox = [...inbox, ...selected.map((candidate): FortnoxSupplierInvoiceInboxEntry => ({
      id: id(Number(candidate.givenNumber)), givenNumber: candidate.givenNumber, projectCaseId: null, invoiceId: null,
      status: 'review', revision: 1, reason: candidate.reason, supplierName: candidate.supplierName,
      invoiceNumber: candidate.invoiceNumber, invoiceDate: candidate.invoiceDate, amountOre: candidate.totalAmountOre,
      currency: candidate.currency, projectNumber: candidate.projectNumber ?? null, updatedAt: new Date().toISOString(), companyIntake: true, booked: true,
    }))]
    return Response.json({ imported: 0, organizationId: fortnoxWorkspace.organizationId, placedInProject: 0, savedForReview: selected.length, existing: 0, review: selected.length,
      rows: selected.map((candidate) => ({ ...candidate, canSave: false })) })
  }
  if (path === '/api/action-cases' && method === 'GET') return Response.json({ workspace: { cases } })
  const project = cases.find(c => path === '/api/action-cases/' + c.id + '/supplier-invoices')
  if (project && method === 'GET') {
    return Response.json({ userId: id(555), status: project.status, invoices, links: [], billingClaims: [],
      targets: [...project.items.map(i => ({ kind: 'item', id: i.id, title: i.title })), { kind: 'change', id: id(5555), title: 'Tillägg' }],
      invoiceImports: Object.fromEntries(inbox.filter(e => e.invoiceId).map(e => [e.invoiceId, { id: e.id, givenNumber: e.givenNumber }])) })
  }
  if (path === '/api/supplier-invoices' && method === 'GET') return fixture.failLoad ? Response.json({ error: 'Fakturor kunde inte hämtas · syntetiskt testfel' }, { status: 503 }) : Response.json({ invoices })
  if (path === '/api/supplier-invoices' && method === 'POST') {
    if (fixture.failSave) return Response.json({ error: 'En faktura med samma leverantör och fakturanummer finns redan.' }, { status: 409 })
    const payload = JSON.parse(String(init?.body)), body = normalizeSupplierInvoiceDraft(payload.invoice)
    fixture.attempts.push(payload)
    const existing = invoices.find((invoice) => invoice.id === payload.id)
    if (existing && existing.revision !== payload.expectedRevision) return Response.json({ error: 'Fakturan har ändrats sedan du öppnade den.' }, { status: 409 })
    fixture.saves.push(payload)
    const saved = { ...body, id: payload.id, revision: (existing?.revision ?? 0) + 1, source: existing?.source ?? 'manual' as const, externalId: existing?.externalId ?? null, createdAt: existing?.createdAt ?? new Date().toISOString(), updatedAt: new Date().toISOString(), attachments: existing?.attachments ?? [] }
    invoices = [...invoices.filter((invoice) => invoice.id !== payload.id), saved]
    if (fixture.concurrentAfterSave) {
      fixture.concurrentAfterSave = false
      invoices = invoices.map((invoice) => invoice.id === saved.id ? { ...invoice, revision: invoice.revision + 1, notes: 'En annan användares ändring' } : invoice)
    }
    return Response.json({ invoices, saved: { id: saved.id, revision: saved.revision } })
  }
  if (/^\/api\/supplier-invoices\/[\w-]+\/attachments$/.test(path) && method === 'POST') {
    if (fixture.failUpload) return Response.json({ error: 'Bilagan kunde inte laddas upp · syntetiskt testfel' }, { status: 502 })
    fixture.uploaded++
    const file = (init?.body as FormData).get('file') as File
    invoices = invoices.map((invoice) => invoice.id === path.split('/')[3] ? { ...invoice, attachments: [...invoice.attachments, { id: id(100 + fixture.uploaded), fileName: file.name, contentType: file.type, fileSizeBytes: file.size, createdAt: new Date().toISOString() }] } : invoice)
    return Response.json({ invoices })
  }
  throw Error(`Blocked synthetic preview request: ${method} ${path}`)
}

createRoot(document.getElementById('root')!).render(<AppToastProvider><div className="uppdrag-scope uppdrag-page"><main className="gizmo-workspace gizmo-index gizmo-invoice-index"><div className="gizmo-index-inner"><p className="text-xs text-slate-500">HusHub · Lokal förhandsvisning med syntetiska fakturor</p><SupplierInvoiceWorkspace cases={cases} caseId={state === 'project' ? id(1) : undefined} canImportFortnox={state === 'fortnox'} /></div></main></div></AppToastProvider>)
