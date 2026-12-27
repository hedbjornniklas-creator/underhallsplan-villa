import { createHash } from 'node:crypto'
// @ts-expect-error Node strip-types tests.
import { normalizeContractPricing, contractFixedAmount, contractRowAmount } from './contractPricing.ts'
// @ts-expect-error Node strip-types tests.
import { normalizeProjectCustomerPricing, customerPricedParts } from './projectCustomerPricing.ts'
// @ts-expect-error Node strip-types tests.
import { normalizePaymentPlan } from './customerPaymentPlan.ts'
// @ts-expect-error Node strip-types tests.
import { normalizeChoiceOffer } from './choiceOffer.ts'
// @ts-expect-error Shared with the Node strip-types tests.
import { normalizeAdditionTerms } from './choiceOrder.ts'
import type { AdditionTerms } from './choiceOrder'
// @ts-expect-error Shared Node strip-types tests require the extension.
import { normalizeSupplierCustomerBilling, supplierCustomerBillingIssues, supplierProjectDistributionReady } from '../supplier-invoices/customerBilling.ts'
import type { BillingCandidate, BillingContext, BillingSupplierSource } from './billingFlow'

type Json = Record<string, unknown>
const obj = (v: unknown): Json => v && typeof v === 'object' && !Array.isArray(v) ? v as Json : {}
const list = (v: unknown): Json[] => Array.isArray(v) ? v.map(obj) : []
const str = (v: unknown) => typeof v === 'string' ? v : ''
const lines = (v: unknown[]) => v.filter(x => typeof x === 'string' && x.trim()).join('\n')
const nullableMoney = (v: unknown): number | null => Number.isSafeInteger(v) && Number(v) >= 0 ? Number(v) : null

export function billingSourceContext(raw: Json, userId: string, agreements: readonly { key:string }[] = []): BillingContext {
  const candidates: BillingCandidate[] = [], frozen = obj(raw.frozen)
  const document = Object.keys(frozen).length ? obj(frozen.snapshot) : obj(raw.draft)
  const reference = Object.keys(frozen).length ? `${frozen.kind === 'contract' ? 'Avtal' : 'Accepterad offert'} version ${frozen.version}` : 'Dokumenterad överenskommelse krävs'
  let baseFixedGrossOre: number | null = null
  const add = (v: Omit<BillingCandidate, 'fingerprint'>, source: unknown) => candidates.push({ ...v, fingerprint: createHash('sha256').update(JSON.stringify({ source, ...v })).digest('hex') })
  const parts = (key: string, title: string, group: 'base' | 'change', terms: unknown, source: unknown, suppressFixed = false) => {
    const p = normalizeProjectCustomerPricing(terms)
    for (const { key: part, label, charge } of customerPricedParts(p)) {
      if (suppressFixed && charge.mode === 'fixed') continue
      add({ key: `${key}:${part}`, title: title + (label ? ` / ${label}` : ''), group, mode: charge.mode, fixedGrossOre: charge.fixedOre, hourlyGrossOre: charge.hourlyOre,
        budgetGrossOre: charge.budgetOre, markupPercent: charge.markupPercent, conditions: p.reviewTerms, reference }, source)
    }
  }
  const pricing = document.contractPricing ? normalizeContractPricing(document.contractPricing) : null
  if (pricing) baseFixedGrossOre = contractFixedAmount(pricing)
  else baseFixedGrossOre = nullableMoney(document.baseAmountOre)
  const plan = document.paymentPlan ? normalizePaymentPlan(document.paymentPlan) : null
  const usePlan = Boolean(plan?.installments.length && baseFixedGrossOre !== null && plan.installments.every(p => p.amountOre !== null) &&
    plan.installments.reduce((s, p) => s + p.amountOre!, 0) === baseFixedGrossOre)
  if (usePlan) for (const row of plan!.installments) {
    add({ key: `base:payment:${row.id}`, title: row.title, group: 'base', mode: 'fixed', fixedGrossOre: row.amountOre, hourlyGrossOre: null, markupPercent: null, budgetGrossOre: null, reference, conditions: row.condition }, { frozen, row })
  }
  if (pricing) {
    if (pricing.basis === 'total' && baseFixedGrossOre !== null && !usePlan) add({ key: 'base:total', title: 'Grundavtalets fasta del', group: 'base', mode: 'fixed', fixedGrossOre: baseFixedGrossOre, hourlyGrossOre: null, markupPercent: null, budgetGrossOre: null, reference, conditions: str(document.paymentTerms) }, frozen)
    for (const row of pricing.rows) {
      if (row.projectPricing) parts(`base:${row.sourceItemId ?? row.id}`, row.title, 'base', row.projectPricing.terms, { frozen, reference: row.projectPricing }, usePlan || pricing.basis === 'total')
      else {
        const fixed = pricing.mode === 'fixed' || pricing.mode === 'mixed' && row.kind === 'fixed'
        if (fixed && (usePlan || pricing.basis === 'total')) continue
        add({ key: `base:${row.sourceItemId ?? row.id}:combined`, title: row.title, group: 'base', mode: fixed ? 'fixed' : pricing.budget ? 'budget' : 'running',
          fixedGrossOre: fixed ? contractRowAmount(pricing, row) : null, hourlyGrossOre: fixed ? null : pricing.running.hourlyOre, markupPercent: fixed ? null : pricing.running.markupPercent,
          budgetGrossOre: pricing.budget?.rows.find(b => b.id === row.id)?.amountOre ?? null, reference, conditions: pricing.budget?.reviewTerms ?? str(document.paymentTerms) }, { frozen, row, running: pricing.running, budget: pricing.budget })
      }
    }
    if (pricing.mode !== 'fixed' && (!pricing.rows.length || pricing.rows.some(row => !row.projectPricing)) && !candidates.some(c => c.group === 'base' && c.mode !== 'fixed')) {
      add({ key: 'base:running', title: 'Grundavtalets löpande del', group: 'base', mode: 'running', fixedGrossOre: null, hourlyGrossOre: pricing.running.hourlyOre,
        markupPercent: pricing.running.markupPercent, budgetGrossOre: null, reference, conditions: str(document.paymentTerms) }, { frozen, running: pricing.running })
    }
  } else if (!Object.keys(frozen).length) {
    for (const price of list(raw.prices)) {
      const item = list(raw.items).find(i => i.id === price.id)
      parts(`base:${price.id}`, str(item?.title) || 'Moment', 'base', price.terms, price)
    }
  } else if (baseFixedGrossOre !== null && !usePlan) add({ key: 'base:total', title: 'Grundavtal', group: 'base', mode: 'fixed', fixedGrossOre: baseFixedGrossOre,
    hourlyGrossOre: null, markupPercent: null, budgetGrossOre: null, reference, conditions: str(document.paymentTerms) }, frozen)
  // Only approved snapshots are projected by project_billing_source_context.
  const ordered = new Set<string>()
  for (const record of list(raw.additions)) {
    const orderId = str(record.orderId), version = Number(record.version), snapshot = obj(record.snapshot)
    const optionId = str(snapshot.optionId), totalOre = nullableMoney(snapshot.totalOre)
    const { plan: schedule, vat } = normalizeAdditionTerms({ ...snapshot, fileIds: [] } as unknown as AdditionTerms)
    const title = str(snapshot.category) || str(snapshot.title)
    if (!orderId || !optionId || !title || !totalOre || ordered.has(optionId) || !Number.isSafeInteger(version) ||
        schedule.installments.some(r => !r.amountOre || !r.title || !r.condition) ||
        schedule.installments.reduce((sum,r) => sum + (r.amountOre ?? 0),0) !== totalOre) throw new Error('BILLING_SOURCE_CHANGED')
    ordered.add(optionId)
    for (const [index,row] of schedule.installments.entries()) {
      add({ key: 'addition:' + orderId + ':' + row.id, group: 'change', mode: 'fixed',
        title: ('Tillägg · ' + title + ' · ' + (index + 1) + '/' + schedule.installments.length + ' · ' + row.title).slice(0,700),
        addition: { orderId, optionId, version, title, totalOre, date: row.plannedDate, customerId: str(snapshot.customerId) || null },
        customerVatRate: vat, fixedGrossOre: row.amountOre, hourlyGrossOre: null, markupPercent: null, budgetGrossOre: null,
        reference: 'Godkänt tillägg · ' + title + ' · version ' + version,
        conditions: row.condition }, { orderId, version, row })
    }
  }
  // A new fixed-price choice must go through its signed order, not a second manual agreement.
  // Keep the original source for previously registered agreements and their corrections.
  const registered = new Set(agreements.map(a => a.key))
  for (const item of list(raw.choices)) {
    if (ordered.has(str(item.id))) continue
    const o = obj(item.offer)
    if (!o.version || o.priceNeutral) continue
    const offer = normalizeChoiceOffer(o), p = offer.pricing, key = `change:${item.id}`
    if (p.mode === 'fixed' && !registered.has(key + ':fixed')) continue
    if (p.mode !== 'running' && (contractFixedAmount(p) ?? 0) > 0) add({ key: `${key}:fixed`, title: str(item.title) + (p.mode === 'mixed' ? ' / fast del' : ''), group: 'change', mode: 'fixed', fixedGrossOre: contractFixedAmount(p),
      hourlyGrossOre: null, markupPercent: null, budgetGrossOre: null, reference: `ÄTA: ${str(item.title)}`, conditions: offer.conditions }, { item })
    if (p.mode !== 'fixed') add({ key: `${key}:running`, title: str(item.title) + (p.mode === 'mixed' ? ' / löpande del' : ''), group: 'change', mode: p.budget ? 'budget' : 'running', fixedGrossOre: null,
      hourlyGrossOre: p.running.hourlyOre, markupPercent: p.running.markupPercent, budgetGrossOre: p.budget?.rows.length && p.budget.rows.every(r => r.amountOre !== null) ? p.budget.rows.reduce((s, r) => s + r.amountOre!, 0) : null,
      reference: `ÄTA: ${str(item.title)}`, conditions: p.budget?.reviewTerms || offer.conditions }, { item })
  }
  // Other may use an explicitly chosen project rate, never another item's
  // identity, contract reference, budget or change-order terms.
  const projectRate = candidates.find(c => c.key === 'base:running')?.markupPercent
  const otherRates = new Set(candidates.flatMap(c => c.group === 'base' && c.mode === 'running' &&
    c.markupPercent != null && c.markupPercent !== projectRate ? [c.markupPercent] : []))
  for (const markupPercent of otherRates) {
    add({ key: 'base:other:' + Math.round(markupPercent * 100), group: 'base', mode: 'running', title: 'Övrigt',
      markupPercent, fixedGrossOre: null, hourlyGrossOre: null, budgetGrossOre: null,
      reference: 'Valt på leverantörsfakturan', conditions: '' }, { caseId: raw.caseId, markupPercent })
  }
  const suppliers: BillingSupplierSource[] = []
  const incompleteInvoices: NonNullable<BillingContext['incompleteInvoices']> = []
  const targets = new Map<string, string>([...list(raw.items).map(i => ['base:' + i.id, str(i.title)] as const),
    ...list(raw.choices).map(i => ['change:' + i.id, str(i.title)] as const)])
  for (const invoice of list(raw.invoices)) {
    const b = obj(invoice.body), legacy = Array.isArray(invoice.legacyAllocations) ? invoice.legacyAllocations : []
    if (b.approvalStatus === 'void') continue
    const sign = b.documentKind === 'credit' ? -1 : 1
    const invoiceNet = nullableMoney(b.netAmountOre)
    const allocations = list(b.allocations).filter(a => a.caseId === raw.caseId)
    const reviewed = supplierProjectDistributionReady(b.approvalStatus, allocations)
    if (allocations.some(a => !a.id)) {
      incompleteInvoices.push({ invoiceId: str(invoice.id), title: str(b.supplierName) + ' / ' + str(b.invoiceNumber) })
    }
    for (const a of allocations) {
      if (typeof a.id !== 'string') continue
      const customerBilling = a.customerBilling === undefined ? undefined : normalizeSupplierCustomerBilling(a.customerBilling)
      const supplierKey = `${invoice.id}:${a.id}`
      if (customerBilling?.mode === 'separate' && !supplierCustomerBillingIssues(customerBilling).length) {
        add({ key: `separate:${supplierKey}`, supplierKey, customerVatRate: customerBilling.vatRate!, title: customerBilling.description, group: 'separate', mode: 'running',
          fixedGrossOre: null, hourlyGrossOre: null, budgetGrossOre: null, markupPercent: customerBilling.markupPercent,
          reference: `Separat vidarefakturering: ${str(b.supplierName)} / ${str(b.invoiceNumber)}`, conditions: customerBilling.evidence }, { supplierKey, customerBilling })
      }
      const targetKey = a.changeId ? `change:${a.changeId}` : a.itemId ? `base:${a.itemId}` : a.otherTarget === true ? 'base:other' : 'base:common'
      suppliers.push({ key: supplierKey, invoiceId: str(invoice.id), allocationId: a.id, revision: Number(invoice.revision), targetKey,
        targetTitle: targetKey === 'base:other' ? 'Övrigt' : targets.get(targetKey), supplierName: str(b.supplierName), invoiceNumber: str(b.invoiceNumber),
        ...(customerBilling ? { customerBilling } : {}),
        title: `${str(b.supplierName)} / ${str(b.invoiceNumber)}${a.description ? ` / ${a.description}` : ''}`, date: str(b.invoiceDate), netOre: Number(a.amountOre) * sign,
        ...(invoiceNet !== null ? { invoiceNetOre: invoiceNet * sign } : {}),
        reviewed, original: invoice.hasOriginal === true, legacy: legacy.includes(a.id),
        fingerprint: createHash('sha256').update(JSON.stringify({ header: Object.fromEntries(Object.entries(b).filter(([k]) => !['notes', 'sourceText', 'allocations', 'paymentStatus', 'paidOn'].includes(k))), allocation: a, original: invoice.hasOriginal === true })).digest('hex') })
    }
  }
  const sender = obj(Object.keys(frozen).length ? document.senderProfile : document.senderProfile ?? raw.sender), c = obj(raw.customer)
  const issuer = lines([sender.legalName || sender.name, sender.organizationNumber, sender.address, [sender.postalCode, sender.city].filter(Boolean).join(' ')]) || str(document.issuerName)
  const recipient = Object.keys(c).length ? c.invoiceSame === false
    ? lines([c.invoiceName || c.name, c.invoiceAddress, [c.invoicePostalCode, c.invoiceCity].filter(Boolean).join(' ')])
    : lines([c.name, c.address, [c.postalCode, c.city].filter(Boolean).join(' ')]) : str(raw.customerName)
  return { candidates, suppliers, incompleteInvoices, canManage: raw.manager === userId, cancelled: raw.status === 'cancelled', legacyCount: list(raw.legacy).length,
    ...(str(c.id) && { customerId: str(c.id) }),
    ...(usePlan && (frozen.kind === 'contract' || frozen.kind === 'offer') && { paymentPlanVersion: Number(frozen.version) }),
    openQuestions: Number(raw.openQuestions), baseFixedGrossOre, issuer, recipient, projectTitle: str(raw.title) }
}
