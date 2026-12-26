import type { ProjectInvoiceTarget, ProjectInvoiceWorkspace, SupplierInvoice } from './contracts'
import type { SupplierInvoiceBillingProgress } from './billingProgress'
// @ts-expect-error Shared Node strip-types tests require the extension.
import { supplierTargetAssigned } from './customerBilling.ts'

export type InvoiceSortField = 'given' | 'supplier' | 'number' | 'date' | 'amount' | 'distribution' | 'target' | 'review' | 'billing'
export type InvoiceListView = { field: InvoiceSortField; direction: 'asc' | 'desc'; pageSize: 25 | 50 | 100 }
export const DEFAULT_INVOICE_LIST_VIEW: InvoiceListView = { field: 'date', direction: 'desc', pageSize: 50 }
const fields: InvoiceSortField[] = ['given', 'supplier', 'number', 'date', 'amount', 'distribution', 'target', 'review', 'billing']
const collator = new Intl.Collator('sv-SE', { numeric: true, sensitivity: 'base' })
export const distributionLabels = { unassigned: 'Ej fördelad', partial: 'Delvis fördelad', assigned: 'Fördelad', excluded: 'Utanför projektet' }
export const invoiceApprovalLabels = { registered: 'Registrerad', approved: 'Granskad', disputed: 'Bestridd', void: 'Makulerad' }
export const invoiceWorkLabels = { review: 'Att granska', ready: 'Att fakturera', reserved: 'I underlag', done: 'Klar' }
export type InvoiceWorkKey = keyof typeof invoiceWorkLabels
type InvoiceWorkStatus = { key: InvoiceWorkKey }
export type RegisterWork = Record<string, { revision: number; projects: Record<string, InvoiceWorkKey>; drafts?: Record<string, string[]> }>

export function reservedDrafts(billing?: SupplierInvoiceBillingProgress) {
  const bases = billing?.bases?.filter(b => b.reserved) ?? []
  return bases.every(b => b.linkedDraft) ? bases.map(b => b.id) : []
}

export function confirmedBillingWork(work: RegisterWork, confirmed: ReadonlySet<string>): RegisterWork {
  if (!confirmed.size) return work
  const result = { ...work }
  for (const [id, row] of Object.entries(work)) {
    for (const [project, ids] of Object.entries(row.drafts ?? {})) {
      if (row.projects[project] === 'reserved' && ids.length && ids.every(key => confirmed.has(project + ':' + key))) {
        result[id] = { ...row, projects: { ...result[id].projects, [project]: 'done' } }
      }
    }
  }
  return result
}

export function projectInvoiceWorkStatus(invoice: SupplierInvoice, caseId: string, billing?: SupplierInvoiceBillingProgress, confirmed?: ReadonlySet<string>): InvoiceWorkStatus {
  const distribution = projectInvoiceDistribution(invoice, caseId).status
  if (invoice.approvalStatus === 'void') return { key: 'done' }
  if (invoice.approvalStatus === 'disputed') return { key: 'review' }
  if (distribution === 'excluded') return { key: 'done' }
  if (distribution !== 'assigned' || !billing) return { key: 'review' }
  const parts = Object.values(billing.rows)
  if (parts.some(p => ['unhandled', 'review', 'legacy'].includes(p.status) || p.status === 'partial' && p.availableOre === null)) return { key: 'review' }
  // An invoice can have both reserved and unreserved lines, even at zero net.
  if (parts.some(p => p.hasAvailable || p.availableOre || p.status === 'ready')) {
    return { key: 'ready' }
  }
  if (billing.hasReserved) {
    const ids = reservedDrafts(billing)
    return { key: ids.length && ids.every(id => confirmed?.has(caseId + ':' + id)) ? 'done' : 'reserved' }
  }
  return { key: billing.needsHandling ? 'review' : 'done' }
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
  const remainingOre = rows.filter(a => !supplierTargetAssigned(a)).reduce((sum, a) => sum + a.amountOre, 0)
  const assignedOre = totalOre - remainingOre
  const targets = rows.filter(supplierTargetAssigned).length
  const status: keyof typeof distributionLabels = !rows.length && invoice.projectExclusions?.some(e => e.caseId === caseId) ? 'excluded'
    : !targets ? 'unassigned' : targets === rows.length ? 'assigned' : 'partial'
  return { status, remainingOre, assignedOre, totalOre }
}
export function projectInvoiceTargetLabel(invoice: SupplierInvoice, caseId: string, targets: ProjectInvoiceTarget[]) {
  const labels = [...new Set(invoice.allocations.filter(a => a.caseId === caseId).map(a => {
    const target = targets.find(t => t.id === (a.changeId || a.itemId))
    return target ? `${invoiceTargetKind(target) === 'change' ? 'ÄTA · ' : invoiceTargetKind(target) === 'choice' ? 'Val/tillval · ' : ''}${target.title}`
      : a.changeId || a.itemId ? 'Tidigare moment / val / ÄTA' : a.otherTarget ? 'Övrigt' : 'Ej momentfördelat'
  }))]
  if (invoice.projectExclusions?.some(e => e.caseId === caseId)) labels.push('Del utanför projektet')
  return labels.join(', ')
}
export function sortProjectInvoices(invoices: SupplierInvoice[], view: InvoiceListView, caseId: string, targets: ProjectInvoiceTarget[], billing?: Record<string, SupplierInvoiceBillingProgress>, imports?: InvoiceImports, confirmed?: ReadonlySet<string>) {
  const text = (i: SupplierInvoice) => view.field === 'given' ? projectInvoiceGivenNumber(i, imports)
    : view.field === 'supplier' ? i.supplierName : view.field === 'number' ? i.invoiceNumber
    : view.field === 'target' ? projectInvoiceTargetLabel(i, caseId, targets) : view.field === 'review' ? invoiceApprovalLabels[i.approvalStatus] : i.invoiceDate
  const amount = (i: SupplierInvoice) => projectInvoiceDistribution(i, caseId).totalOre * (i.documentKind === 'credit' ? -1 : 1)
  const rank = (i: SupplierInvoice) => ['unassigned', 'partial', 'assigned', 'excluded'].indexOf(projectInvoiceDistribution(i, caseId).status)
  const billingRank = (i: SupplierInvoice) => Object.keys(invoiceWorkLabels).indexOf(projectInvoiceWorkStatus(i, caseId, billing?.[i.id], confirmed).key)
  return [...invoices].sort((a, b) => {
    const comparison = view.field === 'amount' ? amount(a) - amount(b) : view.field === 'distribution' ? rank(a) - rank(b) : view.field === 'billing' ? billingRank(a) - billingRank(b) : collator.compare(text(a), text(b))
    // Editing notes, allocation or billing must not move otherwise equal rows.
    return (view.direction === 'asc' ? comparison : -comparison) || b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id)
  })
}
