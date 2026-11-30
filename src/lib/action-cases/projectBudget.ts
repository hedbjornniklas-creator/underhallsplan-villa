import type { ActionCaseItemView } from './contracts'
import type { CustomerOfferDraft } from './customerOffers'
import type { SupplierInvoice } from '../supplier-invoices/contracts'
// @ts-expect-error Shared Node strip-types tests require the extension.
import { calculateActionCaseCostTotals } from './domain.ts'
// @ts-expect-error Shared Node strip-types tests require the extension.
import { billingCalculation, offerBillingSummary } from './projectPricingFlow.ts'
// @ts-expect-error Shared Node strip-types tests require the extension.
import { displayedCustomerAmount } from './customerPresentation.ts'
// @ts-expect-error Shared Node strip-types tests require the extension.
import { customerPricingParts } from './projectCustomerPricing.ts'

export function projectBudget(items: ActionCaseItemView[], document: CustomerOfferDraft, locked: boolean, invoices: SupplierInvoice[], caseId: string) {
  const prices = offerBillingSummary(document), commonPrices = prices.filter(p => !p.sourceItemId), hasTotal = commonPrices.some(p => p.id === 'total' && p.mode === 'fixed')
  const costs = new Map<string, number>()
  for (const invoice of invoices.filter(i => i.approvalStatus !== 'void')) for (const a of invoice.allocations.filter(a => a.caseId === caseId)) {
    const key = a.changeId || a.itemId || 'common'
    costs.set(key, (costs.get(key) || 0) + a.amountOre * (invoice.documentKind === 'credit' ? -1 : 1))
  }
  const sumKnown = (values: (number | null)[]) => values.length && values.every(v => v !== null) ? values.reduce<number>((sum, v) => sum + v!, 0) : null
  const rows = items.filter(i => !['cancelled', 'declined'].includes(i.status)).map(item => {
    const budgetedCost = item.lumpSum ? item.lumpSum.internalCost : calculateActionCaseCostTotals(item.costLines.map(line => ({ ...line, markupPercent: 0 }))).customerPrice
    const costOre = budgetedCost === null ? null : Math.round(budgetedCost * 100)
    const matched = prices.filter(p => p.sourceItemId === item.id)
    let priceOre: number | null = null, priceLabel = 'Kundpris saknas', aggregate = false
    if (matched.length) {
      const amounts = matched.map(p => {
        if (p.mode === 'awaiting') return null
        if (p.amountOre !== null) return displayedCustomerAmount(p.amountOre, 'excl')
        if (p.mode !== 'running') return null
        const part = p.id.endsWith(':labour') ? 'labour' : p.id.endsWith(':material') ? 'material' : 'combined'
        const estimate = billingCalculation(item, part)
        return estimate.available ? estimate.netOre : null
      })
      priceOre = sumKnown(amounts)
      priceLabel = matched.some(p => p.mode === 'awaiting') ? 'Pris inväntas' : matched.some(p => p.mode === 'running') ? 'Löpande · kalkylestimat' : matched.some(p => p.mode === 'budget') ? 'Planeringsbudget, inte fast pris' : locked ? 'Fast avtalspris' : 'Fast kundpris i utkast'
    } else if (hasTotal) {
      aggregate = true; priceLabel = 'Ingår i projektets fasta klumpsumma'
    } else if (!locked) {
      const terms = item.contractWork?.customerPricing?.terms
      if (terms) {
        const parts = customerPricingParts(terms)
        priceOre = sumKnown(parts.map(p => p.charge.status === 'awaiting' ? null : p.charge.mode === 'fixed' ? displayedCustomerAmount(p.charge.fixedOre, 'excl') : p.charge.mode === 'budget' ? displayedCustomerAmount(p.charge.budgetOre, 'excl') : (() => { const estimate = billingCalculation(item, p.key as 'combined' | 'labour' | 'material'); return estimate.available ? estimate.netOre : null })()))
        priceLabel = parts.some(p => p.charge.status === 'awaiting') ? 'Pris inväntas' : parts.some(p => p.charge.mode !== 'fixed') ? 'Planeringsbelopp · löpande/budget' : 'Kundpris från Projektarbete'
      } else {
        const estimate = billingCalculation(item)
        priceOre = estimate.available ? estimate.netOre : null; priceLabel = 'Kalkylens kundpris, ej avtalat'
      }
    }
    const resultOre = priceOre === null || costOre === null ? null : priceOre - costOre
    return { id: item.id, title: item.title, priceOre, priceLabel, aggregate, costOre, actualOre: costs.get(item.id) || 0, resultOre, margin: resultOre !== null && priceOre! > 0 ? resultOre / priceOre! * 100 : null }
  })
  const unassigned = [...costs].filter(([key]) => !rows.some(r => r.id === key)).map(([key, actualOre]) => ({ id: key, actualOre }))
  const commonPriceOre = commonPrices.length ? sumKnown(commonPrices.map(p => displayedCustomerAmount(p.amountOre, 'excl'))) : 0
  const revenueParts = rows.filter(r => !r.aggregate).map(r => r.priceOre)
  const priceOre = document.offerAlternatives || !rows.length || commonPriceOre === null || revenueParts.some(v => v === null) ? null : commonPriceOre + revenueParts.reduce<number>((s, n) => s + n!, 0)
  const costOre = sumKnown(rows.map(r => r.costOre))
  // Supplier actuals are already part of the estimate, not an extra cost to add to it.
  const resultOre = priceOre === null || costOre === null || unassigned.some(r => r.actualOre !== 0) ? null : priceOre - costOre
  return { rows, commonPriceOre, commonPrices, unassigned, priceOre, costOre, actualOre: [...costs.values()].reduce((s, n) => s + n, 0), resultOre,
    margin: resultOre !== null && priceOre! > 0 ? resultOre / priceOre! * 100 : null }
}
