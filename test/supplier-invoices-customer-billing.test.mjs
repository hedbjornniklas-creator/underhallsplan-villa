import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID as id } from 'node:crypto'
import { normalizeSupplierCustomerBilling as normalize, supplierCustomerBillingIssues as issues } from '../src/lib/supplier-invoices/customerBilling.ts'
import { billingSourceContext } from '../src/lib/action-cases/billingFlowSources.ts'
import { applyBillingCommand as apply, emptyBillingFlow, billingMatchesTarget, billingSupplierQueue, billingTotals, billingValidateFlow } from '../src/lib/action-cases/billingFlow.ts'

const caseId = id(), manager = id(), invoiceId = id(), allocationId = id(), day = '2026-11-30'
const terms = { version: 1, mode: 'separate', description: 'Garanti - fiktivt test', markupPercent: 0, vatRate: 0, evidence: 'Fiktiv kundöverenskommelse - ej verklig debitering' }
const raw = () => ({ caseId, manager, title: 'TEST - ej för fakturering', status: 'in_progress', customerName: 'Fiktiv kund', draft: { issuerName: 'Testbolag' }, invoices: [{ id: invoiceId, revision: 1, hasOriginal: true, body: { supplierName: 'Nordic Guarantee TEST', invoiceNumber: '4193-TEST', invoiceDate: day, documentKind: 'invoice', approvalStatus: 'approved', netAmountOre: 1251200, vatAmountOre: 0, allocations: [{ id: allocationId, caseId, itemId: null, changeId: null, category: 'other', description: '', amountOre: 1251200, customerBilling: terms }] } }] })
const context = value => billingSourceContext(value, manager)
test('a registered purchase needs a complete local distribution and explicit billing, not an invoice-wide checkbox', () => {
  const value = raw(), { body } = value.invoices[0], row = body.allocations[0]
  body.approvalStatus = 'registered'
  const ready = () => billingSupplierQueue(emptyBillingFlow(), context(value)).some(r => r.ready)
  assert.equal(ready(), false)
  row.itemId = id()
  assert.equal(reserve(charge(context(value)), context(value)).bases.length, 1)
  row.amountOre -= 100
  const other = { ...row, caseId: id(), id: id(), amountOre: 100, itemId: null }
  body.allocations.push(other)
  assert.equal(ready(), true)
  assert.equal(body.approvalStatus, 'registered')
  other.caseId = caseId
  assert.equal(ready(), false)
  other.changeId = id()
  assert.equal(ready(), true)
  other.caseId = id()
  row.customerBilling = { version: 2, mode: 'pending' }
  assert.equal(ready(), false)
  row.customerBilling = terms
  body.approvalStatus = 'disputed'
  assert.equal(ready(), false)
  body.approvalStatus = 'void'
  assert.equal(ready(), false)
})
const run = (f, op, body, ctx) => apply(f, { operation: op, ...body }, ctx, `${day}T12:00:00Z`)
function charge(ctx) {
  const a = ctx.candidates[0], s = ctx.suppliers[0]
  let f = run(emptyBillingFlow(), 'register_agreement', { id: id(), key: a.key, fingerprint: a.fingerprint, vatRate: 0, evidence: terms.evidence, approvedBy: 'Fiktiv kund', approvedOn: day }, ctx)
  f = run(f, 'save_cost', { id: id(), agreementId: f.agreements[0].id, kind: 'purchase', description: a.title, date: day, supplierKey: s.key, evidence: '', missingEvidenceReason: '' }, ctx)
  f = run(f, 'review_cost', { id: f.costs[0].id, confirmed: true }, ctx)
  return run(f, 'create_entry', { id: id(), agreementId: f.agreements[0].id, costId: f.costs[0].id, date: day }, ctx)
}
const reserve = (f, ctx) => run(f, 'reserve_basis', { id: id(), title: 'TEST - EJ FÖR FAKTURERING', date: day, note: 'Fiktivt prov', lines: [{ id: id(), entryId: f.entries[0].id, netOre: 1251200 }] }, ctx)

test('explicit zero fee/VAT, incomplete drafts and strict input validation', () => {
  assert.deepEqual(normalize(terms), terms); assert.deepEqual(issues(terms), [])
  const draft = normalize({ ...terms, description: '', markupPercent: null, vatRate: null, evidence: '' })
  assert.equal(issues(draft).length, 3)
  assert.deepEqual(issues(normalize({ ...terms, evidence: '  ' })), [])
  for (const patch of [{ mode: 'invalid' }, { vatRate: '0' }, { markupPercent: -1 }, { markupPercent: 2.111 }, { vatRate: undefined }, { foo: true }]) assert.throws(() => normalize({ ...terms, ...patch }), /INVOICE_INVALID/)
})

test('fictitious Nordic invoice reaches a frozen basis without an ÄTA or changes to project prices', () => {
  const source = raw(), before = structuredClone(source), ctx = context(source)
  assert.equal(ctx.candidates[0].group, 'separate'); assert.equal(ctx.baseFixedGrossOre, null)
  const f = reserve(charge(ctx), ctx)
  assert.deepEqual(billingTotals(f.bases[0].lines), { netOre: 1251200, vatOre: 0, grossOre: 1251200 })
  assert.equal(f.bases[0].lines[0].description, terms.description)
  const exported = run(f, 'export_basis', { id: f.bases[0].id }, ctx)
  billingValidateFlow(exported)
  assert.equal(exported.bases[0].status, 'exported'); assert.deepEqual(source, before)
  assert.throws(() => reserve(f, ctx), /BALANCE/)
  assert.throws(() => run(f, 'save_cost', { id: id(), agreementId: f.agreements[0].id, kind: 'purchase', description: terms.description, date: day, supplierKey: ctx.suppliers[0].key, evidence: '', missingEvidenceReason: '' }, ctx), /SOURCE_IN_USE/)
})

test('a blank supplier reference yields a billable candidate with no invented reference', () => {
  const source = raw()
  source.invoices[0].body.allocations[0].customerBilling = { ...terms, evidence: '' }
  const ctx = context(source)
  assert.equal(ctx.candidates[0].conditions, '')
  assert.equal(billingSupplierQueue(emptyBillingFlow(), ctx)[0].ready, true)
})

test('no billing and incomplete separate terms remain costs but never become billable candidates', () => {
  for (const billing of [{ version: 1, mode: 'none' }, { ...terms, description: '' }, { ...terms, markupPercent: null }, { ...terms, vatRate: null }]) {
    const source = raw(); source.invoices[0].body.allocations[0].customerBilling = billing
    const ctx = context(source)
    assert.equal(ctx.suppliers.length, 1); assert.equal(ctx.candidates.length, 0)
    assert.equal(billingMatchesTarget(ctx.suppliers[0], { group: 'base', key: 'base:common', mode: 'running' }), false)
  }
})

test('changed instructions stop old costs and queued debits before reservation', () => {
  const source = raw(), ctx = context(source), f = charge(ctx)
  for (const patch of [{ markupPercent: 10 }, { vatRate: 25 }, { mode: 'none' }, { description: 'Ny kundtext' }]) {
    const changed = structuredClone(source)
    changed.invoices[0].body.allocations[0].customerBilling = patch.mode ? { version: 1, ...patch } : { ...terms, ...patch }
    const next = context(changed)
    assert.throws(() => reserve(f, next), /SOURCE_CHANGED/)
    assert.throws(() => run(f, 'review_cost', { id: f.costs[0].id, confirmed: true }, next), /SOURCE_CHANGED/)
  }
})

test('customer VAT, supplier identity and approval cannot be bypassed', () => {
  const ctx = context(raw()), c = ctx.candidates[0]
  assert.throws(() => run(emptyBillingFlow(), 'register_agreement', { id: id(), key: c.key, fingerprint: c.fingerprint, vatRate: 25, evidence: terms.evidence, approvedBy: 'Kund', approvedOn: day }, ctx), /SOURCE_CHANGED/)
  const f = charge(ctx), changed = structuredClone(ctx); changed.suppliers[0].reviewed = false
  assert.throws(() => reserve(f, changed), /SOURCE_CHANGED/)
  assert.equal(billingMatchesTarget({ ...ctx.suppliers[0], key: 'other' }, f.agreements[0]), false)
  assert.throws(() => run(f, 'save_cost', { id: id(), agreementId: f.agreements[0].id, kind: 'purchase', description: terms.description, date: day, internalNetOre: 1251200, evidence: 'manual', missingEvidenceReason: '' }, ctx), /SOURCE_CHANGED/)
})
