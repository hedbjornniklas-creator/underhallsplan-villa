import type { SupplierInvoice } from './contracts'
import type { FortnoxSupplierInvoiceInboxEntry as Entry } from './fortnoxImportContracts'
// @ts-expect-error Shared Node strip-types tests require the extension.
import { invoiceAllocatedOre, invoiceSignedAmount, invoiceUnallocatedOre, isLocallyUnpaid, signedInvoiceNet } from './domain.ts'
// @ts-expect-error Shared Node strip-types tests require the extension.
import { invoiceWorkLabels, projectInvoiceDistribution, type RegisterWork, type InvoiceWorkKey } from './listView.ts'

export const registerFilters = {
  all: 'Alla', ...invoiceWorkLabels, outside: 'Ej projekt',
  attention: 'Kräver åtgärd', unpaid: 'Obetalda (manuella)', overdue: 'Förfallna (manuella)', disputed: 'Bestridda', void: 'Makulerade',
}
export type RegisterFilter = keyof typeof registerFilters
export type RegisterSort = { field: 'given' | 'date' | 'supplier' | 'number' | 'project' | 'amount' | 'label'; descending: boolean }
type Status = InvoiceWorkKey | 'outside' | 'attention' | 'void'
export type RegisterRow = {
  key: string; invoice?: SupplierInvoice; entry?: Entry; status: Status; label: string
  given: string; date: string; supplier: string; number: string; project: string; amount: number | null
  currency: string
}

function invoiceStatus(invoice: SupplierInvoice, work?: RegisterWork[string]): Status {
  if (invoice.approvalStatus === 'void') return 'void'
  if (invoice.approvalStatus === 'disputed') return 'attention'
  if (invoiceUnallocatedOre(invoice) !== 0) return 'review'
  if (!invoice.allocations.length) return invoice.projectExclusions?.length ? 'outside' : 'review'
  const projects = new Set(invoice.allocations.map(a => a.caseId))
  if (!work || work.revision !== invoice.revision) return 'review'
  const stages = [...projects].map(id => projectInvoiceDistribution(invoice, id).status === 'assigned'
    ? work.projects[id] ?? 'review' : 'review')
  // A project filter narrows the register but the status still describes the whole invoice.
  return stages.includes('review') ? 'review' : stages.includes('ready') ? 'ready'
    : stages.includes('reserved') ? 'reserved' : 'done'
}

function statusOf(invoice?: SupplierInvoice, entry?: Entry, work?: RegisterWork): Status {
  if (entry?.status === 'review') {
    if (entry.reviewedAt) return 'outside'
    return entry.cancelled || entry.detailIssue || entry.needsAttention || entry.canMove === false ? 'attention' : 'review'
  }
  return !invoice || entry?.cancelled || entry?.needsAttention || entry?.detailIssue ? 'attention' : invoiceStatus(invoice, work?.[invoice.id])
}

export function companyInvoiceRows(invoices: SupplierInvoice[], entries: Entry[], titles: ReadonlyMap<string, string>, selectedProject = '', work?: RegisterWork) {
  // A returned invoice can be present in both feeds. Only join by persistent identity, never invoice number.
  const byId = new Map(invoices.map(i => [i.id, i]))
  const byExternal = new Map(invoices.filter(i => i.source === 'fortnox' && i.externalId).map(i => [i.externalId, i]))
  const linked = new Map<string, Entry>()
  const rows: RegisterRow[] = []
  function add(invoice?: SupplierInvoice, entry?: Entry) {
    const inReview = entry?.status === 'review'
    const projects = new Set(inReview ? [] : invoice?.allocations.map(a => a.caseId))
    if (entry?.projectCaseId) projects.add(entry.projectCaseId)
    if (selectedProject && !projects.has(selectedProject) && (inReview || !invoice?.projectExclusions?.some(e => e.caseId === selectedProject))) return
    const status = statusOf(invoice, entry, work)
    const label = status === 'attention' ? invoiceWorkLabels.review
      : status === 'outside' || status === 'void' ? invoiceWorkLabels.done : invoiceWorkLabels[status]
    rows.push({
      key: invoice ? 'invoice:' + invoice.id : 'inbox:' + entry!.id, invoice, entry, status, label,
      given: entry?.givenNumber || (invoice?.source === 'fortnox' ? invoice.externalId?.split(':').at(-1) : '') || '',
      date: invoice?.invoiceDate || entry?.invoiceDate || '', supplier: invoice?.supplierName || entry?.supplierName || 'Leverantör saknas',
      number: invoice?.invoiceNumber || entry?.invoiceNumber || '',
      project: [...projects].map(id => titles.get(id) || 'Projekt').join(' · '),
      amount: invoice ? invoiceSignedAmount(invoice, selectedProject ? invoiceAllocatedOre(invoice, selectedProject) : invoice.netAmountOre)
        : selectedProject ? null : signedInvoiceNet(entry?.amountOre, entry?.vatAmountOre, entry?.roundingOre),
      currency: invoice?.currency || entry?.currency || '',
    })
  }
  for (const entry of entries) {
    const invoice = entry.invoiceId ? byId.get(entry.invoiceId) : entry.externalId ? byExternal.get(entry.externalId) : undefined
    if (invoice) linked.set(invoice.id, entry)
    else add(undefined, entry)
  }
  for (const invoice of invoices) add(invoice, linked.get(invoice.id))
  return rows
}

// Only untouched project shares may be replaced. The database also checks billing claims and revisions.
export function editableProjectShares(invoice: SupplierInvoice, projectId: string | null) {
  const parts = invoice.allocations
  return invoice.source === 'fortnox' && invoice.approvalStatus === 'registered' &&
    (projectId ? parts[0]?.caseId === projectId : parts.length === 0) &&
    new Set(parts.map(p => p.caseId)).size === parts.length &&
    parts.every(p => !p.itemId && !p.changeId && !p.otherTarget && !p.customerBilling && p.category === 'other' &&
      (!p.description || p.description === 'Leverantörsfaktura från Fortnox')) &&
    (invoice.projectExclusions ?? []).every(e => e.caseId === projectId && e.description === 'Ej projekt · Fortnox')
}

export function batchLockReason({ entry, invoice, status }: RegisterRow) {
  if (!entry || entry.canMove === false) return 'Kräver en faktura från den aktiva Fortnox-anslutningen.'
  if (entry.reviewDraft) return 'Påbörjad fördelning. Öppna fakturan för att fortsätta.'
  if (entry.cancelled || entry.needsAttention || entry.detailIssue || status === 'void') return 'Kontrollera fakturan separat.'
  if ((entry.status === 'project') !== Boolean(entry.projectCaseId) ||
      (entry.invoiceId ?? null) !== (invoice?.id ?? null)) return 'Kontrollera projektkopplingen på fakturan.'
  if (!invoice) return null
  if (!editableProjectShares(invoice, entry.projectCaseId)) return 'Fakturan har en sparad momentfördelning eller är låst.'
  return null
}

const collator = new Intl.Collator('sv-SE', { numeric: true, sensitivity: 'base' })
export function selectCompanyInvoices(rows: RegisterRow[], filter: RegisterFilter, search: string, sort: RegisterSort, today: string, includeOutside = false) {
  const term = search.trim().toLocaleLowerCase('sv-SE')
  return rows.filter(row => {
    const { invoice, entry, status } = row
    if (!includeOutside && status === 'outside' && filter !== 'outside') return false
    if (filter === 'void' ? status !== 'void' : status === 'void') return false
    if (filter === 'unpaid' || filter === 'overdue') {
      if (!invoice || !isLocallyUnpaid(invoice)) return false
      if (filter === 'overdue' && (invoice.documentKind === 'credit' || !invoice.dueDate || invoice.dueDate >= today)) return false
    } else if (filter === 'disputed') {
      if (invoice?.approvalStatus !== 'disputed') return false
    } else if (filter !== 'all' && filter !== status && !(filter === 'review' && status === 'attention')) return false
    return !term || [row.given, row.supplier, row.number, row.date, row.project, invoice?.supplierOrgNumber, invoice?.notes,
      entry?.supplierNumber, entry?.ocr, entry?.projectNumber, entry?.invoiceNumber, entry?.supplierName]
      .some(value => value?.toLocaleLowerCase('sv-SE').includes(term))
  }).sort((a, b) => {
    const x = a[sort.field], y = b[sort.field]
    if ((x == null || x === '') !== (y == null || y === '')) return x == null || x === '' ? 1 : -1
    const cmp = typeof x === 'number' && typeof y === 'number' ? x - y : collator.compare(String(x), String(y))
    return (sort.descending ? -cmp : cmp) || collator.compare(b.date, a.date) || collator.compare(b.given, a.given) || a.key.localeCompare(b.key)
  })
}
