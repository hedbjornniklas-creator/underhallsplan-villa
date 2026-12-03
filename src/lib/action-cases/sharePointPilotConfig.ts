import 'server-only'
import { libraryId } from './projectFileLibrary'

export type SharePointPilotBinding = {
  orgId: string; caseId: string; userIds: string[]; tenantId: string; clientId: string
  siteId: string; siteHost: string; driveId: string; rootId: string; clientSecret: string
}
const uuid = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)
export function sharePointPilotBinding(env: NodeJS.ProcessEnv = process.env): SharePointPilotBinding {
  if (env.VERCEL_ENV === 'production' || env.GIZMO_SHAREPOINT_PILOT_ENABLED !== 'true') throw new Error('FILE_LIBRARY_DISABLED')
  try {
    const raw = JSON.parse(env.GIZMO_SHAREPOINT_PILOT_BINDING || '') as SharePointPilotBinding
    if (![raw.orgId, raw.caseId, raw.tenantId, raw.clientId].every(uuid)
      || !Array.isArray(raw.userIds) || !raw.userIds.length || raw.userIds.length > 5 || !raw.userIds.every(uuid)
      || typeof raw.siteHost !== 'string' || !/^[a-z0-9-]+\.sharepoint\.com$/.test(raw.siteHost)
      || typeof raw.siteId !== 'string' || raw.siteId.split(',').length !== 3 || raw.siteId.split(',')[0] !== raw.siteHost
      || !raw.siteId.split(',').slice(1).every(uuid) || !env.GIZMO_SHAREPOINT_CLIENT_SECRET) throw new Error()
    libraryId(raw.driveId); libraryId(raw.rootId)
    return { orgId: raw.orgId, caseId: raw.caseId, tenantId: raw.tenantId, clientId: raw.clientId,
      userIds: raw.userIds, siteId: raw.siteId, siteHost: raw.siteHost, driveId: raw.driveId, rootId: raw.rootId,
      clientSecret: env.GIZMO_SHAREPOINT_CLIENT_SECRET }
  } catch { throw new Error('FILE_LIBRARY_CONFIG') }
}
export function sharePointPilotAvailable(orgId: string, caseId: string, userId: string) {
  try { const binding = sharePointPilotBinding(); return binding.orgId === orgId && binding.caseId === caseId && binding.userIds.includes(userId) }
  catch { return false }
}
