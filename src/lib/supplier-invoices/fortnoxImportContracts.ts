export const MAX_FORTNOX_IMPORT_SELECTION = 20
export const MAX_FORTNOX_PREVIEW_DAYS = 366
export const FORTNOX_COMPANY_IMPORT_START_DATE = '2026-12-01'
export const FORTNOX_HISTORICAL_IMPORT_END_DATE = '2026-11-30'
export const FORTNOX_SUPPLIER_INVOICE_INBOX_ENDPOINT = '/api/supplier-invoices/fortnox/inbox'

export type FortnoxCompanyImportBatch = {
  scanned: number
  savedForReview: number
  updated: number
  existing: number
  nextCursor: string | null
}

export type FortnoxCompanySyncWorkspace = {
  organizationId: string
  connectionVersion: number
  enabled: boolean
  revision: number
  lastSuccessfulAt: string | null
  lastNewCount?: number | null
  lastRunAt: string | null
  lastError: string | null
  nextRunAt: string | null
}

export type FortnoxInvoiceDisposition = 'project' | 'project_pending' | 'review'

export type FortnoxInvoiceSearch = {
  fromDate: string
  toDate: string
  projectNumber?: string
}

export type FortnoxInvoicePreviewRow = {
  givenNumber: string
  invoiceNumber: string
  supplierName: string
  invoiceDate: string
  projectNumber: string | null
  currency: string
  totalAmountOre: number | null
  status: 'new' | 'existing' | 'review'
  reason: string | null
  projectName: string | null
  invoiceId: string | null
  disposition?: FortnoxInvoiceDisposition
  canSave?: boolean
}

export type FortnoxInvoicePreview = {
  projectNumber: string | null
  rows: FortnoxInvoicePreviewRow[]
  truncated: boolean
  previewToken: string
}

export type FortnoxInvoiceImportResult = {
  imported: number
  existing: number
  review: number
  organizationId: string
  placedInProject: number
  savedForReview: number
  rows: FortnoxInvoicePreviewRow[]
}

export type FortnoxSupplierInvoiceInboxEntry = {
  id: string
  givenNumber: string
  status: 'project' | 'review'
  projectCaseId: string | null
  invoiceId: string | null
  invoiceRevision?: number
  revision: number
  reason: string | null
  supplierName: string
  invoiceNumber: string
  invoiceDate: string
  projectNumber: string | null
  amountOre: number | null
  currency: string
  updatedAt: string
  reviewedAt?: string | null
  reviewDraft?: FortnoxReviewDraft | null
  detailStatus?: 'pending' | 'stored'
  detailIssue?: string | null
  roundingOre?: number
  companyIntake?: boolean
  dueDate?: string | null
  supplierNumber?: string | null
  ocr?: string | null
  vatAmountOre?: number | null
  booked?: boolean | null
  cancelled?: boolean | null
  credit?: boolean | null
  canMove?: boolean
  externalId?: string
  needsAttention?: boolean
}

export type FortnoxProjectPart = { caseId: string | null; amountOre: number }
export type FortnoxReviewDraft = { project: string; amount: string }[]

export type FortnoxSupplierInvoiceInboxWorkspace = {
  organizationId: string
  canManage: boolean
  entries: FortnoxSupplierInvoiceInboxEntry[]
}
