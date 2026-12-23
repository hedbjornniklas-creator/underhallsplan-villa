import 'server-only'
import { getFortnoxSupplierInvoiceAccess } from '@/lib/fortnox/server'
import { fetchFortnoxSupplierInvoice } from '@/lib/fortnox/provider'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { administrationUuid } from '@/lib/action-cases/projectCompletion'
import { assessFortnoxInvoice, readFortnoxInvoice, reviewedInvoiceIssue } from './fortnoxImportDomain'
import { buildFortnoxInvoiceDraft } from './fortnoxImportServer'
import { fortnoxInboxColumns, fortnoxInboxDbError, fortnoxInboxEntry, fortnoxInboxSnapshot, fortnoxInboxStoredReason } from './fortnoxInboxStorage'
import type { FortnoxInboxRow } from './fortnoxInboxStorage'
import type { FortnoxProjectPart, FortnoxSupplierInvoiceInboxWorkspace } from './fortnoxImportContracts'
import { getProjectSupplierInvoiceContext } from './projectServer'
import type { SupplierInvoiceDraft } from './contracts'

type Context = { orgId: string; userId: string; isAdmin: boolean }
type Db = ReturnType<typeof createSupabaseAdminClient>

export async function getFortnoxSupplierInvoiceInbox(ctx: Context, caseId: string | null, register = false, entryId: string | null = null): Promise<FortnoxSupplierInvoiceInboxWorkspace> {
  if (caseId !== null) await getProjectSupplierInvoiceContext(ctx, caseId)
  else if (!ctx.isAdmin) throw new Error('ORG_ADMIN_REQUIRED')
  const companyRegister = register && caseId === null && ctx.isAdmin
  if (entryId !== null && (!companyRegister || !administrationUuid(entryId))) throw new Error('INVOICE_INVALID')

  const db = createSupabaseAdminClient()
  const connection = ctx.isAdmin ? await currentConnection(db, ctx.orgId) : null
  const entries: FortnoxSupplierInvoiceInboxWorkspace['entries'] = []
  const pageSize = 250
  for (let offset = 0; ; offset += pageSize) {
    const table = db.from('fortnox_supplier_invoice_inbox')
    const query = companyRegister ? table.select(`${fortnoxInboxColumns},review_draft,import_detail,supplier_invoice_revision` as const) : table.select(fortnoxInboxColumns)
    query.eq('org_id', ctx.orgId)
    if (entryId !== null) query.eq('id', entryId)
    if (!companyRegister) query.eq('status', caseId === null ? 'review' : 'project')
    if (caseId !== null) query.eq('project_case_id', caseId)
    const result = await query.order('updated_at', { ascending: false }).order('id').range(offset, offset + pageSize - 1)
    if (result.error) {
      if (fortnoxInboxDbError(result.error) === 'INVOICE_SCHEMA_REQUIRED') {
        return { organizationId: ctx.orgId, canManage: false, entries: [] }
      }
      throw new Error(fortnoxInboxDbError(result.error))
    }
    const rows = result.data as FortnoxInboxRow[]
    entries.push(...rows.map((row) => ({
      ...fortnoxInboxEntry(row), canMove: connection?.tenantId === row.tenant_id,
      ...(companyRegister && {
        reviewDraft: row.review_draft ?? null,
        externalId: row.tenant_id + ':' + row.given_number,
        needsAttention: ['possible_duplicate', 'source_changed', 'project_mapping_changed', 'details_unavailable'].includes(row.reason ?? ''),
      }),
    })))
    if (rows.length < pageSize) return { organizationId: ctx.orgId, canManage: connection !== null, entries }
  }
}

async function currentConnection(db: Db, orgId: string) {
  const result = await db.from('fortnox_connections').select('tenant_id,connection_version')
    .eq('org_id', orgId).eq('status', 'connected').not('last_verified_at', 'is', null)
    .contains('granted_scopes', ['supplierinvoice']).maybeSingle()
  if (result.error) {
    if (fortnoxInboxDbError(result.error) === 'INVOICE_SCHEMA_REQUIRED') return null
    throw new Error(fortnoxInboxDbError(result.error))
  }
  const tenantId = result.data?.tenant_id
  const connectionVersion = Number(result.data?.connection_version)
  if (typeof tenantId !== 'string' || !Number.isSafeInteger(connectionVersion) || connectionVersion < 1) {
    return null
  }
  return { tenantId, connectionVersion }
}

async function verifiedDetail(ctx: Context, saved: FortnoxInboxRow, version: number) {
  if (saved.import_detail != null) {
    if (!saved.import_detail.givenNumber) throw new Error('FORTNOX_INBOX_DETAIL_PENDING')
    if (saved.import_detail.givenNumber !== saved.given_number) throw new Error('FORTNOX_INBOX_SOURCE_MISMATCH')
    return saved.import_detail
  }
  const access = await getFortnoxSupplierInvoiceAccess(ctx.orgId)
  if (access.profileId !== ctx.userId) throw new Error('INVOICE_FORBIDDEN')
  if (access.tenantId !== saved.tenant_id || access.connectionVersion !== version) throw new Error('FORTNOX_IMPORT_CONNECTION_STALE')
  const detail = readFortnoxInvoice(await fetchFortnoxSupplierInvoice(access.accessToken, saved.given_number))
  const snapshot = fortnoxInboxSnapshot(detail)
  const prior = saved.snapshot
  if (detail.givenNumber !== saved.given_number ||
      (prior.supplierName && snapshot.supplierName !== prior.supplierName) ||
      (prior.invoiceNumber && snapshot.invoiceNumber !== prior.invoiceNumber) ||
      (prior.invoiceDate && snapshot.invoiceDate !== prior.invoiceDate) ||
      (prior.currency && snapshot.currency !== prior.currency) ||
      (prior.totalAmountOre !== null && snapshot.totalAmountOre !== prior.totalAmountOre) ||
      (prior.vatAmountOre != null && prior.vatAmountOre !== detail.vatAmountOre)) {
    throw new Error('FORTNOX_INBOX_SOURCE_MISMATCH')
  }
  return detail
}

export async function getReviewAmounts(ctx: Context, id: string, revision: number) {
  if (!ctx.isAdmin) throw new Error('ORG_ADMIN_REQUIRED')
  if (!administrationUuid(id) || !Number.isSafeInteger(revision) || revision < 1) throw new Error('INVOICE_INVALID')
  const db = createSupabaseAdminClient()
  const connection = await currentConnection(db, ctx.orgId)
  if (!connection) throw new Error('FORTNOX_IMPORT_CONNECTION_STALE')
  const result = await db.from('fortnox_supplier_invoice_inbox').select(`${fortnoxInboxColumns},import_detail` as const)
    .eq('org_id', ctx.orgId).eq('tenant_id', connection.tenantId).eq('id', id).eq('status', 'review').maybeSingle()
  if (result.error) throw new Error(fortnoxInboxDbError(result.error))
  if (result.data?.revision !== revision) throw new Error('FORTNOX_INBOX_STALE')
  const detail = await verifiedDetail(ctx, result.data as FortnoxInboxRow, connection.connectionVersion)
  return { amountOre: detail.totalAmountOre, vatAmountOre: detail.vatAmountOre, currency: detail.currency }
}

function projectParts(value: unknown, first: string, minimum = 2) {
  if (!Array.isArray(value) || value.length < minimum || value.length > 100 || value[0]?.caseId !== first) {
    throw new Error('INVOICE_ALLOCATION_INVALID')
  }
  const seen = new Set<string | null>()
  return value.map((row): FortnoxProjectPart => {
    if (!row || Object.keys(row).length !== 2 ||
        (row.caseId !== null && (typeof row.caseId !== 'string' || !administrationUuid(row.caseId))) ||
        seen.has(row.caseId) || !Number.isSafeInteger(row.amountOre) || row.amountOre === 0 || Math.abs(row.amountOre) > 99_999_999_999) {
      throw new Error('INVOICE_ALLOCATION_INVALID')
    }
    seen.add(row.caseId)
    return { caseId: row.caseId, amountOre: row.amountOre }
  })
}

export async function moveFortnoxSupplierInvoice(ctx: Context, input: Record<string, unknown>) {
  if (!ctx.isAdmin) throw new Error('ORG_ADMIN_REQUIRED')
  const { organizationId, id, expectedRevision, caseId } = input
  if (organizationId !== ctx.orgId) throw new Error('ORG_SELECTION_INVALID')
  const confirm = input.confirmReview === true
  if (Object.keys(input).some((key) => !['organizationId', 'id', 'expectedRevision', 'caseId', 'confirmReview', 'parts'].includes(key)) ||
      (('confirmReview' in input || 'parts' in input) && (!confirm || !caseId)) ||
      typeof id !== 'string' || !administrationUuid(id) ||
      typeof expectedRevision !== 'number' || !Number.isInteger(expectedRevision) || expectedRevision < 1 || expectedRevision > 2147483647 ||
      (caseId !== null && (typeof caseId !== 'string' || !administrationUuid(caseId)))) {
    throw new Error('INVOICE_INVALID')
  }

  const parts = caseId && 'parts' in input ? projectParts(input.parts, caseId) : null
  const db = createSupabaseAdminClient()
  const connection = await currentConnection(db, ctx.orgId)
  if (!connection) throw new Error('FORTNOX_IMPORT_CONNECTION_STALE')
  const { tenantId, connectionVersion } = connection
  const lookup = await db.from('fortnox_supplier_invoice_inbox').select(`${fortnoxInboxColumns},import_detail` as const)
    .eq('org_id', ctx.orgId).eq('tenant_id', tenantId).eq('id', id).maybeSingle()
  if (lookup.error) throw new Error(fortnoxInboxDbError(lookup.error))
  if (!lookup.data) throw new Error('FORTNOX_INBOX_NOT_FOUND')
  const saved = lookup.data as FortnoxInboxRow
  if (saved.revision !== expectedRevision) throw new Error('FORTNOX_INBOX_STALE')
  if (confirm && (saved.status !== 'review' || saved.project_case_id || (parts && saved.supplier_invoice_id))) throw new Error('FORTNOX_INBOX_STALE')
  if (!confirm && caseId !== null && caseId !== saved.project_case_id && saved.company_intake && !saved.reviewed_at) {
    throw new Error('FORTNOX_INBOX_REVIEW_REQUIRED')
  }
  let body: SupplierInvoiceDraft | null = null
  let reason: string | null = null
  const retry = !confirm && caseId !== null && saved.project_case_id === caseId && !saved.supplier_invoice_id && saved.import_detail != null
  if (caseId !== null && (caseId !== saved.project_case_id || retry) && !saved.supplier_invoice_id) {
    if (saved.reason === 'possible_duplicate') throw new Error('FORTNOX_INBOX_POSSIBLE_DUPLICATE')
    for (const part of parts ?? [{ caseId }]) {
      if (!part.caseId) continue
      const project = await getProjectSupplierInvoiceContext(ctx, part.caseId)
      if (project.status === 'completed' || project.status === 'cancelled') throw new Error('FORTNOX_PROJECT_UNAVAILABLE')
    }
    const detail = await verifiedDetail(ctx, saved, connectionVersion)
    if (confirm && (detail.cancelled || detail.booked !== true)) throw new Error('FORTNOX_INBOX_SOURCE_MISMATCH')
    // A verified, explicit split replaces automatic project matching, not the other import checks.
    const candidate = parts && !detail.invalidProjectData ? { ...detail, mixedProjects: false } : detail
    reason = saved.import_detail ? reviewedInvoiceIssue(candidate, saved.import_detail.roundingOre) : assessFortnoxInvoice(candidate)
    if (parts && reason) throw new Error('FORTNOX_INBOX_SPLIT_UNAVAILABLE')
    if (reason && saved.import_detail) throw new Error('FORTNOX_INBOX_DETAIL_INVALID')
    if (!reason) body = buildFortnoxInvoiceDraft(detail, caseId, saved.import_detail?.roundingOre ?? 0)
    if (parts && parts.reduce((sum, p) => sum + p.amountOre, 0) !== (body && (body.documentKind === 'credit' ? -body.netAmountOre : body.netAmountOre))) throw new Error('INVOICE_ALLOCATION_INVALID')
  }
  const result = await db.rpc(confirm ? 'assign_reviewed_fortnox_invoice' : 'move_fortnox_supplier_invoice', {
    p_org_id: ctx.orgId, p_user_id: ctx.userId, p_tenant_id: tenantId, p_connection_version: connectionVersion,
    p_inbox_id: id, p_expected_revision: expectedRevision, p_project_case_id: caseId,
    p_body: body, p_reason: fortnoxInboxStoredReason(reason),
    ...(confirm && { p_parts: parts }),
  })
  if (result.error) throw new Error(fortnoxInboxDbError(result.error))
  if (!result.data?.id) throw new Error('FORTNOX_IMPORT_WRITE_FAILED')
  if (retry && !result.data.supplier_invoice_id) throw new Error('FORTNOX_INBOX_DETAIL_INVALID')
  const entry = fortnoxInboxEntry(result.data as FortnoxInboxRow)
  return { entry }
}

export async function reviewFortnoxSupplierInvoice(ctx: Context, input: Record<string, unknown>) {
  if (!ctx.isAdmin) throw new Error('ORG_ADMIN_REQUIRED')
  const { organizationId, id, expectedRevision, reviewed, draft } = input
  if (organizationId !== ctx.orgId) throw new Error('ORG_SELECTION_INVALID')
  if ('exclude' in input || 'batch' in input) {
    const changeChoice = 'batch' in input
    const batch = changeChoice ? input.batch : input.exclude
    const revision = (v: number) => Number.isSafeInteger(v) && v >= 1 && v <= 2147483647
    if ((changeChoice ? Object.keys(input).length !== 3 || typeof reviewed !== 'boolean' : Object.keys(input).length !== 2) ||
      !Array.isArray(batch) || !batch.length || batch.length > 100 ||
      batch.some(row => !row || Object.keys(row).length !== (changeChoice ? 4 : 2) ||
        typeof row.id !== 'string' || !administrationUuid(row.id) || !revision(row.revision) ||
        (changeChoice && ((row.projectCaseId !== null && (typeof row.projectCaseId !== 'string' || !administrationUuid(row.projectCaseId))) ||
          (row.invoiceRevision !== null && !revision(row.invoiceRevision))))) ||
      new Set(batch.map(row => row.id.toLowerCase())).size !== batch.length) throw new Error('INVOICE_INVALID')
    const db = createSupabaseAdminClient()
    const connection = await currentConnection(db, ctx.orgId)
    if (!connection) throw new Error('FORTNOX_IMPORT_CONNECTION_STALE')
    const { data, error } = await db.rpc(changeChoice ? 'review_fortnox_invoice_batch' : 'exclude_fortnox_review_batch', {
      ...(changeChoice && { p_reviewed: reviewed }),
      p_org_id: ctx.orgId, p_user_id: ctx.userId, p_tenant_id: connection.tenantId,
      p_connection_version: connection.connectionVersion, p_entries: batch,
    })
    if (error) throw new Error(fortnoxInboxDbError(error))
    if (!Array.isArray(data) || data.length !== batch.length) throw new Error('FORTNOX_IMPORT_WRITE_FAILED')
    return { entries: data.map(fortnoxInboxEntry) }
  }
  const revise = 'invoiceRevision' in input
  const unlock = 'unlock' in input
  const allowed = ['organizationId', 'id', 'expectedRevision', 'reviewed', 'draft']
  if (revise) allowed.push('invoiceRevision', 'parts')
  if (unlock) {
    if (!revise || input.unlock !== true || reviewed !== false || 'draft' in input || 'parts' in input) throw new Error('INVOICE_INVALID')
    allowed.push('unlock')
  }
  if (Object.keys(input).some((key) => !allowed.includes(key)) ||
      typeof id !== 'string' || !administrationUuid(id) ||
      typeof expectedRevision !== 'number' || !Number.isInteger(expectedRevision) || expectedRevision < 1 || expectedRevision > 2147483647 ||
      typeof reviewed !== 'boolean') throw new Error('INVOICE_INVALID')
  const hasDraft = 'draft' in input
  const { invoiceRevision, parts } = input
  if (revise && (typeof invoiceRevision !== 'number' || !Number.isInteger(invoiceRevision) ||
      invoiceRevision < 1 || invoiceRevision > 2147483647 ||
      ('parts' in input && (hasDraft || reviewed || !Array.isArray(parts) || !parts[0]?.caseId)))) throw new Error('INVOICE_INVALID')
  const shares = revise && Array.isArray(parts) ? projectParts(parts, parts[0].caseId, 1) : null
  if (hasDraft && (reviewed || (draft !== null && (!Array.isArray(draft) || draft.length < 2 || draft.length > 100 ||
      draft.some(p => !p || Object.keys(p).length !== 2 || typeof p.project !== 'string' ||
        (p.project !== '' && p.project !== 'outside' && !administrationUuid(p.project)) ||
        typeof p.amount !== 'string' || !/^[+0-9., \u2212-]{0,24}$/.test(p.amount)))))) throw new Error('INVOICE_INVALID')

  const db = createSupabaseAdminClient()
  const connection = await currentConnection(db, ctx.orgId)
  if (!connection) throw new Error('FORTNOX_IMPORT_CONNECTION_STALE')
  const operation = unlock ? 'unlock_fortnox_invoice_distribution'
    : revise ? 'revise_fortnox_project_choice' : hasDraft ? 'save_fortnox_review_draft' : 'review_fortnox_supplier_invoice'
  const { data, error } = await db.rpc(operation, {
    p_org_id: ctx.orgId, p_user_id: ctx.userId, p_tenant_id: connection.tenantId, p_connection_version: connection.connectionVersion,
    p_inbox_id: id, p_expected_revision: expectedRevision,
    ...(unlock ? { p_invoice_revision: invoiceRevision }
      : revise ? { p_invoice_revision: invoiceRevision, p_parts: shares, p_draft: draft ?? null, p_reviewed: reviewed }
      : hasDraft ? { p_draft: draft } : { p_reviewed: reviewed }),
  })
  if (error) throw new Error(fortnoxInboxDbError(error))
  if (!data?.id) throw new Error('FORTNOX_IMPORT_WRITE_FAILED')
  return { entry: { ...fortnoxInboxEntry(data as FortnoxInboxRow), reviewDraft: data.review_draft ?? null } }
}
