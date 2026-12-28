import type { ActionCaseItemView } from './contracts'
import type { CustomerOfferDraft } from './customerOffers'
import type { SupplierInvoice } from '../supplier-invoices/contracts'
// @ts-expect-error Shared Node strip-types tests require the extension.
import { billingCalculation, offerBillingSummary } from './projectPricingFlow.ts'
// @ts-expect-error Shared Node strip-types tests require the extension.
import { displayedCustomerAmount } from './customerPresentation.ts'
// @ts-expect-error Shared Node strip-types tests require the extension.
import { customerPricingParts } from './projectCustomerPricing.ts'
// @ts-expect-error Shared Node strip-types tests require the extension.
import { calculationMargin, workItemCost, workItemSum } from './workSums.ts'

function budgetEstimate(item: ActionCaseItemView, part: 'combined' | 'labour' | 'material' = 'combined') {
  const full = billingCalculation(item, part)
  if (full.available) return { ore: full.netOre, partial: false }
  if (item.lumpSum) return { ore: part === 'combined' ? full.netOre : null, partial: true }
  const known = item.costLines.filter(l => !l.coveredByQuoteId && l.quantity !== null && l.unitCost !== null && Number.isFinite(l.markupPercent) && Number.isFinite(l.vatRate))
  // Only this internal overview uses partial estimates; agreed customer terms are never filled in.
  return { ore: full.netOre ?? billingCalculation({ costLines: known }, part).netOre, partial: true }
}

export function projectBudget(items: ActionCaseItemView[], document: CustomerOfferDraft, locked: boolean, invoices: SupplierInvoice[], caseId: string) {
  const prices = offerBillingSummary(document)
  const canEstimate = !locked && !document.offerAlternatives
  const isFixedTotal = (price: typeof prices[number]) => price.id === 'total' && price.mode === 'fixed' && !price.sourceItemId
  // An empty manual total is not an agreed price. A mixed contract still needs
  // its separate fixed amount; guessing its scope could double count running work.
  const useCalculationForTotal = canEstimate && document.contractPricing?.mode === 'fixed' && prices.some(p => isFixedTotal(p) && p.amountOre === null)
  const commonPrices = prices.filter(p => !p.sourceItemId && !(useCalculationForTotal && isFixedTotal(p)))
  const hasTotal = commonPrices.some(isFixedTotal)
  const costs = new Map<string, number>()
  for (const invoice of invoices.filter(i => i.approvalStatus !== 'void')) for (const a of invoice.allocations.filter(a => a.caseId === caseId)) {
    const key = a.changeId || a.itemId || (a.otherTarget ? 'other' : 'common')
    costs.set(key, (costs.get(key) || 0) + a.amountOre * (invoice.documentKind === 'credit' ? -1 : 1))
  }
  const sumKnown = (values: (number | null)[]) => values.some(v => v !== null) ? values.reduce<number>((sum, v) => sum + (v ?? 0), 0) : null
  const rows = items.filter(i => !['cancelled', 'declined'].includes(i.status)).map(item => {
    const { amountOre: costOre, partial: costPartial } = workItemCost(item)
    const matched = prices.filter(p => p.sourceItemId === item.id)
    let priceOre: number | null = null, priceLabel = 'Kundpris saknas', aggregate = false, pricePartial = false, calculationEstimate = false
    const emptyFixedRow = canEstimate && !hasTotal && matched.length > 0 &&
      matched.every(p => p.amountOre === null && !p.shared && (p.mode === 'fixed' || p.mode === 'missing'))
    if (matched.length && !emptyFixedRow) {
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
      const terms = useCalculationForTotal || emptyFixedRow ? null : item.contractWork?.customerPricing?.terms
      if (terms) {
        const parts = customerPricingParts(terms)
        const amounts = parts.map(p => p.charge.status === 'awaiting' ? null : p.charge.mode === 'fixed' ? displayedCustomerAmount(p.charge.fixedOre, 'excl') : p.charge.mode === 'budget' ? displayedCustomerAmount(p.charge.budgetOre, 'excl') : (() => { const estimate = budgetEstimate(item, p.key as 'combined' | 'labour' | 'material'); pricePartial ||= estimate.partial; return estimate.ore })())
        priceOre = sumKnown(amounts); pricePartial ||= amounts.some(n => n === null)
        priceLabel = parts.some(p => p.charge.status === 'awaiting') ? 'Pris inväntas' : parts.some(p => p.charge.mode !== 'fixed') ? 'Planeringsbelopp · löpande/budget' : 'Kundpris från Kalkyl'
      } else {
        const estimate = workItemSum(item, 'excl')
        priceOre = estimate.amountOre; pricePartial = estimate.partial
        if (priceOre !== null) { calculationEstimate = true; priceLabel = 'Kalkylens kundpris, ej avtalat' }
      }
    }
    pricePartial ||= priceOre === null && !aggregate
    return { id: item.id, title: item.title, priceOre, priceLabel, pricePartial, calculationEstimate, aggregate, costOre, costPartial, actualOre: costs.get(item.id) || 0, ...calculationMargin(priceOre, costOre) }
  })
  const unassigned = [...costs].filter(([key]) => !rows.some(r => r.id === key)).map(([key, actualOre]) => ({ id: key, actualOre }))
  const commonAmounts = commonPrices.map(p => displayedCustomerAmount(p.amountOre, 'excl'))
  const commonPriceOre = commonPrices.length ? sumKnown(commonAmounts) : 0
  const revenueParts = rows.filter(r => !r.aggregate).map(r => r.priceOre)
  const priceOre = document.offerAlternatives ? null : sumKnown([...commonAmounts, ...revenueParts])
  const costOre = sumKnown(rows.map(r => r.costOre))
  // Only costs covered by the fixed scope belong in its target margin. A mixed
  // work item with no cost split cannot safely be attributed to the fixed price.
  const fixedPrices = prices.filter(p => p.mode === 'fixed')
  const fixedIds = new Set(fixedPrices.map(p => p.sourceItemId))
  const fixedRows = rows.filter(r => r.aggregate || fixedIds.has(r.id))
  const fixedCostOre = document.offerAlternatives || !fixedRows.length ||
    fixedPrices.some(p => p.amountOre === null || (!isFixedTotal(p) && !rows.some(r => r.id === p.sourceItemId))) ||
    prices.some(p => p.mode !== 'fixed' && p.sourceItemId && fixedIds.has(p.sourceItemId)) ||
    fixedRows.some(r => r.costPartial || r.costOre === null)
    ? null : sumKnown(fixedRows.map(r => r.costOre))
  // Supplier actuals are already part of the estimate, not an extra cost to add to it.
  const result = calculationMargin(priceOre, costOre)
  const pricePartial = commonAmounts.some(n => n === null) || rows.some(r => r.pricePartial), costPartial = !rows.length || rows.some(r => r.costPartial)
  const usesCalculationEstimate = priceOre !== null && rows.some(r => r.calculationEstimate)
  const partial = usesCalculationEstimate || pricePartial || costPartial || unassigned.some(r => r.actualOre !== 0)
  return { rows, commonPriceOre, commonPrices, commonPricePartial: commonAmounts.some(n => n === null), unassigned, priceOre, costOre, fixedCostOre, pricePartial, costPartial, partial, usesCalculationEstimate,
    missingPrices: rows.filter(r => r.pricePartial).length, missingCosts: rows.filter(r => r.costPartial).length,
    actualOre: [...costs.values()].reduce((s, n) => s + n, 0), ...result }
}
