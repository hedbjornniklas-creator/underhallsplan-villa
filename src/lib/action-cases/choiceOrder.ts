import type { CustomerPlannedItem } from './customerPlanning'
import type { BillingRate } from './billingFlow'
// @ts-expect-error Shared with the Node strip-types tests.
import { billingNet, billingTotals } from './billingFlow.ts'
// @ts-expect-error Shared with the Node strip-types tests.
import { choiceOfferBudget, choiceOfferForEditing, choiceOfferIssues } from './choiceOffer.ts'
// @ts-expect-error Shared with the Node strip-types tests.
import { normalizePaymentConditions, normalizePaymentPlan, paymentPlanIssues, type CustomerPaymentPlan, type PaymentConditions } from './customerPaymentPlan.ts'

export type AdditionTerms = {
  plan: CustomerPaymentPlan
  conditions: PaymentConditions
  terms: string
  vat: BillingRate
  fileIds: string[]
}
export type AdditionCustomer = { name: string; signatoryName?: string }
export type AdditionParties = {
  // The original project contact is checked separately by write_choice_order.
  customer: string
  customers?: AdditionCustomer[]
}
export type AdditionSnapshot = AdditionTerms & AdditionParties & {
  title: string; optionId: string; totalOre: number; customerId: string | null
  project: string; category: string; planningRevision: number
}
export type AdditionRecord = {
  order_id: string; version: number; revision: number
  status: 'draft' | 'locked' | 'withdrawn' | 'approved' | 'replaced'
  snapshot: AdditionSnapshot
  withdrawnFromLock?: boolean
  approved_by?: string | null; approved_on?: string | null
}

export function additionCustomers(order: AdditionParties): AdditionCustomer[] {
  return order.customers?.length ? order.customers : [{ name: order.customer ?? '' }]
}

export function additionCustomerLabel(order: AdditionParties) {
  return additionCustomers(order).map(row => row.name).join(' och ')
}

export function additionPrice(item: CustomerPlannedItem) {
  const offer = choiceOfferForEditing(item)
  return choiceOfferBudget(offer)
}

export function editableAdditionTerms(row: AdditionRecord | undefined, optionId: string, files: {id:string}[]) {
  if (!row || row.snapshot.optionId !== optionId ||
      !(row.status === 'draft' || (row.status === 'withdrawn' && row.withdrawnFromLock))) return null
  const { plan, conditions, terms, vat, fileIds } = row.snapshot
  return { plan, conditions, terms, vat, fileIds: fileIds.filter(id => files.some(f => f.id === id)) }
}

export function newAdditionTerms(item: CustomerPlannedItem): AdditionTerms {
  return {
    plan: { version: 1, installments: [{ id: crypto.randomUUID(), title: item.title.slice(0,250),
      condition: '', plannedDate: '', amountOre: additionPrice(item) }] },
    conditions: { version: 1, days: 30, standardText: '' }, terms: '', vat: 25, fileIds: [],
  }
}

export function normalizeAdditionTerms(raw: AdditionTerms): AdditionTerms {
  const plan = normalizePaymentPlan(raw.plan)
  if (!plan || plan.automation || plan.installments.some(p => p.kind) || ![0,6,12,25].includes(raw.vat) ||
      typeof raw.terms !== 'string' || raw.terms.length > 6000 || !Array.isArray(raw.fileIds) ||
      raw.fileIds.length > 30 || new Set(raw.fileIds).size !== raw.fileIds.length ||
      raw.fileIds.some(id => typeof id !== 'string')) throw new Error('CUSTOMER_OFFER_INVALID')
  return { plan, conditions: normalizePaymentConditions(raw.conditions), terms: raw.terms.trim(), vat: raw.vat, fileIds: raw.fileIds }
}

export function additionIssues(item: CustomerPlannedItem, terms: AdditionTerms) {
  const offer = choiceOfferForEditing(item), total = additionPrice(item)
  if (!total || total < 0) return ['Ange ett fast kundpris över noll för att skapa en beställning.']
  const problems = [...choiceOfferIssues(offer), ...paymentPlanIssues(terms.plan, total, 'fixed')
    .map(message => message.replaceAll('grundavtalets', 'tilläggets').replaceAll('Grundavtalets','Tilläggets'))]
  if (!item.scope.trim() || !item.title.trim()) problems.push('Fyll i rubrik och omfattning på tillvalet.')
  if (offer.time.status === 'unassessed') problems.push('Ange tidspåverkan under Kalkyl, Pris och tid.')
  for (const [i,row] of terms.plan.installments.entries()) {
    if (!row.amountOre || row.amountOre < 0) continue
    const netOre = billingNet(row.amountOre, terms.vat)
    if (billingTotals([{ netOre, vatRate: terms.vat }]).grossOre !== row.amountOre)
      problems.push('Del ' + (i+1) + ' kan inte anges exakt med vald moms. Justera fördelningen före underskrift.')
  }
  return problems
}
