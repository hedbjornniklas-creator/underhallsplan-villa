import type { ActionCaseItemView } from './contracts'
import type { CustomerOfferDraft } from './customerOffers'
import type { SupplierInvoice } from '../supplier-invoices/contracts'
// @ts-expect-error Shared Node strip-types tests require the extension.
import { actionCaseCostCoverage } from './domain.ts'
// @ts-expect-error Shared Node strip-types tests require the extension.
import { billingCalculation, offerBillingSummary } from './projectPricingFlow.ts'
// @ts-expect-error Shared Node strip-types tests require the extension.
import { displayedCustomerAmount } from './customerPresentation.ts'
// @ts-expect-error Shared Node strip-types tests require the extension.
import { customerPricingParts } from './projectCustomerPricing.ts'

function budgetEstimate(item: ActionCaseItemView, part: 'combined' | 'labour' | 'material' = 'combined') {
  const full = billingCalculation(item, part)
  if (full.available) return { ore: full.netOre, partial: false }
  if (item.lumpSum) return { ore: part === 'combined' ? full.netOre : null, partial: true }
  const known = item.costLines.filter(l => !l.coveredByQuoteId && l.quantity !== null && l.unitCost !== null && Number.isFinite(l.markupPercent) && Number.isFinite(l.vatRate))
  // Only this internal overview uses partial estimates; agreed customer terms are never filled in.
  return { ore: full.netOre ?? billingCalculation({ costLines: known }, part).netOre, partial: true }
}

export function projectBudget(items: ActionCaseItemView[], document: CustomerOfferDraft, locked: boolean, invoices: SupplierInvoice[], caseId: string) {
  const prices = offerBillingSummary(document), commonPrices = prices.filter(p => !p.sourceItemId), hasTotal = commonPrices.some(p => p.id === 'total' && p.mode === 'fixed')
  const costs = new Map<string, number>()
  for (const invoice of invoices.filter(i => i.approvalStatus !== 'void')) for (const a of invoice.allocations.filter(a => a.caseId === caseId)) {
    const key = a.changeId || a.itemId || 'common'
    costs.set(key, (costs.get(key) || 0) + a.amountOre * (invoice.documentKind === 'credit' ? -1 : 1))
  }
  const sumKnown = (values: (number | null)[]) => values.some(v => v !== null) ? values.reduce<number>((sum, v) => sum + (v ?? 0), 0) : null
  const rows = items.filter(i => !['cancelled', 'declined'].includes(i.status)).map(item => {
    const coverage = actionCaseCostCoverage(item.costLines.map(line => ({ ...line, markupPercent: 0 })))
    const budgetedCost = item.lumpSum ? item.lumpSum.internalCost : coverage.knownTotals.customerPrice
    const costOre = budgetedCost === null ? null : Math.round(budgetedCost * 100)
    const costPartial = item.lumpSum ? costOre === null : costOre === null || coverage.missingQuantity > 0 || coverage.missingPrice > 0
    const matched = prices.filter(p => p.sourceItemId === item.id)
    let priceOre: number | null = null, priceLabel = 'Kundpris saknas', aggregate = false, pricePartial = false
    if (matched.length) {
      const amounts = matched.map(p => {
        if (p.mode === 'awaiting') return null
        if (p.amountOre !== null) return displayedCustomerAmount(p.amountOre, 'excl')
        if (p.mode !== 'running') return null
        const part = p.id.endsWith(':labour') ? 'labour' : p.id.endsWith(':material') ? 'material' : 'combined'
        const estimate = budgetEstimate(item, part)
        pricePartial ||= estimate.partial
        return estimate.ore
      })
      priceOre = sumKnown(amounts)
      pricePartial ||= amounts.some(n => n === null)
      priceLabel = matched.some(p => p.mode === 'awaiting') ? 'Pris inväntas' : matched.some(p => p.mode === 'running') ? 'Löpande · kalkylestimat' : matched.some(p => p.mode === 'budget') ? 'Planeringsbudget, inte fast pris' : locked ? 'Fast avtalspris' : 'Fast kundpris i utkast'
    } else if (hasTotal) {
      aggregate = true; priceLabel = 'Ingår i projektets fasta klumpsumma'
    } else if (!locked) {
      const terms = item.contractWork?.customerPricing?.terms
      if (terms) {
        const parts = customerPricingParts(terms)
        const amounts = parts.map(p => p.charge.status === 'awaiting' ? null : p.charge.mode === 'fixed' ? displayedCustomerAmount(p.charge.fixedOre, 'excl') : p.charge.mode === 'budget' ? displayedCustomerAmount(p.charge.budgetOre, 'excl') : (() => { const estimate = budgetEstimate(item, p.key as 'combined' | 'labour' | 'material'); pricePartial ||= estimate.partial; return estimate.ore })())
        priceOre = sumKnown(amounts); pricePartial ||= amounts.some(n => n === null)
        priceLabel = parts.some(p => p.charge.status === 'awaiting') ? 'Pris inväntas' : parts.some(p => p.charge.mode !== 'fixed') ? 'Planeringsbelopp · löpande/budget' : 'Kundpris från Projektarbete'
      } else {
        const estimate = budgetEstimate(item)
        priceOre = estimate.ore; pricePartial = estimate.partial; priceLabel = 'Kalkylens kundpris, ej avtalat'
      }
    }
    const resultOre = priceOre === null || costOre === null ? null : priceOre - costOre
    pricePartial ||= priceOre === null && !aggregate
    return { id: item.id, title: item.title, priceOre, priceLabel, pricePartial, aggregate, costOre, costPartial, actualOre: costs.get(item.id) || 0, resultOre, margin: resultOre !== null && priceOre! > 0 ? resultOre / priceOre! * 100 : null }
  })
  const unassigned = [...costs].filter(([key]) => !rows.some(r => r.id === key)).map(([key, actualOre]) => ({ id: key, actualOre }))
  const commonAmounts = commonPrices.map(p => displayedCustomerAmount(p.amountOre, 'excl'))
  const commonPriceOre = commonPrices.length ? sumKnown(commonAmounts) : 0
  const revenueParts = rows.filter(r => !r.aggregate).map(r => r.priceOre)
  const priceOre = document.offerAlternatives ? null : sumKnown([...commonAmounts, ...revenueParts])
  const costOre = sumKnown(rows.map(r => r.costOre))
  // Supplier actuals are already part of the estimate, not an extra cost to add to it.
  const resultOre = priceOre === null || costOre === null ? null : priceOre - costOre
  const pricePartial = commonAmounts.some(n => n === null) || rows.some(r => r.pricePartial), costPartial = !rows.length || rows.some(r => r.costPartial)
  const partial = pricePartial || costPartial || unassigned.some(r => r.actualOre !== 0)
  return { rows, commonPriceOre, commonPrices, commonPricePartial: commonAmounts.some(n => n === null), unassigned, priceOre, costOre, pricePartial, costPartial, partial,
    missingPrices: rows.filter(r => r.pricePartial).length, missingCosts: rows.filter(r => r.costPartial).length,
    actualOre: [...costs.values()].reduce((s, n) => s + n, 0), resultOre,
    margin: resultOre !== null && priceOre! > 0 ? resultOre / priceOre! * 100 : null }
}
