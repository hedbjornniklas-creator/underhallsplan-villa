import type { ProjectInvoiceTarget, SupplierInvoice } from './contracts'
import type { SupplierInvoiceBillingProgress } from './billingProgress'

export type InvoiceSortField = 'supplier' | 'number' | 'date' | 'amount' | 'distribution' | 'target' | 'review' | 'billing'
export type InvoiceListView = { field: InvoiceSortField; direction: 'asc' | 'desc'; pageSize: 25 | 50 | 100 }
export const DEFAULT_INVOICE_LIST_VIEW: InvoiceListView = { field: 'date', direction: 'desc', pageSize: 50 }
const fields: InvoiceSortField[] = ['supplier', 'number', 'date', 'amount', 'distribution', 'target', 'review', 'billing']
const collator = new Intl.Collator('sv-SE', { numeric: true, sensitivity: 'base' })
export const distributionLabels = { unassigned: 'Ej fördelad', partial: 'Delvis fördelad', assigned: 'Fördelad', excluded: 'Utanför projektet' }
export const invoiceApprovalLabels = { registered: 'Registrerad', approved: 'Granskad', disputed: 'Bestridd', void: 'Makulerad' }
export function invoiceTargetKind(target: ProjectInvoiceTarget) {
  return target.planningKind === 'option' ? 'choice' : target.kind
}
export function readInvoiceListView(value: unknown): InvoiceListView {
  const v = value as Partial<InvoiceListView> | null
  return { field: v && fields.includes(v.field!) ? v.field! : 'date', direction: v?.direction === 'asc' ? 'asc' : 'desc',
    pageSize: v && [25, 50, 100].includes(v.pageSize!) ? v.pageSize! : 50 }
}
export function projectInvoiceDistribution(invoice: SupplierInvoice, caseId: string) {
  const rows = invoice.allocations.filter(a => a.caseId === caseId)
  const totalOre = rows.reduce((sum, a) => sum + a.amountOre, 0)
  const remainingOre = rows.filter(a => !a.itemId && !a.changeId).reduce((sum, a) => sum + a.amountOre, 0)
  const assignedOre = totalOre - remainingOre
  const status: keyof typeof distributionLabels = !totalOre && invoice.projectExclusions?.some(e => e.caseId === caseId) ? 'excluded' : !rows.length || (!totalOre && !rows.every(a => a.itemId || a.changeId)) ? 'unassigned'
    : !remainingOre ? 'assigned' : !assignedOre ? 'unassigned' : 'partial'
  return { status, remainingOre, assignedOre, totalOre }
}
export function projectInvoiceTargetLabel(invoice: SupplierInvoice, caseId: string, targets: ProjectInvoiceTarget[]) {
  const labels = [...new Set(invoice.allocations.filter(a => a.caseId === caseId).map(a => {
    const target = targets.find(t => t.id === (a.changeId || a.itemId))
    return target ? `${invoiceTargetKind(target) === 'change' ? 'ÄTA · ' : invoiceTargetKind(target) === 'choice' ? 'Val/tillval · ' : ''}${target.title}`
      : a.changeId || a.itemId ? 'Tidigare moment / val / ÄTA' : 'Gemensamt'
  }))]
  if (invoice.projectExclusions?.some(e => e.caseId === caseId)) labels.push('Del utanför projektet')
  return labels.join(', ')
}
export function sortProjectInvoices(invoices: SupplierInvoice[], view: InvoiceListView, caseId: string, targets: ProjectInvoiceTarget[], billing?: Record<string, SupplierInvoiceBillingProgress>) {
  const text = (i: SupplierInvoice) => view.field === 'supplier' ? i.supplierName : view.field === 'number' ? i.invoiceNumber
    : view.field === 'target' ? projectInvoiceTargetLabel(i, caseId, targets) : view.field === 'review' ? invoiceApprovalLabels[i.approvalStatus] : i.invoiceDate
  const amount = (i: SupplierInvoice) => projectInvoiceDistribution(i, caseId).totalOre * (i.documentKind === 'credit' ? -1 : 1)
  const rank = (i: SupplierInvoice) => ['unassigned', 'partial', 'assigned', 'excluded'].indexOf(projectInvoiceDistribution(i, caseId).status)
  const billingRank = (i: SupplierInvoice) => ['unhandled', 'review', 'legacy', 'ready', 'partial', 'reserved', 'invoiced', 'finished', 'historical', 'fixed', 'excluded', 'waived', 'settled', 'void'].indexOf(billing?.[i.id]?.status ?? 'unhandled')
  return [...invoices].sort((a, b) => {
    const comparison = view.field === 'amount' ? amount(a) - amount(b) : view.field === 'distribution' ? rank(a) - rank(b) : view.field === 'billing' ? billingRank(a) - billingRank(b) : collator.compare(text(a), text(b))
    // Editing notes, allocation or billing must not move otherwise equal rows.
    return (view.direction === 'asc' ? comparison : -comparison) || b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id)
  })
}
