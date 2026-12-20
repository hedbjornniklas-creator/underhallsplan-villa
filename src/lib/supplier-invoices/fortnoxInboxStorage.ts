import { isInvoiceDate } from './domain'
import { reviewedInvoiceIssue, IMPORT_REVIEW, type readFortnoxCostDetail } from './fortnoxImportDomain'
import type { FortnoxInvoiceRecord } from './fortnoxImportDomain'
import type { FortnoxSupplierInvoiceInboxEntry } from './fortnoxImportContracts'

export type FortnoxInboxRow = {
  id: string
  tenant_id: string
  given_number: string
  status: 'project' | 'review'
  project_case_id: string | null
  supplier_invoice_id: string | null
  supplier_invoice_revision?: number | null
  revision: number
  reason: string | null
  manually_routed: boolean
  updated_at: string
  reviewed_at?: string | null
  review_draft?: FortnoxSupplierInvoiceInboxEntry['reviewDraft']
  import_detail?: ReturnType<typeof readFortnoxCostDetail> | null
  company_intake?: boolean
  snapshot: ReturnType<typeof fortnoxInboxSnapshot> & Partial<ReturnType<typeof fortnoxCompanyInboxSnapshot>>
}

export const fortnoxInboxColumns = 'id,tenant_id,given_number,status,project_case_id,supplier_invoice_id,revision,reason,manually_routed,updated_at,snapshot,reviewed_at,company_intake'

const storedReasons: Record<string, string> = {
  'Fortnox visar ett annat saldo än hela fakturabeloppet. Kontrollera betalstatus.': 'Kontrollera projektkopplingen.',
  manual_review: 'Ny faktura från Fortnox.',
  source_changed: IMPORT_REVIEW.sourceChanged,
  project_mapping_changed: IMPORT_REVIEW.projectChanged,
  possible_duplicate: IMPORT_REVIEW.possibleDuplicate,
  missing_project: IMPORT_REVIEW.missingProject,
  mixed_projects: IMPORT_REVIEW.mixedProjects,
  unmapped_project: IMPORT_REVIEW.unmappedProject,
  detached: IMPORT_REVIEW.detached,
  details_unavailable: 'Fakturauppgifterna behöver kontrolleras.',
}

export function fortnoxInboxEntry(row: FortnoxInboxRow): FortnoxSupplierInvoiceInboxEntry {
  const { snapshot, reason } = row
  const detail = row.import_detail?.givenNumber ? row.import_detail : null
  const issue = detail ? reviewedInvoiceIssue(detail, detail.roundingOre) : null
  return {
    id: row.id, givenNumber: row.given_number, status: row.status, projectCaseId: row.project_case_id,
    invoiceId: row.supplier_invoice_id, revision: row.revision,
    ...(row.supplier_invoice_revision && { invoiceRevision: row.supplier_invoice_revision }),
    reason: reason === 'Kontrollera i Fortnox: kreditstatus.' || reason === IMPORT_REVIEW.credit
      ? detail ? issue : 'Kontrollera beloppen i fakturaregistret.' : reason && (storedReasons[reason] ?? reason),
    supplierName: snapshot.supplierName, invoiceNumber: snapshot.invoiceNumber, invoiceDate: snapshot.invoiceDate,
    projectNumber: snapshot.projectNumber, amountOre: snapshot.totalAmountOre, currency: snapshot.currency,
    updatedAt: row.updated_at, reviewedAt: row.reviewed_at ?? null, companyIntake: row.company_intake ?? false,
    dueDate: snapshot.dueDate || null, supplierNumber: snapshot.supplierNumber || null, ocr: snapshot.ocr || null,
    vatAmountOre: snapshot.vatAmountOre ?? null,
    booked: snapshot.booked ?? null, cancelled: snapshot.cancelled ?? null, credit: snapshot.credit ?? null,
    ...(row.import_detail != null && { detailStatus: detail ? 'stored' : 'pending' }),
    ...(detail && {
      amountOre: detail.totalAmountOre, vatAmountOre: detail.vatAmountOre, roundingOre: detail.roundingOre,
      detailIssue: issue, booked: detail.booked, cancelled: detail.cancelled, credit: detail.credit,
      dueDate: detail.dueDate || snapshot.dueDate || null, ocr: detail.ocr || snapshot.ocr || null,
    }),
  }
}

export function fortnoxInboxSnapshot(data: FortnoxInvoiceRecord) {
  return {
    supplierName: data.supplierName.slice(0, 200),
    invoiceNumber: data.invoiceNumber.slice(0, 100),
    invoiceDate: isInvoiceDate(data.invoiceDate) ? data.invoiceDate : '',
    projectNumber: data.projectNumber,
    currency: /^[A-Z]{3}$/.test(data.currency) ? data.currency : '',
    totalAmountOre: data.totalAmountOre,
  }
}

export function fortnoxCompanyInboxSnapshot(data: FortnoxInvoiceRecord) {
  return {
    ...fortnoxInboxSnapshot(data),
    dueDate: isInvoiceDate(data.dueDate) ? data.dueDate : '',
    supplierNumber: data.supplierNumber.slice(0, 100),
    ocr: data.ocr.slice(0, 100),
    vatAmountOre: data.vatAmountOre,
    booked: data.booked,
    cancelled: data.cancelled,
    credit: data.credit,
  }
}

export function fortnoxInboxStoredReason(reason: string | null) {
  const known = Object.entries(storedReasons).find(([, label]) => label === reason)
  return known?.[0] ?? reason
}

export function fortnoxInboxDbError(error: { code?: string; message?: string }) {
  if (['42P01', '42703', '42883', 'PGRST202', 'PGRST205'].includes(error.code ?? '')) return 'INVOICE_SCHEMA_REQUIRED'
  const codes = [
    'ORG_ADMIN_REQUIRED', 'INVOICE_FORBIDDEN', 'FORTNOX_IMPORT_CONNECTION_STALE', 'INVOICE_INVALID',
    'INVOICE_ALLOCATION_INVALID', 'INVOICE_SOURCE_IN_USE', 'FORTNOX_INBOX_STALE', 'FORTNOX_INBOX_NOT_FOUND',
    'FORTNOX_INBOX_REVIEW_REQUIRED',
    'FORTNOX_PROJECT_UNAVAILABLE', 'FORTNOX_INBOX_SOURCE_MISMATCH', 'FORTNOX_INBOX_POSSIBLE_DUPLICATE',
    'FORTNOX_SYNC_INVALID', 'FORTNOX_SYNC_STALE',
  ]
  return error.message && codes.includes(error.message) ? error.message : 'FORTNOX_IMPORT_WRITE_FAILED'
}
