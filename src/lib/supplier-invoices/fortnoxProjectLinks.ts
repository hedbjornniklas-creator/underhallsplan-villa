import 'server-only'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'

export type GizmoFortnoxProjectLink = {
  caseId: string
  projectNumber: string
  title: string
  isClosed: boolean
}

type AdminClient = ReturnType<typeof createSupabaseAdminClient>
type LinkRow = { case_id: string; project_number: string; project: unknown }
const projectNumberPattern = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,49}$/
const uuidPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const domainCodes = new Set([
  'ORG_ADMIN_REQUIRED', 'FORTNOX_PROJECT_NUMBER_INVALID', 'FORTNOX_PROJECT_UNAVAILABLE',
  'FORTNOX_PROJECT_LINK_STALE', 'FORTNOX_PROJECT_NUMBER_IN_USE',
  'FORTNOX_IMPORT_CONNECTION_STALE',
])

function check(error: { code?: string; message?: string } | null) {
  if (!error) return
  if (['42P01', '42883', 'PGRST202', 'PGRST205'].includes(error.code ?? '')) {
    throw new Error('INVOICE_SCHEMA_REQUIRED')
  }
  if (error.code === '23505') throw new Error('FORTNOX_PROJECT_NUMBER_IN_USE')
  if (error.message && domainCodes.has(error.message)) throw new Error(error.message)
  throw new Error('INVOICE_FAILED')
}

export async function readGizmoFortnoxProjectLinks(db: AdminClient, orgId: string, tenantId: string): Promise<GizmoFortnoxProjectLink[]> {
  const links: GizmoFortnoxProjectLink[] = []
  const pageSize = 250
  for (let offset = 0; ; offset += pageSize) {
    const result = await db.from('gizmo_fortnox_project_links')
      .select('case_id,project_number,project:action_cases!inner(org_id,title,status)')
      .eq('org_id', orgId).eq('tenant_id', tenantId).order('case_id').range(offset, offset + pageSize - 1)
    check(result.error)
    const rows = (result.data ?? []) as LinkRow[]
    for (const row of rows) {
      const project = row.project as { org_id: unknown; title: unknown; status: unknown } | null
      if (!project || project.org_id !== orgId || typeof project.title !== 'string' ||
          typeof project.status !== 'string' || !projectNumberPattern.test(row.project_number)) {
        throw new Error('INVOICE_FAILED')
      }
      links.push({
        caseId: row.case_id,
        projectNumber: row.project_number,
        title: project.title,
        isClosed: project.status === 'completed' || project.status === 'cancelled',
      })
    }
    if (rows.length < pageSize) return links
  }
}

export async function getGizmoFortnoxProjectLinks(orgId: string) {
  const db = createSupabaseAdminClient()
  const { data: connection, error } = await db.from('fortnox_connections')
    .select('tenant_id,connection_version,company_name').eq('org_id', orgId).eq('status', 'connected')
    .not('last_verified_at', 'is', null).maybeSingle()
  check(error)
  if (!connection) return { organizationId: orgId, links: [], connectionVersion: null, companyName: null }
  const connectionVersion = Number(connection.connection_version)
  if (!Number.isSafeInteger(connectionVersion) || connectionVersion < 1 || typeof connection.tenant_id !== 'string') {
    throw new Error('INVOICE_FAILED')
  }
  return {
    organizationId: orgId,
    links: await readGizmoFortnoxProjectLinks(db, orgId, connection.tenant_id),
    connectionVersion,
    companyName: typeof connection.company_name === 'string' ? connection.company_name : null,
  }
}

export async function saveGizmoFortnoxProjectLink(ctx: { orgId: string; userId: string }, input: Record<string, unknown>) {
  if (input.organizationId !== ctx.orgId) throw new Error('ORG_SELECTION_INVALID')
  if (Object.keys(input).some((key) => !['organizationId', 'caseId', 'projectNumber', 'expectedNumber', 'connectionVersion'].includes(key)) ||
      typeof input.caseId !== 'string' || !uuidPattern.test(input.caseId) ||
      typeof input.projectNumber !== 'string' || !projectNumberPattern.test(input.projectNumber.trim()) ||
      typeof input.connectionVersion !== 'number' || !Number.isSafeInteger(input.connectionVersion) || input.connectionVersion < 1 ||
      (input.expectedNumber !== null && (typeof input.expectedNumber !== 'string' ||
        !projectNumberPattern.test(input.expectedNumber)))) {
    throw new Error('FORTNOX_PROJECT_NUMBER_INVALID')
  }
  const db = createSupabaseAdminClient()
  const result = await db.rpc('save_gizmo_fortnox_project_link', {
    p_org_id: ctx.orgId,
    p_actor: ctx.userId,
    p_case_id: input.caseId,
    p_project_number: input.projectNumber.trim(),
    p_expected_number: input.expectedNumber,
    p_connection_version: input.connectionVersion,
  })
  check(result.error)
  return getGizmoFortnoxProjectLinks(ctx.orgId)
}
