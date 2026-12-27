// @ts-expect-error Shared with Node strip-types tests.
import { administrationUuid, invoiceBasisDate } from './projectCompletion.ts'
// @ts-expect-error Shared with Node strip-types tests.
import { supplierCustomerBillingIssues } from '../supplier-invoices/customerBilling.ts'

export type BillingRate = 0 | 6 | 12 | 25
export type BillingCandidate = {
  key: string; title: string; group: 'base' | 'change' | 'separate'; mode: 'fixed' | 'running' | 'budget'
  supplierKey?: string; customerVatRate?: BillingRate
  addition?: { orderId: string; version: number; optionId: string; title: string; date: string; totalOre: number; customerId: string | null }
  fixedGrossOre: number | null; hourlyGrossOre: number | null; markupPercent: number | null
  budgetGrossOre: number | null; reference: string; conditions: string; fingerprint: string
}
export type BillingAgreement = BillingCandidate & {
  id: string; version: number; vatRate: BillingRate; evidence: string
} & ({ supplierDecision: true; paymentPlanDecision?: never; approvedBy?: never; approvedOn?: never }
  | { supplierDecision?: never; paymentPlanDecision: true; approvedBy?: never; approvedOn?: never }
  | { supplierDecision?: never; paymentPlanDecision?: never; approvedBy: string; approvedOn: string })
export type PlannedPayment = {
  id: string; key: string; fingerprint: string; description: string; date: string; netOre: number; vatRate: BillingRate
}
export type AgreedPayment = Pick<PlannedPayment,'key'|'fingerprint'|'date'|'vatRate'>
export type BillingSupplierSource = {
  supplierName?: string; invoiceNumber?: string; invoiceNetOre?: number
  key: string; invoiceId: string; allocationId: string; revision: number; targetKey: string; targetTitle?: string
  title: string; date: string; netOre: number; reviewed: boolean; original: boolean; legacy: boolean; fingerprint?: string
  customerBilling?: import('../supplier-invoices/customerBilling').SupplierCustomerBilling
}
export type BillingCost = {
  id: string; agreementId: string; description: string; date: string; kind: 'purchase' | 'hours'
  internalNetOre: number | null; hoursUnits: number | null; evidence: string; missingEvidenceReason: string
  supplier: BillingSupplierSource | null; reviewed: boolean; waived: boolean
}
export type BillingEntry = {
  fromPlan?: true
  undatedPlan?: true
  id: string; agreementId: string; costId: string | null; description: string; date: string
  netOre: number; vatRate: BillingRate; waivedOre: number; adjustedOre?: number; dependsOn: string | null
  creditsEntryId: string | null; creditKind: 'reduction' | 'rebill' | null; superseded: boolean
}
export type BillingPriceMode = 'final' | 'percent' | 'amount'
export type BillingLinePrice = {
  baseOre: number; discountOre: number; discountBps: number | null
  markupBps: number | null; feeOre: number; roundingOre: number
}
export type BillingLineDetails = { supplierLabel?: string; partial?: boolean; price?: BillingLinePrice }
export type BillingPdfLineDetails = BillingLineDetails & { invoiceId?: string; invoiceNetOre?: number }
export type BillingBasisLine = { id: string; entryId: string; description: string; netOre: number; vatRate: BillingRate; details?: BillingLineDetails }
export type BillingBasis = {
  id: string; version: 1; title: string; date: string; issuer: string; recipient: string; note: string; projectTitle: string
  status: 'reserved' | 'exported' | 'cancelled'; lines: BillingBasisLine[]; exportedAt: string | null; cancellationReason: string; historical: boolean
}
export type BillingInvoice = {
  id: string; number: string; date: string; issuer: string; kind: 'invoice' | 'credit'; externalNetOre: number; note: string
  lines: { basisId: string; lineId: string; netOre: number }[]
}
export type BillingReview = { agreementKey: string; date: string; participants: string; decision: string; evidence: string; reviewedForecastOre: number; remainingOre: number }
export const fortnoxDraftProjectPattern = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,49}$/
export type BillingFortnoxDraft = {
  basisId: string; reference: string; customerNumber: string; tenantId: string; description: string
  projectNumber?: string
  stage: 'uploading' | 'creating' | 'year_rejected' | 'invoice_rejected' | 'attaching' | 'ready'
  externalAttachment?: boolean
  fileId: string; archiveFileId?: string; number: string; busyUntil: number
}
export type DraftCheck = {
  checkedAt?: string
  number: string
  booked: boolean
  sent: boolean
  netOre?: number
  state: 'draft' | 'booked' | 'sent' | 'cancelled'
  attachment: 'original' | 'external' | 'missing' | 'excluded'
  amountChanged: boolean
  updated?: boolean
}
export type BillingFlow = {
  plannedPayments?: PlannedPayment[]
  fortnoxDrafts?: BillingFortnoxDraft[]
  discountBps?: Record<string, number>
  discountAmounts?: Record<string, number>
  supplierDefaults?: Record<string, string>
  version: 1; legacyConfirmed: boolean; legacyNote: string; economyClosed: boolean
  agreements: BillingAgreement[]; costs: BillingCost[]; entries: BillingEntry[]; bases: BillingBasis[]; invoices: BillingInvoice[]; reviews: BillingReview[]
  releases: { id: string; basisId: string; lineId: string; netOre: number; reason: string; date: string }[]
}
export type BillingContext = {
  paymentPlanVersion?: number
  customerId?: string
  incompleteInvoices?: { invoiceId: string; title: string }[]
  candidates: BillingCandidate[]; suppliers: BillingSupplierSource[]; canManage: boolean; cancelled: boolean
  legacyCount: number; openQuestions: number; baseFixedGrossOre: number | null; issuer: string; recipient: string; projectTitle?: string
}
export type BillingWorkspace = BillingContext & {
  invoiceStatus?: InvoiceStatus
  billingCustomerName?: string
  fortnoxDraftEnabled?: boolean
  billingCustomerId?: string
  projectCustomerName?: string
  available: boolean; revision: number; contextHash: string; userId: string; title: string; flow: BillingFlow
  history: { id: string; operation: string; actor: string; at: string }[]
}
export type InvoiceStatus = {
  checks: Record<string, DraftCheck>
  failedAt?: string
  pending: boolean
  lastCheck?: string
}

export function confirmedBasisKeys(project: string, status?: InvoiceStatus) {
  return new Set(Object.entries(status?.checks ?? {})
    .filter(([, check]) => check.booked && check.sent && check.state !== 'cancelled')
    .map(([id]) => project + ':' + id))
}
export const emptyBillingFlow = (): BillingFlow => ({ version: 1, legacyConfirmed: false, legacyNote: '', economyClosed: false, agreements: [], costs: [], entries: [], bases: [], invoices: [], reviews: [], releases: [] })
export const billingMoney = (ore: number) => `${((ore || 0) / 100).toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} kr`
export function billingFail(code = 'INVALID'): never { throw new Error(`BILLING_${code}`) }
const object = (v: unknown): Record<string, unknown> => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : billingFail()
const text = (v: unknown, max = 1500, required = false) => typeof v === 'string' && v.length <= max && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(v) && (!required || v.trim()) ? v.trim() : billingFail()
const id = (v: unknown) => administrationUuid(v) ? v : billingFail()
const amount = (v: unknown, negative = false): number => Number.isSafeInteger(v) && Math.abs(Number(v)) <= 100_000_000_000 && (negative || Number(v) >= 0) ? Number(v) : billingFail()
const date = (v: unknown) => typeof v === 'string' && invoiceBasisDate(v) ? v : billingFail()
const rate = (v: unknown): BillingRate => [0, 6, 12, 25].includes(Number(v)) && typeof v === 'number' ? v as BillingRate : billingFail()
const sameSign = (a: number, b: number) => Math.sign(a) === Math.sign(b)

// Integer arithmetic: never round the markup, quantity and VAT repeatedly.
export function billingRound(numerator: bigint, denominator: bigint): number {
  if (denominator <= BigInt(0)) return billingFail()
  const sign = numerator < BigInt(0) ? BigInt(-1) : BigInt(1), n = numerator * sign
  const result = Number(sign * ((n + denominator / BigInt(2)) / denominator))
  return amount(result, true)
}
export const billingNet = (gross: number, vat: BillingRate) => billingRound(BigInt(amount(gross, true)) * BigInt(100), BigInt(100 + vat))
export function billingTotals(lines: { netOre: number; vatRate: BillingRate }[]) {
  const buckets = new Map<BillingRate, number>()
  for (const l of lines) buckets.set(l.vatRate, amount((buckets.get(l.vatRate) ?? 0) + amount(l.netOre, true), true))
  const netOre = amount(lines.reduce((s, l) => s + l.netOre, 0), true)
  const vatOre = amount([...buckets].reduce((s, [r, n]) => s + billingRound(BigInt(n) * BigInt(r), BigInt(100)), 0), true)
  return { netOre, vatOre, grossOre: amount(netOre + vatOre, true) }
}
export function billingParseAmount(value: string): number | null {
  const s = value.trim().replace(',', '.')
  if (!s) return null
  if (!/^-?\d{1,10}(?:\.\d{1,2})?$/.test(s)) return billingFail()
  const [whole, fraction = ''] = s.replace('-', '').split('.')
  return amount((s.startsWith('-') ? -1 : 1) * (Number(whole) * 100 + Number(fraction.padEnd(2, '0'))), true)
}
const percentOf = (ore: number, bps: number) => billingRound(BigInt(ore) * BigInt(bps), BigInt(10000))

// Only an actual cost-plus purchase has a fee. Fixed prices, hours and corrections
// must not expose internal costs or acquire a second markup.
function entryPriceBase(flow: BillingFlow, e: BillingEntry) {
  const c = e.costId && flow.costs.find(row => row.id === e.costId)
  const a = flow.agreements.find(row => row.id === e.agreementId)
  if (c && c.kind === 'purchase' && c.internalNetOre !== null && a && a.mode !== 'fixed'
      && a.markupPercent !== null && billingCostCharge(c, a) === e.netOre) {
    return { baseOre: c.internalNetOre, markupBps: Math.round(a.markupPercent * 100) }
  }
  return { baseOre: e.netOre, markupBps: null }
}

// A negotiated final price can fall between two representable marked-up öre.
// Keep that price exact; show the rounding separately instead of changing the fee.
function linePrice(base: ReturnType<typeof entryPriceBase>, net: number, discountBps: number | null): BillingLinePrice {
  const bps = base.markupBps ?? 0
  const after = billingRound(BigInt(net) * BigInt(10000), BigInt(10000 + bps))
  const discountOre = base.baseOre - after
  const feeOre = percentOf(after, bps)
  return { ...base, discountOre, discountBps, feeOre, roundingOre: net - after - feeOre }
}

export function billingPriceAdjustment(flow: BillingFlow, e: BillingEntry, value: string, includingVat: boolean, mode: BillingPriceMode = 'final', base = entryPriceBase(flow, e)) {
  const { availableOre } = billingEntryBalance(flow, e)
  const current = e.netOre - e.waivedOre - (e.adjustedOre ?? 0)
  const committed = current - availableOre
  const totals = (netOre: number) => billingTotals([{ netOre, vatRate: e.vatRate }])
  const savedDetails = linePrice(base, current, flow.discountBps?.[e.id] ?? null)
  const price = { original: totals(e.netOre), base, current: totals(current), committed, savedDetails, unchanged: false }
  if (!value.trim()) return { ...price, error: '', change: null }
  try {
    const entered = billingParseAmount(value.replace(/[ \u00a0\u202f]/g, ''))!
    const discountBps = mode === 'percent' ? entered : null
    if (discountBps !== null && (discountBps < 1 || discountBps > 10000)) {
      return { ...price, error: 'Ange en rabatt mellan 0,01 och 100 procent.', change: null }
    }
    if (mode === 'amount' && (entered <= 0 || entered > Math.abs(base.baseOre))) {
      return { ...price, error: 'Rabatten får inte överstiga beloppet före arvode.', change: null }
    }
    let net: number
    if (mode === 'final') net = includingVat ? billingNet(entered, e.vatRate) : entered
    else {
      const discount = mode === 'percent' ? percentOf(base.baseOre, entered) : Math.sign(base.baseOre) * entered
      const after = base.baseOre - discount
      net = after + percentOf(after, base.markupBps ?? 0)
    }
    const next = totals(net)
    if (mode === 'final' && includingVat && next.grossOre !== entered) return { ...price, error: 'Beloppet kan inte motsvaras på öret. Ange priset exklusive moms.', change: null }
    const waiver = current - net
    if (!waiver) return { ...price, unchanged: true, error: '', change: null }
    if (availableOre && !sameSign(waiver, availableOre)) {
      return { ...price, error: current < 0 ? 'Här kan du bara minska krediteringen.' : 'Här kan du bara sänka kundpriset.', change: null }
    }
    if (!availableOre || Math.abs(waiver) > Math.abs(availableOre)) {
      return { ...price, error: 'Minska bara den del som inte redan är reserverad eller fakturerad.', change: null }
    }
    return { ...price, error: '', change: { next, waiver, grossDifference: price.current.grossOre - next.grossOre, details: linePrice(base, net, discountBps) } }
  } catch {
    return { ...price, error: 'Ange ett belopp med högst två decimaler.', change: null }
  }
}
function agreement(flow: BillingFlow, agreementId: unknown) {
  return flow.agreements.find(a => a.id === id(agreementId)) ?? billingFail('AGREEMENT_REQUIRED')
}
function entry(flow: BillingFlow, entryId: unknown) { return flow.entries.find(e => e.id === id(entryId)) ?? billingFail('NOT_FOUND') }
function cost(flow: BillingFlow, costId: unknown) { return flow.costs.find(c => c.id === id(costId)) ?? billingFail('NOT_FOUND') }
export function billingFixedRemaining(flow: BillingFlow, a: BillingAgreement) {
  const latest = [...flow.agreements].reverse().find(v => v.key === a.key) ?? a
  if (latest.mode !== 'fixed' || latest.fixedGrossOre === null) return 0
  const rows = flow.entries.filter(e => !e.superseded && agreement(flow, e.agreementId).key === a.key)
  const reductions = rows.filter(e => e.agreementId === latest.id && e.creditKind === 'reduction').reduce((s, e) => s + e.netOre, 0)
  return billingNet(latest.fixedGrossOre, latest.vatRate) + reductions - plannedNet(flow, a.key) - rows.reduce((s, e) => s + e.netOre - (e.adjustedOre ?? 0), 0)
}
function plannedNet(flow: BillingFlow, key: string) {
  return (flow.plannedPayments ?? []).reduce((sum, p) => sum + (p.key === key ? p.netOre : 0), 0)
}
export function billingSelectionMatches(lines: { netOre: number; vatRate: BillingRate }[]) {
  return billingTotals(lines).grossOre === lines.reduce((s, l) => s + billingTotals([l]).grossOre, 0)
}
function additionKey(key: string) {
  const [kind, order, part, extra] = key.split(':')
  return kind === 'addition' && administrationUuid(order) && administrationUuid(part) && extra === undefined
}
function includedInAddition(ctx: BillingContext, target: string) {
  return ctx.candidates.some(c => c.addition && target === 'change:' + c.addition.optionId)
}
export function billingPlanPart(c: BillingCandidate) {
  if (c.mode !== 'fixed' || c.fixedGrossOre === null) return false
  if (c.addition) return c.group === 'change' && additionKey(c.key) && c.key.split(':')[1] === c.addition.orderId
  return c.group === 'base' && c.key.startsWith('base:payment:')
}
export function billingPlanBalance(flow: BillingFlow, part: BillingCandidate, vatRate: BillingRate) {
  const existing = [...flow.agreements].reverse().find(a => a.key === part.key)
  const planned = flow.plannedPayments?.find(p => p.key === part.key)
  const vat = part.customerVatRate ?? existing?.vatRate ?? planned?.vatRate ?? vatRate
  const remaining = existing ? billingFixedRemaining(flow, existing) : billingNet(part.fixedGrossOre!, vat) - plannedNet(flow, part.key)
  const stale = (existing && existing.fingerprint !== part.fingerprint) || (planned && planned.fingerprint !== part.fingerprint)
  return { vat, fixedVat: !!(part.addition || existing || planned), remaining, stale: !!stale }
}

// Only the portion not already split, reserved or billed can appear as an implicit row.
export function billingUnplannedAmount(part: BillingCandidate, balance: ReturnType<typeof billingPlanBalance>) {
  const { remaining, vat } = balance
  if (remaining <= 0 || !part.fixedGrossOre) return 0
  if (remaining === billingNet(part.fixedGrossOre,vat)) return part.fixedGrossOre
  return billingTotals([{netOre:remaining,vatRate:vat}]).grossOre
}
export function billingCanReturnPayment(flow: BillingFlow, e: BillingEntry) {
  return !!e.fromPlan && !e.superseded && !e.dependsOn && !e.creditsEntryId && !e.costId && e.netOre > 0 &&
    !e.waivedOre && !e.adjustedOre && billingEntryBalance(flow, e).availableOre === e.netOre &&
    !flow.entries.some(r => r.creditsEntryId === e.id || r.dependsOn === e.id)
}
export function billingPosted(flow: BillingFlow, basisId: string, lineId: string) {
  return flow.invoices.flatMap(i => i.lines).filter(l => l.basisId === basisId && l.lineId === lineId).reduce((s, l) => s + l.netOre, 0)
}
export function billingBasisRemaining(flow: BillingFlow, basisId: string, lineId: string) {
  const line = flow.bases.find(b => b.id === basisId && b.status !== 'cancelled')?.lines.find(l => l.id === lineId)
  return line ? line.netOre - billingPosted(flow, basisId, lineId) - flow.releases.filter(r => r.basisId === basisId && r.lineId === lineId).reduce((s, r) => s + r.netOre, 0) : 0
}
export function billingDraftEligible(flow: BillingFlow, b: BillingBasis) {
  return !flow.economyClosed && !b.historical && b.status !== 'cancelled' &&
    b.lines.length > 0 && b.lines[0].vatRate > 0 &&
    b.lines.every(l => l.netOre > 0 && l.vatRate === b.lines[0].vatRate && billingBasisRemaining(flow, b.id, l.id) === l.netOre) &&
    !flow.fortnoxDrafts?.some(d => d.basisId === b.id)
}
export function billingSameSource(a: BillingSupplierSource | undefined, b: BillingSupplierSource) {
  return !!a && a.key === b.key && (a.fingerprint && b.fingerprint ? a.fingerprint === b.fingerprint : a.revision === b.revision) && a.netOre === b.netOre && a.targetKey === b.targetKey
}
// A matching external confirmation settles only the remainder. It never writes
// invoice rows or releases a reservation from the underlying ledger.
export function billingPlanSettlement(flow: BillingFlow, row: BillingEntry, status?: InvoiceStatus) {
  const balance = billingEntryBalance(flow, row)
  let confirmed = 0, cancelled = false, mismatch = false
  for (const basis of flow.bases) {
    if (basis.status === 'cancelled') continue
    const check = status?.checks[basis.id]
    if (!check) continue
    const line = basis.lines.find(l => l.entryId === row.id)
    if (!line) continue
    if (check.state === 'cancelled') { cancelled = true; continue }
    const draft = flow.fortnoxDrafts?.find(d => d.basisId === basis.id)
    // Fortnox returns a separate net amount only when it differs from the basis.
    const matching = draft?.number && draft.number === check.number && check.amountChanged === false &&
      (check.netOre === undefined || check.netOre === billingTotals(basis.lines).netOre)
    if (!matching) { mismatch = true; continue }
    if (check.booked && check.sent) confirmed += billingBasisRemaining(flow, basis.id, line.id)
  }
  return { ...balance, reservedOre: balance.reservedOre - confirmed, invoicedOre: balance.invoicedOre + confirmed,
    cancelled, mismatch }
}
export function billingEntryBalance(flow: BillingFlow, e: BillingEntry): { reservedOre: number; invoicedOre: number; availableOre: number; blocked: boolean } {
  const lines = flow.bases.filter(b => b.status !== 'cancelled').flatMap(b => b.lines.filter(l => l.entryId === e.id).map(l => ({ b, l })))
  const reservedOre = lines.reduce((s, { b, l }) => s + billingBasisRemaining(flow, b.id, l.id), 0)
  const invoicedOre = lines.reduce((s, { b, l }) => s + billingPosted(flow, b.id, l.id), 0)
  const dependency = e.dependsOn ? entry(flow, e.dependsOn) : null
  const blocked = dependency ? billingEntryBalance(flow, dependency).invoicedOre !== dependency.netOre : false
  return { reservedOre, invoicedOre, availableOre: blocked || e.superseded ? 0 : e.netOre - e.waivedOre - (e.adjustedOre ?? 0) - reservedOre - invoicedOre, blocked }
}
export function billingPurchaseNet(internalNetOre: number, markupPercent: number) {
  return billingRound(BigInt(internalNetOre) * BigInt(10000 + Math.round(markupPercent * 100)), BigInt(10000))
}

export function billingCostCharge(c: BillingCost, a: BillingAgreement): number {
  if (a.mode === 'fixed') return billingFail('FIXED_COST')
  if (c.kind === 'hours') {
    if (a.hourlyGrossOre === null || c.hoursUnits === null) return billingFail('TERMS_REQUIRED')
    return billingRound(BigInt(c.hoursUnits) * BigInt(a.hourlyGrossOre) * BigInt(100), BigInt(10000) * BigInt(100 + a.vatRate))
  }
  if (c.internalNetOre === null || a.markupPercent === null) return billingFail('TERMS_REQUIRED')
  return billingPurchaseNet(c.internalNetOre, a.markupPercent)
}
export function billingBudget(flow: BillingFlow, key: string, remainingOre?: number) {
  const a = [...flow.agreements].reverse().find(v => v.key === key)
  if (!a || a.mode !== 'budget' || a.budgetGrossOre === null) return null
  const budgetOre = billingNet(a.budgetGrossOre, a.vatRate)
  const accruedOre = flow.entries.filter(e => !e.superseded && agreement(flow, e.agreementId).key === key).reduce((s, e) => s + e.netOre - (e.adjustedOre ?? 0), 0)
  const review = [...flow.reviews].reverse().find(r => r.agreementKey === key)
  const remaining = remainingOre ?? review?.remainingOre ?? 0, forecastOre = accruedOre + remaining
  return { budgetOre, accruedOre, forecastOre, remainingOre: remaining, remainingKnown: remainingOre !== undefined || !!review, needsReview: accruedOre >= Math.ceil(budgetOre * .8) || forecastOre > budgetOre, review,
    covered: Boolean(review && review.reviewedForecastOre >= forecastOre) }
}
function requireOpen(flow: BillingFlow) { if (flow.economyClosed) billingFail('ECONOMY_CLOSED') }
export function billingTargetCompatible(targetKey: string, a: Pick<BillingCandidate, 'key' | 'group' | 'mode'>) {
  if (a.key.startsWith('base:other:')) return targetKey === 'base:other' && a.group === 'base' && a.mode === 'running'
  if (targetKey === 'base:other' && a.group === 'base' && a.mode === 'budget') return true
  return targetKey === a.key || a.key.startsWith(targetKey + ':') || targetKey === 'base:common' && a.group === 'base' || a.group === 'base' && (a.key === 'base:running' || a.mode === 'fixed' && (a.key === 'base:total' || a.key.startsWith('base:payment:'))) && targetKey.startsWith('base:')
}
export function billingMatchesTarget(s: BillingSupplierSource, a: BillingAgreement) {
  if (s.customerBilling?.mode === 'none' || s.customerBilling?.mode === 'pending') return false
  if (s.customerBilling?.mode === 'separate' || a.group === 'separate') return s.customerBilling?.mode === 'separate' && a.group === 'separate' && a.supplierKey === s.key && a.key === `separate:${s.key}`
  if (s.customerBilling?.mode === 'fixed' && a.mode !== 'fixed') return false
  if (s.customerBilling?.version === 2 && s.customerBilling.mode === 'agreement' && (a.mode === 'fixed' || a.key !== s.customerBilling.agreementKey || a.fingerprint !== s.customerBilling.fingerprint)) return false
  return billingTargetCompatible(s.targetKey, a)
}
function costOrigin(flow: BillingFlow, e: BillingEntry): string | null {
  if (e.costId) return e.costId
  const credit = e.creditsEntryId ? entry(flow, e.creditsEntryId) : e.dependsOn ? entry(flow, e.dependsOn) : null
  return credit ? costOrigin(flow, credit) : null
}
export function billingBasisSuppliers(flow: BillingFlow, basis: BillingBasis) {
  const invoices = new Map<string, BillingSupplierSource[]>()
  for (const line of basis.lines) {
    const item = entry(flow, line.entryId)
    if (agreement(flow, item.agreementId).mode === 'fixed') continue
    const origin = costOrigin(flow, item)
    const source = origin && flow.costs.find(c => c.id === origin)?.supplier
    if (!source) continue
    const group = invoices.get(source.invoiceId) ?? []
    if (!group.some(s => s.key === source.key)) group.push(source)
    invoices.set(source.invoiceId, group)
  }
  return invoices
}

export function billingSupplierLabel(source: BillingSupplierSource) {
  // Older frozen costs stored "supplier / invoice number / allocation description".
  const [name, number] = source.title.split(' / ', 2)
  const supplier = source.supplierName || name, invoice = source.invoiceNumber || number
  return invoice ? supplier + ' · Faktura ' + invoice : supplier
}

function entryDetails(flow: BillingFlow, e: BillingEntry, net: number): BillingLineDetails {
  const source = flow.costs.find(c => c.id === e.costId)?.supplier
  const details: BillingLineDetails = {}
  if (source) details.supplierLabel = billingSupplierLabel(source)
  // A partial reservation is not a discount. Never repeat the entire cost on
  // each instalment or treat a later release as a price reduction.
  if (net !== e.netOre - e.waivedOre - (e.adjustedOre ?? 0)) return { ...details, partial: true }
  const base = entryPriceBase(flow, e)
  if (base.markupBps !== null || e.waivedOre) {
    details.price = linePrice(base, net, flow.discountBps?.[e.id] ?? null)
  }
  return details
}

export function billingPdfDetails(flow: BillingFlow, basis: BillingBasis, suppliers: BillingSupplierSource[] = []): BillingPdfLineDetails[] {
  return basis.lines.map(line => {
    const e = entry(flow, line.entryId)
    const details = line.details ?? entryDetails(flow, e, line.netOre)
    if (!line.details && flow.bases.some(b => b.id !== basis.id && b.status !== 'cancelled' && b.lines.some(l => l.entryId === e.id))) {
      delete details.price
      details.partial = true
    }
    const source = flow.costs.find(c => c.id === e.costId)?.supplier
    if (!source || !details.supplierLabel) return details
    // Older cost snapshots only hold the allocation. Never infer the invoice
    // total from the project's allocations or from a changed supplier invoice.
    const live = source.invoiceNetOre == null ? suppliers.find(s => s.key === source.key) : undefined
    const invoiceNetOre = source.invoiceNetOre ?? (live && billingSameSource(live, source) ? live.invoiceNetOre : undefined)
    return { ...details, invoiceId: source.invoiceId, invoiceNetOre }
  })
}

function creditRoom(flow: BillingFlow, costId: string) {
  const entries = flow.entries.filter(e => !e.superseded && costOrigin(flow, e) === costId)
  return entries.reduce((s, e) => s + (e.netOre > 0 ? billingEntryBalance(flow, e).invoicedOre : e.netOre - e.waivedOre), 0)
}
function unique(flow: BillingFlow, value: unknown) {
  const uuid = id(value)
  if ([...(flow.plannedPayments ?? []), ...flow.agreements, ...flow.costs, ...flow.entries, ...flow.bases, ...flow.invoices].some(v => v.id === uuid)) billingFail('DUPLICATE')
  return uuid
}
function proof(v: unknown) { return text(v, 2000, true) }
function liveSeparateAgreement(a: BillingAgreement, ctx: BillingContext) {
  if (a.group === 'separate' && !ctx.candidates.some(c => c.key === a.key && c.fingerprint === a.fingerprint)) billingFail('SOURCE_CHANGED')
}

export function billingSupplierDefaults(flow: BillingFlow) {
  const defaults = new Map<string, BillingAgreement>()
  for (const [targetKey, agreementId] of Object.entries(flow.supplierDefaults ?? {})) {
    const a = agreement(flow, agreementId)
    if (a.group !== 'separate' || ['base:common', 'base:other'].includes(targetKey) ||
      !flow.costs.some(c => c.agreementId === a.id && c.supplier?.targetKey === targetKey)) billingFail()
    defaults.set(targetKey, a)
  }
  return defaults
}

// Only explicit billing decisions can enter a batch. A matching contract alone
// does not imply that the customer should be charged for a purchase.
export function billingSupplierQueue(flow: BillingFlow, ctx: BillingContext, rates: Record<string, BillingRate> = {}) {
  const costs = new Map(flow.costs.map(c => [c.supplier?.key, c]))
  const agreements = new Map(flow.agreements.map(a => [a.key, a]))
  const candidates = new Map(ctx.candidates.map(c => [c.key, c]))
  const defaults = billingSupplierDefaults(flow)
  const protectedEntries = new Set(flow.bases.filter(b => b.status !== 'cancelled').flatMap(b => b.lines.map(l => l.entryId)))
  return ctx.suppliers.map(source => {
    const choice = source.customerBilling, used = costs.get(source.key)
    const separate = choice?.mode === 'separate'
    const key = separate ? 'separate:' + source.key : choice?.mode === 'agreement' && choice.version === 2 ? choice.agreementKey : ''
    const candidate = candidates.get(key), latest = agreements.get(key)
    const registered = latest && latest.fingerprint === candidate?.fingerprint && billingMatchesTarget(source, latest) ? latest : undefined
    const preset = defaults.get(source.targetKey)
    const reuse = separate && preset && preset.evidence === choice.evidence && preset.vatRate === choice.vatRate &&
      preset.markupPercent === choice.markupPercent ? preset : undefined
    const issues = supplierCustomerBillingIssues(choice)
    if (includedInAddition(ctx, source.targetKey)) issues.push('Ingår i godkänt tillägg. Fakturera via betalningsplanen.')
    if (!source.reviewed) issues.push('Kontrollera fakturans status och momentfördelning.')
    if (!source.original) issues.push('Original saknas.')
    if (!invoiceBasisDate(source.date)) issues.push('Kontrollera fakturadatum.')
    if (!source.netOre) issues.push('Beloppet är noll.')
    if (choice?.mode === 'pending') issues.push('Bedöm kunddebitering.')
    else if (!key) issues.push('Välj kunddebitering.')
    else if (separate && candidate && candidate.conditions !== choice.evidence) issues.push('Kontrollera ändrade villkor.')
    else if (!separate && (!candidate || choice?.version !== 2 || choice.mode !== 'agreement' || candidate.fingerprint !== choice.fingerprint ||
      !billingTargetCompatible(source.targetKey, candidate))) issues.push('Kontrollera vald prisgrund.')
    else if (!candidate && !issues.length) issues.push('Kontrollera överenskommelsen.')
    const markup = candidate?.markupPercent
    if (candidate && (candidate.mode === 'fixed' || markup == null)) issues.push('Löpande pris saknas.')
    let charge: number | null = null
    if (markup != null) {
      try { charge = billingPurchaseNet(source.netOre, markup) }
      catch { issues.push('Kontrollera belopp och påslag.') }
    }
    // Only a single, wholly unused supplier charge can follow changed terms.
    // A cancelled basis is history, not a reservation. Never rewrite its entry.
    const active = used ? flow.entries.filter(e => !e.superseded && e.costId === used.id) : []
    const old = active.length === 1 ? active[0] : undefined
    const prior = used && flow.agreements.find(a => a.id === used.agreementId)
    const changed = !!used?.supplier && (!billingSameSource(source, used.supplier) || !source.reviewed ||
      prior?.group === 'separate' && prior.fingerprint !== candidate?.fingerprint)
    const replace = changed && old && used?.reviewed && !used.waived && !old.adjustedOre && !old.dependsOn &&
      !protectedEntries.has(old.id) && old.netOre !== old.waivedOre && prior?.mode !== 'fixed' ? old : undefined
    const excluded = source.legacy || !!used && !replace || choice?.mode === 'none' || choice?.mode === 'fixed'
    const ready = !excluded && !issues.length && !!charge
    // Same editable default as the manual agreement dialog, never the supplier's VAT.
    const vatRate = registered?.vatRate ?? candidate?.customerVatRate ?? (candidate && !separate ? rates[key] ?? 25 : undefined)
    const discountBps = replace && flow.discountBps?.[replace.id]
    const discountAmount = replace && flow.discountAmounts?.[replace.id]
    let waiver = 0
    if (charge && replace?.waivedOre && sameSign(charge, replace.netOre) && markup != null) {
      if (discountBps || discountAmount) {
        const after = source.netOre - (discountBps ? percentOf(source.netOre, discountBps) : Math.sign(charge) * discountAmount!)
        const reduced = after + percentOf(after, Math.round(markup * 100))
        if (sameSign(reduced, charge)) waiver = charge - reduced
      } else if (vatRate === replace.vatRate && used?.internalNetOre === source.netOre) {
        // Existing exact final prices (including older negotiated discounts) are ceilings.
        const final = replace.netOre - replace.waivedOre
        if (Math.abs(final) <= Math.abs(charge)) waiver = charge - final
      }
    }
    const preview: BillingEntry | undefined = ready && charge && candidate && vatRate !== undefined ? {
      id: 'supplier:' + source.key, agreementId: registered?.id ?? '', costId: null,
      description: separate ? candidate.title : source.title, date: source.date, vatRate,
      netOre: charge, waivedOre: waiver, dependsOn: null, creditsEntryId: null, creditKind: null, superseded: false,
    } : undefined
    return { source, candidate, registered, reuse, used, issues, excluded, charge, ready: !!preview, preview, replace, changed }
  })
}

export type SupplierQueueRow = ReturnType<typeof billingSupplierQueue>[number]

function supplierTerms(candidate: BillingCandidate, id: string, version: number, vatRate: BillingRate): BillingAgreement {
  const evidence = candidate.group === 'separate' ? text(candidate.conditions, 2000) : proof(candidate.reference + ' · ' + candidate.title)
  return { ...candidate, id, version, vatRate, evidence, supplierDecision: true }
}

export function supplierBudgetChecks(flow: BillingFlow, rows: SupplierQueueRow[], newIds = new Map<string, string>()) {
  const pending = rows.filter(r => r.preview && r.candidate?.mode === 'budget')
  if (!pending.length) return []
  const removed = new Set(rows.map(r => r.replace?.id))
  const agreements = new Map<string, BillingAgreement>()
  const projection = { ...flow, agreements: [...flow.agreements], entries: flow.entries.filter(e => !removed.has(e.id)) }
  for (const row of pending) {
    const candidate = row.candidate!, preview = row.preview!
    let terms = row.registered ?? agreements.get(candidate.key)
    if (!terms) {
      terms = supplierTerms(candidate, newIds.get(candidate.key) ?? row.source.allocationId, 1, preview.vatRate)
      projection.agreements.push(terms)
    }
    agreements.set(candidate.key, terms)
    projection.entries.push({ ...preview, agreementId: terms.id })
  }
  return [...agreements.values()].flatMap(a => {
    const budget = billingBudget(projection, a.key)
    return budget?.needsReview && !budget.covered ? [{ agreement: a, budget }] : []
  })
}

// Projections have no persistent identity. Only the server can turn a selected
// source into a reviewed charge, together with a price adjustment or reservation.
export function billingWorklist(flow: BillingFlow, ctx: BillingContext, rates?: Record<string, BillingRate>) {
  const suppliers = billingSupplierQueue(flow, ctx, rates)
  const linked = new Map(suppliers.filter(r => r.used).map(r => [r.used!.id, r]))
  const rows = suppliers.flatMap(row => row.preview ? [{ entry: row.preview, supplier: row, draft: true, stale: false }] : [])
  const existing = flow.entries.flatMap(entry => {
    if (entry.superseded) return []
    const supplier = entry.costId ? linked.get(entry.costId) : undefined
    if (supplier?.replace?.id === entry.id) return []
    const missing = !supplier && flow.costs.some(c => c.id === entry.costId && c.supplier)
    return [{ entry, supplier, draft: false, stale: missing || !!supplier?.changed }]
  })
  const items = [...rows, ...existing].map(item => {
    const balance = billingEntryBalance(flow, item.entry)
    return { ...item, ...balance, availableOre: item.stale ? 0 : balance.availableOre }
  })
  return { suppliers, items }
}

export type PurchaseSelection = { invoiceId: string; revision: number; availableOre: number }[]

// Match the exact purchases and amounts shown in Inköp, using only this project's worklist.
export function billingPurchaseSelection(list: ReturnType<typeof billingWorklist>, selection: PurchaseSelection) {
  const lines = selection.flatMap(purchase => {
    const items = list.items.filter(i => i.supplier?.source.invoiceId === purchase.invoiceId && i.availableOre)
    if (!items.length || items.some(i => i.supplier!.source.revision !== purchase.revision) ||
        items.reduce((sum, i) => sum + i.availableOre, 0) !== purchase.availableOre) billingFail('SOURCE_CHANGED')
    return items
  })
  if (!lines.length || new Set(lines.map(i => i.entry.id)).size !== lines.length) billingFail('DUPLICATE')
  if (lines.length > 100) billingFail('LIMIT')
  if (lines.some(i => Math.sign(i.availableOre) !== Math.sign(lines[0].availableOre))) billingFail('CREDIT_SEPARATE')
  return lines
}

export function applyBillingCommand(previous: BillingFlow, input: unknown, ctx: BillingContext, now: string): BillingFlow {
  if (!ctx.canManage || ctx.cancelled) billingFail('FORBIDDEN')
  const flow = structuredClone(previous), action = object(input)
  // Preview and save run the same transition on a copy. No intermediate queue is persisted.
  if (action.planned !== undefined) {
    if (action.operation !== 'reserve_basis' || action.supplierReview !== undefined ||
        !Array.isArray(action.planned) || !Array.isArray(action.lines)) billingFail()
    const amounts = new Map(action.lines.map(raw => {
      const line = object(raw)
      return [id(line.entryId), line.netOre] as const
    }))
    if (!action.planned.length || action.planned.length > 100) billingFail()
    for (const raw of action.planned) {
      const line = object(raw)
      if (line.agreed !== undefined) {
        const source = object(line.agreed)
        const part = planSource(ctx, source.key, source.fingerprint)
        const balance = billingPlanBalance(flow,part,rate(source.vatRate))
        if (balance.stale || balance.remaining !== amounts.get(id(line.id))) billingFail('SOURCE_CHANGED')
        // Create the temporary row on the review copy, never on a list read or selection.
        applyStep(flow,{operation:'save_planned_payment',id:line.id,key:part.key,fingerprint:part.fingerprint,
          description:part.title,date:source.date,vatRate:source.vatRate,grossOre:billingUnplannedAmount(part,balance)},ctx,now)
      }
      const payment = flow.plannedPayments?.find(p => p.id === line.id)
      if (!payment || amounts.get(payment.id) !== payment.netOre) billingFail('SOURCE_CHANGED')
    }
    applyStep(flow, { operation: 'queue_planned_payments', lines: action.planned, basisDate:action.date }, ctx, now)
  }
  const combined = action.supplierReview !== undefined
  if (combined && action.operation !== 'reserve_basis' && action.operation !== 'waive_entry') billingFail()
  if (action.operation === 'review_suppliers' || combined) {
    const cmd = combined ? object(action.supplierReview) : action
    requireOpen(flow)
    // Saving a basis is itself the decision. Standalone reviews and price cuts still need confirmation.
    if (!(action.operation === 'reserve_basis' && cmd.confirmed === undefined) && cmd.confirmed !== true) billingFail('CONFIRM_REQUIRED')
    if (!Array.isArray(cmd.lines) || !cmd.lines.length || cmd.lines.length > 100) billingFail()
    const rates: Record<string, BillingRate> = {}
    if (cmd.rates !== undefined) for (const [key, value] of Object.entries(object(cmd.rates))) {
      if (!ctx.candidates.some(c => c.key === key && c.group !== 'separate' && c.mode !== 'fixed')) billingFail()
      rates[key] = rate(value)
    }
    const queue = new Map(billingSupplierQueue(flow, ctx, rates).map(r => [r.source.key, r]))
    const createdTerms = new Map<string, BillingAgreement>()
    const remembered = new Set<string>()
    let sign = 0
    for (const raw of cmd.lines) {
      const line = object(raw), key = text(line.key, 100, true)
      const row = queue.get(key)
      if (!row?.ready || !row.candidate || !row.charge || row.charge !== line.charge || row.source.revision !== line.revision) billingFail('SOURCE_CHANGED')
      queue.delete(key)
      const { source, candidate, registered, reuse } = row
      if (combined) {
        const included = action.operation === 'waive_entry' ? action.id === line.entryId :
          Array.isArray(action.lines) && action.lines.some(v => object(v).entryId === line.entryId)
        if (!included || line.availableOre !== row.charge - row.preview!.waivedOre) billingFail('SOURCE_CHANGED')
      }
      if (row.replace) {
        if (!combined || !row.used || line.replaces !== row.replace.id || line.costId !== row.used.id) billingFail('SOURCE_CHANGED')
        applyStep(flow, { operation: 'unreview_cost', id: row.used.id, reason: 'Ändrade uppgifter på leverantörsfakturan' }, ctx, now)
        const oldTarget = row.used.supplier!.targetKey
        if (flow.supplierDefaults?.[oldTarget] === row.used.agreementId && (oldTarget !== source.targetKey || registered?.id !== row.used.agreementId)) {
          delete flow.supplierDefaults[oldTarget]
        }
      } else if (line.replaces || row.used) billingFail('SOURCE_CHANGED')
      if (sign && sign !== Math.sign(source.netOre)) billingFail('CREDIT_SEPARATE')
      sign = Math.sign(source.netOre)
      let a = registered ?? createdTerms.get(candidate.key)
      if (!a) {
        if (candidate.group !== 'separate' || cmd.supplierDecision === true) {
          // Record the user's explicit supplier choice, not an invented customer approval.
          const version = flow.agreements.filter(v => v.key === candidate.key).length + 1
          a = supplierTerms(candidate, unique(flow, line.agreementId), version, row.preview!.vatRate)
          flow.agreements.push(a)
        } else {
          applyStep(flow, { operation: 'register_agreement', id: line.agreementId, key: candidate.key, fingerprint: candidate.fingerprint,
            vatRate: candidate.customerVatRate, evidence: candidate.conditions,
            approvedBy: reuse?.approvedBy ?? cmd.approvedBy, approvedOn: reuse?.approvedOn ?? cmd.approvedOn }, ctx, now)
          a = agreement(flow, line.agreementId)
        }
        createdTerms.set(candidate.key, a)
      }
      if (line.remember === true) {
        if (a.group !== 'separate' || !source.targetTitle || ['base:common', 'base:other'].includes(source.targetKey) || remembered.has(source.targetKey)) billingFail()
        remembered.add(source.targetKey)
        flow.supplierDefaults = { ...flow.supplierDefaults, [source.targetKey]: a.id }
      }
      applyStep(flow, { operation: 'save_cost', id: line.costId, supplierKey: key, agreementId: a.id, kind: 'purchase',
        date: source.date, description: a.group === 'separate' ? a.title : source.title, evidence: row.used?.evidence ?? '', missingEvidenceReason: '' }, ctx, now)
      applyStep(flow, { operation: 'review_cost', id: line.costId, confirmed: true }, ctx, now)
      applyStep(flow, { operation: 'create_entry', id: line.entryId, costId: line.costId, agreementId: a.id, date: cmd.date, reason: cmd.reason }, ctx, now)
      const created = entry(flow, line.entryId)
      if (created.netOre !== row.charge) billingFail('SOURCE_CHANGED')
      if (row.replace && row.preview?.waivedOre) {
        created.waivedOre = row.preview.waivedOre
        if (flow.discountBps?.[row.replace.id]) flow.discountBps[created.id] = flow.discountBps[row.replace.id]
        if (flow.discountAmounts?.[row.replace.id]) flow.discountAmounts[created.id] = flow.discountAmounts[row.replace.id]
      }
    }
    if (combined && action.budgetChecks !== undefined) {
      if (action.operation !== 'reserve_basis' || !Array.isArray(action.budgetChecks) || action.budgetChecks.length > cmd.lines.length) billingFail()
      const selected = new Set(cmd.lines.map(v => entry(flow, object(v).entryId).agreementId))
      for (const raw of action.budgetChecks) {
        const check = object(raw)
        if (!selected.delete(id(check.agreementId))) billingFail()
        applyStep(flow, { ...check, operation: 'budget_review', date: action.date }, ctx, now)
      }
    }
    if (combined) applyStep(flow, action, ctx, now)
  } else if (action.operation === 'forget_supplier_default') {
    const cmd = action
    requireOpen(flow)
    const targetKey = text(cmd.targetKey, 100, true)
    if (!flow.supplierDefaults?.[targetKey] || flow.supplierDefaults[targetKey] !== id(cmd.agreementId)) billingFail('SOURCE_CHANGED')
    delete flow.supplierDefaults[targetKey]
  } else applyStep(flow, action, ctx, now)
  billingValidateFlow(flow)
  return flow
}

function appendAgreement(flow: BillingFlow, a: BillingAgreement, ctx: BillingContext) {
  if (flow.plannedPayments?.some(p => p.key === a.key && (p.vatRate !== a.vatRate || p.fingerprint !== a.fingerprint))) billingFail('SOURCE_CHANGED')
  flow.agreements.push(a)
  // Payment-plan rows and fixed work rows share the base-contract ceiling.
  if (ctx.baseFixedGrossOre !== null) {
    const latest = new Map(flow.agreements.map(v => [v.key, v]))
    const fixed = [...latest.values()].filter(v => v.group === 'base' && v.mode === 'fixed').reduce((s, v) => s + (v.fixedGrossOre ?? 0), 0)
    if (fixed > ctx.baseFixedGrossOre) billingFail('BASE_LIMIT')
  }
}

function planSource(ctx: BillingContext, key: unknown, fingerprint: unknown) {
  const part = ctx.candidates.find(c => c.key === key && billingPlanPart(c))
  if (!part || (!part.addition && !ctx.paymentPlanVersion) || part.fingerprint !== fingerprint) return billingFail('SOURCE_CHANGED')
  if (part.addition?.customerId && part.addition.customerId !== ctx.customerId) billingFail('ORDER_RECIPIENT')
  return part
}
// New document versions must not reset balances on the same order.
function checkAddition(flow: BillingFlow, ctx: BillingContext, part: BillingCandidate) {
  const order = part.addition
  if (!order) return
  const parts = ctx.candidates.filter(c => c.addition?.orderId === order.orderId)
  const isMine = (key: string) => key.startsWith('addition:' + order.orderId + ':')
  if (parts.reduce((sum,c) => sum + (c.fixedGrossOre ?? 0), 0) !== order.totalOre ||
      parts.some(c => c.addition!.version !== order.version || c.addition!.totalOre !== order.totalOre) ||
      [...flow.agreements, ...(flow.plannedPayments ?? [])].some(v => isMine(v.key) &&
        !parts.some(c => c.key === v.key && c.fingerprint === v.fingerprint))) billingFail('SOURCE_CHANGED')
  const target = 'change:' + order.optionId
  const overlapping = flow.entries.some(e => !e.superseded && e.netOre > e.waivedOre && (
    agreement(flow,e.agreementId).key.startsWith(target + ':') ||
    (e.costId && cost(flow,e.costId).supplier?.targetKey === target)))
  if (overlapping || ctx.suppliers.some(s => s.targetKey === target && s.legacy)) billingFail('ADDITION_OVERLAP')
}

function takePayment(flow: BillingFlow, value: unknown) {
  const paymentId = id(value)
  const p = flow.plannedPayments?.find(row => row.id === paymentId) ?? billingFail('NOT_FOUND')
  flow.plannedPayments = flow.plannedPayments!.filter(row => row !== p)
  return p
}

// Single and bulk actions use the same checks on one private copy, committed
// with the existing revision and source hash only after every step succeeds.
function applyStep(flow: BillingFlow, cmd: Record<string, unknown>, ctx: BillingContext, now: string, fromPaymentPlan = false) {
  const op = text(cmd.operation, 40, true)
  if (op === 'confirm_legacy') {
    flow.legacyNote = proof(cmd.note); flow.legacyConfirmed = true
    return flow
  }
  if (op !== 'reopen_economy' && op !== 'save_cost' && op !== 'match_supplier') requireOpen(flow)
  if (ctx.legacyCount && !flow.legacyConfirmed && !['save_cost', 'register_agreement', 'record_opening_invoice'].includes(op)) billingFail('LEGACY_REVIEW')
  if (op === 'save_planned_payment') {
    const part = planSource(ctx, cmd.key, cmd.fingerprint)
    checkAddition(flow, ctx, part)
    const pid = cmd.edit === true ? takePayment(flow, cmd.id).id : unique(flow, cmd.id)
    const vatRate = rate(cmd.vatRate), gross = amount(cmd.grossOre), netOre = billingNet(gross, vatRate)
    const balance = billingPlanBalance(flow, part, vatRate)
    if (balance.stale || balance.vat !== vatRate) billingFail('SOURCE_CHANGED')
    if (!netOre || netOre > balance.remaining) billingFail('PRICE_LIMIT')
    if (part.addition && gross !== part.fixedGrossOre) billingFail('PRICE_LIMIT')
    if (billingTotals([{ netOre, vatRate }]).grossOre !== gross) billingFail('PLAN_ROUNDING')
    const payment = { id: pid, key: part.key, fingerprint: part.fingerprint, netOre, vatRate, date: cmd.date === '' ? '' : date(cmd.date), description: text(cmd.description, 1500, true) }
    flow.plannedPayments = [...(flow.plannedPayments ?? []), payment]
  } else if (op === 'remove_planned_payment') {
    takePayment(flow, cmd.id)
  } else if (op === 'queue_planned_payments') {
    if (!Array.isArray(cmd.lines) || !cmd.lines.length || cmd.lines.length > 100) billingFail()
    for (const raw of cmd.lines) {
      const line = object(raw), payment = takePayment(flow, line.id)
      const part = planSource(ctx, payment.key, payment.fingerprint)
      checkAddition(flow, ctx, part)
      let a = [...flow.agreements].reverse().find(v => v.key === part.key)
      if (!a) {
        // Use the frozen contract as the source, without inventing a customer approval.
        a = { ...part, id: unique(flow, line.agreementId), version: 1, vatRate: payment.vatRate,
          evidence: part.reference, paymentPlanDecision: true }
        appendAgreement(flow, a, ctx)
      }
      if (a.fingerprint !== payment.fingerprint || a.vatRate !== payment.vatRate) billingFail('SOURCE_CHANGED')
      applyStep(flow, { operation: 'create_entry', id: payment.id, agreementId: a.id, netOre: payment.netOre,
        description: part.addition && !payment.description.startsWith(part.title)
          ? part.title + ' · ' + payment.description : payment.description, date: payment.date || cmd.basisDate, fulfilled: 'Vald i betalningsplanen' }, ctx, now, true)
      const row = entry(flow, payment.id)
      row.fromPlan = true
      if (!payment.date) row.undatedPlan = true
    }
  } else if (op === 'return_planned_payment') {
    const e = entry(flow, cmd.id), a = agreement(flow, e.agreementId)
    planSource(ctx, a.key, a.fingerprint)
    if (!billingCanReturnPayment(flow, e)) billingFail('BALANCE')
    e.superseded = true
    const payment = { id: unique(flow, cmd.newId), key: a.key, fingerprint: a.fingerprint, description: e.description, date: e.undatedPlan ? '' : e.date, vatRate: e.vatRate, netOre: e.netOre }
    flow.plannedPayments = [...(flow.plannedPayments ?? []), payment]
  } else if (op === 'register_agreement') {
    const candidate = ctx.candidates.find(v => v.key === cmd.key && !v.key.startsWith('base:other:')) ?? billingFail('AGREEMENT_REQUIRED')
    if (candidate.addition) billingFail('AGREEMENT_REQUIRED')
    if (candidate.fingerprint !== cmd.fingerprint) billingFail('SOURCE_CHANGED')
    const existing = flow.agreements.filter(a => a.key === candidate.key)
    const version = existing.length + 1
    if (existing.at(-1)?.fingerprint === candidate.fingerprint) billingFail('DUPLICATE')
    const a: BillingAgreement = { ...candidate, id: unique(flow, cmd.id), version, vatRate: rate(cmd.vatRate), evidence: proof(cmd.evidence), approvedBy: text(cmd.approvedBy, 250, true), approvedOn: date(cmd.approvedOn) }
    if (a.group === 'separate' && a.vatRate !== candidate.customerVatRate) billingFail('SOURCE_CHANGED')
    if (a.mode === 'fixed' && a.fixedGrossOre === null) billingFail('TERMS_REQUIRED')
    appendAgreement(flow, a, ctx)
  } else if (op === 'save_cost') {
    const old = flow.costs.find(c => c.id === cmd.id)
    if (old && (old.reviewed || flow.entries.some(e => e.costId === old.id && !e.superseded))) billingFail('SOURCE_IN_USE')
    if (old?.supplier && cmd.supplierKey !== old.supplier.key) billingFail('SOURCE_IN_USE')
    const a = agreement(flow, cmd.agreementId), kind = cmd.kind
    liveSeparateAgreement(a, ctx)
    if (kind !== 'purchase' && kind !== 'hours') billingFail()
    const supplier = cmd.supplierKey ? ctx.suppliers.find(s => s.key === cmd.supplierKey) ?? billingFail('SOURCE_CHANGED') : null
    if (a.group === 'separate' && (kind !== 'purchase' || !supplier || !billingMatchesTarget(supplier, a) || cmd.description !== a.title)) billingFail('SOURCE_CHANGED')
    if (supplier && (supplier.legacy || !billingMatchesTarget(supplier, a) || flow.costs.some(c => c.id !== cmd.id && c.supplier?.key === supplier.key))) billingFail('SOURCE_IN_USE')
    const c: BillingCost = { id: old?.id ?? unique(flow, cmd.id), agreementId: a.id, kind, description: text(cmd.description, 1500, true), date: date(cmd.date), internalNetOre: supplier ? supplier.netOre : cmd.internalNetOre === null ? null : amount(cmd.internalNetOre),
      hoursUnits: kind === 'hours' ? amount(cmd.hoursUnits) : null, evidence: text(cmd.evidence, 2000), missingEvidenceReason: text(cmd.missingEvidenceReason, 2000), supplier: supplier ? structuredClone(supplier) : null, reviewed: false, waived: false }
    if (kind === 'purchase' && c.internalNetOre === null || kind === 'hours' && (!c.hoursUnits || supplier)) billingFail()
    flow.costs = [...flow.costs.filter(v => v.id !== c.id), c]
    if (flow.economyClosed) flow.economyClosed = false
  } else if (op === 'unreview_cost') {
    const c = cost(flow, cmd.id)
    proof(cmd.reason)
    for (const e of flow.entries.filter(e => e.costId === c.id && !e.superseded)) {
      const b = billingEntryBalance(flow, e)
      if (b.reservedOre || b.invoicedOre) billingFail('SOURCE_IN_USE')
      e.superseded = true
    }
    c.reviewed = false; c.waived = false
  } else if (op === 'waive_cost') {
    const c = cost(flow, cmd.id)
    proof(cmd.reason)
    if (flow.entries.filter(e => e.costId === c.id).some(e => billingEntryBalance(flow, e).availableOre || billingEntryBalance(flow, e).reservedOre)) billingFail('BALANCE')
    c.waived = true
  } else if (op === 'review_cost') {
    const c = cost(flow, cmd.id)
    liveSeparateAgreement(agreement(flow, c.agreementId), ctx)
    if (c.supplier) {
      const live = ctx.suppliers.find(s => s.key === c.supplier!.key)
      if (!billingSameSource(live, c.supplier) || !live!.reviewed || live!.legacy) billingFail('SOURCE_CHANGED')
      c.supplier = structuredClone(live!)
    }
    if (!c.evidence && !c.supplier?.original && !c.missingEvidenceReason) billingFail('EVIDENCE_REQUIRED')
    if (cmd.confirmed !== true) billingFail('CONFIRM_REQUIRED')
    c.reviewed = true
  } else if (op === 'match_supplier') {
    const c = cost(flow, cmd.id), s = ctx.suppliers.find(v => v.key === cmd.supplierKey) ?? billingFail('SOURCE_CHANGED')
    liveSeparateAgreement(agreement(flow, c.agreementId), ctx)
    if (c.kind !== 'purchase' || !billingMatchesTarget(s, agreement(flow, c.agreementId)) || s.legacy || flow.costs.some(v => v.id !== c.id && v.supplier?.key === s.key)) billingFail('SOURCE_IN_USE')
    if (c.supplier && c.supplier.key !== s.key) billingFail('SOURCE_IN_USE')
    proof(cmd.reason)
    for (const e of flow.entries.filter(e => e.costId === c.id && !e.superseded)) {
      const b = billingEntryBalance(flow, e)
      if (b.reservedOre) billingFail('SOURCE_IN_USE')
      if (!b.invoicedOre) e.superseded = true
      else if (b.availableOre) e.adjustedOre = (e.adjustedOre ?? 0) + b.availableOre
    }
    c.supplier = structuredClone(s); c.internalNetOre = s.netOre; c.reviewed = false
    if (flow.economyClosed) flow.economyClosed = false
  } else if (op === 'create_entry') {
    const a = agreement(flow, cmd.agreementId), eid = unique(flow, cmd.id)
    liveSeparateAgreement(a, ctx)
    if (a.addition && !fromPaymentPlan) billingFail('AGREEMENT_REQUIRED')
    let netOre: number, description: string, costId: string | null = null
    if (a.mode === 'fixed') {
      if (cmd.costId) billingFail('FIXED_COST')
      netOre = amount(cmd.netOre); description = text(cmd.description, 1500, true)
      proof(cmd.fulfilled)
      if (netOre > billingFixedRemaining(flow, a)) billingFail('PRICE_LIMIT')
    } else {
      const c = cost(flow, cmd.costId); costId = c.id; description = c.description
      if (c.agreementId !== a.id || !c.reviewed || c.waived) billingFail('NOT_REVIEWED')
      if (c.supplier) {
        const live = ctx.suppliers.find(s => s.key === c.supplier!.key)
        if (!billingSameSource(live, c.supplier) || !live!.reviewed) billingFail('SOURCE_CHANGED')
      }
      netOre = billingCostCharge(c, a) - flow.entries.filter(e => e.costId === c.id && !e.superseded).reduce((s, e) => s + e.netOre - (e.adjustedOre ?? 0), 0)
      if (!netOre && flow.entries.some(e => e.costId === c.id)) billingFail('DUPLICATE')
      if (netOre < 0) { proof(cmd.reason); if (flow.entries.some(e => e.costId === c.id && !e.superseded) && -netOre > creditRoom(flow, c.id)) billingFail('CREDIT_LIMIT') }
    }
    flow.entries.push({ id: eid, agreementId: a.id, costId, description, date: date(cmd.date), netOre, vatRate: a.vatRate, waivedOre: 0, dependsOn: null, creditsEntryId: null, creditKind: null, superseded: false })
  } else if (op === 'credit_entry') {
    const original = entry(flow, cmd.entryId), balance = billingEntryBalance(flow, original)
    const n = amount(cmd.netOre)
    if (original.netOre <= 0 || n <= 0 || n > balance.invoicedOre) billingFail('CREDIT_LIMIT')
    proof(cmd.reason)
    const credited = flow.entries.filter(e => e.creditsEntryId === original.id).reduce((s, e) => s + Math.abs(e.netOre), 0)
    if (credited + n > balance.invoicedOre) billingFail('CREDIT_LIMIT')
    const sourceCostId = costOrigin(flow, original)
    if (sourceCostId && n > creditRoom(flow, sourceCostId)) billingFail('CREDIT_LIMIT')
    const creditId = unique(flow, cmd.id)
    flow.entries.push({ ...original, id: creditId, costId: null, date: date(cmd.date), description: `Kredit: ${proof(cmd.reason)}`, netOre: -n, waivedOre: 0, adjustedOre: 0, dependsOn: null, creditsEntryId: original.id, creditKind: cmd.rebill === true ? 'rebill' : 'reduction' })
    // A replacement is blocked until the actual credit invoice has been registered.
    if (cmd.rebill === true) flow.entries.push({ ...original, id: unique(flow, cmd.replacementId), costId: null, date: date(cmd.date), description: `Omfakturering: ${original.description}`, netOre: n, waivedOre: 0, adjustedOre: 0, dependsOn: creditId, creditsEntryId: null, creditKind: null })
  } else if (op === 'waive_entry') {
    const e = entry(flow, cmd.id), balance = billingEntryBalance(flow, e)
    if (cmd.price === undefined) proof(cmd.reason)
    else text(cmd.reason ?? '', 2000)
    const n = amount(cmd.netOre, true)
    if (flow.discountAmounts) delete flow.discountAmounts[e.id]
    if (cmd.price !== undefined) {
      const input = object(cmd.price)
      if (input.mode !== 'amount' && input.mode !== 'percent' && input.mode !== 'final') billingFail()
      const quote = billingPriceAdjustment(flow, e, text(input.value, 40, true), input.includingVat === true, input.mode)
      if (!quote.change || quote.change.waiver !== n) billingFail('BALANCE')
      if (input.mode === 'amount') flow.discountAmounts = { ...flow.discountAmounts, [e.id]: Math.abs(quote.change.details.discountOre) }
      if (quote.change.details.discountBps !== null) {
        flow.discountBps = { ...flow.discountBps, [e.id]: quote.change.details.discountBps }
      } else if (flow.discountBps) delete flow.discountBps[e.id]
    } else if (flow.discountBps) delete flow.discountBps[e.id]
    if (!sameSign(n, balance.availableOre) || Math.abs(n) > Math.abs(balance.availableOre)) billingFail('BALANCE')
    e.waivedOre += n
  } else if (op === 'reserve_basis') {
    if (!Array.isArray(cmd.lines) || !cmd.lines.length || cmd.lines.length > 100) billingFail()
    const seen = new Set<string>()
    const lines: BillingBasisLine[] = cmd.lines.map(v => {
      const l = object(v), e = entry(flow, l.entryId), balance = billingEntryBalance(flow, e), n = amount(l.netOre, true)
      if (seen.has(e.id) || balance.blocked || !sameSign(n, balance.availableOre) || Math.abs(n) > Math.abs(balance.availableOre)) billingFail('BALANCE')
      seen.add(e.id)
      const a = agreement(flow, e.agreementId), budget = billingBudget(flow, a.key)
      if (e.netOre > 0) liveSeparateAgreement(a, ctx)
      if (e.fromPlan && e.netOre > 0) {
        const part = planSource(ctx, a.key, a.fingerprint)
        checkAddition(flow, ctx, part)
        if (part.addition && n !== balance.availableOre) billingFail('BALANCE')
      }
      if (e.netOre > 0 && !a.addition && ctx.candidates.some(c => c.addition &&
          a.key.startsWith('change:' + c.addition.optionId + ':'))) billingFail('ADDITION_OVERLAP')
      if (budget?.needsReview && !budget.covered) billingFail('BUDGET_REVIEW')
      const c = flow.costs.find(c => c.id === e.costId)
      if (c && !c.reviewed) billingFail('NOT_REVIEWED')
      if (c?.supplier) {
        const live = ctx.suppliers.find(s => s.key === c.supplier!.key)
        if (n > 0 && includedInAddition(ctx, c.supplier.targetKey)) billingFail('ADDITION_OVERLAP')
        if (!billingSameSource(live, c.supplier) || !live!.reviewed) billingFail('SOURCE_CHANGED')
      }
      return { id: id(l.id), entryId: e.id, description: e.description, netOre: n, vatRate: e.vatRate, details: entryDetails(flow, e, n) }
    })
    if (new Set(lines.map(l => l.id)).size !== lines.length) billingFail()
    if (lines.some(l => l.netOre < 0) && lines.some(l => l.netOre > 0)) billingFail('CREDIT_SEPARATE')
    if (lines.some(l => entry(flow,l.entryId).fromPlan) && !billingSelectionMatches(lines)) billingFail('SELECTION_ROUNDING')
    flow.bases.push({ id: unique(flow, cmd.id), version: 1, title: text(cmd.title, 200, true), date: date(cmd.date), issuer: ctx.issuer || billingFail('PARTIES_REQUIRED'), recipient: ctx.recipient || billingFail('PARTIES_REQUIRED'), note: text(cmd.note, 6000), projectTitle: text(ctx.projectTitle || cmd.title, 1500, true), status: 'reserved', lines, exportedAt: null, cancellationReason: '', historical: false })
  } else if (op === 'release_basis') {
    const b = flow.bases.find(b => b.id === id(cmd.id) && b.status !== 'cancelled' && !b.historical) ?? billingFail('NOT_FOUND')
    if (flow.fortnoxDrafts?.some(d => d.basisId === b.id)) billingFail('DRAFT_LOCKED')
    if (cmd.confirmed !== true) billingFail('CONFIRM_REQUIRED')
    const reason = proof(cmd.reason)
    const remaining = b.lines.map(l => ({ l, n: billingBasisRemaining(flow, b.id, l.id) })).filter(v => v.n !== 0)
    if (!remaining.length) billingFail('BALANCE')
    if (!Array.isArray(cmd.releaseIds) || cmd.releaseIds.length !== remaining.length) billingFail()
    remaining.forEach(({ l, n }, i) => flow.releases.push({ id: id((cmd.releaseIds as unknown[])[i]), basisId: b.id, lineId: l.id, netOre: n, reason, date: date(cmd.date) }))
  } else if (op === 'record_opening_invoice') {
    if (!Array.isArray(cmd.lines) || !cmd.lines.length || cmd.lines.length > 100 || cmd.confirmed !== true) billingFail('CONFIRM_REQUIRED')
    const number = text(cmd.number, 100, true), invoiceId = unique(flow, cmd.id), basisId = unique(flow, cmd.basisId), invoiceDate = date(cmd.date), seen = new Set<string>()
    proof(cmd.note)
    if (!ctx.issuer || !ctx.recipient) billingFail('PARTIES_REQUIRED')
    if (flow.invoices.some(i => i.issuer === ctx.issuer && i.number.toLocaleLowerCase('sv') === number.toLocaleLowerCase('sv'))) billingFail('INVOICE_DUPLICATE')
    const lines: BillingBasisLine[] = cmd.lines.map(input => {
      const l = object(input), a = agreement(flow, l.agreementId), n = amount(l.netOre)
      if (a.addition || ctx.candidates.some(c => c.addition && a.key.startsWith('change:' + c.addition.optionId + ':')))
        billingFail('ADDITION_OVERLAP')
      if (a.mode !== 'fixed') billingFail('HISTORY_COST_REQUIRED')
      if (!n || seen.has(a.key)) billingFail(); seen.add(a.key)
      if (a.mode === 'fixed' && n > billingFixedRemaining(flow, a)) billingFail('PRICE_LIMIT')
      const eid = unique(flow, l.entryId)
      flow.entries.push({ id: eid, agreementId: a.id, costId: null, description: `Tidigare fakturerat: ${a.title}`, date: invoiceDate, netOre: n, vatRate: a.vatRate, waivedOre: 0, dependsOn: null, creditsEntryId: null, creditKind: null, superseded: false })
      return { id: id(l.id), entryId: eid, description: flow.entries.at(-1)!.description, netOre: n, vatRate: a.vatRate }
    })
    flow.bases.push({ id: basisId, version: 1, title: `Historisk faktura ${number}`, date: invoiceDate, issuer: ctx.issuer, recipient: ctx.recipient, note: proof(cmd.note), projectTitle: text(ctx.projectTitle || `Historisk faktura ${number}`, 1500, true), status: 'exported', lines, exportedAt: now, cancellationReason: '', historical: true })
    flow.invoices.push({ id: invoiceId, number, date: invoiceDate, issuer: ctx.issuer, kind: 'invoice', externalNetOre: amount(cmd.externalNetOre ?? 0), note: proof(cmd.note), lines: lines.map(l => ({ basisId, lineId: l.id, netOre: l.netOre })) })
  } else if (op === 'cancel_basis' || op === 'export_basis') {
    const b = flow.bases.find(b => b.id === id(cmd.id)) ?? billingFail('NOT_FOUND')
    if (b.status === 'cancelled') billingFail('CANCELLED')
    if (op === 'export_basis') { b.status = 'exported'; b.exportedAt ??= now }
    else {
      if (flow.fortnoxDrafts?.some(d => d.basisId === b.id)) billingFail('DRAFT_LOCKED')
      if (flow.invoices.some(i => i.lines.some(l => l.basisId === b.id))) billingFail('ALREADY_INVOICED')
      if (cmd.confirmed !== true) billingFail('CONFIRM_REQUIRED')
      b.cancellationReason = proof(cmd.reason); b.status = 'cancelled'
    }
  } else if (op === 'register_invoice') {
    if (!Array.isArray(cmd.lines) || !cmd.lines.length || cmd.lines.length > 500) billingFail()
    const number = text(cmd.number, 100, true), issuer = text(cmd.issuer, 1500, true), seen = new Set<string>()
    const recipients = new Set<string>()
    if (flow.invoices.some(i => i.issuer === issuer && i.number.toLocaleLowerCase('sv') === number.toLocaleLowerCase('sv'))) billingFail('INVOICE_DUPLICATE')
    const lines = cmd.lines.map(v => {
      const l = object(v), b = flow.bases.find(b => b.id === id(l.basisId) && b.status !== 'cancelled') ?? billingFail('NOT_FOUND')
      const row = b.lines.find(r => r.id === id(l.lineId)) ?? billingFail('NOT_FOUND'), n = amount(l.netOre, true), remaining = billingBasisRemaining(flow, b.id, row.id), key = `${b.id}:${row.id}`
      if (seen.has(key) || b.issuer !== issuer || !sameSign(n, remaining) || Math.abs(n) > Math.abs(remaining)) billingFail('BALANCE')
      recipients.add(b.recipient)
      if (recipients.size > 1) billingFail('RECIPIENT_MISMATCH')
      seen.add(key)
      return { basisId: b.id, lineId: row.id, netOre: n }
    })
    const kind = cmd.kind
    if (kind !== 'invoice' && kind !== 'credit' || lines.some(l => kind === 'credit' ? l.netOre >= 0 : l.netOre < 0)) billingFail('CREDIT_SEPARATE')
    const externalNetOre = amount(cmd.externalNetOre, true)
    if (externalNetOre && (kind === 'credit' ? externalNetOre > 0 : externalNetOre < 0)) billingFail()
    if (externalNetOre) proof(cmd.note)
    if (cmd.confirmed !== true) billingFail('CONFIRM_REQUIRED')
    flow.invoices.push({ id: unique(flow, cmd.id), number, issuer, date: date(cmd.date), kind, externalNetOre, note: text(cmd.note, 2000), lines })
  } else if (op === 'budget_review') {
    const a = agreement(flow, cmd.agreementId), remainingOre = amount(cmd.remainingOre), budget = billingBudget(flow, a.key, remainingOre)
    if (!budget) billingFail('TERMS_REQUIRED')
    flow.reviews.push({ agreementKey: a.key, date: date(cmd.date), participants: text(cmd.participants, 500, true), decision: proof(cmd.decision), evidence: proof(cmd.evidence), reviewedForecastOre: budget.forecastOre, remainingOre })
  } else if (op === 'close_economy') {
    if (ctx.candidates.some(c => c.addition && !flow.agreements.some(a => a.key === c.key))) billingFail('INCOMPLETE')
    if (flow.plannedPayments?.length || ctx.openQuestions || billingSupplierQueue(flow, ctx).some(r => r.ready) || flow.costs.some(c => !c.reviewed && !c.waived) || flow.entries.filter(e => !e.superseded).some(e => {
      const b = billingEntryBalance(flow, e); return b.availableOre !== 0 || b.reservedOre !== 0 || b.blocked
    })) billingFail('INCOMPLETE')
    for (const c of flow.costs.filter(c => !c.waived)) {
      if (c.supplier && !billingSameSource(ctx.suppliers.find(s => s.key === c.supplier!.key), c.supplier)) billingFail('SOURCE_CHANGED')
      const a = agreement(flow, c.agreementId)
      if (a.mode !== 'fixed' && billingCostCharge(c, a) !== flow.entries.filter(e => e.costId === c.id && !e.superseded).reduce((s, e) => s + e.netOre - (e.adjustedOre ?? 0), 0)) billingFail('INCOMPLETE')
    }
    for (const a of new Map(flow.agreements.map(a => [a.key, a])).values()) {
      if (a.mode !== 'fixed') continue
      const rows = flow.entries.filter(e => !e.superseded && agreement(flow, e.agreementId).key === a.key)
      const reductions = rows.filter(e => e.agreementId === a.id && e.creditKind === 'reduction').reduce((s, e) => s + e.netOre, 0)
      if (rows.reduce((s, e) => s + e.netOre - (e.adjustedOre ?? 0), 0) !== billingNet(a.fixedGrossOre!, a.vatRate) + reductions) billingFail('INCOMPLETE')
    }
    if (cmd.confirmed !== true) billingFail('CONFIRM_REQUIRED')
    flow.economyClosed = true
  } else if (op === 'reopen_economy') { proof(cmd.reason); flow.economyClosed = false }
  else billingFail()
}

export function billingValidateFlow(input: unknown): asserts input is BillingFlow {
  const f = object(input)
  if (f.version !== 1 || typeof f.legacyConfirmed !== 'boolean' || typeof f.economyClosed !== 'boolean') billingFail()
  text(f.legacyNote, 2000)
  const arrays = ['agreements', 'costs', 'entries', 'bases', 'invoices', 'reviews', 'releases'] as const
  for (const key of arrays) if (!Array.isArray(f[key]) || f[key].length > (key === 'costs' || key === 'entries' ? 2000 : 500)) billingFail('LIMIT')
  if (JSON.stringify(f).length > 2_000_000) billingFail('LIMIT')
  const flow = input as BillingFlow, ids = new Set<string>()
  // Only the server draft endpoint creates these reservations. Other commands
  // may settle one with the exact Fortnox number and the whole frozen basis.
  if (flow.fortnoxDrafts !== undefined) {
    if (!Array.isArray(flow.fortnoxDrafts) || flow.fortnoxDrafts.length > flow.bases.length) billingFail()
    const seen = new Set<string>()
    for (const draft of flow.fortnoxDrafts) {
      const basis = flow.bases.find(b => b.id === id(draft.basisId)) ?? billingFail()
      if (seen.has(basis.id) || basis.historical || basis.status !== 'exported' ||
          flow.releases.some(r => r.basisId === basis.id)) billingFail('DRAFT_LOCKED')
      seen.add(basis.id)
      text(draft.reference, 40, true); text(draft.tenantId, 32, true); text(draft.customerNumber, 100, true); text(draft.description, 200, true)
      if (!Number.isSafeInteger(draft.busyUntil) || !['uploading', 'creating', 'year_rejected', 'invoice_rejected', 'attaching', 'ready'].includes(draft.stage) ||
          (draft.projectNumber !== undefined && (typeof draft.projectNumber !== 'string' || !fortnoxDraftProjectPattern.test(draft.projectNumber))) ||
          (draft.externalAttachment !== undefined && (draft.externalAttachment !== true || draft.stage !== 'ready')) ||
          (['year_rejected', 'invoice_rejected'].includes(draft.stage) && draft.busyUntil !== 0) ||
          (draft.archiveFileId !== undefined && (draft.stage === 'uploading' || typeof draft.archiveFileId !== 'string' || !/^[a-zA-Z0-9._-]{1,200}$/.test(draft.archiveFileId))) ||
          (draft.stage === 'uploading' ? draft.fileId !== '' : !text(draft.fileId, 200, true)) ||
          (['attaching', 'ready'].includes(draft.stage) ? !/^[1-9]\d{0,14}$/.test(draft.number) : draft.number !== '')) billingFail()
      for (const invoice of flow.invoices) {
        if (!invoice.lines.some(l => l.basisId === basis.id) && (!draft.number || invoice.number !== draft.number)) continue
        if (draft.stage !== 'ready' || invoice.number !== draft.number || invoice.kind !== 'invoice' || invoice.externalNetOre ||
            invoice.lines.length !== basis.lines.length || !basis.lines.every(l => invoice.lines.some(i =>
              i.basisId === basis.id && i.lineId === l.id && i.netOre === l.netOre))) billingFail('DRAFT_LOCKED')
      }
    }
  }
  if (flow.supplierDefaults !== undefined) { object(flow.supplierDefaults); billingSupplierDefaults(flow) }
  if (flow.discountAmounts !== undefined) {
    for (const [key, discount] of Object.entries(object(flow.discountAmounts))) {
      if (!entry(flow, key).waivedOre || !amount(discount) || flow.discountBps?.[key]) billingFail()
    }
  }
  if (flow.discountBps !== undefined) {
    for (const [key, bps] of Object.entries(object(flow.discountBps))) {
      if (!entry(flow, key).waivedOre || !amount(bps) || Number(bps) > 10000) billingFail()
    }
  }
  if (flow.plannedPayments !== undefined) {
    if (!Array.isArray(flow.plannedPayments) || flow.plannedPayments.length > 500) billingFail('LIMIT')
    for (const p of flow.plannedPayments) {
      if ((!text(p.key, 250, true).startsWith('base:payment:') && !additionKey(p.key)) || !amount(p.netOre)) billingFail()
      text(p.fingerprint, 250, true); text(p.description, 1500, true); rate(p.vatRate)
      if (p.date !== '') date(p.date)
    }
  }
  for (const v of [...(flow.plannedPayments ?? []), ...flow.agreements, ...flow.costs, ...flow.entries, ...flow.bases, ...flow.invoices]) {
    if (ids.has(id(v.id))) billingFail('DUPLICATE'); ids.add(v.id)
  }
  for (const a of flow.agreements) {
    text(a.key, 250, true); text(a.title, 1500, true); rate(a.vatRate)
    if (a.addition && (a.paymentPlanDecision !== true || a.customerVatRate !== a.vatRate)) billingFail()
    text(a.evidence, 2000, a.group !== 'separate' || a.supplierDecision !== true)
    if (a.paymentPlanDecision === true) {
      if (!billingPlanPart(a) || a.supplierDecision !== undefined || a.approvedBy !== undefined || a.approvedOn !== undefined) billingFail()
    } else if (a.supplierDecision === true) {
      if (a.mode === 'fixed' || a.markupPercent === null || a.approvedBy !== undefined || a.approvedOn !== undefined) billingFail()
    } else { proof(a.approvedBy); date(a.approvedOn) }
    if (!['fixed', 'running', 'budget'].includes(a.mode) || !['base', 'change', 'separate'].includes(a.group) || !Number.isInteger(a.version) || a.version < 1) billingFail()
    if (a.group === 'separate' && (a.mode !== 'running' || !a.supplierKey || a.key !== `separate:${a.supplierKey}` || a.vatRate !== a.customerVatRate || a.fixedGrossOre !== null || a.hourlyGrossOre !== null || a.budgetGrossOre !== null || a.markupPercent === null)) billingFail()
    for (const v of [a.fixedGrossOre, a.hourlyGrossOre, a.budgetGrossOre]) if (v !== null) amount(v)
    if (a.markupPercent !== null && (!Number.isFinite(a.markupPercent) || a.markupPercent < 0 || a.markupPercent > 1000 || Math.abs(a.markupPercent * 100 - Math.round(a.markupPercent * 100)) > .00001)) billingFail()
  }
  const sourceKeys = new Set<string>()
  for (const c of flow.costs) {
    const a = agreement(flow, c.agreementId)
    if (a.group === 'separate' && (!c.supplier || !billingMatchesTarget(c.supplier, a) || c.kind !== 'purchase')) billingFail()
    text(c.description, 1500, true); date(c.date); text(c.evidence, 2000); text(c.missingEvidenceReason, 2000)
    if (c.internalNetOre !== null) amount(c.internalNetOre, true)
    if (c.hoursUnits !== null) amount(c.hoursUnits)
    if (!['purchase', 'hours'].includes(c.kind) || typeof c.reviewed !== 'boolean' || typeof c.waived !== 'boolean') billingFail()
    if (c.supplier) {
      if (sourceKeys.has(c.supplier.key)) billingFail('SOURCE_IN_USE'); sourceKeys.add(c.supplier.key)
      id(c.supplier.invoiceId); id(c.supplier.allocationId); amount(c.supplier.revision)
      if (c.supplier.netOre !== c.internalNetOre) billingFail()
    }
  }
  for (const e of flow.entries) {
    if (e.fromPlan !== undefined && (e.fromPlan !== true || e.costId || !billingPlanPart(agreement(flow, e.agreementId)))) billingFail()
    if (e.undatedPlan !== undefined && (!e.fromPlan || e.undatedPlan !== true)) billingFail()
    agreement(flow, e.agreementId); text(e.description, 1500, true); date(e.date); amount(e.netOre, true); amount(e.waivedOre, true); amount(e.adjustedOre ?? 0, true); rate(e.vatRate)
    if (typeof e.superseded !== 'boolean' || ![null, 'reduction', 'rebill'].includes(e.creditKind)) billingFail()
    if (e.creditsEntryId && (entry(flow, e.creditsEntryId).netOre <= 0 || e.netOre >= 0)) billingFail()
    if (e.costId) cost(flow, e.costId)
    if (e.dependsOn && (entry(flow, e.dependsOn).dependsOn || entry(flow, e.dependsOn).netOre >= 0)) billingFail()
  }
  for (const b of flow.bases) {
    date(b.date); text(b.title, 200, true); proof(b.issuer); proof(b.recipient); text(b.note, 6000); text(b.projectTitle, 1500, true)
    if (b.version !== 1 || typeof b.historical !== 'boolean' || !['reserved', 'exported', 'cancelled'].includes(b.status) || !b.lines.length || b.lines.length > 100) billingFail()
    if (new Set(b.lines.map(l => l.id)).size !== b.lines.length) billingFail()
    for (const l of b.lines) {
      id(l.id); const e = entry(flow, l.entryId)
      if (l.description !== e.description || l.vatRate !== e.vatRate || !sameSign(l.netOre, e.netOre) || Math.abs(amount(l.netOre, true)) > Math.abs(e.netOre)) billingFail()
      if (l.details !== undefined) {
        object(l.details)
        const { price: p, supplierLabel, partial } = l.details
        if (supplierLabel !== undefined) text(supplierLabel, 1500)
        if (p) {
          if (partial || amount(p.baseOre, true) - amount(p.discountOre, true) + amount(p.feeOre, true) + amount(p.roundingOre, true) !== l.netOre) billingFail()
          if (p.discountBps !== null && (amount(p.discountBps) > 10000 || percentOf(p.baseOre, p.discountBps) !== p.discountOre)) billingFail()
          if (p.markupBps !== null && amount(p.markupBps) > 100000) billingFail()
          if (percentOf(p.baseOre - p.discountOre, p.markupBps ?? 0) !== p.feeOre || Math.abs(p.roundingOre) > 6) billingFail()
        }
      }
    }
    billingTotals(b.lines)
  }
  for (const e of flow.entries) {
    const b = billingEntryBalance(flow, e)
    if (Math.abs(e.waivedOre + (e.adjustedOre ?? 0) + b.reservedOre + b.invoicedOre) > Math.abs(e.netOre)) billingFail('BALANCE')
  }
  const releases = new Set<string>()
  for (const r of flow.releases) {
    if (releases.has(id(r.id))) billingFail('DUPLICATE'); releases.add(r.id)
    date(r.date); proof(r.reason)
    const b = flow.bases.find(b => b.id === r.basisId) ?? billingFail(), l = b.lines.find(l => l.id === r.lineId) ?? billingFail()
    if (b.historical || !sameSign(amount(r.netOre, true), l.netOre) || Math.abs(billingBasisRemaining(flow, b.id, l.id)) > Math.abs(l.netOre)) billingFail('BALANCE')
    if (b.status !== 'cancelled' && billingBasisRemaining(flow, b.id, l.id) !== 0 && !sameSign(billingBasisRemaining(flow, b.id, l.id), l.netOre)) billingFail('BALANCE')
  }
  for (const i of flow.invoices) {
    proof(i.number); proof(i.issuer); date(i.date); amount(i.externalNetOre, true); text(i.note, 2000)
    if (!['invoice', 'credit'].includes(i.kind) || !i.lines.length || i.lines.length > 500) billingFail()
    for (const l of i.lines) {
      const b = flow.bases.find(b => b.id === l.basisId && b.status !== 'cancelled') ?? billingFail()
      const row = b.lines.find(r => r.id === l.lineId) ?? billingFail()
      if (i.issuer !== b.issuer || !sameSign(row.netOre, l.netOre) || Math.abs(billingPosted(flow, b.id, row.id)) > Math.abs(row.netOre)) billingFail('BALANCE')
    }
  }
}

export const billingErrors: Record<string, string> = {
  BILLING_DRAFT_LOCKED: 'Utkastet är reserverat i Fortnox. Registrera hela underlaget med rätt fakturanummer först efter bokföring.',
  BILLING_DRAFT_INVALID: 'Välj ett helt, ofakturerat underlag med en positiv momssats och utan kreditrader.',
  BILLING_DRAFT_CUSTOMER: 'Kontrollera att rätt fakturakund är kopplad till projektet och att underlaget gäller samma kund.',
  BILLING_DRAFT_SCOPE: 'Aktivera PDF-bilagor för kundfakturor i företagets Fortnox-anslutning först.',
  BILLING_DRAFT_UPLOAD: 'PDF-filen kunde inte laddas upp. Inget fakturautkast har skapats.',
  BILLING_DRAFT_YEAR: 'Fortnox nekade utkastet eftersom räkenskapsår saknas. Lägg upp året i Fortnox och försök sedan igen med samma PDF.',
  BILLING_DRAFT_REJECTED: 'Fortnox avvisade utkastet (2002378). Kontrollera projektnumret i Fortnox. PDF-filen finns kvar.',
  BILLING_DRAFT_PROJECT: 'Kontrollera Fortnox projektnummer och öppna förhandsvisningen igen.',
  BILLING_DRAFT_UNKNOWN: 'Fortnox har inte bekräftat utkastet. Kontrollera i Fortnox innan du fortsätter. Ingen ny faktura skapas automatiskt.',
  BILLING_DRAFT_MISMATCH: 'Kontrollera kund, belopp, moms och status i Fortnox. Utkastet stämmer inte med underlaget.',
  BILLING_DRAFT_ATTACHMENT: 'Utkastet finns i Fortnox. Försök koppla PDF-filen igen på samma utkast.',
  BILLING_DRAFT_FAILED: 'Det gick inte att verifiera testbolaget och fakturakunden i Fortnox.',
  BILLING_INVALID: 'Kontrollera datum, belopp och obligatoriska uppgifter.', BILLING_FORBIDDEN: 'Endast projektansvarig kan hantera faktureringen.',
  BILLING_TERMS_REQUIRED: 'Prisgrunden saknas eller är ofullständig. Kontrollera den dokumenterade överenskommelsen.', BILLING_AGREEMENT_REQUIRED: 'Välj en dokumenterad överenskommelse först.',
  BILLING_EVIDENCE_REQUIRED: 'Ange underlag eller en förklaring till varför underlag saknas.', BILLING_NOT_REVIEWED: 'Kostnaden måste granskas av projektansvarig.',
  BILLING_SOURCE_CHANGED: 'Källuppgifterna har ändrats. Hämta aktuella uppgifter och granska igen.', BILLING_SOURCE_IN_USE: 'Källposten är redan kopplad. Använd den befintliga posten eller registrera en separat rättning.',
  BILLING_ORIGINAL_CHANGED: 'En vald bilaga är inte längre tillgänglig. Öppna bilagevalet igen.',
  BILLING_ORIGINAL_INVALID: 'En vald bilaga kunde inte infogas. Kontrollera filen eller avmarkera den och försök igen.',
  BILLING_ORIGINAL_LIMIT: 'Bilagorna är för stora. Välj färre filer (högst 32 MB och 250 sidor).',
  BILLING_PLAN_ROUNDING: 'Beloppet kan inte anges exakt med vald moms. Justera med ett öre.',
  BILLING_SELECTION_ROUNDING: 'Momsen ger en öresdifferens för urvalet. Gör separata underlag utan att ändra de avtalade beloppen.',
  BILLING_ADDITION_OVERLAP: 'Arbetet ingår redan i ett tillägg eller en annan debitering. Stäm av berörda poster under Underlag och fakturor.',
  BILLING_BALANCE: 'Beloppet är redan reserverat/fakturerat eller överstiger återstående belopp.', BILLING_PRICE_LIMIT: 'Beloppet överstiger det avtalade fasta priset.',
  BILLING_ORDER_RECIPIENT: 'Fakturakunden skiljer sig från det godkända tillägget. Kontrollera kundkopplingen.',
  BILLING_RECIPIENT_MISMATCH: 'Underlagen har olika fakturamottagare och kan inte registreras på samma kundfaktura. Registrera dem var för sig.',
  BILLING_BASE_LIMIT: 'Grundavtalets fasta delar får inte räknas dubbelt via betalplan och moment.', BILLING_LEGACY_REVIEW: 'Stäm av tidigare fakturaunderlag innan nya debiteringar skapas.',
  BILLING_BUDGET_REVIEW: 'Dokumentera budgetavstämningen före fakturaunderlaget.', BILLING_INCOMPLETE: 'Öppna frågor, ej granskade kostnader eller återstående faktureringsposter behöver hanteras.',
  BILLING_ECONOMY_CLOSED: 'Öppna faktureringsavstämningen igen först.', BILLING_ALREADY_INVOICED: 'Underlaget är kopplat till en faktura. Rätta genom separat kredit.',
  BILLING_CREDIT_LIMIT: 'Krediten överstiger det tidigare fakturerade beloppet.', BILLING_CREDIT_SEPARATE: 'Kreditposter och debetposter behöver separata underlag och fakturareferenser.',
  BILLING_INVOICE_DUPLICATE: 'Fakturanumret finns redan för detta avsändarbolag.', BILLING_DUPLICATE: 'Posten är redan registrerad.', BILLING_LIMIT: 'Projektets faktureringsregister är för stort.',
  BILLING_CANCELLED: 'Underlaget är makulerat.', BILLING_CONFIRM_REQUIRED: 'Bekräfta granskningen.', BILLING_PARTIES_REQUIRED: 'Projektets avsändare och fakturakund behöver vara angivna.', BILLING_NOT_FOUND: 'Posten kunde inte hittas.',
  BILLING_HISTORY_COST_REQUIRED: 'Tidigare löpande debitering behöver kopplas till sina faktiska kostnader via Kostnader och Att fakturera. Registrera därefter det tidigare fakturanumret.',
}
