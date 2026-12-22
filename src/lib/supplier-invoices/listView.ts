import type { ProjectInvoiceTarget, ProjectInvoiceWorkspace, SupplierInvoice } from './contracts'
import type { SupplierInvoiceBillingProgress } from './billingProgress'

export type InvoiceSortField = 'given' | 'supplier' | 'number' | 'date' | 'amount' | 'distribution' | 'target' | 'review' | 'billing'
export type InvoiceListView = { field: InvoiceSortField; direction: 'asc' | 'desc'; pageSize: 25 | 50 | 100 }
export const DEFAULT_INVOICE_LIST_VIEW: InvoiceListView = { field: 'date', direction: 'desc', pageSize: 50 }
const fields: InvoiceSortField[] = ['given', 'supplier', 'number', 'date', 'amount', 'distribution', 'target', 'review', 'billing']
const collator = new Intl.Collator('sv-SE', { numeric: true, sensitivity: 'base' })
export const distributionLabels = { unassigned: 'Ej fördelad', partial: 'Delvis fördelad', assigned: 'Fördelad', excluded: 'Utanför projektet' }
export const invoiceApprovalLabels = { registered: 'Registrerad', approved: 'Granskad', disputed: 'Bestridd', void: 'Makulerad' }
export const invoiceWorkLabels = { review: 'Att granska', ready: 'Att fakturera', reserved: 'I underlag', done: 'Klar' }
type InvoiceWorkStatus = { key: keyof typeof invoiceWorkLabels; detail: string }

export function projectInvoiceWorkStatus(invoice: SupplierInvoice, caseId: string, billing?: SupplierInvoiceBillingProgress): InvoiceWorkStatus {
  const distribution = projectInvoiceDistribution(invoice, caseId).status
  if (invoice.approvalStatus === 'void') return { key: 'done', detail: 'Makulerad' }
  if (invoice.approvalStatus === 'disputed') return { key: 'review', detail: 'Bestridd' }
  if (distribution === 'excluded') return { key: 'done', detail: 'Ej projekt' }
  if (distribution !== 'assigned') return { key: 'review', detail: distributionLabels[distribution] }
  if (invoice.approvalStatus !== 'approved') return { key: 'review', detail: 'Kontrollera fakturan' }
  if (!billing) return { key: 'review', detail: 'Kundstatus saknas' }
  const parts = Object.values(billing.rows)
  const pending = parts.find(p => ['unhandled', 'review', 'legacy'].includes(p.status) || p.status === 'partial' && p.availableOre === null)
  if (pending) return { key: 'review', detail: pending.issue || (pending.status === 'legacy' ? 'Stäm av äldre underlag' : 'Kontrollera kunddebitering') }
  // An invoice can have both reserved and unreserved lines, even at zero net.
  if (parts.some(p => p.hasAvailable || p.availableOre || p.status === 'ready')) {
    return { key: 'ready', detail: billing.hasCredits ? 'Kredit' : '' }
  }
  if (billing.hasReserved) return { key: 'reserved', detail: '' }
  if (billing.needsHandling) return { key: 'review', detail: 'Kontrollera kunddebitering' }
  if (billing.status === 'historical') return { key: 'done', detail: 'Äldre underlag avstämt' }
  const posted = billing.status === 'invoiced' || billing.status === 'finished'
  return { key: 'done', detail: posted ? 'Fakturerad' : 'Ingen extra debitering' }
}
type InvoiceImports = ProjectInvoiceWorkspace['invoiceImports']
export function projectInvoiceHasOriginal(invoice: SupplierInvoice, imports: InvoiceImports) {
  return invoice.attachments.length > 0 || imports?.[invoice.id]?.original === true
}
export function projectInvoiceGivenNumber(invoice: SupplierInvoice, imports: InvoiceImports) {
  return imports?.[invoice.id]?.givenNumber || (invoice.source === 'fortnox' && invoice.externalId?.split(':').at(-1)) || ''
}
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
  const targets = rows.filter(a => a.itemId || a.changeId).length
  const status: keyof typeof distributionLabels = !rows.length && invoice.projectExclusions?.some(e => e.caseId === caseId) ? 'excluded'
    : !targets ? 'unassigned' : targets === rows.length ? 'assigned' : 'partial'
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
export function sortProjectInvoices(invoices: SupplierInvoice[], view: InvoiceListView, caseId: string, targets: ProjectInvoiceTarget[], billing?: Record<string, SupplierInvoiceBillingProgress>, imports?: InvoiceImports) {
  const text = (i: SupplierInvoice) => view.field === 'given' ? projectInvoiceGivenNumber(i, imports)
    : view.field === 'supplier' ? i.supplierName : view.field === 'number' ? i.invoiceNumber
    : view.field === 'target' ? projectInvoiceTargetLabel(i, caseId, targets) : view.field === 'review' ? invoiceApprovalLabels[i.approvalStatus] : i.invoiceDate
  const amount = (i: SupplierInvoice) => projectInvoiceDistribution(i, caseId).totalOre * (i.documentKind === 'credit' ? -1 : 1)
  const rank = (i: SupplierInvoice) => ['unassigned', 'partial', 'assigned', 'excluded'].indexOf(projectInvoiceDistribution(i, caseId).status)
  const billingRank = (i: SupplierInvoice) => Object.keys(invoiceWorkLabels).indexOf(projectInvoiceWorkStatus(i, caseId, billing?.[i.id]).key)
  return [...invoices].sort((a, b) => {
    const comparison = view.field === 'amount' ? amount(a) - amount(b) : view.field === 'distribution' ? rank(a) - rank(b) : view.field === 'billing' ? billingRank(a) - billingRank(b) : collator.compare(text(a), text(b))
    // Editing notes, allocation or billing must not move otherwise equal rows.
    return (view.direction === 'asc' ? comparison : -comparison) || b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id)
  })
}
