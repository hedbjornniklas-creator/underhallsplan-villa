import 'server-only'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { sharePointPilotBinding, sharePointProjectsBinding } from './sharePointPilotConfig'
import { createSharePointFiles } from './sharePointFiles'
import { FILE_PILOT_PROJECT_TITLE, libraryCommand, type LibrarySetup } from './projectFileLibrary'

type Context = { orgId: string; userId: string }
export async function projectFileLibrary(context: Context, caseId: string) {
  const binding = process.env.GIZMO_SHAREPOINT_PROJECTS_ENABLED === 'true' ? sharePointProjectsBinding() : sharePointPilotBinding()
  const hosted = 'mode' in binding
  if (binding.orgId !== context.orgId || ('caseId' in binding && binding.caseId !== caseId) || !binding.userIds.includes(context.userId)) throw new Error('FILE_LIBRARY_FORBIDDEN')
  const db = createSupabaseAdminClient()
  const member = await db.from('org_members').select('role').eq('org_id', context.orgId).eq('profile_id', context.userId).eq('is_active', true).maybeSingle()
  if (member.error || member.data?.role !== 'admin') throw new Error('FILE_LIBRARY_FORBIDDEN')
  const project = await db.from('action_cases').select('id,title,status').eq('org_id', context.orgId).eq('id', caseId).maybeSingle()
  if (project.error || !project.data || (!hosted && project.data.title !== FILE_PILOT_PROJECT_TITLE)) throw new Error('FILE_LIBRARY_FORBIDDEN')
  const provider = createSharePointFiles(hosted ? { ...binding, projectId: caseId } : binding)
  const readOnly = ['completed', 'cancelled'].includes(project.data.status)
  return {
    async list(folderId: string | null) {
      try { return { ...await provider.list(folderId), readOnly, canDelete: !hosted } }
      catch (error) {
        if (hosted && !folderId && error instanceof Error && error.message === 'FILE_LIBRARY_UNINITIALIZED') return { setupRequired: true, readOnly } satisfies LibrarySetup
        throw error
      }
    },
    async command(data: Record<string, unknown>) {
      if (readOnly) throw new Error('FILE_LIBRARY_CLOSED')
      if (hosted && data.operation === 'initialize' && Object.keys(data).length === 1) {
        await provider.initialize()
        return { initialized: true }
      }
      const command = libraryCommand(data)
      if (hosted && command.operation === 'delete') throw new Error('FILE_LIBRARY_DELETE_DISABLED')
      return provider.command(command)
    },
    content: provider.content,
  }
}
