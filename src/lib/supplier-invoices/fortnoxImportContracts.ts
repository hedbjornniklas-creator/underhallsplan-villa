export const MAX_FORTNOX_IMPORT_SELECTION = 20
export const MAX_FORTNOX_PREVIEW_DAYS = 366
export const FORTNOX_SUPPLIER_INVOICE_INBOX_ENDPOINT = '/api/supplier-invoices/fortnox/inbox'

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
  revision: number
  reason: string | null
  supplierName: string
  invoiceNumber: string
  invoiceDate: string
  projectNumber: string | null
  amountOre: number | null
  currency: string
  updatedAt: string
  canMove?: boolean
}

export type FortnoxSupplierInvoiceInboxWorkspace = {
  organizationId: string
  canManage: boolean
  entries: FortnoxSupplierInvoiceInboxEntry[]
}
