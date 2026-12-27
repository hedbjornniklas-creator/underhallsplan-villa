import type { ActionCaseItemView } from './contracts'
import type { CustomerPlannedItem } from './customerPlanning'
// @ts-expect-error Node strip-types tests require the explicit extension.
import { choiceCostLine, choiceRowCost, choiceRows, isChoiceCalculation, type CustomerChoiceCosting, type CustomerChoiceCostRow, type CustomerChoiceCalculation } from './customerChoiceCosting.ts'
// @ts-expect-error Node strip-types tests require the explicit extension.
import { choiceOfferForEditing } from './choiceOffer.ts'

type Costing = CustomerChoiceCosting[string] | undefined
const numberOrNull = (v: unknown) => v == null || v === '' ? null : Number(v)
const hundredths = (v: unknown) => {
  const value = numberOrNull(v)
  return value === null ? null : Math.round(value * 100)
}

// Editor projection only. Never insert an option into the project's list of contracted work.
export function choiceWorksheet(option: CustomerPlannedItem, costing: Costing): ActionCaseItemView {
  const offer = choiceOfferForEditing(option, costing)
  return {
    id: option.id, title: option.title, scope: option.scope, scopeAttachmentIds: [],
    scopeConditionsAvailable: true, scopeConditions: offer.conditions, scopeNotesAvailable: true,
    scopeExclusions: offer.exclusions, scopeAdvice: costing && isChoiceCalculation(costing) ? costing.scopeAdvice : '',
    status: 'pricing_needed', sortOrder: 0, updatedAt: '', costSuggestion: null,
    ownLaborReady: false, materialPriceReady: false, subcontractorPriceReady: false, wasteSolutionReady: false,
    requiresSubcontractor: false, estimatedCost: null, customerPrice: null,
    costLines: choiceRows(costing, option.id).map(choiceCostLine),
  }
}

export function choiceLineEdit(data: Record<string, unknown>, id: string): CustomerChoiceCostRow {
  const line: CustomerChoiceCostRow = {
    id, title: String(data.description ?? ''), unit: String(data.unit ?? ''), quantity: numberOrNull(data.quantity),
    category: data.category as CustomerChoiceCostRow['category'], costOre: null, unitCostOre: hundredths(data.unitCost),
    markupBasisPoints: hundredths(data.markupPercent), fixedMarkupOre: hundredths(data.fixedMarkup),
    reservePercent: Number(data.reservePercent ?? 0), chargeType: data.chargeType === 'running' ? 'running' : 'fixed',
    priceSource: data.priceSource as CustomerChoiceCostRow['priceSource'], sourceUrl: String(data.sourceUrl ?? '') || null,
    quantityBasis: data.quantityBasis as CustomerChoiceCostRow['quantityBasis'], notes: String(data.notes ?? '') || null,
    complete: data.verified === true,
  }
  try { line.costOre = choiceRowCost(line) } catch { /* Leave invalid values editable until corrected. */ }
  return line
}

export function editChoiceWorksheet(option: CustomerPlannedItem, current: Costing, rows: CustomerChoiceCostRow[]): CustomerChoiceCalculation {
  const priceMode = current && isChoiceCalculation(current) ? current.priceMode
    : choiceOfferForEditing(option, current).priceSource === 'calculation' ? 'calculated' : 'manual'
  return {
    version: 3, priceMode,
    ...(current && isChoiceCalculation(current) && current.scopeAdvice ? { scopeAdvice: current.scopeAdvice } : {}),
    rows: rows.map((row, i) => {
      if (row.quantity !== undefined) return row
      const line = choiceCostLine(row, i)
      return { ...row, quantity: line.quantity, unit: line.unit, unitCostOre: row.costOre, category: line.category, chargeType: line.chargeType }
    }),
  }
}
