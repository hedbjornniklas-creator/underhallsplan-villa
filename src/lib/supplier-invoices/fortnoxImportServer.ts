import 'server-only'
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { getFortnoxSupplierInvoiceAccess } from '@/lib/fortnox/server'
import { fetchFortnoxSupplierInvoice, getFortnoxConfiguration, listFortnoxSupplierInvoices } from '@/lib/fortnox/provider'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { isInvoiceDate, normalizeSupplierInvoiceDraft, signedInvoiceNet } from './domain'
import { assessFortnoxInvoice, IMPORT_REVIEW, parseInvoiceImportRequest, readFortnoxInvoice } from './fortnoxImportDomain'
import type { FortnoxInvoiceRecord } from './fortnoxImportDomain'
import { MAX_FORTNOX_IMPORT_SELECTION } from './fortnoxImportContracts'
import type { FortnoxInvoiceImportResult, FortnoxInvoicePreview, FortnoxInvoicePreviewRow, FortnoxInvoiceSearch } from './fortnoxImportContracts'
import { readGizmoFortnoxProjectLinks } from './fortnoxProjectLinks'
import type { GizmoFortnoxProjectLink } from './fortnoxProjectLinks'
import type { SupplierInvoiceDraft } from './contracts'
import { fortnoxCompanyInboxSnapshot, fortnoxInboxColumns, fortnoxInboxDbError, fortnoxInboxEntry } from './fortnoxInboxStorage'
import type { FortnoxInboxRow } from './fortnoxInboxStorage'

type Context = { orgId: string; userId: string }
type Access = Awaited<ReturnType<typeof getFortnoxSupplierInvoiceAccess>>
type Db = ReturnType<typeof createSupabaseAdminClient>
type LedgerRow = { id: string; source: string; external_id: string | null; body: SupplierInvoiceDraft }
type Candidate = {
  data: FortnoxInvoiceRecord; row: FortnoxInvoicePreviewRow; link: GizmoFortnoxProjectLink | null
  inboxRevision?: number
  pendingProject?: boolean
}
const MAX_LIST_PAGES = 5
const PREVIEW_TTL_MS = 20 * 60 * 1000

function normalizedName(value: string) {
  return value.toLowerCase().replace(/\s+/gu, '')
}

function invoiceNumberKey(value: string) {
  return value.trim().toLowerCase()
}

async function ledgerRows(db: Db, orgId: string): Promise<LedgerRow[]> {
  const rows: LedgerRow[] = []
  const pageSize = 250
  for (let offset = 0; offset < 10000; offset += pageSize) {
    const result = await db.from('supplier_invoices').select('id,source,external_id,body')
      .eq('org_id', orgId).order('id').range(offset, offset + pageSize - 1)
    if (result.error) throw new Error(fortnoxInboxDbError(result.error))
    const page = result.data as LedgerRow[]
    rows.push(...page)
    if (page.length < pageSize) return rows
  }
  throw new Error('FORTNOX_IMPORT_LEDGER_TOO_LARGE')
}

async function inboxRows(db: Db, orgId: string, tenantId: string, records: FortnoxInvoiceRecord[]) {
  const saved = new Map<string, FortnoxInboxRow>()
  for (let offset = 0; offset < records.length; offset += 100) {
    const ids = records.slice(offset, offset + 100).map(({ givenNumber }) => givenNumber)
    const result = await db.from('fortnox_supplier_invoice_inbox').select(fortnoxInboxColumns)
      .eq('org_id', orgId).eq('tenant_id', tenantId).in('given_number', ids)
    if (result.error) throw new Error(fortnoxInboxDbError(result.error))
    for (const row of result.data as FortnoxInboxRow[]) saved.set(row.given_number, row)
  }
  return saved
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

export function sameListedIdentity(summary: FortnoxInvoiceRecord, detail: FortnoxInvoiceRecord) {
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
  const isCredit = data.credit === true || data.hasCreditReference || data.totalAmountOre < 0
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

function classify(data: FortnoxInvoiceRecord, search: Partial<FortnoxInvoiceSearch>, tenantId: string,
  links: Map<string, GizmoFortnoxProjectLink>, existingByExternalId: Map<string, LedgerRow>, existingByNumber: Map<string, LedgerRow[]>,
  existingWithLegacyIds: LedgerRow[], inboxRows: Map<string, FortnoxInboxRow>): Candidate {
  const projectNumber = data.projectNumber
  const link = projectNumber ? links.get(projectNumber) ?? null : null
  const candidate: Candidate = {
    data, link, row: { givenNumber: data.givenNumber, invoiceNumber: data.invoiceNumber,
      supplierName: data.supplierName, invoiceDate: data.invoiceDate, projectNumber, currency: data.currency,
      totalAmountOre: data.totalAmountOre, projectName: link?.title ?? null, invoiceId: null,
      status: 'new', reason: null, canSave: false },
  }
  const row = candidate.row
  const inbox = inboxRows.get(data.givenNumber)
  const external = existingByExternalId.get(`${tenantId}:${data.givenNumber}`)
  // Keep the user's routing decision stable across imports. Automatically
  // routed metadata can be retried if the initial blocker has cleared.
  if (inbox) {
    candidate.inboxRevision = inbox.revision
    const saved = fortnoxInboxEntry(inbox)
    candidate.pendingProject = !inbox.manually_routed && saved.status === 'project' &&
      !saved.invoiceId && !!link && saved.projectCaseId === link.caseId && !link.isClosed
    const canAdvance = !inbox.manually_routed && !saved.invoiceId && (inbox.reason === 'possible_duplicate' ||
      (link && !link.isClosed && !data.mixedProjects &&
        (saved.status === 'review' || (candidate.pendingProject && !assessFortnoxInvoice(data)))))
    if (!canAdvance) {
      row.status = 'existing'
      row.reason = saved.reason
      row.invoiceId = saved.invoiceId
      row.disposition = saved.status === 'review' ? 'review' : saved.invoiceId ? 'project' : 'project_pending'
      if (saved.status === 'project' && external && !inbox.manually_routed && !compareExisting(external, data, link)) {
        row.status = 'review'
        row.reason = IMPORT_REVIEW.sourceChanged
      }
      return candidate
    }
  }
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
    } else {
      row.canSave = inbox?.reason !== 'possible_duplicate'
      row.disposition = 'review'
    }
    return candidate
  }

  if ((search.fromDate && search.toDate && isInvoiceDate(data.invoiceDate) && (data.invoiceDate < search.fromDate || data.invoiceDate > search.toDate)) ||
      (search.projectNumber && projectNumber && projectNumber !== search.projectNumber)) {
    row.status = 'review'
    row.reason = IMPORT_REVIEW.changedDuringImport
    return candidate
  }
  const routingReason = data.mixedProjects ? IMPORT_REVIEW.mixedProjects : !projectNumber ? IMPORT_REVIEW.missingProject :
    !link ? IMPORT_REVIEW.unmappedProject : link.isClosed ? IMPORT_REVIEW.closedProject : null
  const financialReason = assessFortnoxInvoice(data)
  row.reason = routingReason ?? financialReason
  row.status = row.reason ? 'review' : 'new'
  row.disposition = routingReason ? 'review' : financialReason ? 'project_pending' : 'project'
  row.canSave = true
  return candidate
}

function buildClassifier(
  search: Partial<FortnoxInvoiceSearch>, tenantId: string, linkedProjects: GizmoFortnoxProjectLink[],
  ledger: LedgerRow[], saved: Map<string, FortnoxInboxRow>
) {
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
  return (data: FortnoxInvoiceRecord) =>
    classify(data, search, tenantId, links, external, byNumber, existingWithLegacyIds, saved)
}

export async function readProjectFortnoxInvoiceClassifier(
  db: Db, orgId: string, tenantId: string, project: GizmoFortnoxProjectLink, records: FortnoxInvoiceRecord[],
) {
  const [ledger, saved] = await Promise.all([ledgerRows(db, orgId), inboxRows(db, orgId, tenantId, records)])
  return buildClassifier({ projectNumber: project.projectNumber }, tenantId, [project], ledger, saved)
}

function previewSignature(ctx: Context, access: Access, search: FortnoxInvoiceSearch, candidates: Candidate[], timestamp: string) {
  const ordered = [...candidates].sort((a, b) => a.data.givenNumber.localeCompare(b.data.givenNumber, 'en'))
  const snapshot = ordered.map(({ data, link, row, inboxRevision }) => [
    data, link?.caseId ?? null, link?.isClosed ?? null, row.status, row.invoiceId,
    row.reason, row.disposition, row.canSave, inboxRevision,
  ])
  return createHmac('sha256', getFortnoxConfiguration().clientSecret).update(JSON.stringify([
    'gizmo-fortnox-invoice-preview-v1', timestamp, ctx.orgId, ctx.userId, access.tenantId, access.connectionVersion, search, snapshot,
  ])).digest('base64url')
}

export function buildFortnoxInvoiceDraft(data: FortnoxInvoiceRecord, caseId: string, roundingOre = 0): SupplierInvoiceDraft {
  const credit = data.totalAmountOre! < 0
  const net = signedInvoiceNet(data.totalAmountOre, data.vatAmountOre, roundingOre)
  if (net === null) throw new Error('FORTNOX_INBOX_DETAIL_INVALID')
  const netAmountOre = Math.abs(net)
  return normalizeSupplierInvoiceDraft({
    supplierName: data.supplierName, supplierOrgNumber: '', invoiceNumber: data.invoiceNumber,
    invoiceDate: data.invoiceDate, dueDate: data.dueDate, documentKind: credit ? 'credit' : 'invoice', creditReferenceInvoiceId: null,
    currency: 'SEK', netAmountOre, vatAmountOre: Math.abs(data.vatAmountOre!), approvalStatus: 'registered',
    // Required by the V1 writer; never a statement about the balance of a Fortnox invoice.
    paymentStatus: 'unpaid', paidOn: null, notes: 'Importerad från Fortnox.', sourceText: '',
    allocations: [{ id: randomUUID(), caseId, itemId: null, category: 'other',
      description: 'Leverantörsfaktura från Fortnox', amountOre: netAmountOre }],
  })
}

function markReview(row: FortnoxInvoicePreviewRow, reason: string): FortnoxInvoicePreviewRow {
  return { ...row, status: 'review', reason, canSave: false, disposition: undefined }
}

export async function runFortnoxSupplierInvoiceImport(ctx: Context, payload: Record<string, unknown>): Promise<FortnoxInvoicePreview | FortnoxInvoiceImportResult> {
  const request = parseInvoiceImportRequest(payload)
  const { search } = request
  if (request.organizationId !== ctx.orgId) throw new Error('FORTNOX_IMPORT_CONNECTION_STALE')
  const access = await getFortnoxSupplierInvoiceAccess(ctx.orgId)
  if (access.profileId !== ctx.userId) throw new Error('INVOICE_FORBIDDEN')
  if (access.connectionVersion !== request.connectionVersion) throw new Error('FORTNOX_IMPORT_CONNECTION_STALE')
  const db = createSupabaseAdminClient()
  const linkedProjects = await readGizmoFortnoxProjectLinks(db, ctx.orgId, access.tenantId)
  if (!linkedProjects.some((link) => link.projectNumber === search.projectNumber && !link.isClosed)) {
    throw new Error('FORTNOX_PROJECT_UNAVAILABLE')
  }
  const [{ records: listed, truncated }, ledger] = await Promise.all([
    readInvoiceSearch(access.accessToken, search), ledgerRows(db, ctx.orgId),
  ])
  const records = listed.filter((invoice) => invoice.booked === true && invoice.projectNumber === search.projectNumber &&
    isInvoiceDate(invoice.invoiceDate) && invoice.invoiceDate >= search.fromDate && invoice.invoiceDate <= search.toDate)
  const saved = await inboxRows(db, ctx.orgId, access.tenantId, records)
  const classifyInvoice = buildClassifier(search, access.tenantId, linkedProjects, ledger, saved)
  let candidates = records.map(classifyInvoice)
  const details = new Map<string, FortnoxInvoiceRecord | null>()
  if (!truncated) {
    // The list can be sparse (e.g. missing VAT). A possible duplicate needs
    // authoritative details before it can be confirmed as already registered.
    const incomplete = candidates.filter(({ row }) => row.reason === IMPORT_REVIEW.possibleDuplicate)
    if (incomplete.length <= MAX_FORTNOX_IMPORT_SELECTION) {
      await loadDetails(access.accessToken, incomplete.map(({ data }) => data), details)
      candidates = candidates.map((candidate) => {
        if (!details.has(candidate.data.givenNumber)) return candidate
        const detail = details.get(candidate.data.givenNumber)
        if (detail?.booked !== true || !sameListedIdentity(candidate.data, detail)) {
          return { ...candidate, row: markReview(candidate.row, IMPORT_REVIEW.changedDuringImport) }
        }
        const enriched = classifyInvoice(detail)
        // A known duplicate candidate never becomes importable just because a
        // second response holds a different subset of possible matching fields.
        return candidate.row.reason === IMPORT_REVIEW.possibleDuplicate &&
          enriched.row.status !== 'existing' && enriched.row.reason !== IMPORT_REVIEW.possibleDuplicate
          ? candidate
          : enriched
      })
    }
  }
  candidates = candidates.map(({ row, ...candidate }) => ({
    ...candidate, row: row.canSave ? { ...row, disposition: 'review', status: 'review' } : row,
  }))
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
  const toVerify = (selected as Candidate[]).filter(({ row, data }) => row.canSave && !details.has(data.givenNumber))
  // Keep the combined burst for preview verification and selected details
  // under Fortnox's per-tenant sliding-window request limit.
  if (toVerify.length && details.size) await new Promise((resolve) => setTimeout(resolve, 5_000))
  await loadDetails(access.accessToken, toVerify.map(({ data }) => data), details)

  const result: FortnoxInvoiceImportResult = {
    organizationId: ctx.orgId, imported: 0, existing: 0, review: 0, placedInProject: 0, savedForReview: 0, rows: [],
  }
  const ready: FortnoxInvoiceRecord[] = []
  for (const { row, data } of selected as Candidate[]) {
    if (!row.canSave) continue
    const detail = details.get(data.givenNumber)
    if (detail?.booked === true && sameListedIdentity(data, detail)) ready.push(detail)
  }
  const savedByGivenNumber = new Map<string, { entry: FortnoxInboxRow; outcome: string }>()
  if (ready.length) {
    const { data, error } = await db.rpc('queue_fortnox_supplier_invoices', {
      p_org_id: ctx.orgId, p_user_id: ctx.userId, p_tenant_id: access.tenantId,
      p_connection_version: access.connectionVersion, p_allow_before_cutoff: true,
      p_invoices: ready.map((invoice) => ({ givenNumber: invoice.givenNumber, snapshot: fortnoxCompanyInboxSnapshot(invoice) })),
    })
    if (error) throw new Error(fortnoxInboxDbError(error))
    if (!Array.isArray(data) || data.length !== ready.length) throw new Error('FORTNOX_IMPORT_WRITE_FAILED')
    for (const [index, item] of data.entries()) {
      if (item?.givenNumber !== ready[index].givenNumber || !item.entry?.id) throw new Error('FORTNOX_IMPORT_WRITE_FAILED')
      savedByGivenNumber.set(item.givenNumber, item)
    }
  }
  for (const candidate of selected as Candidate[]) {
    let { row } = candidate
    const savedInvoice = savedByGivenNumber.get(row.givenNumber)
    if (savedInvoice) {
      const entry = fortnoxInboxEntry(savedInvoice.entry)
      const existing = savedInvoice.outcome === 'existing' || savedInvoice.outcome === 'unchanged'
      row = { ...row, invoiceId: entry.invoiceId, canSave: false, reason: entry.reason, status: existing ? 'existing' : 'review',
        disposition: entry.status === 'review' ? 'review' : entry.invoiceId ? 'project' : 'project_pending' }
      if (!existing) result.savedForReview++
    } else if (row.canSave) {
      row = markReview(row, IMPORT_REVIEW.changedDuringImport)
    }
    if (row.status === 'existing') result.existing++
    else result.review++
    result.rows.push(row)
  }
  return result
}
