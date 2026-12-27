import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID as id } from 'node:crypto'
import { billingSourceContext } from '../src/lib/action-cases/billingFlowSources.ts'
import { billingSupplierQueue, emptyBillingFlow } from '../src/lib/action-cases/billingFlow.ts'
import { invoiceRunningChoices } from '../src/lib/supplier-invoices/rowBilling.ts'
import { projectInvoiceDistribution, projectInvoiceTargetLabel } from '../src/lib/supplier-invoices/listView.ts'

const manager = id(), caseId = id(), item = id(), change = id(), part = (mode, values = {}) => ({ mode, fixedOre: null, hourlyOre: null, budgetOre: null, markupPercent: null, ...values })
const terms = { version: 1, split: 'separate', combined: part('fixed'), labour: part('fixed', { fixedOre: 1250000 }), material: part('budget', { budgetOre: 2500000, markupPercent: 15 }), assumptions: 'Fiktiva förutsättningar', reviewTerms: 'Avstämning vid risk' }
const pricing = { version: 1, mode: 'mixed', display: 'priced', split: 'combined', basis: 'rows', rows: [{ id: id(), sourceItemId: item, title: 'Byggarbete', kind: 'fixed', amountOre: null, labourOre: null, materialOre: null, projectPricing: { revision: 2, terms } }], totalOre: null, labourOre: null, materialOre: null, running: { hourlyOre: null, managementOre: null, markupPercent: null, approximateOre: null } }
const source = () => ({ caseId, title: 'Fiktivt projekt', status: 'in_progress', manager, customerName: 'Testkund', frozen: { id: id(), version: 3, kind: 'contract', snapshot: { contractPricing: pricing, paymentTerms: 'Efter utförande', senderProfile: { name: 'Fryst bolag', organizationNumber: '000000-0000' } } }, draft: { contractPricing: { ...pricing, totalOre: 99999999 } }, prices: [{ id: item, revision: 9, terms: { ...terms, labour: part('fixed', { fixedOre: 8888888 }) } }], items: [{ id: item, title: 'Aktuell titel' }], choices: [], legacy: [], invoices: [], openQuestions: 0, sender: { name: 'Annat bolag' } })
test('locked customer price and sender are read, never replaced by newer live calculation or draft', () => {
  const raw = source(), before = structuredClone(raw), ctx = billingSourceContext(raw, manager)
  assert.equal(ctx.baseFixedGrossOre, 1250000)
  assert.equal(ctx.candidates.find(c => c.key.endsWith(':labour')).fixedGrossOre, 1250000)
  assert.equal(ctx.candidates.find(c => c.key.endsWith(':material')).mode, 'budget')
  assert.equal(ctx.candidates.find(c => c.key.endsWith(':material')).budgetGrossOre, 2500000)
  assert.match(ctx.issuer, /Fryst bolag/)
  assert.deepEqual(raw, before)
})

test('awaiting parts are not billable candidates and cannot leak old inactive amounts', () => {
  const raw = source()
  raw.frozen.snapshot.contractPricing = structuredClone(pricing)
  const t = raw.frozen.snapshot.contractPricing.rows[0].projectPricing.terms
  t.version = 2
  t.material = part('fixed', { status: 'awaiting', fixedOre: 987654321 })
  const before = structuredClone(raw), context = billingSourceContext(raw, manager)
  assert.equal(context.baseFixedGrossOre, 1250000)
  assert.equal(context.candidates.length, 1)
  assert.ok(context.candidates[0].key.endsWith(':labour'))
  assert.doesNotMatch(JSON.stringify(context), /987654321/)
  assert.deepEqual(raw, before)
})
test('valid frozen payment plan replaces fixed work candidates, not running material', () => {
  const raw = source(), row = id()
  raw.frozen.snapshot.paymentPlan = { version: 1, installments: [{ id: row, title: 'Delbetalning', condition: 'Utfört', plannedDate: '', amountOre: 1250000 }] }
  const ctx = billingSourceContext(raw, manager)
  assert.equal(ctx.candidates.filter(c => c.mode === 'fixed').length, 1)
  assert.equal(ctx.candidates.find(c => c.mode === 'fixed').key, `base:payment:${row}`)
  assert.equal(ctx.candidates.filter(c => c.mode === 'budget').length, 1)
})
test('missing frozen per-item terms do not fall back to live customer prices', () => {
  const raw = source(); raw.frozen.snapshot = { issuerName: 'Fryst avsändare' }
  assert.equal(billingSourceContext(raw, manager).candidates.length, 0)
})
test('fixed-price choices use only the payment plan, retaining already registered agreements', () => {
  const raw = source()
  raw.choices = [{ id: change, title: 'Undersökning', offer: { version: 1, kind: 'change', priceNeutral: false, priceSource: 'manual', conditions: '', exclusions: '', pricing: { ...pricing, mode: 'fixed', basis: 'total', rows: [], totalOre: 2500000 }, time: { status: 'none', workingDays: null, explanation: '' } } }]
  for (const kind of ['selection','option','change']) {
    raw.choices[0].offer.kind = kind
    assert.ok(!billingSourceContext(raw, manager).candidates.some(c => c.key.startsWith('change:')))
  }
  const ctx = billingSourceContext(raw, manager, [{key:'change:' + change + ':fixed'}])
  assert.equal(ctx.candidates.find(c => c.key.startsWith('change:')).fixedGrossOre, 2500000)
  assert.ok(!('flow' in ctx))
})
test('running and mixed terms use the same path for each legacy kind, unless explicitly included', () => {
  const raw = source()
  const offer = { version:1, priceNeutral:false, priceSource:'manual', conditions:'', exclusions:'',
    pricing: { ...pricing, basis:'total', rows:[], totalOre:1000, running:{ ...pricing.running, hourlyOre:55000, markupPercent:10 } },
    time:{status:'none', workingDays:null, explanation:''} }
  raw.choices = [{id:change,title:'Målning',offer}]
  const modes = () => billingSourceContext(raw,manager).candidates.filter(c=>c.group==='change').map(c=>c.mode)
  for (const kind of ['selection','option','change']) {
    offer.kind = kind
    offer.priceNeutral = false
    offer.pricing.mode = 'mixed'
    assert.deepEqual(modes(),['fixed','running'])
    offer.pricing.mode = 'running'
    assert.deepEqual(modes(),['running'])
    offer.priceNeutral = true
    assert.deepEqual(modes(),[])
  }
})
test('unassigned cannot use a markup; explicit Other uses the rate, not the unrelated work item', () => {
  const raw = source()
  raw.frozen = {}; raw.draft = {}
  raw.items = [{ id: item, title: 'Bortforsling av byggavfall' }]
  raw.prices = [{ id: item, terms: { ...terms, material: part('running', { markupPercent: 10 }) } }]
  const row = { id: id(), caseId, itemId: null, changeId: null, amountOre: 480000, category: 'subcontractor' }
  const body = { supplierName: 'Fiktiv akustik', invoiceNumber: 'A1', invoiceDate: '2026-12-07',
    documentKind: 'invoice', approvalStatus: 'registered', allocations: [row] }
  raw.invoices = [{ id: id(), revision: 1, hasOriginal: true, body }]
  const before = billingSourceContext(raw, manager)
  assert.deepEqual(invoiceRunningChoices(row, before.candidates), [])
  assert.equal(projectInvoiceDistribution(body, caseId).remainingOre, 480000)
  assert.equal(projectInvoiceTargetLabel(body, caseId, []), 'Ej momentfördelat')
  const original = before.candidates.find(c => c.title.includes('Bortforsling') && c.mode === 'running')
  row.customerBilling = { version: 2, mode: 'agreement', agreementKey: original.key, fingerprint: original.fingerprint }
  const queue = () => billingSupplierQueue(emptyBillingFlow(), billingSourceContext(raw, manager))[0]
  assert.equal(queue().ready, false)
  row.otherTarget = true
  assert.equal(queue().ready, false)
  const choices = invoiceRunningChoices(row, before.candidates)
  assert.equal(choices.length, 1)
  row.customerBilling = { version: 2, mode: 'agreement', agreementKey: choices[0].key, fingerprint: choices[0].fingerprint }
  assert.equal(projectInvoiceTargetLabel(body, caseId, []), 'Övrigt')
  assert.equal(projectInvoiceDistribution(body, caseId).status, 'assigned')
  assert.equal(queue().preview.netOre, 528000)
  assert.equal(queue().preview.vatRate, 25)
  assert.equal(queue().candidate.title, 'Övrigt')
  assert.equal(queue().source.targetTitle, 'Övrigt')
  assert.equal(invoiceRunningChoices({ itemId: item }, before.candidates).length, 1)
  delete row.otherTarget
  assert.equal(queue().ready, false)
})
test('supplier source uses one signed allocation, not entire invoice or purchase VAT', () => {
  const raw = source(), invoice = id(), alloc = id()
  raw.invoices = [{ id: invoice, revision: 4, hasOriginal: true, legacyAllocations: [alloc], body: { supplierName: 'UE', invoiceNumber: 'A1', invoiceDate: '2026-11-09', documentKind: 'credit', approvalStatus: 'approved', netAmountOre: 1000000, vatAmountOre: 250000, allocations: [{ id: alloc, caseId, itemId: item, changeId: null, amountOre: 200000, description: 'Delpost' }, { id: id(), caseId: id(), itemId: item, amountOre: 800000 }] } }]
  const ctx = billingSourceContext(raw, manager)
  assert.equal(ctx.suppliers.length, 1); assert.equal(ctx.suppliers[0].netOre, -200000); assert.equal(ctx.suppliers[0].legacy, true)
  assert.equal(ctx.suppliers[0].invoiceNetOre, -1000000)
})
test('fingerprint changes when customer conditions change; source inputs stay immutable', () => {
  const raw = source(), a = billingSourceContext(raw, manager).candidates
  raw.frozen.snapshot = structuredClone(raw.frozen.snapshot)
  raw.frozen.snapshot.contractPricing.rows[0].projectPricing.terms.material.markupPercent = 20
  const b = billingSourceContext(raw, manager).candidates
  assert.notEqual(a[0].fingerprint, b[0].fingerprint)
  assert.equal(a[0].fingerprint.length, 64)
})

test('a running contract without work rows still provides its documented global rates', () => {
  const raw = source(); raw.frozen.snapshot.contractPricing = { ...pricing, mode: 'running', rows: [], running: { ...pricing.running, hourlyOre: 75000, markupPercent: 15 } }
  const c = billingSourceContext(raw, manager).candidates
  assert.equal(c.length, 1); assert.equal(c[0].key, 'base:running'); assert.equal(c[0].hourlyGrossOre, 75000)
})

test('a locked legacy document never adopts the current sender if its own profile is missing', () => {
  const raw = source(); delete raw.frozen.snapshot.senderProfile; raw.frozen.snapshot.issuerName = 'Fryst juridisk avsändare'
  assert.equal(billingSourceContext(raw, manager).issuer, 'Fryst juridisk avsändare')
})
