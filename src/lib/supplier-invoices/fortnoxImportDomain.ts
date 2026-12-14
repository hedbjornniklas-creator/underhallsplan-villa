import { isInvoiceDate, MAX_INVOICE_AMOUNT_ORE } from './domain'
import { FORTNOX_COMPANY_IMPORT_START_DATE, MAX_FORTNOX_IMPORT_SELECTION, MAX_FORTNOX_PREVIEW_DAYS } from './fortnoxImportContracts'
import type { FortnoxInvoiceSearch } from './fortnoxImportContracts'

const PROJECT_NUMBER = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,49}$/
const ORG_ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const DAY_MS = 86_400_000
type SearchContext = { search: FortnoxInvoiceSearch; connectionVersion: number; organizationId: string }
export type InvoiceImportRequest = SearchContext & ({ operation: 'preview' } | {
  operation: 'import'; givenNumbers: string[]; previewToken: string
})
type Row = Record<string, unknown>

export const IMPORT_REVIEW = {
  possibleDuplicate: 'Möjlig dubblett. Jämför fakturan med den befintliga posten i Gizmo.',
  sourceChanged: 'Fakturan skiljer sig från den importerade posten. Granska ändringen i Fortnox.',
  projectChanged: 'Projektkopplingen har ändrats. Förhandsgranska fakturan igen.',
  missingProject: 'Fakturan saknar projektnummer i Fortnox.',
  mixedProjects: 'Fakturans projektfördelning behöver granskas.',
  unmappedProject: 'Koppla Fortnox-projektnumret till ett projekt i Gizmo.',
  closedProject: 'Det kopplade Gizmo-projektet är avslutat eller avbrutet.',
  unsupportedCurrency: 'Importen stöder fakturor i SEK.',
  cancelled: 'Fakturan är makulerad i Fortnox.',
  credit: 'Kreditfakturan behöver granskas separat.',
  balance: 'Fortnox visar ett annat saldo än hela fakturabeloppet. Kontrollera betalstatus.',
  missingFields: 'Datum, belopp eller andra fakturauppgifter behöver kontrolleras.',
  changedDuringImport: 'Fakturan har ändrats. Förhandsgranska den igen.',
  unknownOutcome: 'Importresultatet kunde inte verifieras. Förhandsgranska igen innan du försöker på nytt.',
  detached: 'Fakturan har kopplats loss från sitt projekt.',
} as const

export function canonicalGivenNumber(value: unknown): string | null {
  const raw = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value
  if (typeof raw !== 'string' || !/^\d{1,10}$/.test(raw)) return null
  const n = Number(raw)
  return n > 0 && n <= 2147483647 ? String(n) : null
}

export function parseInvoiceImportRequest(body: Row): InvoiceImportRequest {
  const { operation, fromDate, toDate } = body
  if (operation !== 'preview' && operation !== 'import') throw new Error('FORTNOX_IMPORT_REQUEST_INVALID')
  const fields = ['operation', 'fromDate', 'toDate', 'projectNumber', 'connectionVersion', 'organizationId']
  if (operation === 'import') fields.push('givenNumbers', 'previewToken')
  if (Object.keys(body).some((key) => !fields.includes(key))) throw new Error('FORTNOX_IMPORT_REQUEST_INVALID')
  const { connectionVersion, organizationId } = body
  if (typeof connectionVersion !== 'number' || !Number.isSafeInteger(connectionVersion) || connectionVersion < 1 ||
      typeof organizationId !== 'string' || !ORG_ID.test(organizationId)) {
    throw new Error('FORTNOX_IMPORT_REQUEST_INVALID')
  }
  if (!isInvoiceDate(fromDate) || !isInvoiceDate(toDate) || fromDate > toDate || toDate >= FORTNOX_COMPANY_IMPORT_START_DATE ||
      (Date.parse(toDate) - Date.parse(fromDate)) / DAY_MS + 1 > MAX_FORTNOX_PREVIEW_DAYS) {
    throw new Error('FORTNOX_IMPORT_PERIOD_INVALID')
  }
  const projectNumber = body.projectNumber ?? ''
  if (typeof projectNumber !== 'string' || (projectNumber.trim() && !PROJECT_NUMBER.test(projectNumber.trim()))) {
    throw new Error('FORTNOX_IMPORT_REQUEST_INVALID')
  }
  const search = { fromDate, toDate, ...(projectNumber.trim() ? { projectNumber: projectNumber.trim() } : {}) }
  const context = { search, connectionVersion, organizationId: organizationId.toLowerCase() }
  if (operation === 'preview') return { operation, ...context }
  const { givenNumbers, previewToken } = body
  if (!Array.isArray(givenNumbers) || givenNumbers.length < 1 || givenNumbers.length > MAX_FORTNOX_IMPORT_SELECTION ||
      typeof previewToken !== 'string' || !/^v1\.\d{13}\.[a-zA-Z0-9_-]{43}$/.test(previewToken)) {
    throw new Error('FORTNOX_IMPORT_REQUEST_INVALID')
  }
  const ids = givenNumbers.map(canonicalGivenNumber)
  if (ids.some((id) => !id) || new Set(ids).size !== ids.length) throw new Error('FORTNOX_IMPORT_REQUEST_INVALID')
  return { operation, ...context, givenNumbers: ids as string[], previewToken }
}

function amountOre(value: unknown): number | null {
  const raw = typeof value === 'number' && Number.isFinite(value) ? String(value) : value
  if (typeof raw !== 'string') return null
  const parts = /^(-?)(\d{1,11})(?:[.,](\d{1,2})0*)?$/.exec(raw.trim())
  if (!parts) return null
  const magnitude = Number(parts[2]) * 100 + Number((parts[3] ?? '').padEnd(2, '0'))
  return Number.isSafeInteger(magnitude) && magnitude <= MAX_INVOICE_AMOUNT_ORE ? magnitude * (parts[1] ? -1 : 1) : null
}

function field(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

export function readFortnoxInvoice(row: Row) {
  const givenNumber = canonicalGivenNumber(row.GivenNumber)
  if (!givenNumber) throw new Error('FORTNOX_INVALID_PROVIDER_RESPONSE')
  const project = field(row.Project)
  const rows = row.SupplierInvoiceRows
  const hasInvalidRows = rows != null && (!Array.isArray(rows) || rows.some((item) =>
    !item || typeof item !== 'object' || Array.isArray(item) ||
    (item.Project != null && typeof item.Project !== 'string') ||
    (!PROJECT_NUMBER.test(field(item.Project)) && field(item.Project) !== '')))
  const rowProjects = Array.isArray(rows) ? [...new Set(rows.flatMap((item) => {
    const number = field(item?.Project)
    return number && PROJECT_NUMBER.test(number) ? [number] : []
  }))].sort() : []

  return {
    givenNumber,
    projectNumber: PROJECT_NUMBER.test(project) ? project : null,
    mixedProjects: hasInvalidRows || (row.Project != null && typeof row.Project !== 'string') ||
      Boolean(project && !PROJECT_NUMBER.test(project)) || rowProjects.some((number) => number !== project),
    invoiceNumber: field(row.InvoiceNumber),
    supplierName: field(row.SupplierName),
    supplierNumber: field(row.SupplierNumber),
    ocr: field(row.OCR),
    invoiceDate: field(row.InvoiceDate),
    dueDate: field(row.DueDate),
    currency: field(row.Currency).toUpperCase(),
    totalAmountOre: amountOre(row.Total),
    vatAmountOre: amountOre(row.VAT),
    balanceOre: amountOre(row.Balance),
    booked: typeof row.Booked === 'boolean' ? row.Booked : null,
    cancelled: typeof row.Cancelled === 'boolean' ? row.Cancelled : null,
    credit: typeof row.Credit === 'boolean' ? row.Credit : null,
    paymentPending: typeof row.PaymentPending === 'boolean' ? row.PaymentPending : null,
    hasCreditReference: row.CreditReference != null && !/^0*$/.test(String(row.CreditReference).trim()),
  }
}

export type FortnoxInvoiceRecord = ReturnType<typeof readFortnoxInvoice>

export function assessFortnoxInvoice(data: FortnoxInvoiceRecord) {
  const { invoiceDate, dueDate, currency, cancelled, credit, supplierName, invoiceNumber,
    totalAmountOre, vatAmountOre, balanceOre } = data
  if (cancelled) return IMPORT_REVIEW.cancelled
  if (credit || data.hasCreditReference || (totalAmountOre !== null && totalAmountOre < 0)) return IMPORT_REVIEW.credit
  if (!isInvoiceDate(invoiceDate) || !isInvoiceDate(dueDate) || !supplierName || supplierName.length > 200 ||
      !invoiceNumber || invoiceNumber.length > 100 || cancelled === null || credit === null || !currency ||
      totalAmountOre === null || vatAmountOre === null) return IMPORT_REVIEW.missingFields
  if (currency !== 'SEK') return IMPORT_REVIEW.unsupportedCurrency
  if (vatAmountOre < 0 || totalAmountOre <= vatAmountOre) return IMPORT_REVIEW.missingFields
  if (balanceOre === null || balanceOre !== totalAmountOre) return IMPORT_REVIEW.balance
  if (data.mixedProjects) return IMPORT_REVIEW.mixedProjects
  return null
}
