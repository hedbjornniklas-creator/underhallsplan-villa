import 'server-only'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { sharePointPilotBinding } from './sharePointPilotConfig'
import { createSharePointFiles } from './sharePointFiles'
import { FILE_PILOT_PROJECT_TITLE, libraryCommand } from './projectFileLibrary'

type Context = { orgId: string; userId: string }
export async function projectFileLibrary(context: Context, caseId: string) {
  const binding = sharePointPilotBinding()
  if (binding.orgId !== context.orgId || binding.caseId !== caseId || !binding.userIds.includes(context.userId)) throw new Error('FILE_LIBRARY_FORBIDDEN')
  const db = createSupabaseAdminClient()
  const member = await db.from('org_members').select('role').eq('org_id', context.orgId).eq('profile_id', context.userId).eq('is_active', true).maybeSingle()
  if (member.error || member.data?.role !== 'admin') throw new Error('FILE_LIBRARY_FORBIDDEN')
  const project = await db.from('action_cases').select('id,title,status').eq('org_id', context.orgId).eq('id', caseId).maybeSingle()
  if (project.error || !project.data || project.data.title !== FILE_PILOT_PROJECT_TITLE) throw new Error('FILE_LIBRARY_FORBIDDEN')
  const provider = createSharePointFiles(binding)
  const readOnly = ['completed', 'cancelled'].includes(project.data.status)
  return {
    async list(folderId: string | null) { return { ...await provider.list(folderId || binding.rootId), readOnly } },
    async command(data: Record<string, unknown>) {
      if (readOnly) throw new Error('FILE_LIBRARY_CLOSED')
      return provider.command(libraryCommand(data))
    },
    content: provider.content,
  }
}
