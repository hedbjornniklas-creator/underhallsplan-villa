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
const manualTotal = totalOre => ({ ...draft(), contractPricing: { ...contractPricingForEditing(draft()), basis: 'total', mode: 'fixed', totalOre } })

test('only matched fixed costs contribute to the fixed-price goal, not unpriced options', () => {
  const extra = item('unpriced')
  const inputs = [item(),extra]
  const b = projectBudget(inputs, fixed(), true, [], 'project')
  assert.equal(b.fixedCostOre,105000)
  assert.equal(b.costOre,210000)
  assert.equal(b.rows[1].resultOre,null)
  assert.equal(projectBudget(inputs,manualTotal(300000),true,[],'project').fixedCostOre,210000)
  assert.equal(projectBudget([extra],fixed(),true,[],'project').fixedCostOre,null)
  const unpriced = item()
  unpriced.costLines[0].unitCost = null
  assert.equal(projectBudget([unpriced],fixed(),true,[],'project').fixedCostOre,null)
  const mixed = fixed()
  mixed.contractPricing.mode='mixed'
  mixed.contractPricing.rows.push({...mixed.contractPricing.rows[0],id:'other',kind:'running',amountOre:null})
  assert.equal(projectBudget([item()],mixed,true,[],'project').fixedCostOre,null)
})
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
  assert.equal(b.actualOre, 65000); assert.equal(b.resultOre, 95000); assert.equal(b.partial, true)
  assert.deepEqual(b.unassigned, [{ id: 'common', actualOre: 5000 }])
})

test('signed purchases and returns on one invoice hit the right items and never change budgeted prices', () => {
  const items = [item('one'), item('two')]
  const expected = projectBudget(items, fixed(), true, [], 'project')
  for (const [kind, debit, refund] of [['invoice', 800000, -300000], ['credit', 300000, -800000]]) {
    const sign = kind === 'credit' ? -1 : 1
    const bill = invoice(debit * sign, kind, 'one')
    bill.allocations.push({ caseId: 'project', itemId: 'two', amountOre: refund * sign })
    const budget = projectBudget(items, fixed(), true, [bill], 'project')
    assert.deepEqual(budget.rows.map(r => r.actualOre), [debit, refund])
    assert.equal(budget.actualOre, debit + refund)
    assert.equal(budget.priceOre, expected.priceOre)
    assert.equal(budget.resultOre, expected.resultOre)
  }
})

test('known lines and moments remain in sums when other prices or quantities are missing', () => {
  const incomplete = item('two'); incomplete.costLines.push({ ...incomplete.costLines[0], unitCost: null })
  const missing = item('three'); missing.costLines[0].quantity = null
  const b = projectBudget([item(), incomplete, missing], draft(), false, [], 'project')
  assert.equal(b.costOre, 210000); assert.equal(b.priceOre, 231000); assert.equal(b.resultOre, 21000)
  assert.equal(b.partial, true); assert.equal(b.missingCosts, 2); assert.equal(b.missingPrices, 2)
  assert.equal(b.rows[1].costOre, 105000); assert.equal(b.rows[1].priceOre, 115500)
  assert.equal(b.rows[2].costOre, null); assert.equal(b.rows[2].priceOre, null)
})

test('a blank manual draft total uses known calculation rows and labels the result as an estimate', () => {
  const document = manualTotal(null)
  const incomplete = item('two')
  incomplete.costLines.push({ ...incomplete.costLines[0], unitCost: null }, { ...incomplete.costLines[0], vatRate: 6, coveredByQuoteId: 'already-covered' })
  const items = [item(), incomplete, { ...item('ignored'), status: 'cancelled' }]
  const before = structuredClone({ document, items })
  const b = projectBudget(items, document, false, [], 'project')
  assert.equal(b.priceOre, 231000); assert.equal(b.costOre, 210000); assert.equal(b.resultOre, 21000)
  assert.equal(b.margin, 21000 / 231000 * 100)
  assert.equal(b.usesCalculationEstimate, true); assert.equal(b.partial, true)
  assert.equal(b.commonPrices.length, 0)
  assert.equal(b.rows[0].aggregate, false); assert.equal(b.rows[0].priceLabel, 'Kalkylens kundpris, ej avtalat')
  assert.equal(b.rows[1].priceOre, 115500); assert.equal(b.rows[1].pricePartial, true)
  assert.deepEqual({ document, items }, before)
})

test('a calculation forecast is preliminary even when complete; missing and real zero stay distinct', () => {
  const complete = projectBudget([item()], manualTotal(null), false, [], 'project')
  assert.equal(complete.usesCalculationEstimate, true)
  assert.equal(complete.pricePartial, false); assert.equal(complete.costPartial, false); assert.equal(complete.partial, true)
  const missing = item(); missing.costLines[0].quantity = null
  const empty = projectBudget([missing], manualTotal(null), false, [], 'project')
  assert.equal(empty.priceOre, null); assert.equal(empty.resultOre, null); assert.equal(empty.margin, null)
  const zero = item(); zero.costLines[0].markupPercent = -100
  const zeroEstimate = projectBudget([zero], manualTotal(null), false, [], 'project')
  assert.equal(zeroEstimate.priceOre, 0); assert.equal(zeroEstimate.resultOre, -105000); assert.equal(zeroEstimate.margin, null)
})

test('a real manual total, including zero, takes precedence over calculation estimates', () => {
  for (const gross of [0, 250000]) {
    const b = projectBudget([item()], manualTotal(gross), false, [], 'project')
    assert.equal(b.priceOre, gross / 1.25)
    assert.equal(b.rows[0].aggregate, true); assert.equal(b.usesCalculationEstimate, false)
  }
  const locked = projectBudget([item()], manualTotal(null), true, [], 'project')
  assert.equal(locked.priceOre, null); assert.equal(locked.resultOre, null); assert.equal(locked.usesCalculationEstimate, false)
})

test('an empty fixed draft row can use its own calculation while a priced row keeps its contract amount', () => {
  const document = fixed()
  document.contractPricing.rows.push({ ...document.contractPricing.rows[0], id: 'r2', sourceItemId: 'two', amountOre: null })
  const b = projectBudget([item(), item('two')], document, false, [], 'project')
  assert.equal(b.rows[0].priceOre, 200000); assert.equal(b.rows[0].calculationEstimate, false)
  assert.equal(b.rows[1].priceOre, 115500); assert.equal(b.rows[1].calculationEstimate, true)
  assert.equal(b.priceOre, 315500); assert.equal(b.resultOre, 105500)
})

test('blank mixed totals and alternative offers are not replaced with an invented contract total', () => {
  const mixed = manualTotal(null)
  mixed.contractPricing.mode = 'mixed'
  mixed.contractPricing.rows = [{ ...fixed().contractPricing.rows[0], kind: 'running', amountOre: null }]
  const b = projectBudget([item(), item('two')], mixed, false, [], 'project')
  assert.equal(b.rows[1].priceOre, null); assert.equal(b.priceOre, 115500)
  assert.equal(b.commonPrices[0].amountOre, null); assert.equal(b.usesCalculationEstimate, false)
  const alt = projectBudget([item()], { ...manualTotal(null), offerAlternatives: {} }, false, [], 'project')
  assert.equal(alt.priceOre, null); assert.equal(alt.resultOre, null); assert.equal(alt.usesCalculationEstimate, false)
})

test('known frozen prices still sum while an unpriced part remains unknown, without live fallback', () => {
  const d = fixed(); d.contractPricing.rows.push({ ...d.contractPricing.rows[0], id: 'r2', sourceItemId: 'two', amountOre: null })
  const b = projectBudget([item(), item('two')], d, true, [], 'project')
  assert.equal(b.priceOre, 200000); assert.equal(b.pricePartial, true)
  assert.equal(b.rows[1].priceOre, null); assert.equal(b.costOre, 210000)
  assert.equal(b.resultOre, -10000); assert.equal(b.partial, true)
})

test('a project-level fixed amount is counted once even with incomplete internal estimates', () => {
  const d = { ...draft(), baseAmountOre: 500000, pricingMode: 'total' }
  const missing = item('two'); missing.costLines[0].unitCost = null
  const b = projectBudget([item(), missing], d, true, [], 'project')
  assert.equal(b.priceOre, 400000); assert.equal(b.costOre, 105000); assert.equal(b.resultOre, 295000)
  assert.equal(b.pricePartial, false); assert.equal(b.costPartial, true); assert.equal(b.partial, true)
})

test('no known cost is not zero cost, but a real zero remains valid', () => {
  const missing = item(); missing.costLines[0].unitCost = null
  const b = projectBudget([missing], fixed(), true, [], 'project')
  assert.equal(b.priceOre, 200000); assert.equal(b.costOre, null); assert.equal(b.resultOre, null)
  const zero = item(); zero.costLines[0].unitCost = 0
  assert.equal(projectBudget([zero], fixed(0), true, [], 'project').resultOre, 0)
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
  assert.match(editor, /\['budget', 'Översikt'\], \['plan', 'Betalningsplan'\], \['supplier', 'Inköp'\], \['time', 'Tid'\]/)
  assert.match(editor, /document=\{paymentSource\} locked=\{locked\}/)
})
