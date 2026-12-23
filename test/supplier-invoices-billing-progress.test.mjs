import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID as uuid } from 'node:crypto'
import { applyBillingCommand, billingSupplierQueue, emptyBillingFlow } from '../src/lib/action-cases/billingFlow.ts'
import { projectInvoiceWorkStatus } from '../src/lib/supplier-invoices/listView.ts'
import { supplierInvoiceBillingProgress as summary, billingPendingBases } from '../src/lib/supplier-invoices/billingProgress.ts'

const caseId = uuid(), invoiceId = uuid(), allocationId = uuid(), day = '2026-12-01'
const candidate = { key: 'base:running', title: 'Material', group: 'base', mode: 'running', fixedGrossOre: null, hourlyGrossOre: null, markupPercent: 10, budgetGrossOre: null, reference: 'Testavtal', conditions: '', fingerprint: 'test-v1' }
const supplier = { key: `${invoiceId}:${allocationId}`, invoiceId, allocationId, revision: 1, targetKey: 'base:common', title: 'Testleverantör / T1', date: day, netOre: 1000000, reviewed: true, original: true, legacy: false }
const ctx = { candidates: [candidate], suppliers: [supplier], canManage: true, cancelled: false, legacyCount: 0, openQuestions: 0, baseFixedGrossOre: null, issuer: 'Test AB', recipient: 'Testkund' }
const invoice = { id: invoiceId, approvalStatus: 'approved', allocations: [{ id: allocationId, caseId, itemId: null, amountOre: 1000000 }] }
const run = (flow, operation, patch = {}) => applyBillingCommand(flow, { operation, ...patch }, ctx, `${day}T12:00:00Z`)
function ready() {
  let f = run(emptyBillingFlow(), 'register_agreement', { id: uuid(), key: candidate.key, fingerprint: candidate.fingerprint, vatRate: 25, evidence: 'Testavtal', approvedBy: 'Testkund', approvedOn: day })
  f = run(f, 'save_cost', { id: uuid(), agreementId: f.agreements[0].id, supplierKey: supplier.key, kind: 'purchase', description: 'Material', date: day, internalNetOre: 1000000, hoursUnits: null, evidence: '', missingEvidenceReason: '' })
  f = run(f, 'review_cost', { id: f.costs[0].id, confirmed: true })
  return run(f, 'create_entry', { id: uuid(), agreementId: f.agreements[0].id, costId: f.costs[0].id, date: day })
}
const reserve = f => run(f, 'reserve_basis', { id: uuid(), title: 'Testunderlag', date: day, note: '', lines: [{ id: uuid(), entryId: f.entries[0].id, netOre: 1100000 }] })
const post = (f, n = 1100000, basis = f.bases[0], kind = 'invoice') => run(f, 'register_invoice', { id: uuid(), number: uuid(), date: day, issuer: ctx.issuer, kind, confirmed: true, externalNetOre: 0, note: '', lines: [{ basisId: basis.id, lineId: basis.lines[0].id, netOre: n }] })

test('only the billable project share moves through the four visible stages', () => {
  const itemId = uuid()
  const billed = { ...invoice.allocations[0], itemId, customerBilling: { version: 2, mode: 'agreement', agreementKey: candidate.key, fingerprint: candidate.fingerprint } }
  const mixed = { ...invoice, revision: 1, allocations: [billed, { ...billed, id: uuid(), customerBilling: { version: 2, mode: 'none' } },
    { ...billed, id: uuid(), caseId: uuid(), itemId: null }] }
  const source = { ...supplier, customerBilling: billed.customerBilling, targetKey: 'base:' + itemId }
  const flow = emptyBillingFlow()
  const queue = new Map(billingSupplierQueue(flow, { ...ctx, suppliers: [source] }).map(r => [r.source.key, r]))
  const initial = summary(mixed, caseId, flow, [], [source], queue)
  assert.equal(initial.availableOre, 1100000)
  assert.equal(initial.rows[allocationId].customerGrossOre, 1375000)
  assert.ok(initial.rows[allocationId].priceEntryId)
  assert.equal(projectInvoiceWorkStatus({ ...mixed, approvalStatus: 'registered' }, caseId, initial).key, 'ready')
  assert.equal(projectInvoiceWorkStatus({ ...mixed, approvalStatus: 'disputed' }, caseId, initial).key, 'review')
  assert.equal(projectInvoiceWorkStatus(mixed, caseId, initial).key, 'ready')
  const reserved = reserve(ready())
  const stage = f => projectInvoiceWorkStatus(mixed, caseId, summary(mixed, caseId, f)).key
  assert.equal(stage(reserved), 'reserved')
  assert.ok(!summary(mixed, caseId, reserved).rows[allocationId].priceEntryId)
  assert.equal(stage(post(reserved)), 'done')
  assert.equal(stage(post(reserved, 600000)), 'reserved')
  const released = run(post(reserved, 600000), 'release_basis', { id: reserved.bases[0].id, confirmed: true, reason: 'Ersätt rest', date: day, releaseIds: [uuid()] })
  assert.equal(stage(released), 'ready')
  assert.ok(!summary(mixed, caseId, released).rows[allocationId].priceEntryId)
  const excluded = { ...mixed, approvalStatus: 'registered', allocations: mixed.allocations.slice(1) }
  assert.equal(projectInvoiceWorkStatus(excluded, caseId, summary(excluded, caseId, flow)).key, 'done')
})

test('unknown running prices are not guessed, reading preserves every input', () => {
  const flow = emptyBillingFlow(), before = structuredClone({ invoice, flow })
  const p = summary(invoice, caseId, flow)
  assert.equal(p.status, 'unhandled'); assert.equal(p.availableOre, null); assert.equal(p.needsHandling, true)
  assert.deepEqual({ invoice, flow }, before)
})
test('known billable amount includes the agreed fee and excludes customer VAT', () => {
  const p = summary(invoice, caseId, ready())
  assert.equal(p.status, 'ready'); assert.equal(p.availableOre, 1100000); assert.equal(p.reservedOre, 0)
})
test('reservation and PDF export are not invoicing and leave no duplicate available amount', () => {
  let f = reserve(ready())
  for (let i = 0; i < 2; i++) {
    const p = summary(invoice, caseId, f)
    assert.equal(p.status, 'reserved'); assert.equal(p.availableOre, 0); assert.equal(p.reservedOre, 1100000); assert.equal(p.invoicedOre, 0)
    assert.equal(billingPendingBases(f).length, 1)
    f = run(f, 'export_basis', { id: f.bases[0].id })
  }
})
test('partial invoice preserves its reserved remainder, final invoice clears the waiting list', () => {
  let f = post(reserve(ready()), 600000), p = summary(invoice, caseId, f)
  assert.equal(p.status, 'partial'); assert.equal(p.reservedOre, 500000); assert.equal(p.invoicedOre, 600000); assert.equal(p.availableOre, 0)
  assert.equal(p.bases[0].invoices.length, 1)
  f = post(f, 500000); p = summary(invoice, caseId, f)
  assert.equal(p.status, 'invoiced'); assert.equal(p.needsHandling, false); assert.equal(p.invoicedOre, 1100000); assert.equal(p.bases[0].invoices.length, 2)
  assert.deepEqual(billingPendingBases(f), [])
})
test('releasing a partly invoiced remainder returns only its unbilled balance', () => {
  let f = post(reserve(ready()), 600000)
  f = run(f, 'release_basis', { id: f.bases[0].id, confirmed: true, reason: 'Ersätt rest', date: day, releaseIds: [uuid()] })
  const p = summary(invoice, caseId, f)
  assert.equal(p.status, 'partial'); assert.equal(p.availableOre, 500000); assert.equal(p.reservedOre, 0)
  assert.deepEqual(billingPendingBases(f), [])
})
test('cancelled bases are excluded from references and do not claim invoicing', () => {
  let f = reserve(ready()); f = run(f, 'cancel_basis', { id: f.bases[0].id, confirmed: true, reason: 'Ersätt test' })
  const p = summary(invoice, caseId, f)
  assert.equal(p.status, 'ready'); assert.equal(p.availableOre, 1100000); assert.deepEqual(p.bases, [])
})
test('fixed-price and excluded rows do not inflate running invoice amounts or hide unfinished parts', () => {
  const mixed = { ...invoice, allocations: [...invoice.allocations, { id: uuid(), caseId, itemId: null, amountOre: 10000, customerBilling: { version: 2, mode: 'fixed' } }, { id: uuid(), caseId, itemId: null, amountOre: 10000, customerBilling: { version: 2, mode: 'none' } }] }
  assert.equal(summary(mixed, caseId, ready()).status, 'ready')
  const p = summary(mixed, caseId, post(reserve(ready())))
  assert.equal(p.status, 'invoiced'); assert.equal(p.invoicedOre, 1100000); assert.equal(p.needsHandling, false)
  const extra = { ...mixed, allocations: [...mixed.allocations, { id: uuid(), caseId, itemId: null, amountOre: 10000 }] }
  assert.equal(summary(extra, caseId, post(reserve(ready()))).status, 'partial')
})
test('legacy links require explicit reconciliation and do not pretend to be customer invoices', () => {
  const p = summary(invoice, caseId, emptyBillingFlow(), [{ invoiceId, allocationId, basisId: uuid(), customerNetOre: 1100000 }])
  assert.equal(p.status, 'legacy'); assert.equal(p.invoicedOre, 0); assert.equal(p.availableOre, null)
})
test('void invoices and amounts outside this project never enter the handling queue', () => {
  assert.equal(summary({ ...invoice, approvalStatus: 'void' }, caseId, ready()).needsHandling, false)
  assert.equal(summary(invoice, uuid(), ready()).status, 'excluded')
})
test('source changes require review, even when old billing entries still exist', () => {
  const p = summary(invoice, caseId, ready(), [], [{ ...supplier, revision: 2, netOre: 2000000 }])
  assert.equal(p.status, 'review'); assert.equal(p.availableOre, null)
})
test('credit and rebill use the original cost and cannot cancel an outstanding action by netting to zero', () => {
  let f = post(reserve(ready()))
  f = run(f, 'credit_entry', { id: uuid(), entryId: f.entries[0].id, netOre: 1100000, reason: 'Rätta test', date: day, rebill: true, replacementId: uuid() })
  let p = summary(invoice, caseId, f)
  assert.equal(p.status, 'partial'); assert.equal(p.needsHandling, true); assert.equal(p.hasCredits, true)
  const credit = f.entries.find(e => e.netOre < 0)
  f = run(f, 'reserve_basis', { id: uuid(), title: 'Kreditunderlag', date: day, note: '', lines: [{ id: uuid(), entryId: credit.id, netOre: -1100000 }] })
  f = post(f, -1100000, f.bases[1], 'credit'); p = summary(invoice, caseId, f)
  assert.equal(p.invoicedOre, 0); assert.equal(p.availableOre, 1100000); assert.equal(p.status, 'partial')
})
test('waiving a billable balance is not labelled as invoiced', () => {
  let f = ready(); f = run(f, 'waive_entry', { id: f.entries[0].id, netOre: 1100000, reason: 'Avstå test' })
  const p = summary(invoice, caseId, f)
  assert.equal(p.status, 'waived'); assert.equal(p.invoicedOre, 0); assert.equal(p.needsHandling, false)
})

test('waiving a fully invoiced cost keeps its invoice amounts and references visible', () => {
  let f = post(reserve(ready()))
  f = run(f, 'waive_cost', { id: f.costs[0].id, reason: 'Inga ytterligare kostnader att debitera' })
  const p = summary(invoice, caseId, f)
  assert.equal(p.status, 'invoiced'); assert.equal(p.invoicedOre, 1100000); assert.equal(p.bases[0].invoices.length, 1)
})
test('a reconciled legacy link leaves the handling queue without inventing invoice history', () => {
  const f = emptyBillingFlow(); f.legacyConfirmed = true
  const p = summary(invoice, caseId, f, [{ invoiceId, allocationId, basisId: uuid() }])
  assert.equal(p.status, 'historical'); assert.equal(p.needsHandling, false); assert.equal(p.invoicedOre, 0); assert.equal(p.availableOre, null)
})
test('rows without historical allocation IDs cannot hide each other or be linked by a guessed identity', () => {
  const i = { ...invoice, allocations: [{ caseId, amountOre: 100 }, { caseId, amountOre: 200, customerBilling: { version: 2, mode: 'fixed' } }] }
  const p = summary(i, caseId, ready())
  assert.equal(Object.keys(p.rows).length, 2); assert.equal(p.status, 'unhandled'); assert.equal(p.needsHandling, true)
})
test('opposite reserved credit and debit amounts remain in the handling filter even at zero net', () => {
  let f = post(reserve(ready()), 550000)
  f = run(f, 'credit_entry', { id: uuid(), entryId: f.entries[0].id, netOre: 550000, reason: 'Kredit del', date: day })
  const credit = f.entries.at(-1)
  f = run(f, 'reserve_basis', { id: uuid(), title: 'Kreditunderlag', date: day, note: '', lines: [{ id: uuid(), entryId: credit.id, netOre: -550000 }] })
  const p = summary(invoice, caseId, f)
  assert.equal(p.reservedOre, 0); assert.equal(p.hasReserved, true); assert.equal(p.needsHandling, true); assert.equal(billingPendingBases(f).length, 2)
})
test('a waived remainder stays distinguishable from full invoicing and leaves the handling queue', () => {
  let f = post(reserve(ready()), 600000)
  f = run(f, 'release_basis', { id: f.bases[0].id, confirmed: true, reason: 'Avstå resten', date: day, releaseIds: [uuid()] })
  f = run(f, 'waive_entry', { id: f.entries[0].id, netOre: 500000, reason: 'Avstå rest' })
  const p = summary(invoice, caseId, f)
  assert.equal(p.status, 'finished'); assert.equal(p.needsHandling, false); assert.equal(p.invoicedOre, 600000); assert.equal(p.availableOre, 0)
})
