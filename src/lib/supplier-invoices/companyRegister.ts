import type { SupplierInvoice } from './contracts'
import type { FortnoxSupplierInvoiceInboxEntry as Entry } from './fortnoxImportContracts'
// @ts-expect-error Shared Node strip-types tests require the extension.
import { invoiceAllocatedOre, invoiceSignedAmount, invoiceUnallocatedOre, isLocallyUnpaid } from './domain.ts'
// @ts-expect-error Shared Node strip-types tests require the extension.
import { projectInvoiceDistribution } from './listView.ts'

export const registerFilters = {
  all: 'Alla', review: 'Att granska', allocate: 'Att fördela', done: 'Klara', outside: 'Ej projekt',
  attention: 'Kräver åtgärd', unpaid: 'Obetalda (manuella)', overdue: 'Förfallna (manuella)', disputed: 'Bestridda', void: 'Makulerade',
}
export type RegisterFilter = keyof typeof registerFilters
export type RegisterSort = { field: 'given' | 'date' | 'supplier' | 'number' | 'project' | 'amount' | 'label'; descending: boolean }
type Status = 'review' | 'allocate' | 'done' | 'outside' | 'attention' | 'void'
export type RegisterRow = {
  key: string; invoice?: SupplierInvoice; entry?: Entry; status: Status; label: string
  given: string; date: string; supplier: string; number: string; project: string; amount: number | null
  currency: string; credit: boolean
}

function invoiceStatus(invoice: SupplierInvoice): Status {
  if (invoice.approvalStatus === 'void') return 'void'
  if (invoice.approvalStatus === 'disputed') return 'attention'
  if (invoiceUnallocatedOre(invoice) > 0) return 'allocate'
  if (!invoice.allocations.length) return invoice.projectExclusions?.length ? 'outside' : 'allocate'
  const projects = new Set(invoice.allocations.map(a => a.caseId))
  if ([...projects].some(id => projectInvoiceDistribution(invoice, id).status !== 'assigned')) return 'allocate'
  return invoice.approvalStatus === 'approved' ? 'done' : 'review'
}

function statusOf(invoice?: SupplierInvoice, entry?: Entry): Status {
  if (entry?.status === 'review') {
    if (entry.reviewedAt) return 'outside'
    return entry.cancelled || entry.needsAttention || entry.canMove === false ? 'attention' : 'review'
  }
  return !invoice || entry?.cancelled || entry?.needsAttention ? 'attention' : invoiceStatus(invoice)
}

function net(entry: Entry) {
  const { amountOre, vatAmountOre } = entry
  if (amountOre == null || vatAmountOre == null || Math.abs(vatAmountOre) > Math.abs(amountOre)) return null
  return (entry.credit || amountOre < 0 ? -1 : 1) * (Math.abs(amountOre) - Math.abs(vatAmountOre)) - (entry.roundingOre ?? 0)
}

export function companyInvoiceRows(invoices: SupplierInvoice[], entries: Entry[], titles: ReadonlyMap<string, string>, selectedProject = '') {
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
    const status = statusOf(invoice, entry)
    const label = status === 'done' ? 'Klar' : status === 'void' ? 'Makulerad'
      : status === 'attention' && invoice?.approvalStatus === 'disputed' ? 'Bestridd' : registerFilters[status]
    rows.push({
      key: invoice ? 'invoice:' + invoice.id : 'inbox:' + entry!.id, invoice, entry, status, label,
      given: entry?.givenNumber || (invoice?.source === 'fortnox' ? invoice.externalId?.split(':').at(-1) : '') || '',
      date: invoice?.invoiceDate || entry?.invoiceDate || '', supplier: invoice?.supplierName || entry?.supplierName || 'Leverantör saknas',
      number: invoice?.invoiceNumber || entry?.invoiceNumber || '',
      project: [...projects].map(id => titles.get(id) || 'Projekt').join(' · '),
      amount: invoice ? invoiceSignedAmount(invoice, selectedProject ? invoiceAllocatedOre(invoice, selectedProject) : invoice.netAmountOre)
        : selectedProject ? null : net(entry!),
      currency: invoice?.currency || entry?.currency || '',
      credit: invoice ? invoice.documentKind === 'credit' : Boolean(entry?.credit || (entry?.amountOre ?? 0) < 0),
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

const collator = new Intl.Collator('sv-SE', { numeric: true, sensitivity: 'base' })
export function selectCompanyInvoices(rows: RegisterRow[], filter: RegisterFilter, search: string, sort: RegisterSort, today: string) {
  const term = search.trim().toLocaleLowerCase('sv-SE')
  return rows.filter(row => {
    const { invoice, entry, status } = row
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
