import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeSupplierCustomerBilling as normalize, supplierCustomerBillingIssues } from '../src/lib/supplier-invoices/customerBilling.ts'
import { separatePricePreview, invoiceRunningChoices, invoiceBillingSelection, invoiceRunningLabel } from '../src/lib/supplier-invoices/rowBilling.ts'
import { billingMatchesTarget, applyBillingCommand, emptyBillingFlow } from '../src/lib/action-cases/billingFlow.ts'
import { randomUUID } from 'node:crypto'

test('a separate price is visible without a reference, but still requires a customer description to bill', () => {
  const choice = { version: 2, mode: 'separate', description: 'Arbete', markupPercent: 15, vatRate: 25, evidence: '' }
  assert.equal(separatePricePreview(1000000, choice), 1437500)
  assert.equal(separatePricePreview(-1399250, choice), -2011423)
  assert.equal(separatePricePreview(1000000, { ...choice, markupPercent: 0, vatRate: 0 }), 1000000)
  assert.equal(separatePricePreview(1000000, { ...choice, markupPercent: -1 }), undefined)
  assert.equal(separatePricePreview(1000000, { ...choice, vatRate: null }), undefined)
  assert.equal(separatePricePreview(1000000, { version: 2, mode: 'fixed' }), undefined)
  assert.deepEqual(supplierCustomerBillingIssues(choice), [])
  assert.match(supplierCustomerBillingIssues({ ...choice, description: '' })[0], /kundtext/)
})

const itemId = randomUUID(), targetKey = `base:${itemId}`, fixed = { key: `${targetKey}:labour`, group: 'base', mode: 'fixed', fingerprint: 'f'.repeat(64), title: 'Arbete och lim', fixedGrossOre: 12500000, markupPercent: null, budgetGrossOre: null, hourlyGrossOre: null, reference: 'Låst avtal', conditions: '' }
const running = { ...fixed, key: `${targetKey}:material`, mode: 'running', fingerprint: 'a'.repeat(64), title: 'Golvmaterial', fixedGrossOre: null, markupPercent: 15 }
const source = { key: `${randomUUID()}:${randomUUID()}`, targetKey, netOre: 200000, reviewed: true, original: true, legacy: false }
const binding = { version: 2, mode: 'agreement', agreementKey: running.key, fingerprint: running.fingerprint }

test('billing selection is explicit, versioned and round-trips without touching legacy instructions', () => {
  for (const b of [{ version: 2, mode: 'fixed' }, { version: 2, mode: 'pending' }, { version: 2, mode: 'none' }, binding, { version: 1, mode: 'agreement' }]) assert.deepEqual(normalize(b), b)
  assert.equal(invoiceBillingSelection(undefined), 'legacy')
  assert.equal(invoiceBillingSelection({ version: 1, mode: 'agreement' }), 'legacy')
  assert.equal(invoiceBillingSelection(binding), `basis:${running.key}@${running.fingerprint}`)
  for (const b of [{ ...binding, fingerprint: 'bad' }, { ...binding, agreementKey: 'other:x' }, { version: 1, mode: 'fixed' }, { version: 2, mode: 'fixed', markupPercent: 15 }, { version: '2', mode: 'pending' }]) assert.throws(() => normalize(b), /INVOICE_INVALID/)
})
test('running choices come from compatible existing price bases, not from cost category or invented rates', () => {
  const candidates = [fixed, running, { ...running, key: `base:${randomUUID()}:material` }, { ...running, key: `${targetKey}:unknown`, markupPercent: null }]
  const before = structuredClone(candidates)
  assert.deepEqual(invoiceRunningChoices({ itemId, category: 'material' }, candidates), [running])
  assert.deepEqual(invoiceRunningChoices({ itemId, category: 'other' }, candidates), [running])
  assert.deepEqual(invoiceRunningChoices({ itemId: randomUUID() }, candidates), [])
  assert.equal(invoiceRunningLabel(running), 'Löpande + 15 %')
  assert.deepEqual(candidates, before)
})
test('glue and floor on the same moment and category have different billing without duplicate fixed price', () => {
  const glue = { ...source, customerBilling: { version: 2, mode: 'fixed' } }, floor = { ...source, netOre: 1000000, customerBilling: binding }
  assert.equal(billingMatchesTarget(glue, fixed), true)
  assert.equal(billingMatchesTarget(glue, running), false)
  assert.equal(billingMatchesTarget(floor, fixed), false)
  assert.equal(billingMatchesTarget(floor, running), true)
  for (const mode of ['pending', 'none']) assert.equal(billingMatchesTarget({ ...source, customerBilling: { version: 2, mode } }, running), false)
  assert.equal(billingMatchesTarget(floor, { ...running, fingerprint: 'b'.repeat(64) }), false)
  assert.equal(billingMatchesTarget({ ...floor, targetKey: `base:${randomUUID()}` }, running), false)
  const a = { ...fixed, id: randomUUID(), version: 1, vatRate: 25, evidence: 'Kundbeställning', approvedBy: 'Fiktiv kund', approvedOn: '2026-11-30' }
  const f = emptyBillingFlow(); f.agreements.push(a)
  const ctx = { canManage: true, cancelled: false, candidates: [fixed, running], suppliers: [glue], legacyCount: 0 }
  assert.throws(() => applyBillingCommand(f, { operation: 'create_entry', id: randomUUID(), agreementId: a.id, costId: randomUUID(), date: '2026-11-30' }, ctx, '2026-11-30T12:00:00Z'), /BILLING_FIXED_COST/)
})
