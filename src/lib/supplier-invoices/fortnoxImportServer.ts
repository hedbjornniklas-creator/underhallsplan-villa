import 'server-only'
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { getFortnoxSupplierInvoiceAccess } from '@/lib/fortnox/server'
import { fetchFortnoxSupplierInvoice, getFortnoxConfiguration, listFortnoxSupplierInvoices } from '@/lib/fortnox/provider'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { normalizeSupplierInvoiceDraft } from './domain'
import { assessFortnoxInvoice, IMPORT_REVIEW, parseInvoiceImportRequest, readFortnoxInvoice } from './fortnoxImportDomain'
import type { FortnoxInvoiceRecord } from './fortnoxImportDomain'
import { MAX_FORTNOX_IMPORT_SELECTION } from './fortnoxImportContracts'
import type { FortnoxInvoiceImportResult, FortnoxInvoicePreview, FortnoxInvoicePreviewRow, FortnoxInvoiceSearch } from './fortnoxImportContracts'
import { readGizmoFortnoxProjectLinks } from './fortnoxProjectLinks'
import type { GizmoFortnoxProjectLink } from './fortnoxProjectLinks'
import type { SupplierInvoiceDraft } from './contracts'

type Context = { orgId: string; userId: string }
type Access = Awaited<ReturnType<typeof getFortnoxSupplierInvoiceAccess>>
type Db = ReturnType<typeof createSupabaseAdminClient>
type LedgerRow = { id: string; source: string; external_id: string | null; body: SupplierInvoiceDraft }
type Candidate = { data: FortnoxInvoiceRecord; row: FortnoxInvoicePreviewRow; link: GizmoFortnoxProjectLink | null }
const MAX_LIST_PAGES = 5
const PREVIEW_TTL_MS = 20 * 60 * 1000

function normalizedName(value: string) {
  return value.toLowerCase().replace(/\s+/gu, '')
}

function invoiceNumberKey(value: string) {
  return value.trim().toLowerCase()
}

function checkedDbError(error: { code?: string; message?: string }) {
  if (['42P01', '42883', 'PGRST202', 'PGRST205'].includes(error.code ?? '')) return 'INVOICE_SCHEMA_REQUIRED'
  if (error.message && ['ORG_ADMIN_REQUIRED', 'INVOICE_FORBIDDEN', 'FORTNOX_IMPORT_CONNECTION_STALE', 'INVOICE_INVALID', 'INVOICE_ALLOCATION_INVALID'].includes(error.message)) return error.message
  return 'FORTNOX_IMPORT_WRITE_FAILED'
}

async function ledgerRows(db: Db, orgId: string): Promise<LedgerRow[]> {
  const rows: LedgerRow[] = []
  const pageSize = 250
  for (let offset = 0; offset < 10000; offset += pageSize) {
    const result = await db.from('supplier_invoices').select('id,source,external_id,body')
      .eq('org_id', orgId).order('id').range(offset, offset + pageSize - 1)
    if (result.error) throw new Error(checkedDbError(result.error))
    const page = result.data as LedgerRow[]
    rows.push(...page)
    if (page.length < pageSize) return rows
  }
  throw new Error('FORTNOX_IMPORT_LEDGER_TOO_LARGE')
}

async function readInvoiceSearch(accessToken: string, search: FortnoxInvoiceSearch) {
  const first = await listFortnoxSupplierInvoices(accessToken, search)
  const next = await Promise.all(Array.from({ length: Math.max(0, Math.min(first.totalPages, MAX_LIST_PAGES) - 1) },
    (_, i) => listFortnoxSupplierInvoices(accessToken, { ...search, page: i + 2 })))
  const truncated = first.totalPages > MAX_LIST_PAGES
  const records = [first, ...next].flatMap((page) => page.rows.map(readFortnoxInvoice))
  const changedPagination = next.some((page) => page.totalPages !== first.totalPages || page.totalResources !== first.totalResources)
  if (changedPagination || new Set(records.map((row) => row.givenNumber)).size !== records.length ||
      (!truncated && records.length !== first.totalResources)) throw new Error('FORTNOX_IMPORT_SEARCH_CHANGED')
  return { records, truncated }
}

async function loadDetails(accessToken: string, records: FortnoxInvoiceRecord[], details: Map<string, FortnoxInvoiceRecord | null>) {
  for (let offset = 0; offset < records.length; offset += 5) {
    await Promise.all(records.slice(offset, offset + 5).map(async ({ givenNumber }) => {
      try {
        details.set(givenNumber, readFortnoxInvoice(await fetchFortnoxSupplierInvoice(accessToken, givenNumber)))
      } catch (error) {
        if (!(error instanceof Error) || error.message !== 'FORTNOX_SUPPLIER_INVOICE_NOT_FOUND') throw error
        details.set(givenNumber, null)
      }
    }))
  }
}

function sameListedIdentity(summary: FortnoxInvoiceRecord, detail: FortnoxInvoiceRecord) {
  return summary.givenNumber === detail.givenNumber &&
    (!summary.invoiceNumber || invoiceNumberKey(summary.invoiceNumber) === invoiceNumberKey(detail.invoiceNumber)) &&
    (!summary.invoiceDate || summary.invoiceDate === detail.invoiceDate) &&
    (!summary.supplierNumber || summary.supplierNumber === detail.supplierNumber) &&
    (!summary.currency || summary.currency === detail.currency) &&
    (!summary.projectNumber || summary.projectNumber === detail.projectNumber) &&
    (summary.totalAmountOre === null || summary.totalAmountOre === detail.totalAmountOre)
}

function sameDocument(row: LedgerRow, data: FortnoxInvoiceRecord) {
  const { body } = row
  if (data.totalAmountOre === null || data.vatAmountOre === null) return false
  const isCredit = data.credit === true || data.totalAmountOre < 0
  return body.currency === data.currency && body.invoiceDate === data.invoiceDate &&
    invoiceNumberKey(body.invoiceNumber) === invoiceNumberKey(data.invoiceNumber) &&
    body.netAmountOre + body.vatAmountOre === Math.abs(data.totalAmountOre) &&
    body.vatAmountOre === Math.abs(data.vatAmountOre) && (body.documentKind === 'credit') === isCredit
}

function looksLikeLegacyMatch(row: LedgerRow, data: FortnoxInvoiceRecord, link: GizmoFortnoxProjectLink | null) {
  if (normalizedName(row.body.supplierName) === normalizedName(data.supplierName)) return true
  // The earlier one-project import left an explicit source/serial note. Treat
  // it as corroboration only when the document fields and allocation match too.
  return link !== null && row.body.allocations.some((part) => part.caseId === link.caseId) && hasLegacySerial(row, data.givenNumber)
}

function hasLegacySerial(row: LedgerRow, givenNumber: string) {
  if (row.source !== 'manual' || !row.body.notes.startsWith('Källa: Fortnox, ')) return false
  const serial = /(?:^|\s)Löpnummer (\d{1,10})\./u.exec(row.body.notes)?.[1]
  return serial === givenNumber
}

function compareExisting(row: LedgerRow, data: FortnoxInvoiceRecord, link: GizmoFortnoxProjectLink | null) {
  return sameDocument(row, data) && normalizedName(row.body.supplierName) === normalizedName(data.supplierName) &&
    row.body.dueDate === data.dueDate && assessFortnoxInvoice(data) === null && link !== null &&
    row.body.allocations.some((part) => part.caseId === link.caseId)
}

function classify(data: FortnoxInvoiceRecord, search: FortnoxInvoiceSearch, tenantId: string,
  links: Map<string, GizmoFortnoxProjectLink>, existingByExternalId: Map<string, LedgerRow>, existingByNumber: Map<string, LedgerRow[]>,
  existingWithLegacyIds: LedgerRow[]): Candidate {
  const projectNumber = data.projectNumber
  const link = projectNumber ? links.get(projectNumber) ?? null : null
  const candidate: Candidate = {
    data, link, row: { givenNumber: data.givenNumber, invoiceNumber: data.invoiceNumber,
      supplierName: data.supplierName, invoiceDate: data.invoiceDate, projectNumber, currency: data.currency,
      totalAmountOre: data.totalAmountOre, projectName: link?.title ?? null, invoiceId: null,
      status: 'new', reason: null },
  }
  const row = candidate.row
  const external = existingByExternalId.get(`${tenantId}:${data.givenNumber}`)
  if (external) {
    row.invoiceId = external.id
    row.status = compareExisting(external, data, link) ? 'existing' : 'review'
    row.reason = row.status === 'review' ? IMPORT_REVIEW.sourceChanged : null
    return candidate
  }

  const sameNumber = data.invoiceNumber ? existingByNumber.get(invoiceNumberKey(data.invoiceNumber)) ?? [] : []
  const probableMatches = new Set(sameNumber.filter((local) => sameDocument(local, data) ||
    local.body.invoiceDate === data.invoiceDate ||
    normalizedName(local.body.supplierName) === normalizedName(data.supplierName) ||
    (local.body.currency === data.currency && data.totalAmountOre !== null &&
      local.body.netAmountOre + local.body.vatAmountOre === Math.abs(data.totalAmountOre) &&
      local.body.vatAmountOre === data.vatAmountOre)))
  for (const local of existingWithLegacyIds) {
    if (hasLegacySerial(local, data.givenNumber) || (local.source === 'fortnox' && local.external_id === data.givenNumber)) probableMatches.add(local)
  }
  if (probableMatches.size) {
    const match = probableMatches.size === 1 ? [...probableMatches][0] : null
    row.status = 'review'
    row.reason = IMPORT_REVIEW.possibleDuplicate
    row.invoiceId = match?.id ?? null
    if (match?.source === 'manual' && sameDocument(match, data) && looksLikeLegacyMatch(match, data, link)) {
      row.status = 'existing'
      row.reason = 'Fakturan finns redan i Gizmo.'
    }
    return candidate
  }

  let reason: string | null = assessFortnoxInvoice(data)
  if (!reason && (data.invoiceDate < search.fromDate || data.invoiceDate > search.toDate ||
      (search.projectNumber && projectNumber !== search.projectNumber))) reason = IMPORT_REVIEW.changedDuringImport
  if (!reason && !link) reason = IMPORT_REVIEW.unmappedProject
  if (!reason && link?.isClosed) reason = IMPORT_REVIEW.closedProject
  if (reason) {
    row.status = 'review'
    row.reason = reason
  }
  return candidate
}

function previewSignature(ctx: Context, access: Access, search: FortnoxInvoiceSearch, candidates: Candidate[], timestamp: string) {
  const ordered = [...candidates].sort((a, b) => a.data.givenNumber.localeCompare(b.data.givenNumber, 'en'))
  const snapshot = ordered.map(({ data, link, row }) => [data, link?.caseId ?? null, link?.isClosed ?? null, row.status, row.invoiceId])
  return createHmac('sha256', getFortnoxConfiguration().clientSecret).update(JSON.stringify([
    'gizmo-fortnox-invoice-preview-v1', timestamp, ctx.orgId, ctx.userId, access.tenantId, access.connectionVersion, search, snapshot,
  ])).digest('base64url')
}

function buildDraft(data: FortnoxInvoiceRecord, link: GizmoFortnoxProjectLink): SupplierInvoiceDraft {
  const netAmountOre = data.totalAmountOre! - data.vatAmountOre!
  return normalizeSupplierInvoiceDraft({
    supplierName: data.supplierName, supplierOrgNumber: '', invoiceNumber: data.invoiceNumber,
    invoiceDate: data.invoiceDate, dueDate: data.dueDate, documentKind: 'invoice', creditReferenceInvoiceId: null,
    currency: 'SEK', netAmountOre, vatAmountOre: data.vatAmountOre!, approvalStatus: 'registered',
    paymentStatus: 'unpaid', paidOn: null, notes: 'Importerad från Fortnox.', sourceText: '',
    allocations: [{ id: randomUUID(), caseId: link.caseId, itemId: null, category: 'other',
      description: 'Leverantörsfaktura från Fortnox', amountOre: netAmountOre }],
  })
}

function markReview(row: FortnoxInvoicePreviewRow, reason: string): FortnoxInvoicePreviewRow {
  return { ...row, status: 'review', reason }
}

const writeReviewReasons: Record<string, string> = {
  source_changed: IMPORT_REVIEW.sourceChanged,
  project_mapping_changed: IMPORT_REVIEW.projectChanged,
  possible_duplicate: IMPORT_REVIEW.possibleDuplicate,
}

export async function runFortnoxSupplierInvoiceImport(ctx: Context, payload: Record<string, unknown>): Promise<FortnoxInvoicePreview | FortnoxInvoiceImportResult> {
  const request = parseInvoiceImportRequest(payload)
  const { search } = request
  if (request.organizationId !== ctx.orgId) throw new Error('FORTNOX_IMPORT_CONNECTION_STALE')
  const access = await getFortnoxSupplierInvoiceAccess(ctx.orgId)
  if (access.profileId !== ctx.userId) throw new Error('INVOICE_FORBIDDEN')
  if (access.connectionVersion !== request.connectionVersion) throw new Error('FORTNOX_IMPORT_CONNECTION_STALE')
  const db = createSupabaseAdminClient()
  const [{ records, truncated }, linkedProjects, ledger] = await Promise.all([
    readInvoiceSearch(access.accessToken, search), readGizmoFortnoxProjectLinks(db, ctx.orgId, access.tenantId), ledgerRows(db, ctx.orgId),
  ])
  const links = new Map(linkedProjects.map((link) => [link.projectNumber, link]))
  const external = new Map<string, LedgerRow>()
  const byNumber = new Map<string, LedgerRow[]>()
  const existingWithLegacyIds: LedgerRow[] = []
  for (const invoice of ledger) {
    if (invoice.source === 'fortnox' && invoice.external_id) external.set(invoice.external_id, invoice)
    if ((invoice.source === 'manual' && invoice.body.notes.startsWith('Källa: Fortnox, ')) ||
        (invoice.source === 'fortnox' && invoice.external_id && !invoice.external_id.includes(':'))) {
      existingWithLegacyIds.push(invoice)
    }
    const key = invoiceNumberKey(invoice.body.invoiceNumber)
    const group = byNumber.get(key) ?? []
    group.push(invoice)
    byNumber.set(key, group)
  }
  const classifyInvoice = (data: FortnoxInvoiceRecord) =>
    classify(data, search, access.tenantId, links, external, byNumber, existingWithLegacyIds)
  let candidates = records.map(classifyInvoice)
  const details = new Map<string, FortnoxInvoiceRecord | null>()
  if (!truncated) {
    // The list can be sparse (e.g. missing VAT). A possible duplicate needs
    // authoritative details before it can be confirmed as already registered.
    const incomplete = candidates.filter(({ row }) => row.status === 'review' && (
      row.reason === IMPORT_REVIEW.possibleDuplicate || row.reason === IMPORT_REVIEW.sourceChanged ||
      row.reason === IMPORT_REVIEW.missingFields
    ))
    if (incomplete.length <= MAX_FORTNOX_IMPORT_SELECTION) {
      await loadDetails(access.accessToken, incomplete.map(({ data }) => data), details)
      candidates = candidates.map((candidate) => {
        if (!details.has(candidate.data.givenNumber)) return candidate
        const detail = details.get(candidate.data.givenNumber)
        if (!detail || !sameListedIdentity(candidate.data, detail)) {
          return { ...candidate, row: markReview(candidate.row, IMPORT_REVIEW.changedDuringImport) }
        }
        const enriched = classifyInvoice(detail)
        // A known duplicate candidate never becomes importable just because a
        // second response holds a different subset of possible matching fields.
        return candidate.row.reason === IMPORT_REVIEW.possibleDuplicate && enriched.row.status === 'new'
          ? candidate
          : enriched
      })
    }
  }
  if (request.operation === 'preview') {
    const timestamp = String(Date.now())
    return { projectNumber: search.projectNumber ?? null, rows: candidates.map(({ row }) => row), truncated,
      previewToken: `v1.${timestamp}.${previewSignature(ctx, access, search, candidates, timestamp)}` }
  }
  if (truncated) throw new Error('FORTNOX_IMPORT_SEARCH_TRUNCATED')

  const [, timestamp, tokenSignature] = request.previewToken.split('.')
  const age = Date.now() - Number(timestamp)
  const expected = previewSignature(ctx, access, search, candidates, timestamp)
  if (age < 0 || age > PREVIEW_TTL_MS || !timingSafeEqual(Buffer.from(tokenSignature), Buffer.from(expected))) {
    throw new Error('FORTNOX_IMPORT_PREVIEW_STALE')
  }
  const byId = new Map(candidates.map((candidate) => [candidate.data.givenNumber, candidate]))
  const selected = request.givenNumbers.map((id) => byId.get(id))
  if (selected.some((candidate) => !candidate)) throw new Error('FORTNOX_IMPORT_PREVIEW_STALE')

  // Re-read each selected authoritative document before making any local writes.
  const toVerify = (selected as Candidate[]).filter(({ row, data }) => row.status === 'new' && !details.has(data.givenNumber))
  // Keep the combined burst for preview verification and selected details
  // under Fortnox's per-tenant sliding-window request limit.
  if (toVerify.length && details.size) await new Promise((resolve) => setTimeout(resolve, 5_000))
  await loadDetails(access.accessToken, toVerify.map(({ data }) => data), details)

  const result: FortnoxInvoiceImportResult = { imported: 0, existing: 0, review: 0, rows: [] }
  for (const candidate of selected as Candidate[]) {
    let { row } = candidate
    const { data, link } = candidate
    if (row.status === 'new' && link) {
      const detail = details.get(data.givenNumber)
      if (!detail || JSON.stringify(data) !== JSON.stringify(detail) || assessFortnoxInvoice(detail)) {
        row = markReview(row, IMPORT_REVIEW.changedDuringImport)
      } else {
        const response = await db.rpc('import_fortnox_supplier_invoice', {
          p_org_id: ctx.orgId, p_user_id: ctx.userId, p_tenant_id: access.tenantId,
          p_connection_version: access.connectionVersion, p_given_number: data.givenNumber,
          p_fortnox_project_number: link.projectNumber, p_body: buildDraft(detail, link),
        })
        if (response.error) {
          const code = checkedDbError(response.error)
          if (!result.rows.length && code !== 'FORTNOX_IMPORT_WRITE_FAILED') throw new Error(code)
          row = markReview(row, IMPORT_REVIEW.unknownOutcome)
        } else if (response.data?.status === 'imported' && typeof response.data?.id === 'string') {
          result.imported++
          result.rows.push({ ...row, status: 'existing', reason: null, invoiceId: response.data.id })
          continue
        } else if (response.data?.status === 'existing' && typeof response.data?.id === 'string') {
          row = { ...row, status: 'existing', reason: null, invoiceId: response.data.id }
        } else {
          const reason = typeof response.data?.reason === 'string' ? writeReviewReasons[response.data.reason] : null
          row = markReview(row, reason ?? IMPORT_REVIEW.unknownOutcome)
        }
      }
    }
    if (row.status === 'existing') result.existing++
    else result.review++
    result.rows.push(row)
  }
  return result
}
