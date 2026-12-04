import 'server-only'
import { libraryId } from './projectFileLibrary'

export type SharePointPilotBinding = {
  orgId: string; caseId: string; userIds: string[]; tenantId: string; clientId: string
  siteId: string; siteHost: string; driveId: string; rootId: string; clientSecret: string
}
export type SharePointProjectsBinding = Omit<SharePointPilotBinding, 'caseId'> & { mode: 'projects' }
const uuid = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)
function parseBinding(source: string | undefined, secret: string | undefined) {
  try {
    const raw = JSON.parse(source || '') as Omit<SharePointPilotBinding, 'caseId' | 'clientSecret'> & { caseId?: string }
    if (![raw.orgId, raw.tenantId, raw.clientId].every(uuid)
      || !Array.isArray(raw.userIds) || !raw.userIds.length || raw.userIds.length > 5 || !raw.userIds.every(uuid)
      || typeof raw.siteHost !== 'string' || !/^[a-z0-9-]+\.sharepoint\.com$/.test(raw.siteHost)
      || typeof raw.siteId !== 'string' || raw.siteId.split(',').length !== 3 || raw.siteId.split(',')[0] !== raw.siteHost
      || !raw.siteId.split(',').slice(1).every(uuid) || !secret) throw new Error()
    libraryId(raw.driveId); libraryId(raw.rootId)
    return { orgId: raw.orgId, caseId: raw.caseId, tenantId: raw.tenantId, clientId: raw.clientId,
      userIds: raw.userIds, siteId: raw.siteId, siteHost: raw.siteHost, driveId: raw.driveId, rootId: raw.rootId,
      clientSecret: secret }
  } catch { throw new Error('FILE_LIBRARY_CONFIG') }
}
export function sharePointPilotBinding(env: NodeJS.ProcessEnv = process.env): SharePointPilotBinding {
  if (env.VERCEL_ENV === 'production' || env.GIZMO_SHAREPOINT_PILOT_ENABLED !== 'true') throw new Error('FILE_LIBRARY_DISABLED')
  const { caseId, ...binding } = parseBinding(env.GIZMO_SHAREPOINT_PILOT_BINDING, env.GIZMO_SHAREPOINT_CLIENT_SECRET)
  if (!caseId || !uuid(caseId)) throw new Error('FILE_LIBRARY_CONFIG')
  return { ...binding, caseId }
}
export function sharePointPilotAvailable(orgId: string, caseId: string, userId: string) {
  try { const binding = sharePointPilotBinding(); return binding.orgId === orgId && binding.caseId === caseId && binding.userIds.includes(userId) }
  catch { return false }
}

export function sharePointProjectsBinding(env: NodeJS.ProcessEnv = process.env): SharePointProjectsBinding {
  if (env.GIZMO_SHAREPOINT_PROJECTS_ENABLED !== 'true') throw new Error('FILE_LIBRARY_DISABLED')
  // The hosted library uses separate settings and credentials from the fictional pilot.
  const { caseId, ...binding } = parseBinding(env.GIZMO_SHAREPOINT_PROJECTS_BINDING, env.GIZMO_SHAREPOINT_PROJECTS_CLIENT_SECRET)
  if (caseId !== undefined || binding.userIds.length !== 1) throw new Error('FILE_LIBRARY_CONFIG')
  return { ...binding, mode: 'projects' }
}

export function sharePointProjectsAvailable(orgId: string, userId: string) {
  try { const binding = sharePointProjectsBinding(); return binding.orgId === orgId && binding.userIds.includes(userId) }
  catch { return false }
}
