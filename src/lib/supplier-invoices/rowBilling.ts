// @ts-expect-error Shared with Node strip-types tests.
import { billingPurchaseNet, billingTargetCompatible, billingTotals, type BillingCandidate } from '../action-cases/billingFlow.ts'
import type { SupplierCustomerBilling } from './customerBilling'

// Display only: a price preview does not authorize billing.
export function separatePricePreview(net: number | null, choice?: SupplierCustomerBilling) {
  if (!net || choice?.mode !== 'separate' || choice.markupPercent == null || choice.vatRate == null) return
  const markup = choice.markupPercent
  if (markup < 0 || markup > 1000 || Math.abs(markup * 100 - Math.round(markup * 100)) > 0.0001) return
  try {
    return billingTotals([{ netOre: billingPurchaseNet(net, markup), vatRate: choice.vatRate }]).grossOre
  } catch { return undefined }
}

export function invoiceRunningChoices(row: { itemId: string | null; changeId?: string | null; otherTarget?: true }, candidates: BillingCandidate[]) {
  if (!row.changeId && !row.itemId && !row.otherTarget) return []
  const targetKey = row.changeId ? `change:${row.changeId}` : row.itemId ? `base:${row.itemId}` : 'base:other'
  return candidates.filter(c => c.group !== 'separate' && c.mode !== 'fixed' && c.markupPercent !== null && billingTargetCompatible(targetKey, c))
}
export function invoiceBillingSelection(value: SupplierCustomerBilling | undefined) {
  if (!value || value.version === 1 && value.mode === 'agreement') return 'legacy'
  return value.version === 2 && value.mode === 'agreement' ? `basis:${value.agreementKey}@${value.fingerprint}` : value.mode
}
export function invoiceRunningLabel(c: BillingCandidate, multiple = false) {
  return `Löpande + ${c.markupPercent?.toLocaleString('sv-SE')} %${c.mode === 'budget' ? ' · budget' : ''}${multiple ? ` · ${c.title}` : ''}`
}
