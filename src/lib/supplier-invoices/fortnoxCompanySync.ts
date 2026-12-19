import 'server-only'
import { getFortnoxSupplierInvoiceAccess, getLeasedFortnoxSupplierInvoiceToken } from '@/lib/fortnox/server'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import type { FortnoxCompanySyncWorkspace } from './fortnoxImportContracts'
import { companyInvoicePage, companyInvoiceSnapshots, readCompanyInvoicePage } from './fortnoxCompanyImport'
import { fortnoxInboxDbError } from './fortnoxInboxStorage'

type Context = { orgId: string; userId: string }
type Db = ReturnType<typeof createSupabaseAdminClient>
type Lease = {
  org_id: string
  tenant_id: string
  connection_version: number | string
  lease_id: string
  sweep_from_date: string
  sweep_to_date: string
  page: number
}

const pagesPerBatch = 8

async function readSyncWorkspace(db: Db, orgId: string, tenantId: string, connectionVersion: number): Promise<FortnoxCompanySyncWorkspace> {
  const fields = 'enabled,revision,last_completed_at,last_attempt_at,last_error,next_run_at'
  const read = (columns: string) => db.from('gizmo_fortnox_company_invoice_sync')
    .select(columns)
    .eq('org_id', orgId).eq('tenant_id', tenantId).maybeSingle<{
      enabled: boolean; revision: number; last_completed_at: string | null; last_attempt_at: string | null
      last_error: string | null; next_run_at: string | null; last_new_count?: number | null
    }>()
  const result = await read(fields + ',last_new_count')
  // Deployments without the optional counter can still report the last successful run.
  const { data, error } = result.error?.code === '42703' || result.error?.code === 'PGRST204' ? await read(fields) : result
  if (error) throw new Error(fortnoxInboxDbError(error))
  return {
    organizationId: orgId, connectionVersion, enabled: data?.enabled === true, revision: Number(data?.revision ?? 0),
    lastSuccessfulAt: data?.last_completed_at ?? null, lastRunAt: data?.last_attempt_at ?? null, lastError: data?.last_error ?? null,
    nextRunAt: data?.next_run_at ?? null,
    ...(data?.last_completed_at && Number.isSafeInteger(data.last_new_count) && { lastNewCount: data.last_new_count }),
  }
}

async function activeConnection(ctx: Context) {
  const db = createSupabaseAdminClient()
  const { data, error } = await db.from('fortnox_connections').select('tenant_id,connection_version')
    .eq('org_id', ctx.orgId).eq('status', 'connected').not('last_verified_at', 'is', null)
    .contains('granted_scopes', ['supplierinvoice']).maybeSingle()
  if (error) throw new Error(fortnoxInboxDbError(error))
  const version = Number(data?.connection_version)
  if (typeof data?.tenant_id !== 'string' || !Number.isSafeInteger(version) || version < 1) {
    throw new Error('FORTNOX_SUPPLIER_INVOICE_CONSENT_REQUIRED')
  }
  return { db, tenantId: data.tenant_id, connectionVersion: version }
}

export async function getFortnoxCompanySync(ctx: Context) {
  const { db, tenantId, connectionVersion } = await activeConnection(ctx)
  return readSyncWorkspace(db, ctx.orgId, tenantId, connectionVersion)
}

export async function setFortnoxCompanySync(ctx: Context, body: Record<string, unknown>) {
  const { organizationId, connectionVersion, expectedRevision, enabled } = body
  if (Object.keys(body).some((key) => !['organizationId', 'connectionVersion', 'expectedRevision', 'enabled'].includes(key)) ||
      typeof connectionVersion !== 'number' || !Number.isSafeInteger(connectionVersion) || connectionVersion < 1 ||
      typeof expectedRevision !== 'number' || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0 ||
      typeof enabled !== 'boolean') throw new Error('FORTNOX_IMPORT_REQUEST_INVALID')
  if (organizationId !== ctx.orgId) throw new Error('FORTNOX_IMPORT_CONNECTION_STALE')
  const access = await getFortnoxSupplierInvoiceAccess(ctx.orgId)
  if (access.profileId !== ctx.userId) throw new Error('INVOICE_FORBIDDEN')
  if (access.connectionVersion !== connectionVersion) throw new Error('FORTNOX_IMPORT_CONNECTION_STALE')
  const db = createSupabaseAdminClient()
  const { error } = await db.rpc('set_gizmo_fortnox_company_invoice_sync', {
    p_org_id: ctx.orgId, p_actor: ctx.userId, p_tenant_id: access.tenantId, p_connection_version: connectionVersion,
    p_expected_revision: expectedRevision, p_enabled: enabled,
  })
  if (error) throw new Error(fortnoxInboxDbError(error))
  return readSyncWorkspace(db, ctx.orgId, access.tenantId, connectionVersion)
}

export async function runFortnoxCompanySyncBatch() {
  const db = createSupabaseAdminClient()
  const claimed = await db.rpc('claim_gizmo_fortnox_company_invoice_sync')
  if (claimed.error) throw new Error(fortnoxInboxDbError(claimed.error))
  const lease = (claimed.data as Lease[] | null)?.[0]
  if (!lease) return { claimed: 0, completed: 0, failed: 0 }

  let failure: string | null = null
  let page = lease.page
  try {
    const token = await getLeasedFortnoxSupplierInvoiceToken(lease.org_id, lease.tenant_id, Number(lease.connection_version))
    let fromDate = lease.sweep_from_date
    let toDate = lease.sweep_to_date
    const start = Date.now()
    for (let count = 0; count < pagesPerBatch && Date.now() - start < 45_000; count++) {
      const current = await readCompanyInvoicePage(token, fromDate, toDate, page)
      const invoices = companyInvoicePage(current.rows, fromDate, toDate)
      const saved = await db.rpc('queue_gizmo_fortnox_company_invoice_sync_page', {
        p_lease_id: lease.lease_id, p_page: page, p_invoices: companyInvoiceSnapshots(invoices),
        p_has_more: page < current.totalPages, p_total_pages: current.totalPages, p_total_resources: current.totalResources,
      })
      if (saved.error) throw new Error(fortnoxInboxDbError(saved.error))
      if (saved.data?.reset) return { claimed: 1, completed: 0, failed: 1 }
      if (saved.data?.completed) return { claimed: 1, completed: 1, failed: 0 }
      if (!saved.data?.sweepFromDate || !saved.data.sweepToDate || !Number.isSafeInteger(saved.data.page)) {
        throw new Error('FORTNOX_SYNC_WRITE_FAILED')
      }
      fromDate = saved.data.sweepFromDate
      toDate = saved.data.sweepToDate
      page = saved.data.page
    }
  } catch (error) {
    failure = error instanceof Error && /^FORTNOX_[A-Z0-9_]{1,70}$/.test(error.message) ? error.message : 'FORTNOX_SYNC_WRITE_FAILED'
    if (page > 1 && failure === 'FORTNOX_IMPORT_SEARCH_CHANGED') failure = 'FORTNOX_SYNC_PAGE_CHANGED'
  }
  const finished = await db.rpc('finish_gizmo_fortnox_company_invoice_sync', { p_lease_id: lease.lease_id, p_error: failure })
  if (finished.error) throw new Error(fortnoxInboxDbError(finished.error))
  return { claimed: 1, completed: 0, failed: failure || finished.data !== true ? 1 : 0 }
}
