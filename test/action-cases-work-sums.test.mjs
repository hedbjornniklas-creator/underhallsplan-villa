import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { workItemMargin, workItemSum, workProjectMargin, workProjectSum } from '../src/lib/action-cases/workSums.ts'
import { emptyCustomerOffer } from '../src/lib/action-cases/customerOffers.ts'
import { projectBudget } from '../src/lib/action-cases/projectBudget.ts'

const line = (patch={}) => ({quantity:2,unitCost:100,markupPercent:20,vatRate:25,verified:false,...patch})
const item = (lines=[line()],patch={}) => ({status:'pricing_needed',costLines:lines,...patch})

test('work amounts include each row VAT and markup, independently of Klar and agreed price',()=>{
  const i=item([line(),line({unitCost:100,quantity:1,markupPercent:0,vatRate:12})],{contractWork:{price:{amountOre:999999}}})
  const before=JSON.stringify(i)
  assert.deepEqual(workItemSum(i),{amountOre:41200,partial:false})
  assert.equal(JSON.stringify(i),before)
  assert.equal(workItemSum(item([line({markupPercent:-10})])).amountOre,22500)
})
test('missing rows retain only a clearly provisional known sum; zero is a real price',()=>{
  assert.deepEqual(workItemSum(item([line({unitCost:0})])),{amountOre:0,partial:false})
  assert.deepEqual(workItemSum(item([line(),line({quantity:null}),line({unitCost:null})])),{amountOre:30000,partial:true})
  for(const rows of [[],[line({unitCost:null})],[line({vatRate:undefined})]]) assert.deepEqual(workItemSum(item(rows)),{amountOre:null,partial:true})
})
test('lump sums override underlying rows and covered package rows are never double-counted',()=>{
  assert.equal(workItemSum(item([line(),line({coveredByQuoteId:'quote',unitCost:999999})])).amountOre,30000)
  assert.deepEqual(workItemSum(item([line()],{lumpSum:{customerPrice:500,vatRate:12,verified:false}})),{amountOre:56000,partial:false})
  assert.deepEqual(workItemSum(item([line()],{lumpSum:{customerPrice:null,vatRate:25}})),{amountOre:null,partial:true})
})
test('project total equals displayed rounded action amounts and excludes cancelled and declined actions',()=>{
  const rows=[item([line({quantity:1,unitCost:0.01,markupPercent:0})]),item([line({quantity:1,unitCost:0.01,markupPercent:0})])]
  assert.equal(workProjectSum(rows).amountOre,2)
  rows.push(item([line()],{status:'cancelled'}),item([line()],{status:'declined'}))
  assert.equal(workProjectSum(rows).amountOre,2)
  rows.push(item([line({unitCost:null})]))
  assert.deepEqual(workProjectSum(rows),{amountOre:2,partial:true,incompleteItems:1})
  assert.deepEqual(workProjectSum([item([])]),{amountOre:null,partial:true,incompleteItems:1})
  assert.deepEqual(workProjectSum([]),{amountOre:0,partial:false,incompleteItems:0})
})

test('work margin agrees with the budget estimate and uses net price, reserve and not the markup percent', () => {
  const work = item([line({ quantity: 1, unitCost: 1000, reservePercent: 5, markupPercent: 15, vatRate: 12 }),
    line({ quantity: null }), line({ coveredByQuoteId: 'quote', unitCost: 8000 })], { id: 'one', title: 'Moment' })
  const before = structuredClone(work)
  const margin = workItemMargin(work)
  assert.deepEqual(margin, { resultOre: 15750, margin: 15750 / 120750 * 100, partial: true })
  const budget = projectBudget([work], emptyCustomerOffer('Provprojekt'), false, [], 'project')
  assert.equal(budget.rows[0].resultOre, margin.resultOre)
  assert.equal(budget.rows[0].margin, margin.margin)
  assert.deepEqual(work, before)
})

test('work margin represents losses and zero prices without inventing a percent or an unknown cost', () => {
  assert.deepEqual(workItemMargin(item([line({ markupPercent: -25 })])), { resultOre: -5000, margin: -5000 / 15000 * 100, partial: false })
  assert.deepEqual(workItemMargin(item([line({ markupPercent: -100 })])), { resultOre: -20000, margin: null, partial: false })
  assert.deepEqual(workItemMargin(item([line({ unitCost: null })])), { resultOre: null, margin: null, partial: true })
  const lump = { customerPrice: 500, internalCost: 400, vatRate: 25 }
  assert.deepEqual(workItemMargin(item([line()], { lumpSum: lump })), { resultOre: 10000, margin: 20, partial: false })
  assert.deepEqual(workItemMargin(item([line()], { lumpSum: { ...lump, internalCost: null } })), { resultOre: null, margin: null, partial: true })
})

test('project margin sums comparable row margins and weights the percent by net customer price', () => {
  const first = item([line({ quantity: 1, unitCost: 100, markupPercent: 20 })])
  const second = item([line({ quantity: 1, unitCost: 800, markupPercent: 25 }), line({ quantity: null })])
  const missingCost = item([], { lumpSum: { customerPrice: 10000, internalCost: null, vatRate: 25 } })
  const missingPrice = item([], { lumpSum: { customerPrice: null, internalCost: 10000, vatRate: 25 } })
  const skipped = ['cancelled', 'declined'].map(status => item([line({ unitCost: 10000 })], { status }))
  const sum = workProjectMargin([first, second, missingCost, missingPrice, ...skipped])
  assert.deepEqual(sum, { resultOre: 22000, margin: 22000 / 112000 * 100, partial: true })
  assert.deepEqual(workProjectMargin([missingCost, missingPrice]), { resultOre: null, margin: null, partial: true })
  assert.deepEqual(workProjectMargin([first, ...skipped]), { resultOre: 2000, margin: 2000 / 12000 * 100, partial: false })
})
test('work list exposes a gross calculation column and matching total with responsive labels, without write paths',()=>{
  const ui=readFileSync(new URL('../src/components/tasks/ActionCaseWorkspace.tsx',import.meta.url),'utf8')
  const css=readFileSync(new URL('../src/components/tasks/uppdrag-theme.css',import.meta.url),'utf8')
  assert.match(ui,/Kalkyl inkl\. moms/)
  assert.match(ui,/aria-label="Projektarbetets totalsumma"/)
  assert.match(ui,/workItemSum\(item, basis\)/)
  assert.match(ui,/workProjectSum\(selectedCase.items, basis\)/)
  assert.match(ui,/workItemMargin\(item,/)
  assert.match(ui,/Marginal exkl\. moms/)
  assert.match(ui,/workProjectMargin\(selectedCase.items\)/)
  assert.match(ui,/Summa projekt/)
  assert.match(css,/\.gizmo-work-amount-label \{ display: block/)
  assert.match(css,/\.gizmo-work-total > \.gizmo-work-margin \{ grid-column: 5/)
})
