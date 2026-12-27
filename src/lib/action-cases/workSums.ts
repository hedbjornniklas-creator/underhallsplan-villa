import type { ActionCaseItemView } from './contracts'
// @ts-expect-error Node strip-types tests require the explicit extension.
import { actionCaseCostCoverage, costLineCustomerAmount } from './domain.ts'

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const nonnegative = (value: unknown): value is number => finite(value) && value >= 0
const ore = (value: number) => Number.isSafeInteger(Math.round(value * 100)) ? Math.round(value * 100) : null
const includedInProject = (item: Pick<ActionCaseItemView, 'status'>) => !['cancelled', 'declined'].includes(item.status)

// Display only: neither readiness nor an agreed contract price is derived here.
export function workItemSum(item: Pick<ActionCaseItemView, 'costLines' | 'lumpSum'>, basis: 'incl' | 'excl' = 'incl') {
  if (item.lumpSum) {
    const p = item.lumpSum
    const amountOre = nonnegative(p.customerPrice) && nonnegative(p.vatRate) ? ore(p.customerPrice * (basis === 'incl' ? 1 + p.vatRate / 100 : 1)) : null
    return { amountOre, partial: amountOre === null }
  }
  const lines = item.costLines.filter(line => !line.coveredByQuoteId)
  const known = lines.filter(line => nonnegative(line.quantity) && nonnegative(line.unitCost) && finite(line.markupPercent) && line.markupPercent >= -100 && nonnegative(line.reservePercent ?? 0) && nonnegative(line.vatRate))
  const amountOre = known.length ? ore(known.reduce((sum, line) => sum + costLineCustomerAmount(line)! * (basis === 'incl' ? 1 + line.vatRate / 100 : 1), 0)) : null
  return { amountOre, partial: !lines.length || known.length !== lines.length || amountOre === null }
}

export function workItemCost(item: Pick<ActionCaseItemView, 'costLines' | 'lumpSum'>) {
  if (item.lumpSum) {
    const amountOre = item.lumpSum.internalCost === null ? null : ore(item.lumpSum.internalCost)
    return { amountOre, partial: amountOre === null }
  }
  // Keep the reserve in the cost base, never the fee or any fixed markup.
  const coverage = actionCaseCostCoverage(item.costLines.map(line => ({
    ...line, markupPercent: 0, fixedMarkupOre: null,
    legacyChoiceOre: line.legacyChoiceOre && { cost: line.legacyChoiceOre.cost, price: line.legacyChoiceOre.cost },
  })))
  const reservedCost = coverage.knownTotals.customerPrice
  const amountOre = reservedCost === null ? null : ore(reservedCost)
  return { amountOre, partial: amountOre === null || coverage.missingQuantity > 0 || coverage.missingPrice > 0 }
}

export function calculationMargin(netPriceOre: number | null, netCostOre: number | null) {
  if (netPriceOre === null || netCostOre === null) return { resultOre: null, margin: null }
  const resultOre = netPriceOre - netCostOre
  return { resultOre, margin: netPriceOre > 0 ? resultOre / netPriceOre * 100 : null }
}

export function workItemMargin(item: Pick<ActionCaseItemView, 'costLines' | 'lumpSum'>, netPrice = workItemSum(item, 'excl')) {
  const cost = workItemCost(item)
  return { ...calculationMargin(netPrice.amountOre, cost.amountOre), partial: netPrice.partial || cost.partial }
}

export function workProjectMargin(items: Pick<ActionCaseItemView, 'costLines' | 'lumpSum' | 'status'>[]) {
  let netPriceOre = 0, netCostOre = 0, partial = false, known = false
  for (const item of items.filter(includedInProject)) {
    const price = workItemSum(item, 'excl'), cost = workItemCost(item)
    partial ||= price.partial || cost.partial
    // Both sides must be known to include this row in the displayed margin.
    if (price.amountOre === null || cost.amountOre === null) continue
    known = true
    netPriceOre += price.amountOre
    netCostOre += cost.amountOre
  }
  const comparable = known && Number.isSafeInteger(netPriceOre) && Number.isSafeInteger(netCostOre)
  return { ...calculationMargin(comparable ? netPriceOre : null, comparable ? netCostOre : null), partial: partial || !comparable }
}

export function workProjectSum(items: Pick<ActionCaseItemView, 'costLines' | 'lumpSum' | 'status'>[], basis: 'incl' | 'excl' = 'incl') {
  const included = items.filter(includedInProject).map(item => workItemSum(item, basis))
  const known = included.filter(row => row.amountOre !== null)
  const total = known.reduce((sum, row) => sum + row.amountOre!, 0)
  const amountOre = (known.length || !included.length) && Number.isSafeInteger(total) ? total : null
  return { amountOre, partial: included.some(row => row.partial) || amountOre === null, incompleteItems: included.filter(row => row.partial).length }
}
