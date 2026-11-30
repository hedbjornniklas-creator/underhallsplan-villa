import test from 'node:test'
import assert from 'node:assert/strict'
import { projectBudget } from '../src/lib/action-cases/projectBudget.ts'
import { emptyCustomerOffer } from '../src/lib/action-cases/customerOffers.ts'
import { contractPricingForEditing } from '../src/lib/action-cases/contractPricing.ts'
import { readFileSync } from 'node:fs'

const item = (id = 'one') => ({ id, title: 'Montering', status: 'pricing_needed', costLines: [{ category: 'own_labor', quantity: 10, unitCost: 100, reservePercent: 5, markupPercent: 10, vatRate: 25, verified: true }] })
const draft = () => emptyCustomerOffer('Fiktivt projekt')
const invoice = (amountOre, documentKind = 'invoice', key = 'one') => ({ documentKind, approvalStatus: 'registered', allocations: [{ caseId: 'project', itemId: key, amountOre }] })
const fixed = (grossOre = 250000) => ({ ...draft(), contractPricing: { ...contractPricingForEditing(draft()), basis: 'rows', mode: 'fixed', rows: [{ id: 'r1', sourceItemId: 'one', title: 'Montering', kind: 'fixed', amountOre: grossOre, labourOre: null, materialOre: null }] } })

test('budget reuses estimate, reserves cost before profit and does not add invoice actuals twice', () => {
  const inputs = [item()], invoices = [invoice(30000)], before = structuredClone({ inputs, invoices })
  const b = projectBudget(inputs, draft(), false, invoices, 'project')
  assert.equal(b.costOre, 105000); assert.equal(b.priceOre, 115500); assert.equal(b.resultOre, 10500)
  assert.equal(b.actualOre, 30000); assert.equal(b.rows[0].resultOre, 10500)
  assert.deepEqual({ inputs, invoices }, before)
})
test('locked customer price is authoritative and missing amounts remain unknown, including explicit zero', () => {
  const b = projectBudget([item()], fixed(), true, [], 'project')
  assert.equal(b.priceOre, 200000); assert.equal(b.resultOre, 95000)
  assert.equal(projectBudget([item()], fixed(0), true, [], 'project').priceOre, 0)
  const missing = item(); missing.costLines[0].unitCost = null
  assert.equal(projectBudget([missing], fixed(), true, [], 'project').resultOre, null)
  assert.equal(projectBudget([item()], draft(), true, [], 'project').priceOre, null)
})
test('invoice actuals respect credits, project shares, voids and unassigned/ÄTA costs', () => {
  const invoices = [invoice(70000), invoice(10000, 'credit'), { ...invoice(99999), approvalStatus: 'void' }, { ...invoice(123), allocations: [{ caseId: 'other', itemId: 'one', amountOre: 123 }] }]
  assert.equal(projectBudget([item()], fixed(), true, invoices, 'project').actualOre, 60000)
  const b = projectBudget([item()], fixed(), true, [...invoices, invoice(5000, 'invoice', null)], 'project')
  assert.equal(b.actualOre, 65000); assert.equal(b.resultOre, null)
  assert.deepEqual(b.unassigned, [{ id: 'common', actualOre: 5000 }])
})
test('a fixed project total is counted once and not invented as a price per moment', () => {
  const d = { ...draft(), baseAmountOre: 500000, pricingMode: 'total' }
  const b = projectBudget([item(), item('two')], d, true, [], 'project')
  assert.equal(b.rows[0].priceOre, null); assert.equal(b.rows[0].aggregate, true)
  assert.equal(b.priceOre, 400000); assert.equal(b.costOre, 210000); assert.equal(b.resultOre, 190000)
  assert.equal(projectBudget([item()], { ...fixed(), offerAlternatives: {} }, true, [], 'project').resultOre, null)
})
test('budget is internal and read-only; locked calculation opens without editable fields or autosave', () => {
  const view = readFileSync('src/components/tasks/ProjectBudget.tsx', 'utf8')
  assert.doesNotMatch(view, /method:\s*['"]POST|autosave\.change|setWidgetState/)
  const sheet = readFileSync('src/components/tasks/ActionCaseItemSheet.tsx', 'utf8')
  assert.match(sheet, /readOnly=\{locked\}/)
  assert.match(sheet, /auto=\{locked \? undefined : lineAuto\(line\)\}/)
  assert.match(sheet, /fieldset disabled=\{busy \|\| readOnly\}/)
  assert.match(sheet, /if \(busy \|\| locked \|\| inFlight.current\) return false/)
  const editor = readFileSync('src/components/tasks/CustomerOfferEditor.tsx', 'utf8')
  assert.match(editor, /\['budget', 'Budget'/)
  assert.match(editor, /document=\{paymentSource\} locked=\{locked\}/)
})
