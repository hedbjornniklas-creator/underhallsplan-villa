import 'server-only'
import { getLeasedFortnoxSupplierInvoiceToken, getFortnoxSupplierInvoiceAccess } from '@/lib/fortnox/server'
import { fetchFortnoxSupplierInvoice, listFortnoxSupplierInvoices } from '@/lib/fortnox/provider'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import type { FortnoxAutomaticCounts, FortnoxAutomaticPreview, FortnoxAutomaticWorkspace } from './fortnoxAutomaticContracts'
import type { FortnoxInvoicePreviewRow } from './fortnoxImportContracts'
import type { FortnoxInvoiceRecord } from './fortnoxImportDomain'
import { IMPORT_REVIEW, readFortnoxInvoice } from './fortnoxImportDomain'
import { buildFortnoxInvoiceDraft, readProjectFortnoxInvoiceClassifier, sameListedIdentity } from './fortnoxImportServer'
import { fortnoxInboxDbError, fortnoxInboxSnapshot, fortnoxInboxStoredReason } from './fortnoxInboxStorage'
import { readGizmoFortnoxProjectLinks, type GizmoFortnoxProjectLink } from './fortnoxProjectLinks'

type Db = ReturnType<typeof createSupabaseAdminClient>
type Context = { orgId: string; userId: string }
type Lease = {
  org_id: string
  tenant_id: string
  case_id: string
  project_number: string
  connection_version: number | string
  lease_id: string
  started_at: string
  last_completed_at: string | null
}
type SettingsRow = {
  case_id: string
  project_number: string
  enabled: boolean
  revision: number | string
  last_completed_at: string | null
  last_attempt_at: string | null
  last_counts: FortnoxAutomaticCounts | null
  last_error: string | null
  next_run_at: string | null
}
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const projectPattern = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,49}$/
const maxPages = 5
const detailBatch = 16
const previewLimit = 25
const responseBudgetMs = 85_000
const localDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm' })

const syncErrors: Record<string, string> = {
  FORTNOX_SYNC_STALE: 'Projektkopplingen eller inställningen har ändrats. Ladda om listan.',
  FORTNOX_SYNC_INVALID: 'Inställningen kunde inte sparas. Kontrollera projektkopplingen och försök igen.',
  FORTNOX_SYNC_PAGE_LIMIT: 'För många fakturor hittades för en körning. Kontrollera projektet med manuell hämtning.',
  FORTNOX_SYNC_TIME_LIMIT: 'Hämtningen hann inte bli klar. Nästa körning fortsätter från senaste lyckade hämtning.',
  FORTNOX_SYNC_WRITE_FAILED: 'En faktura kunde inte sparas. Hämtningen försöker igen.',
  FORTNOX_IMPORT_SEARCH_CHANGED: 'Fortnox ändrade listan under hämtningen. Försök igen.',
  FORTNOX_IMPORT_CONNECTION_STALE: 'Kopplingen till Fortnox har ändrats.',
  FORTNOX_CONNECTION_NOT_FOUND: 'Anslut Fortnox i organisationens inställningar.',
  FORTNOX_CONNECTION_NEEDS_REAUTHORIZATION: 'Fortnox behöver godkännas på nytt i organisationens inställningar.',
  FORTNOX_SUPPLIER_INVOICE_CONSENT_REQUIRED: 'Aktivera leverantörsfakturor i organisationens Fortnox-inställningar.',
  FORTNOX_COMPANY_VERIFICATION_FAILED: 'Fortnox-företaget kunde inte verifieras.',
  FORTNOX_ORGANIZATION_MISMATCH: 'Fortnox-företagets organisationsnummer stämmer inte.',
  FORTNOX_TEMPORARILY_UNAVAILABLE: 'Fortnox svarade inte. Hämtningen försöker igen.',
}

export function fortnoxAutomaticErrorText(code: string) {
  return Object.hasOwn(syncErrors, code) ? syncErrors[code] : null
}

function databaseError(error: { code?: string; message?: string }) {
  if (error.message && ['FORTNOX_SYNC_STALE', 'FORTNOX_SYNC_INVALID', 'FORTNOX_PROJECT_UNAVAILABLE', 'FORTNOX_PROJECT_LINK_STALE'].includes(error.message)) return error.message
  return fortnoxInboxDbError(error)
}

export function modifiedDate(lastSuccess: string | null, startedAt: string) {
  const date = new Date(`${localDate.format(new Date(lastSuccess ?? startedAt))}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() - (lastSuccess ? 3 : 7))
  return date.toISOString().slice(0, 10)
}

async function getConnection(db: Db, orgId: string) {
  const result = await db.from('fortnox_connections').select('tenant_id,connection_version')
    .eq('org_id', orgId).eq('status', 'connected').not('last_verified_at', 'is', null)
    .contains('granted_scopes', ['supplierinvoice']).maybeSingle()
  if (result.error) throw new Error(databaseError(result.error))
  if (!result.data) return null
  const connectionVersion = Number(result.data.connection_version)
  if (!Number.isSafeInteger(connectionVersion) || connectionVersion < 1 || typeof result.data.tenant_id !== 'string') {
    throw new Error('FORTNOX_IMPORT_CONNECTION_STALE')
  }
  return { tenantId: result.data.tenant_id, connectionVersion }
}

async function readSettings(db: Db, orgId: string, tenantId: string) {
  const byCase = new Map<string, SettingsRow>()
  const pageSize = 250
  for (let offset = 0; ; offset += pageSize) {
    const result = await db.from('gizmo_fortnox_project_invoice_sync')
      .select('case_id,project_number,enabled,revision,last_completed_at,last_attempt_at,last_counts,last_error,next_run_at')
      .eq('org_id', orgId).eq('tenant_id', tenantId).order('case_id').range(offset, offset + pageSize - 1)
    if (result.error) throw new Error(databaseError(result.error))
    const rows = result.data as SettingsRow[]
    for (const row of rows) byCase.set(row.case_id, row)
    if (rows.length < pageSize) return byCase
  }
}

export async function getFortnoxAutomaticWorkspace(orgId: string): Promise<FortnoxAutomaticWorkspace> {
  const db = createSupabaseAdminClient()
  const connection = await getConnection(db, orgId)
  if (!connection) return { organizationId: orgId, connectionVersion: null, projects: [] }
  const [links, settings] = await Promise.all([
    readGizmoFortnoxProjectLinks(db, orgId, connection.tenantId), readSettings(db, orgId, connection.tenantId),
  ])
  return {
    organizationId: orgId,
    connectionVersion: connection.connectionVersion,
    projects: links.map((link) => {
      const state = settings.get(link.caseId)
      const sameMapping = state?.project_number === link.projectNumber
      return {
        ...link,
        enabled: Boolean(sameMapping && state?.enabled),
        revision: state ? Number(state.revision) : 0,
        lastSuccessfulAt: sameMapping ? state?.last_completed_at ?? null : null,
        lastRunAt: sameMapping ? state?.last_attempt_at ?? null : null,
        lastError: sameMapping && state?.last_error
          ? fortnoxAutomaticErrorText(state.last_error) ?? 'Den automatiska hämtningen kunde inte slutföras.'
          : null,
        lastCounts: sameMapping ? state?.last_counts ?? null : null,
        nextRunAt: sameMapping && state?.enabled && !link.isClosed ? state.next_run_at : null,
      }
    }),
  }
}

function parseProject(ctx: Context, input: Record<string, unknown>, fields: string[]) {
  const { organizationId, caseId, projectNumber, connectionVersion } = input
  if (organizationId !== ctx.orgId) throw new Error('ORG_SELECTION_INVALID')
  if (Object.keys(input).some((key) => !['organizationId', 'caseId', 'projectNumber', 'connectionVersion', ...fields].includes(key)) ||
      typeof caseId !== 'string' || !uuid.test(caseId) ||
      typeof projectNumber !== 'string' || !projectPattern.test(projectNumber) ||
      typeof connectionVersion !== 'number' || !Number.isSafeInteger(connectionVersion) || connectionVersion < 1) {
    throw new Error('FORTNOX_SYNC_INVALID')
  }
  return { caseId, projectNumber, connectionVersion }
}

export async function setFortnoxAutomaticProject(ctx: Context, input: Record<string, unknown>) {
  const project = parseProject(ctx, input, ['expectedRevision', 'enabled'])
  const { expectedRevision, enabled } = input
  if (typeof expectedRevision !== 'number' || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0 ||
      typeof enabled !== 'boolean') throw new Error('FORTNOX_SYNC_INVALID')
  const db = createSupabaseAdminClient()
  const result = await db.rpc('set_gizmo_fortnox_project_invoice_sync', {
    p_org_id: ctx.orgId, p_actor: ctx.userId, p_case_id: project.caseId, p_project_number: project.projectNumber,
    p_connection_version: project.connectionVersion, p_expected_revision: expectedRevision, p_enabled: enabled,
  })
  if (result.error) throw new Error(databaseError(result.error))
  return getFortnoxAutomaticWorkspace(ctx.orgId)
}

function blankCounts(): FortnoxAutomaticCounts {
  return { matched: 0, existing: 0, pending: 0, review: 0, skipped: 0 }
}

async function searchProject(accessToken: string, projectNumber: string, lastModified: string) {
  const criteria = { lastModified, projectNumber }
  const first = await listFortnoxSupplierInvoices(accessToken, criteria)
  if (first.totalPages > maxPages) throw new Error('FORTNOX_SYNC_PAGE_LIMIT')
  const rest = await Promise.all(Array.from({ length: Math.max(first.totalPages - 1, 0) },
    (_, index) => listFortnoxSupplierInvoices(accessToken, { ...criteria, page: index + 2 })))
  const records = [first, ...rest].flatMap((page) => page.rows.map(readFortnoxInvoice))
  if (
    rest.some((page) => page.totalPages !== first.totalPages || page.totalResources !== first.totalResources) ||
    records.length !== first.totalResources || new Set(records.map((row) => row.givenNumber)).size !== records.length
  ) throw new Error('FORTNOX_IMPORT_SEARCH_CHANGED')
  return records
}

function kind(row: FortnoxInvoicePreviewRow): Exclude<keyof FortnoxAutomaticCounts, 'skipped'> {
  if (row.status === 'existing') return 'existing'
  if (row.disposition === 'project_pending') return 'pending'
  if (row.disposition === 'project') return 'matched'
  return 'review'
}

async function collectProject(
  db: Db, orgId: string, tenantId: string, project: GizmoFortnoxProjectLink, accessToken: string, fromModifiedDate: string,
  counts: FortnoxAutomaticCounts, deadline: number,
  onCandidate: (data: FortnoxInvoiceRecord, row: FortnoxInvoicePreviewRow) => Promise<keyof FortnoxAutomaticCounts>,
) {
  const records = await searchProject(accessToken, project.projectNumber, fromModifiedDate)
  const matched = records.filter((row) => row.booked === true && row.projectNumber === project.projectNumber)
  counts.skipped += records.length - matched.length
  if (!matched.length) return
  const classify = await readProjectFortnoxInvoiceClassifier(db, orgId, tenantId, project, matched)
  const verify: { summary: FortnoxInvoiceRecord; prior: FortnoxInvoicePreviewRow }[] = []
  for (const data of matched) {
    const { row, pendingProject } = classify(data)
    if (row.canSave || pendingProject || row.reason === IMPORT_REVIEW.sourceChanged) verify.push({ summary: data, prior: row })
    else counts[await onCandidate(data, row)]++
  }
  for (let offset = 0; offset < verify.length; offset += detailBatch) {
    // Leave room for the four remaining list pages and company verification in Fortnox's 25 requests / 5s window.
    const nextBatchAt = Date.now() + 5_050
    if (Date.now() > deadline) throw new Error('FORTNOX_SYNC_TIME_LIMIT')
    const details = await Promise.all(verify.slice(offset, offset + detailBatch).map(async ({ summary, prior }) => {
      try {
        const detail = readFortnoxInvoice(await fetchFortnoxSupplierInvoice(accessToken, summary.givenNumber))
        if (detail.booked !== true || detail.projectNumber !== project.projectNumber) return null
        if (!sameListedIdentity(summary, detail)) throw new Error('FORTNOX_IMPORT_SEARCH_CHANGED')
        return { detail, prior }
      } catch (error) {
        if (error instanceof Error && error.message === 'FORTNOX_SUPPLIER_INVOICE_NOT_FOUND') {
          throw new Error('FORTNOX_IMPORT_SEARCH_CHANGED')
        }
        throw error
      }
    }))
    for (const item of details) {
      if (Date.now() > deadline) throw new Error('FORTNOX_SYNC_TIME_LIMIT')
      if (!item) {
        counts.skipped++
        continue
      }
      const candidate = classify(item.detail)
      const { prior } = item
      const row = prior.reason === IMPORT_REVIEW.possibleDuplicate &&
        candidate.row.status !== 'existing' && candidate.row.reason !== IMPORT_REVIEW.possibleDuplicate
        ? prior : candidate.row
      counts[await onCandidate(item.detail, row)]++
    }
    if (offset + detailBatch < verify.length) {
      await new Promise((resolve) => setTimeout(resolve, Math.max(0, nextBatchAt - Date.now())))
    }
  }
}

export async function previewFortnoxAutomaticProject(ctx: Context, input: Record<string, unknown>): Promise<FortnoxAutomaticPreview> {
  const { caseId, projectNumber, connectionVersion } = parseProject(ctx, input, [])
  const db = createSupabaseAdminClient()
  const access = await getFortnoxSupplierInvoiceAccess(ctx.orgId)
  if (access.profileId !== ctx.userId) throw new Error('INVOICE_FORBIDDEN')
  if (access.connectionVersion !== connectionVersion) throw new Error('FORTNOX_IMPORT_CONNECTION_STALE')
  const [links, settings] = await Promise.all([
    readGizmoFortnoxProjectLinks(db, ctx.orgId, access.tenantId), readSettings(db, ctx.orgId, access.tenantId),
  ])
  const project = links.find((link) => link.caseId === caseId && link.projectNumber === projectNumber && !link.isClosed)
  if (!project) throw new Error('FORTNOX_PROJECT_UNAVAILABLE')
  const state = settings.get(caseId)
  const fromModifiedDate = modifiedDate(state?.project_number === projectNumber ? state.last_completed_at : null, new Date().toISOString())
  const counts = blankCounts()
  const rows: FortnoxInvoicePreviewRow[] = []
  await collectProject(db, ctx.orgId, access.tenantId, project, access.accessToken, fromModifiedDate, counts,
    Date.now() + responseBudgetMs, async (_data, row) => {
      if (rows.length < previewLimit) rows.push(row)
      return kind(row)
    })
  return { projectNumber, fromModifiedDate, counts, rows }
}

async function routeAutomaticCandidate(db: Db, leaseId: string, caseId: string, data: FortnoxInvoiceRecord, row: FortnoxInvoicePreviewRow) {
  const result = await db.rpc('route_gizmo_fortnox_project_invoice_sync', {
    p_lease_id: leaseId,
    p_given_number: data.givenNumber,
    p_snapshot: fortnoxInboxSnapshot(data),
    p_reason: fortnoxInboxStoredReason(row.reason),
    p_body: row.disposition === 'project' ? buildFortnoxInvoiceDraft(data, caseId) : null,
  })
  if (result.error) throw new Error(databaseError(result.error))
  switch (result.data?.outcome) {
    case 'created': return 'matched'
    case 'already_imported': return 'existing'
    case 'needs_review': return 'review'
    case 'project_metadata': return 'pending'
    default: throw new Error('FORTNOX_SYNC_WRITE_FAILED')
  }
}

function normalizedFailure(error: unknown) {
  return error instanceof Error && /^FORTNOX_[A-Z0-9_]{1,70}$/.test(error.message) ? error.message : 'FORTNOX_SYNC_WRITE_FAILED'
}

export async function runFortnoxAutomaticBatch() {
  const db = createSupabaseAdminClient()
  const deadline = Date.now() + responseBudgetMs
  const result = await db.rpc('claim_gizmo_fortnox_project_invoice_sync', { p_limit: 1 })
  if (result.error) throw new Error(databaseError(result.error))
  const lease = (result.data as Lease[] | null)?.[0]
  if (!lease) return { claimed: 0, completed: 0, failed: 0 }
  const project = { caseId: lease.case_id, projectNumber: lease.project_number, title: '', isClosed: false }
  const counts = blankCounts()
  let failure: string | null = null
  try {
    const token = await getLeasedFortnoxSupplierInvoiceToken(lease.org_id, lease.tenant_id, Number(lease.connection_version))
    const fromModifiedDate = modifiedDate(lease.last_completed_at, lease.started_at)
    await collectProject(db, lease.org_id, lease.tenant_id, project, token, fromModifiedDate, counts, deadline,
      async (data, row) => row.canSave ? routeAutomaticCandidate(db, lease.lease_id, lease.case_id, data, row) : kind(row))
  } catch (error) {
    failure = normalizedFailure(error)
  }
  const finish = await db.rpc('finish_gizmo_fortnox_project_invoice_sync', {
    p_lease_id: lease.lease_id, p_counts: counts, p_error: failure,
  })
  if (finish.error) throw new Error(databaseError(finish.error))
  const completed = !failure && finish.data === true
  return { claimed: 1, completed: completed ? 1 : 0, failed: completed ? 0 : 1 }
}
