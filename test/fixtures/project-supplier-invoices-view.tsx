import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import ProjectSupplierInvoices from '../../src/components/tasks/ProjectSupplierInvoices'
import ProjectBillingFlow from '../../src/components/tasks/ProjectBillingFlow'
import ProjectBudget from '../../src/components/tasks/ProjectBudget'
import ProjectTime from '../../src/components/tasks/ProjectTime'
import type { TimeEntry } from '../../src/lib/action-cases/projectTime'
import { contractPricingForEditing } from '../../src/lib/action-cases/contractPricing'
import type { CustomerPlanning } from '../../src/lib/action-cases/customerPlanning'
import { emptyCustomerOffer } from '../../src/lib/action-cases/customerOffers'
import type { ActionCaseItemView } from '../../src/lib/action-cases/contracts'
import { applyBillingCommand, billingTotals, billingBasisSuppliers, billingPdfDetails, billingSupplierDefaults, billingSupplierQueue, emptyBillingFlow, type BillingWorkspace } from '../../src/lib/action-cases/billingFlow'
import type { ProjectInvoiceWorkspace, SupplierInvoice } from '../../src/lib/supplier-invoices/contracts'
import type { ProjectCompletionWorkspace } from '../../src/lib/action-cases/projectCompletion'
import { supplierInvoiceBillingProgress } from '../../src/lib/supplier-invoices/billingProgress'
import { supplierCustomerBillingIssues, supplierProjectDistributionReady } from '../../src/lib/supplier-invoices/customerBilling'
import { FORTNOX_SUPPLIER_INVOICE_INBOX_ENDPOINT, type FortnoxSupplierInvoiceInboxWorkspace } from '../../src/lib/supplier-invoices/fortnoxImportContracts'
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const caseId = id(1), userId = id(2), initial: ProjectInvoiceWorkspace = { userId, status: 'in_progress', projectExclusionsAvailable: true, rowBillingAvailable: true,
customerPrices: { [id(10)]: { netOre: null, label: 'Planeringsbudget, inte fast kundpris' }, [id(11)]: { netOre: 2000000, label: 'Fast avtalspris' }, [id(14)]: { netOre: 2000000, label: 'Offererat fast pris, inte beställningsbekräftelse' } }, targets: [
  { id: id(10), kind: 'item', title: 'Grundarbete', mode: 'budget', markupPercent: 15 },
  { id: id(11), kind: 'item', title: 'Byggarbete fast pris', mode: 'fixed', markupPercent: null },
  { id: id(12), kind: 'change', title: 'Extra vägg', mode: 'running', markupPercent: 10 },
  { id: id(13), kind: 'item', title: 'Delat arbete och material', mode: 'unknown', markupPercent: null, parts: [{ key: 'labour', mode: 'fixed', markupPercent: null }, { key: 'material', mode: 'running', markupPercent: 15 }] },
  { id: id(14), kind: 'change', planningKind: 'option', title: 'Geotekniskt utlåtande', mode: 'unknown', markupPercent: null },
], invoices: [], links: [] }
const adminInitial: ProjectCompletionWorkspace = { available: true, userId, canManage: true, status: 'in_progress', revision: 0, workComplete: false, invoiced: false, completedAt: null, openQuestions: 0, bases: [], events: [], defaults: { issuer: 'Fiktivt Testbygg AB', recipient: 'Fiktiv testkund' } }
const params = new URLSearchParams(location.search)
const sample = (n: number, title: string): SupplierInvoice => ({
  id: id(n), revision: 1, source: 'manual', externalId: null, createdAt: '2026-11-30T09:00:00Z', updatedAt: '2026-11-30T09:00:00Z',
  supplierName: title, supplierOrgNumber: '', invoiceNumber: `F-${n}`, invoiceDate: '2026-11-30', dueDate: '', documentKind: 'invoice', creditReferenceInvoiceId: null,
  currency: 'SEK', netAmountOre: 1000000, vatAmountOre: 250000, approvalStatus: 'registered', paymentStatus: 'unpaid', paidOn: null, notes: '', sourceText: '',
  allocations: [{ id: id(n + 100), caseId, itemId: id(10), changeId: null, category: 'material', description: 'Material enligt beställning', amountOre: 1000000 }],
  attachments: [{ id: id(n + 200), fileName: 'original.pdf', contentType: 'application/pdf', fileSizeBytes: 1500, createdAt: '2026-11-30T09:00:00Z' }],
})
const seeded = { ...initial, invoices: [sample(301, 'Testleverantör AB'), sample(302, 'Test UE AB'), sample(303, 'Skyddad leverantör AB')] }
const nordic = sample(310, 'Nordic Guarantee - FIKTIVT TEST')
nordic.invoiceNumber = '4193-TEST'; nordic.netAmountOre = 1251200; nordic.vatAmountOre = 0
nordic.allocations[0] = { ...nordic.allocations[0], itemId: null, category: 'other', description: 'Garanti - fiktivt prov', amountOre: 1251200 }
seeded.invoices[1].allocations = [
  { id: id(402), caseId, itemId: id(11), changeId: null, category: 'material', description: 'Fastprisdel', amountOre: 600000 },
  { id: id(412), caseId, itemId: null, changeId: id(12), category: 'subcontractor', description: 'Löpande ÄTA', amountOre: 400000 },
]
seeded.links = [{ invoiceId: id(303), allocationId: id(403), basisId: id(800), lineId: id(801), customerNetOre: 1100000, agreement: 'Fiktivt avtal' }]
const listScenario = { ...initial, invoices: Array.from({ length: 107 }, (_, index) => {
  const i = sample(1000 + index, ['Beijer Byggmaterial AB', 'Geogrund Stockholm AB', 'Leverantör med ett mycket långt registrerat företagsnamn AB'][index % 3])
  i.invoiceNumber = String(260428288427 + index); i.invoiceDate = `2026-11-${String(index % 28 + 1).padStart(2, '0')}`
  if (index % 3 === 0) i.allocations[0].itemId = null
  else if (index % 3 === 1) {
    i.allocations[0].amountOre = 600000
    i.allocations.push({ ...i.allocations[0], id: id(4000 + index), itemId: null, amountOre: 400000 })
  } else {
    i.approvalStatus = 'approved'
    i.allocations[0].itemId = null; i.allocations[0].changeId = id(12)
    i.allocations[0].customerBilling = index % 2 ? { version: 2, mode: 'none' }
      : { version: 2, mode: 'agreement', agreementKey: 'change:' + id(12) + ':running', fingerprint: 'c'.repeat(64) }
  }
  return i
}) }
const fortnoxInvoice = (n: number, title: string): SupplierInvoice => ({ ...sample(n, title), source: 'fortnox' })
const fortnoxScenario = params.get('scenario') === 'fortnox'
const fortnoxWorkspace: ProjectInvoiceWorkspace = {
  ...(params.has('signed') && { invoiceImports: { [id(340)]: { id: id(440), givenNumber: '340', grossOre: 1250000, original: true } } }),
  ...initial,
  invoices: [fortnoxInvoice(340, 'Kopplad från Fortnox'), fortnoxInvoice(341, 'Skyddad Fortnox-faktura')]
    .map(invoice => params.has('signed') ? { ...invoice, attachments: [] } : invoice),
  links: [{ invoiceId: id(341), allocationId: id(441), basisId: id(800), lineId: id(801), customerNetOre: 1100000, agreement: 'Fiktivt avtal' }],
}
const fortnoxInbox: FortnoxSupplierInvoiceInboxWorkspace = {
  organizationId: id(9), canManage: fortnoxScenario,
  entries: fortnoxScenario ? [
    { id: id(440), givenNumber: '340', status: 'project', projectCaseId: caseId, invoiceId: id(340), revision: 1, reason: null, supplierName: 'Kopplad från Fortnox', invoiceNumber: 'F-340', invoiceDate: '2026-11-30', projectNumber: '3111', amountOre: 1250000, currency: 'SEK', updatedAt: '2026-11-30T00:00:00Z' },
    { id: id(441), givenNumber: '341', status: 'project', projectCaseId: caseId, invoiceId: id(341), revision: 1, reason: null, supplierName: 'Skyddad Fortnox-faktura', invoiceNumber: 'F-341', invoiceDate: '2026-11-30', projectNumber: '3111', amountOre: 1250000, currency: 'SEK', updatedAt: '2026-11-30T00:00:00Z' },
    { id: id(442), givenNumber: '342', status: 'project', projectCaseId: caseId, invoiceId: null, revision: 1, reason: 'Belopp saknas i Fortnox.', supplierName: 'Väntar på belopp', invoiceNumber: 'F-342', invoiceDate: '2026-11-30', projectNumber: '3111', amountOre: null, currency: 'SEK', updatedAt: '2026-11-30T00:00:00Z' },
  ] : [],
}
const data = fortnoxScenario ? fortnoxWorkspace : JSON.parse(localStorage.getItem('psi-fixture') || 'null') || (params.get('scenario') === 'list' ? listScenario : params.get('scenario') === 'nordic' ? { ...initial, invoices: [nordic] } : params.has('scenario') ? { ...seeded, ...(params.get('scenario') === 'closed' ? { status: 'completed' } : {}) } : initial)
const admin = JSON.parse(localStorage.getItem('psi-fixture-admin') || 'null') || adminInitial
const protectedProject = { contract: { locked: true, version: 1, amountOre: 2500000, scope: 'Fiktivt grundarbete' }, calculation: { rows: [{ id: id(90), quantity: 10, unitCost: 1200, markupPercent: 15 }] } }
const candidates: BillingWorkspace['candidates'] = [
  { key: `base:${id(10)}:combined`, title: 'Grundarbete', group: 'base', mode: 'budget', fixedGrossOre: null, budgetGrossOre: 1562500, markupPercent: 15, hourlyGrossOre: null, reference: 'Låst testavtal version 1', conditions: 'Avstämning vid 80 procent', fingerprint: 'a'.repeat(64) },
  { key: `base:${id(11)}:combined`, title: 'Byggarbete fast pris', group: 'base', mode: 'fixed', fixedGrossOre: 2500000, budgetGrossOre: null, markupPercent: null, hourlyGrossOre: null, reference: 'Låst testavtal version 1', conditions: 'Efter utfört arbete', fingerprint: 'b'.repeat(64) },
  { key: `change:${id(12)}:running`, title: 'Extra vägg', group: 'change', mode: 'running', fixedGrossOre: null, budgetGrossOre: null, markupPercent: 10, hourlyGrossOre: null, reference: 'ÄTA F-001', conditions: 'Kundens beställning krävs', fingerprint: 'c'.repeat(64) },
  { key: `base:${id(13)}:labour`, title: 'Golvläggning, arbete och lim', group: 'base', mode: 'fixed', fixedGrossOre: 12500000, budgetGrossOre: null, markupPercent: null, hourlyGrossOre: null, reference: 'Låst testavtal version 1', conditions: '', fingerprint: 'd'.repeat(64) },
  { key: `base:${id(13)}:material`, title: 'Golvmaterial', group: 'base', mode: 'running', fixedGrossOre: null, budgetGrossOre: null, markupPercent: 15, hourlyGrossOre: null, reference: 'Låst testavtal version 1', conditions: 'Redovisad självkostnad', fingerprint: 'e'.repeat(64) },
]
if (params.get('scenario') === 'other-target') {
  candidates.push({ ...candidates[4], key: 'base:other:1000', title: 'Övrigt', markupPercent: 10, fingerprint: '8'.repeat(64) })
  if (!localStorage.getItem('psi-fixture')) data.invoices = [731, 732, 733, 734].map(n => {
    const i = sample(n, 'Fiktiv akustik AB')
    i.netAmountOre = i.allocations[0].amountOre = 480000
    i.vatAmountOre = 120000
    i.allocations[0].itemId = null
    if (n !== 731) Object.assign(i.allocations[0], { otherTarget: true, customerBilling: {
      version: 2, mode: 'agreement', agreementKey: 'base:other:1000', fingerprint: '8'.repeat(64),
    } })
    return i
  })
}
data.billingCandidates = candidates
if (params.get('scenario') === 'scaffolding' && !localStorage.getItem('psi-fixture')) {
  const invoice = sample(580, 'Fiktiv ställningshyra')
  invoice.netAmountOre = invoice.allocations[0].amountOre = 3000000
  invoice.vatAmountOre = 750000
  invoice.allocations[0].itemId = id(13)
  invoice.allocations[0].category = 'other'
  data.invoices = [invoice]
}
if (params.get('scenario') === 'batch' && !localStorage.getItem('psi-fixture')) {
  data.invoices = [4798760, 1399250, 30000, 100000].map((net, index) => {
    const i = sample(610 + index, 'Fiktiv VVS AB')
    i.approvalStatus = 'approved'
    i.netAmountOre = i.allocations[0].amountOre = net
    i.allocations[0].category = index === 1 ? 'subcontractor' : 'material'
    if (index < 3) i.allocations[0].customerBilling = { version: 2, mode: 'separate', description: 'VVS ' + i.invoiceNumber,
      markupPercent: index === 2 ? null : 15, vatRate: 25, evidence: index === 0 ? 'VVS enligt offert' : '' }
    else i.allocations[0].customerBilling = { version: 2, mode: 'fixed' }
    return i
  })
}
if (params.get('scenario') === 'row-billing' && !localStorage.getItem('psi-fixture')) {
  const mixed = sample(315, 'Testgolv AB'); mixed.netAmountOre = 1200000; mixed.vatAmountOre = 300000
  mixed.allocations = [{ ...mixed.allocations[0], itemId: id(13), description: 'Lim', amountOre: 200000 }, { ...mixed.allocations[0], id: id(416), itemId: id(13), description: 'Golvmaterial', amountOre: 1000000 }]
  data.invoices = [mixed, seeded.invoices[2]]
}
const billing: BillingWorkspace = JSON.parse(localStorage.getItem('psi-fixture-billing') || 'null') || { available: true, userId, title: 'Fiktivt testprojekt', revision: 0, contextHash: '0123456789abcdef0123456789abcdef', canManage: true, fortnoxDraftEnabled: params.get('scenario') === 'other-target', cancelled: false, issuer: adminInitial.defaults.issuer, recipient: adminInitial.defaults.recipient, legacyCount: 0, openQuestions: 0, baseFixedGrossOre: 2500000, candidates, suppliers: [], flow: emptyBillingFlow(), history: [] }
function billingContext() {
  billing.suppliers = data.invoices.filter((i: SupplierInvoice) => i.approvalStatus !== 'void').flatMap((i: SupplierInvoice) => {
    const rows = i.allocations.filter(a => a.caseId === caseId)
    const reviewed = supplierProjectDistributionReady(i.approvalStatus, rows)
    return rows.filter(a => a.id).map(a => ({ key: `${i.id}:${a.id}`, invoiceId: i.id, allocationId: a.id!, revision: i.revision, targetTitle: a.otherTarget ? 'Övrigt' : data.targets.find((t: { id: string }) => t.id === (a.itemId || a.changeId))?.title, targetKey: a.changeId ? `change:${a.changeId}` : a.itemId ? `base:${a.itemId}` : a.otherTarget ? 'base:other' : 'base:common', title: `${i.supplierName} / ${i.invoiceNumber}`, date: i.invoiceDate, netOre: a.amountOre * (i.documentKind === 'credit' ? -1 : 1), reviewed, original: i.attachments.length > 0 || data.invoiceImports?.[i.id]?.original === true, legacy: data.links.some((l: { allocationId: string }) => l.allocationId === a.id), ...(a.customerBilling ? { customerBilling: a.customerBilling } : {}), fingerprint: JSON.stringify({ ...i, allocations: [a], notes: '', paymentStatus: '', paidOn: '' }) }))
  })
  billing.candidates = [...candidates, ...billing.suppliers.flatMap(s => {
    const b = s.customerBilling
    return b?.mode === 'separate' && !supplierCustomerBillingIssues(b).length ? [{ key: `separate:${s.key}`, supplierKey: s.key, customerVatRate: b.vatRate!, title: b.description, group: 'separate' as const, mode: 'running' as const, fixedGrossOre: null, hourlyGrossOre: null, budgetGrossOre: null, markupPercent: b.markupPercent, reference: `Separat vidarefakturering: ${s.title}`, conditions: b.evidence, fingerprint: JSON.stringify(b) }] : []
  })]
  return billing
}
if (params.get('scenario') === 'billing-progress' && !localStorage.getItem('psi-fixture')) {
  const mixed = sample(315, 'Testgolv AB'); mixed.approvalStatus = 'approved'; mixed.netAmountOre = 1200000; mixed.vatAmountOre = 300000
  mixed.allocations = [{ ...mixed.allocations[0], itemId: id(13), description: 'Lim', amountOre: 200000, customerBilling: { version: 2, mode: 'fixed' } },
    { ...mixed.allocations[0], id: id(416), itemId: id(13), description: 'Golvmaterial', amountOre: 1000000, customerBilling: { version: 2, mode: 'agreement', agreementKey: candidates[4].key, fingerprint: candidates[4].fingerprint } }]
  data.invoices = [mixed, seeded.invoices[0], seeded.invoices[2]]
  billingContext()
  const command = (operation: string, patch: Record<string, unknown>) => { billing.flow = applyBillingCommand(billing.flow, { operation, ...patch }, billing, '2026-12-01T12:00:00Z'); billing.revision++ }
  command('register_agreement', { id: id(900), key: candidates[4].key, fingerprint: candidates[4].fingerprint, vatRate: 25, approvedBy: 'Fiktiv testkund', approvedOn: '2026-12-01', evidence: 'Fiktivt testavtal' })
  command('save_cost', { id: id(901), agreementId: id(900), supplierKey: `${mixed.id}:${id(416)}`, kind: 'purchase', description: 'Golvmaterial', date: '2026-12-01', internalNetOre: 1000000, hoursUnits: null, evidence: '', missingEvidenceReason: '' })
  command('review_cost', { id: id(901), confirmed: true })
  command('create_entry', { id: id(902), agreementId: id(900), costId: id(901), date: '2026-12-01' })
  command('reserve_basis', { id: id(903), title: 'Golvmaterial december', date: '2026-12-01', note: '', lines: [{ id: id(904), entryId: id(902), netOre: 1150000 }] })
  command('register_invoice', { id: id(905), number: 'TEST-2026-101', issuer: billing.issuer, date: '2026-12-01', kind: 'invoice', externalNetOre: 0, note: '', confirmed: true, lines: [{ basisId: id(903), lineId: id(904), netOre: 600000 }] })
}
let fail = params.has('save-error') ? 'save' : params.has('supplier-read-error') ? 'supplier_read' : '', delay = params.has('slow-save') ? 2000 : 0
const calls: { path: string; body: unknown }[] = [], acknowledgements = new Map<string, unknown>()
const nativeFetch = window.fetch.bind(window)
const persist = () => { localStorage.setItem('psi-fixture', JSON.stringify(data)); localStorage.setItem('psi-fixture-admin', JSON.stringify(admin)); localStorage.setItem('psi-fixture-billing', JSON.stringify(billing)) }
const response = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })
window.fetch = async (url, options) => {
  const path = String(url)
  if (path.endsWith('/time-entries')) {
    if (params.has('complete-goal')) return response({rows:[{target:'item:'+id(10),hours:'540,25'}],closed:false})
    if (params.has('overview')) return response({rows:[
      {target:'item:'+id(10),hours:'30,25'},
      {target:'item:'+id(12),title:'Administration',hours:'1,5'},
    ],closed:false})
    const rows: TimeEntry[] = JSON.parse(localStorage.getItem('synthetic-hours') || '[]')
    if (options?.method !== 'POST') return response({rows,closed:false})
    const cmd = JSON.parse(String(options.body))
    const existing = rows.find(row=>row.id === cmd.id)
    if (fail === 'time-conflict') { fail=''; return response({error:'Tidraden har ändrats av någon annan.'},409) }
    if (existing && existing.revision === cmd.revision+1) return response({revision:existing.revision})
    const next = rows.filter(row=>row.id !== cmd.id)
    if (!cmd.remove) next.push({...cmd,editable:true,revision:cmd.revision+1})
    localStorage.setItem('synthetic-hours',JSON.stringify(next))
    if (fail === 'time') { fail=''; throw Error('Interrupted after write') }
    return response({revision:cmd.revision+1})
  }
  if (params.has('register') && path === '/api/action-cases?view=register') {
    return response({ workspace: { cases: [{ id: caseId, title: 'Testprojekt', projectNumber: '3111', status: 'in_progress' }] } })
  }
  if (params.has('register') && path === FORTNOX_SUPPLIER_INVOICE_INBOX_ENDPOINT + '?view=register&entryId=' + id(440)) {
    return response({ ...fortnoxInbox, entries: [{ ...fortnoxInbox.entries.find(row => row.id === id(440)),
      detailStatus: 'stored', vatAmountOre: 250000, invoiceRevision: 1, booked: true, canMove: true }] })
  }
  if (new URL(path, location.href).origin === location.origin && new URL(path, location.href).pathname.startsWith('/vendor/pdfjs/')) return nativeFetch(url, options)
  if (!path.startsWith('/api/')) throw Error('Only synthetic APIs are permitted')
  if (path === FORTNOX_SUPPLIER_INVOICE_INBOX_ENDPOINT + '/' + id(440) + '/originals') return response({ files: [{ id: 'pdf', name: 'Test.pdf', archived: true }] })
  if (path.endsWith('/originals/pdf')) return nativeFetch('/original.pdf')
  if (new URL(path, location.href).pathname === FORTNOX_SUPPLIER_INVOICE_INBOX_ENDPOINT) {
    if (options?.method !== 'PATCH') {
      if (fail === 'fortnox_read') { fail = ''; return response({ error: 'Syntetiskt fel vid hämtning av Fortnox-kopplingar.' }, 502) }
      return response({ ...fortnoxInbox, entries: fortnoxInbox.entries.filter(entry => entry.projectCaseId === caseId) })
    }
    const request = JSON.parse(String(options.body))
    calls.push({ path, body: request })
    if (fail === 'fortnox_detach') { fail = ''; return response({ error: 'Fakturan har ändrats i en annan flik.' }, 409) }
    const entry = fortnoxInbox.entries.find(row => row.id === request.id)
    if (request.organizationId !== fortnoxInbox.organizationId || request.caseId !== null || !entry || request.expectedRevision !== entry.revision) {
      return response({ error: 'Projektkopplingen kunde inte sparas.' }, 400)
    }
    if (entry.invoiceId) data.invoices = data.invoices.filter((invoice: SupplierInvoice) => invoice.id !== entry.invoiceId)
    entry.status = 'review'; entry.projectCaseId = null; entry.revision++
    return response({ entry })
  }
  if (path.includes('/attachments/') && options?.method !== 'POST') {
    if (fail === 'preview') { fail = ''; return response({ error: 'Syntetiskt visningsfel' }, 502) }
    const file = data.invoices.flatMap((i: SupplierInvoice) => i.attachments).find((a: { id: string }) => path.includes(a.id))
    return nativeFetch(file?.contentType === 'application/pdf' ? '/original.pdf' : '/original.png')
  }
  if (path.includes('/invoice-basis/') && path.includes('/pdf')) {
    const record = admin.bases.find((b: { id: string }) => path.includes(b.id))
    return nativeFetch('/preview-invoice-basis-pdf', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(record) })
  }
  if (path.endsWith('/billing-flow/preview')) {
    try {
      const request = JSON.parse(String(options?.body)), ctx = billingContext()
      const flow = request.basisId ? ctx.flow : applyBillingCommand(ctx.flow, request.command, ctx, new Date().toISOString())
      const b = request.basisId ? flow.bases.find(basis => basis.id === request.basisId)! : flow.bases.at(-1)!
      const preview = await nativeFetch('/preview-invoice-basis-pdf', { method: 'POST', body: JSON.stringify({ id: b.id, revision: b.version, updatedAt: new Date().toISOString(), projectTitle: b.projectTitle, frozen: true, details: billingPdfDetails(flow, b), originals: [], body: { version: 1, title: b.title, date: b.date, period: '', issuer: b.issuer, recipient: b.recipient, note: b.note, lines: b.lines.map(l => ({ id: l.id, description: l.description, quantity: 1, unit: 'post', unitPriceOre: l.netOre, vatRate: l.vatRate })) } }) })
      const pdf = btoa(Array.from(new Uint8Array(await preview.arrayBuffer()), b => String.fromCharCode(b)).join(''))
      const docs = [...billingBasisSuppliers(flow, b)].map(([invoiceId, rows]) => ({
        invoiceId, title: rows[0].title, warning: params.has('scenario') ? '' : 'Kontrollera hela originalet.',
        files: [{ key: invoiceId, name: 'original.pdf', href: '/api/originals/pdf', supported: true }],
      }))
      const totals = billingTotals(b.lines)
      const draft = params.get('scenario') === 'other-target' ? { ...totals, destination: 'test', vatRate: 25, customerName: 'Testkund', customerNumber: '123', companyName: 'Testföretag', projectLinked: true, projectNumber: '3111', description: 'Enligt specifikation' } : undefined
      return response({ options: docs, pdf, ...totals, eligible: !!draft, draft })
    } catch (e) { return response({ error: (e as Error).message }, 409) }
  }
  if (path.endsWith('/fortnox-draft') && params.get('scenario') === 'other-target') {
    const req = JSON.parse(String(options?.body))
    calls.push({ path, body: req })
    if (req.operation === 'preview') return response({ ...billingTotals(billing.flow.bases.at(-1)!.lines), destination: 'test', vatRate: 25, selection: 'test', retry: false, customerNumber: '123', customerName: 'Testkund', companyName: 'Testföretag', projectLinked: true, projectNumber: '3111', description: 'Enligt specifikation' })
    if (params.get('failDraft')) return response({ error: 'Testavbrott' }, 502)
    return response({ number: 'Test' })
  }
  if (path.includes('/billing-flow/') && path.includes('/pdf')) {
    const b = billing.flow.bases.find(b => path.includes(b.id))
    const query = new URL(path, location.href).searchParams
    if (b && query.has('options')) {
      return response({ options: [...billingBasisSuppliers(billing.flow, b)].map(([invoiceId, rows]) => ({
        invoiceId, title: rows[0].title, warning: params.has('scenario') ? '' : 'Kontrollera hela originalet.',
        files: [{ key: invoiceId, name: 'original.pdf', href: '/original.pdf', supported: true }],
      })) })
    }
    if (!b || b.status !== 'exported') return response({ error: 'Underlag saknas' }, 404)
    return nativeFetch('/preview-invoice-basis-pdf', { method: 'POST', body: JSON.stringify({ id: b.id, revision: b.version, updatedAt: b.exportedAt, projectTitle: b.projectTitle, frozen: true, details: billingPdfDetails(billing.flow, b), originals: query.getAll('original'), body: { version: 1, title: b.title, date: b.date, period: '', issuer: b.issuer, recipient: b.recipient, note: b.note, lines: b.lines.map(l => ({ id: l.id, description: l.description, quantity: 1, unit: 'post', unitPriceOre: l.netOre, vatRate: l.vatRate })) } }) })
  }
  if (path.endsWith('/billing-flow') && options?.method !== 'POST' && params.has('overview')) {
    const addition = { orderId:id(201), optionId:id(202), title:'Gästhus', totalOre:50000000 }
    return response({ ...billing, baseFixedGrossOre:100000000,
      candidates:Array(4).fill({addition,customerVatRate:25}),
      flow:{ ...emptyBillingFlow(),
        costs:[{id:'cost',supplier:{targetKey:'m',targetTitle:'Material och maskinhyra'}}],
        entries:[{id:'material',costId:'cost'}],
        bases:[{id:'doc',status:'reserved',lines:[{id:'sale',entryId:'material',netOre:12345678,vatRate:25,
          details:{price:{feeOre:1500000,discountOre:50000}}}]}],
        fortnoxDrafts:[{basisId:'doc',number:'1'}] },
      invoiceStatus:{checks:{doc:{number:'1',booked:true,sent:true,amountChanged:false,state:'sent'}}}
    })
  }
  if (path.endsWith('/billing-flow') && options?.method !== 'POST') return response(billingContext())
  if (options?.method !== 'POST') {
    if (path.endsWith('/supplier-invoices') && fail === 'supplier_read') { fail = ''; return response({ error: 'Syntetiskt fel vid hämtning av leverantörsutfall.' }, 502) }
    if (path.endsWith('/supplier-invoices') && params.has('overview')) {
      const invoice = sample(411,'Testleverantör')
      invoice.netAmountOre = invoice.allocations[0].amountOre = 11895678
      const credit = sample(412,'Testleverantör')
      credit.documentKind = 'credit'
      const ignored = sample(413,'Testleverantör')
      ignored.approvalStatus = 'void'
      return response({ ...data,invoices:[invoice,credit,ignored] })
    }
    data.billingFlowActive = billing.revision > 0
    data.billingDefaults = Object.fromEntries([...billingSupplierDefaults(billing.flow)].map(([key, a]) =>
      [key, { markupPercent: a.markupPercent, vatRate: a.vatRate, evidence: a.evidence }]))
    billingContext()
    const queue = new Map(billingSupplierQueue(billing.flow, billing).map(row => [row.source.key, row]))
    data.billingProgress = Object.fromEntries(data.invoices.map((i: SupplierInvoice) => [i.id, supplierInvoiceBillingProgress(i, caseId, billing.flow, data.links, billing.suppliers, queue)]))
    const protectedEntries = new Set(billing.flow.bases.filter(b => b.status !== 'cancelled').flatMap(b => b.lines.map(l => l.entryId)))
    data.billingClaims = billing.flow.costs.filter(c => c.supplier).map(c => ({ invoiceId: c.supplier!.invoiceId, allocationId: c.supplier!.allocationId,
      protected: billing.flow.entries.some(e => e.costId === c.id && protectedEntries.has(e.id)) }))
    return response(path.endsWith('/administration') ? admin : data)
  }
  if (delay) await new Promise(r => setTimeout(r, delay))
  if (path.endsWith('/attachments')) {
    calls.push({ path, body: 'file' }); if (fail === 'upload') { fail = ''; return response({ error: 'Syntetiskt uppladdningsfel' }, 502) }
    const invoice = data.invoices.find((i: SupplierInvoice) => path.includes(i.id)), form = options.body as FormData, file = form.get('file') as File
    invoice.attachments.push({ id: crypto.randomUUID(), fileName: file.name, fileSizeBytes: file.size, contentType: file.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/png', createdAt: new Date().toISOString() }); persist(); return response(data)
  }
  const request = JSON.parse(String(options.body)); calls.push({ path, body: request })
  if (fail === 'save') { fail = ''; return response({ error: 'Syntetiskt sparfel. Dina uppgifter finns kvar.' }, 500) }
  if (path.endsWith('/billing-flow')) {
    if (acknowledgements.has(request.requestId)) return response(acknowledgements.get(request.requestId))
    if (request.revision !== billing.revision) return response({ error: 'Nyare faktureringsversion finns' }, 409)
    try {
      billing.flow = applyBillingCommand(billing.flow, request.command, billingContext(), new Date().toISOString())
      billing.revision++; billing.history.unshift({ id: request.requestId, operation: request.command.operation, actor: 'Testansvarig', at: new Date().toISOString() })
      const result = { revision: billing.revision }; acknowledgements.set(request.requestId, result); persist(); return response(result)
    } catch (e) { return response({ error: (e as Error).message }, 409) }
  }
  if (path === '/api/supplier-invoices') {
    const old = data.invoices.find((i: SupplierInvoice) => i.id === request.id)
    if (old?.revision === request.expectedRevision + 1 && JSON.stringify(request.invoice) === JSON.stringify(Object.fromEntries(Object.entries(old).filter(([k]) => !['id', 'revision', 'attachments', 'source', 'externalId', 'createdAt', 'updatedAt'].includes(k))))) return response({ ...data, saved: { id: old.id, revision: old.revision } })
    if ((old?.revision ?? 0) !== request.expectedRevision) return response({ error: 'Fakturan har ändrats i en annan flik.' }, 409)
    const invoice = { ...request.invoice, id: request.id, revision: request.expectedRevision + 1, source: old?.source ?? 'manual', externalId: null, attachments: old?.attachments ?? [], createdAt: old?.createdAt ?? new Date().toISOString(), updatedAt: new Date().toISOString() }
    data.invoices = [invoice, ...data.invoices.filter((i: SupplierInvoice) => i.id !== request.id)]; persist()
    return response({ ...data, saved: { id: invoice.id, revision: invoice.revision } })
  }
  if (acknowledgements.has(request.requestId)) return response(acknowledgements.get(request.requestId))
  if (path.endsWith('/supplier-invoices')) {
    const lines = request.sources.map((s: { invoiceId: string; allocationId: string; markupPercent: number; lineId: string; description: string; vatRate: number; agreement: string }) => {
      const invoice = data.invoices.find((i: SupplierInvoice) => i.id === s.invoiceId), allocation = invoice.allocations.find((a: { id: string }) => a.id === s.allocationId)
      const net = Math.round(allocation.amountOre * (1 + s.markupPercent / 100))
      data.links.push({ invoiceId: s.invoiceId, allocationId: s.allocationId, basisId: request.id, lineId: s.lineId, customerNetOre: net, agreement: s.agreement })
      return { id: s.lineId, description: s.description, quantity: 1, unit: 'st', unitPriceOre: net, vatRate: s.vatRate }
    })
    admin.bases.unshift({ id: request.id, revision: 1, body: { ...request.body, lines }, updatedAt: new Date().toISOString(), sourceLineIds: lines.map((l: { id: string }) => l.id) })
  } else if (path.endsWith('/administration')) {
    const old = admin.bases.find((b: { id: string }) => b.id === request.id)
    if ((old?.revision ?? 0) !== request.revision) return response({ error: 'Underlaget har ändrats.' }, 409)
    admin.bases = [{ id: request.id, revision: request.revision + 1, body: request.body, updatedAt: new Date().toISOString(), sourceLineIds: old?.sourceLineIds ?? [] }, ...admin.bases.filter((b: { id: string }) => b.id !== request.id)]
  }
  const result = { id: request.id, revision: (request.revision ?? 0) + 1 }; acknowledgements.set(request.requestId, result); persist(); return response(result)
}
Object.assign(window, { fixture: { calls, failNext: (kind = 'save') => { fail = kind }, delay: (ms: number) => { delay = ms }, data: () => data, billing: billingContext, admin: () => admin, legacyIds: () => { for (const a of data.invoices[0].allocations) delete a.id; persist() }, advanceRevision: () => { data.invoices[0].revision++; data.invoices[0].notes = 'Nyare sparad text'; persist() }, protected: () => protectedProject } })
function App() {
  const [view, setView] = useState(params.has('budget') ? 'budget' : 'supplier'), [dirty, setDirty] = useState(false), [basisDirty, setBasisDirty] = useState(false), [version, setVersion] = useState(0), [supplierId, setSupplierId] = useState<string>(), [basisId, setBasisId] = useState<string | string[]>()
  const [openInvoice, setOpenInvoice] = useState<string>()
  const [purchases, setPurchases] = useState<import('../../src/lib/action-cases/billingFlow').PurchaseSelection>()
  if (params.has('time')) return <main className="gizmo-economy" style={{padding:'0 3%'}}>
    <ProjectTime active caseId={caseId} onDirty={setDirty} onReport={ignoreReport} targets={[
      { key:'item:'+id(10), title:'Bygg och rivning', lines:[{id:'one',title:'Rivning och demontering',hours:320,reserve:0,rateOre:55000}] },
      { key:'order:'+id(11), title:'ÄTA · Badrum', lines:[{id:'two',title:'Nisch i armaturväggen',hours:5,reserve:1,rateOre:40000}] },
    ]}/>
  </main>
  const budgetItems = [{ id: id(13), title: 'Golvläggning', status: 'in_progress', costLines: [{ category: 'own_labor', quantity: 100, unitCost: 400, markupPercent: 15, reservePercent: 5, vatRate: 25 }] }, { id: id(10), title: 'Grundarbete', status: 'pricing_needed', costLines: [{ category: 'material', quantity: null, unitCost: 200, markupPercent: 10, vatRate: 25 }] }] as unknown as ActionCaseItemView[]
  const budgetDocument = emptyCustomerOffer('Fiktiv budget')
  if (params.has('complete-goal')) {
    budgetDocument.contractPricing = { ...contractPricingForEditing(budgetDocument), basis:'total', mode:'fixed', totalOre:100000000 }
    budgetItems[1].costLines[0].quantity=3000
    const planning = {costing:{[id(202)]:{version:3,priceMode:'manual',rows:[
      {id:id(203),title:'Exempel',quantity:1,unit:'st',category:'material',costOre:30000000,unitCostOre:30000000,
        reservePercent:0,markupBasisPoints:0,fixedMarkupOre:null,complete:true},
    ]}}} as unknown as CustomerPlanning
    return <main className="gizmo-economy" style={{padding:'0 3%'}}>
      <ProjectBudget active locked caseId={caseId} items={budgetItems} document={budgetDocument} planning={planning}
        targets={[{key:'item:'+id(10),title:'Grundarbete',lines:[{id:'a',title:'Arbete',hours:800,reserve:20,rateOre:40000}]}]}/>
    </main>
  }
  if (params.has('overview')) return <main className="gizmo-economy" style={{padding:'0 3%'}}>
    <ProjectBudget active locked caseId={caseId} items={budgetItems} document={budgetDocument}
      targets={[{key:'item:'+id(10),title:'Grundarbete',lines:[{id:'a',title:'Arbete',hours:800,reserve:20,rateOre:40000}]}]}/>
  </main>
  budgetDocument.contractPricing = { ...contractPricingForEditing(budgetDocument), basis: 'total', mode: 'fixed', totalOre: params.get('budget') === 'priced' ? 7500000 : null }
  return <main className="gizmo-workspace" style={{ margin: 'auto', padding: 20 }}><h1>Testprojekt · Ekonomi</h1><div role="tablist" className="gizmo-register-tabs gizmo-payment-tabs">{['supplier', 'basis', 'budget'].map(key => <button className="gizmo-register-tab" key={key} role="tab" aria-selected={view === key} onClick={() => setView(key)}>{key === 'basis' ? 'Underlag och fakturor' : key === 'budget' ? 'Budget' : 'Inköp'}</button>)}</div><span data-testid="dirty">{dirty || basisDirty ? 'dirty' : 'clean'}</span><div hidden={view !== 'supplier'}><ProjectSupplierInvoices openInvoiceId={openInvoice} onOpened={() => setOpenInvoice(undefined)} caseId={caseId} items={[{ id: id(10), estimatedCost: 12000 }]} active={view === 'supplier'} onDirty={setDirty} basisBlocked={basisDirty}
    onCreate={lines => { setPurchases(lines); setSupplierId(undefined); setBasisId(undefined); setVersion(v => v + 1); setView('basis') }}
    onBasis={(invoiceId, basisId) => { setPurchases(undefined); setSupplierId(invoiceId); setBasisId(basisId); setVersion(v => v + 1); setDirty(false); setView('basis') }} /></div><div hidden={view !== 'basis'}><ProjectBillingFlow purchases={purchases} onBackToPurchases={() => { setPurchases(undefined); setView('supplier') }} onOpenSupplier={id => { setOpenInvoice(id); setView('supplier') }} key={version} caseId={caseId} supplierInvoiceId={supplierId} basisId={basisId} active={view === 'basis'} onDirty={setBasisDirty} /></div><div hidden={view !== 'budget'}><ProjectBudget caseId={caseId} items={budgetItems} document={budgetDocument} locked={params.get('budget') === 'locked'} active={view === 'budget'} /></div><details><summary>Fiktiva testresultat</summary><pre aria-label="Fiktiva testresultat">{JSON.stringify({ calls, invoices: data.invoices, protectedProject }, null, 2)}</pre></details></main>
}
const ignoreReport = () => {}
createRoot(document.getElementById('root')!).render(<div className="uppdrag-scope"><App /></div>)
