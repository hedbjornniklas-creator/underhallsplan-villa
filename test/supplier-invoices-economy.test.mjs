import test from 'node:test'
import assert from 'node:assert/strict'
import { projectInvoiceCustomerPrices, invoiceContribution } from '../src/lib/supplier-invoices/economy.ts'
import { choiceOfferForEditing } from '../src/lib/action-cases/choiceOffer.ts'
import { emptyProjectCustomerPricing } from '../src/lib/action-cases/projectCustomerPricing.ts'
const option = '00000000-0000-4000-8000-000000000001', item = '00000000-0000-4000-8000-000000000002'
const target = { id: option, kind: 'change', planningKind: 'option' }, work = { id: item, kind: 'item' }
test('quoted customer price is compared net of VAT without approving a choice or charging its supplier invoice', () => {
  const offer = choiceOfferForEditing({ budgetOre: 2500000 })
  const source = { choices: [{ id: option, offer }] }, before = structuredClone(source)
  const price = projectInvoiceCustomerPrices([target], source)[option]
  assert.equal(price.netOre, 2000000)
  assert.match(price.label, /Offererat/)
  assert.deepEqual(invoiceContribution(price.netOre, 1900000, true), { contributionOre: 100000, marginPercent: 5 })
  assert.deepEqual(source, before)
  assert.equal(projectInvoiceCustomerPrices([target], { choices: [{ id: option, budgetOre: 2500000 }] })[option].netOre, 2000000, 'legacy saved customer prices use the existing choice-price projection')
})
test('running, mixed, budget, incomplete and zero prices do not invent final revenue or margin', () => {
  const offer = choiceOfferForEditing({ budgetOre: 2500000 })
  for (const mode of ['running', 'mixed']) {
    const price = projectInvoiceCustomerPrices([target], { choices: [{ id: option, offer: { ...offer, pricing: { ...offer.pricing, mode } } }] })[option]
    assert.equal(price.netOre, null)
    assert.equal(invoiceContribution(price.netOre, 10000, true).contributionOre, null)
  }
  assert.equal(invoiceContribution(10000, 0, false).marginPercent, null, 'no invoice is not evidence of zero final cost')
  assert.deepEqual(invoiceContribution(0, 10000, true), { contributionOre: -10000, marginPercent: null })
  assert.deepEqual(invoiceContribution(10000, 15000, true), { contributionOre: -5000, marginPercent: -50 })
  const free = projectInvoiceCustomerPrices([target], { choices: [{ id: option, offer: { ...offer, priceNeutral: true } }] })[option]
  assert.equal(free.netOre, 0)
})
test('locked work-item prices never fall back to new live prices or spread a contract total over moments', () => {
  const terms = emptyProjectCustomerPricing(); terms.combined.fixedOre = 125000
  const source = { prices: [{ id: item, terms }] }
  assert.equal(projectInvoiceCustomerPrices([work], source)[item].netOre, 100000)
  assert.equal(projectInvoiceCustomerPrices([work], { ...source, frozen: { snapshot: {} } })[item].netOre, null)
  const offer = choiceOfferForEditing({ budgetOre: 9000000 })
  const pricing = { ...offer.pricing, basis: 'rows', rows: [{ id: option, sourceItemId: item, title: 'Fast moment', kind: 'fixed', amountOre: 250000, labourOre: null, materialOre: null }] }
  assert.equal(projectInvoiceCustomerPrices([work], { ...source, frozen: { snapshot: { contractPricing: pricing } } })[item].netOre, 200000)
  terms.combined.status = 'awaiting'; terms.version = 2
  assert.equal(projectInvoiceCustomerPrices([work], source)[item].label, 'Pris inväntas')
})
