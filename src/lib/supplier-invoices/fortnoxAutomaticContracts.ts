import type { FortnoxInvoicePreviewRow } from './fortnoxImportContracts'

export const FORTNOX_AUTOMATIC_ENDPOINT = '/api/supplier-invoices/fortnox/automatic'

export type FortnoxAutomaticCounts = {
  matched: number
  existing: number
  pending: number
  review: number
  skipped: number
}

export type FortnoxAutomaticProject = {
  caseId: string
  projectNumber: string
  title: string
  isClosed: boolean
  enabled: boolean
  revision: number
  lastSuccessfulAt: string | null
  lastRunAt: string | null
  lastError: string | null
  lastCounts: FortnoxAutomaticCounts | null
  nextRunAt: string | null
}

export type FortnoxAutomaticWorkspace = {
  organizationId: string
  connectionVersion: number | null
  projects: FortnoxAutomaticProject[]
}

export type FortnoxAutomaticPreview = {
  projectNumber: string
  fromModifiedDate: string
  counts: FortnoxAutomaticCounts
  rows: FortnoxInvoicePreviewRow[]
}
