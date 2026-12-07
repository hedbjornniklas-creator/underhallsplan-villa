export const MAX_FORTNOX_IMPORT_SELECTION = 20
export const MAX_FORTNOX_PREVIEW_DAYS = 366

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
  rows: FortnoxInvoicePreviewRow[]
}
