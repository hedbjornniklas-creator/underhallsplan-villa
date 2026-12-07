import 'server-only'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import type { ProjectSwitchOption } from './projectSwitcher'

export async function getProjectSwitchOptions(ctx: { orgId: string }): Promise<ProjectSwitchOption[]> {
  const projects: ProjectSwitchOption[] = [], db = createSupabaseAdminClient()
  for (let offset = 0; ; offset += 500) {
    const result = await db.from('action_cases').select('id,title,status,question_workspace_owner_id').eq('org_id', ctx.orgId)
      .order('title').order('id').range(offset, offset + 499)
    if (result.error) throw new Error('PROJECT_SWITCHER_READ_FAILED')
    for (const { id, title, status, question_workspace_owner_id } of result.data ?? []) {
      if (!question_workspace_owner_id) projects.push({ id, title, status })
    }
    if ((result.data?.length ?? 0) < 500) return projects
  }
}
