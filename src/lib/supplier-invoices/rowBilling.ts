// @ts-expect-error Shared with Node strip-types tests.
import { billingTargetCompatible, type BillingCandidate } from '../action-cases/billingFlow.ts'
import type { SupplierCustomerBilling } from './customerBilling'

export function invoiceRunningChoices(row: { itemId: string | null; changeId?: string | null }, candidates: BillingCandidate[]) {
  const targetKey = row.changeId ? `change:${row.changeId}` : row.itemId ? `base:${row.itemId}` : 'base:common'
  return candidates.filter(c => c.group !== 'separate' && c.mode !== 'fixed' && c.markupPercent !== null && billingTargetCompatible(targetKey, c))
}
export function invoiceBillingSelection(value: SupplierCustomerBilling | undefined) {
  if (!value || value.version === 1 && value.mode === 'agreement') return 'legacy'
  return value.version === 2 && value.mode === 'agreement' ? `basis:${value.agreementKey}@${value.fingerprint}` : value.mode
}
export function invoiceRunningLabel(c: BillingCandidate, multiple = false) {
  return `Löpande + ${c.markupPercent?.toLocaleString('sv-SE')} %${c.mode === 'budget' ? ' · budget' : ''}${multiple ? ` · ${c.title}` : ''}`
}
