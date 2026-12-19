import type { SupplierInvoice, SupplierInvoiceAllocation, SupplierInvoiceDraft } from './contracts'
// @ts-expect-error Shared Node strip-types tests require the extension.
import { invoiceSignedAmount, normalizeSupplierInvoiceDraft, parseInvoiceAmount, parseSignedInvoiceAmount } from './domain.ts'

const amountText = (ore: number) => String(ore / 100).replace('.', ',')
export function projectInvoiceRecoveryLabel(error: string, dirty: boolean, valid: boolean) {
  if (error) return 'Hämta sparad faktura'
  return dirty && !valid ? 'Återställ osparade ändringar' : null
}
export type ProjectInvoiceRow = Omit<SupplierInvoiceAllocation, 'amountOre'> & { id: string; amount: string }
export type ProjectInvoiceForm = Omit<SupplierInvoiceDraft, 'netAmountOre' | 'vatAmountOre' | 'allocations'> & {
  net: string; vat: string; rows: ProjectInvoiceRow[]; distribution: 'whole' | 'split'; identityVersion: number
  signedShares?: boolean; excluded: string; exclusionDescription: string
}
export function projectInvoiceForm(invoice: SupplierInvoice | null, caseId: string): ProjectInvoiceForm {
  const draft: SupplierInvoiceDraft = invoice ?? { supplierName: '', supplierOrgNumber: '', invoiceNumber: '', invoiceDate: new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' }), dueDate: '', documentKind: 'invoice', creditReferenceInvoiceId: null, currency: 'SEK', netAmountOre: 0, vatAmountOre: 0, approvalStatus: 'registered', paymentStatus: 'unpaid', paidOn: null, notes: '', sourceText: '', allocations: [] }
  const rows: ProjectInvoiceRow[] = draft.allocations.map(({ amountOre, ...a }) => ({ ...a, id: a.id ?? crypto.randomUUID(), amount: amountText(invoiceSignedAmount(draft, amountOre)) }))
  const exclusion = draft.projectExclusions?.find(e => e.caseId === caseId)
  const accounted = draft.allocations.reduce((s, a) => s + a.amountOre, 0) + (draft.projectExclusions ?? []).reduce((s, e) => s + e.amountOre, 0)
  const foreign = rows.some(r => r.caseId !== caseId) || draft.projectExclusions?.some(e => e.caseId !== caseId)
  // Opening a legacy invoice does not turn an explicitly excluded amount into project cost.
  if (!rows.some(r => r.caseId === caseId)) rows.push({ id: crypto.randomUUID(), caseId, itemId: null, changeId: null, category: 'other', description: '', amount: invoice ? amountText(invoiceSignedAmount(draft, !foreign ? draft.netAmountOre - accounted : 0)) : '' })
  else if (invoice && accounted < draft.netAmountOre && !foreign && !exclusion) rows.push({ id: crypto.randomUUID(), caseId, itemId: null, changeId: null, category: 'other', description: '', amount: amountText(invoiceSignedAmount(draft, draft.netAmountOre - accounted)) })
  return { ...draft, signedShares: true, identityVersion: invoice && (invoice.allocations.some(a => !a.id) || accounted < draft.netAmountOre) ? 0 : 1,
    net: invoice ? amountText(draft.netAmountOre) : '', vat: invoice ? amountText(draft.vatAmountOre) : '', rows,
    excluded: amountText(invoiceSignedAmount(draft, exclusion?.amountOre ?? 0)), exclusionDescription: exclusion?.description ?? '',
    distribution: rows.filter(r => r.caseId === caseId).length === 1 ? 'whole' : 'split' }
}
// Drafts saved before signed shares stored positive credit magnitudes.
export function signedProjectForm(form: ProjectInvoiceForm): ProjectInvoiceForm {
  if (form.signedShares || form.documentKind !== 'credit') return { ...form, signedShares: true }
  const negative = (text: string) => {
    const value = parseInvoiceAmount(text)
    return value === null ? text : amountText(-value)
  }
  return { ...form, signedShares: true, excluded: negative(form.excluded ?? '0'),
    rows: form.rows.map(r => ({ ...r, amount: negative(r.amount) })) }
}
function storedShare(form: ProjectInvoiceForm, text: string) {
  const value = parseSignedInvoiceAmount(text)
  return value == null ? null : invoiceSignedAmount(form, value)
}
export function projectInvoiceExclusions(form: ProjectInvoiceForm, caseId: string) {
  const amountOre = storedShare(form, form.excluded ?? '0')
  if (amountOre === null) throw new Error('INVOICE_ALLOCATION_INVALID')
  const others = form.projectExclusions?.filter(e => e.caseId !== caseId) ?? []
  return [...others, ...(amountOre !== 0 ? [{ caseId, amountOre, description: form.exclusionDescription ?? '' }] : [])]
}
export function parseProjectInvoice(form: ProjectInvoiceForm, caseId: string): SupplierInvoiceDraft {
  form = signedProjectForm(form)
  const projectExclusions = projectInvoiceExclusions(form, caseId)
  const omitZero = projectExclusions.some(e => e.caseId === caseId) && form.rows.filter(r => r.caseId === caseId).every(r => parseInvoiceAmount(r.amount) === 0)
  const result = normalizeSupplierInvoiceDraft({ ...form, netAmountOre: parseInvoiceAmount(form.net), vatAmountOre: parseInvoiceAmount(form.vat),
    ...(form.projectExclusions !== undefined || projectExclusions.length ? { projectExclusions } : {}),
    allocations: form.rows.filter(r => !(omitZero && r.caseId === caseId)).map(({ amount, ...row }) => ({ ...row, amountOre: storedShare(form, amount) })) })
  if (result.allocations.reduce((s, a) => s + a.amountOre, 0) + projectExclusions.reduce((s, e) => s + e.amountOre, 0) !== result.netAmountOre) throw new Error('INVOICE_ALLOCATION_INVALID')
  return result
}
export function projectInvoiceWholeAmount(form: ProjectInvoiceForm, caseId: string) {
  const net = parseInvoiceAmount(form.net), excluded = parseSignedInvoiceAmount(form.excluded ?? '0')
  const foreign = form.rows.filter(r => r.caseId !== caseId).reduce((s, r) => s + (parseSignedInvoiceAmount(r.amount) ?? 0), 0)
    + (form.projectExclusions ?? []).filter(e => e.caseId !== caseId).reduce((s, e) => s + invoiceSignedAmount(form, e.amountOre), 0)
  return net === null || excluded === null ? '' : amountText(invoiceSignedAmount(form, net) - foreign - excluded)
}
