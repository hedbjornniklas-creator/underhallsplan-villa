import 'server-only'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { questionUuid } from './projectQuestions'
import { getProjectSwitchOptions } from './projectSwitcherServer'

type Context = { orgId: string; userId: string }

export async function ensureStandaloneQuestionWorkspace(ctx: Context) {
  const { data, error } = await createSupabaseAdminClient().rpc('ensure_gizmo_question_workspace', {
    p_org_id: ctx.orgId, p_actor_id: ctx.userId,
  })
  if (['42883', 'PGRST202'].includes(error?.code || '')) throw new Error('PROJECT_QUESTION_SCHEMA')
  if (error?.message.includes('PROJECT_QUESTION_FORBIDDEN')) throw new Error('PROJECT_QUESTION_FORBIDDEN')
  if (error || !questionUuid(data)) throw new Error('PROJECT_QUESTION_FAILED')
  return data
}

export async function canOpenStandaloneQuestion(ctx: Context, id: string, questionId: string | null) {
  if (!questionUuid(id) || (questionId !== null && !questionUuid(questionId))) return false
  const db = createSupabaseAdminClient()
  const { data, error } = await db.from('action_cases').select('question_workspace_owner_id')
    .eq('org_id', ctx.orgId).eq('id', id).maybeSingle()
  if (error || !data?.question_workspace_owner_id) return false
  if (!questionId) return data.question_workspace_owner_id === ctx.userId
  const access = await db.rpc('project_question_internal_participant', {
    p_org_id: ctx.orgId, p_case_id: id, p_question_id: questionId, p_profile_id: ctx.userId,
  })
  return !access.error && access.data === true
}

export async function standaloneQuestionProjects(ctx: Context, workspaceId: string, questionId: string) {
  const [owner, canOpen] = await Promise.all([
    canOpenStandaloneQuestion(ctx, workspaceId, null),
    canOpenStandaloneQuestion(ctx, workspaceId, questionId),
  ])
  if (!owner || !canOpen) throw new Error('PROJECT_QUESTION_FORBIDDEN')
  return (await getProjectSwitchOptions(ctx)).filter(project => !['completed', 'cancelled'].includes(project.status))
}

export async function linkStandaloneQuestion(ctx: Context, workspaceId: string, questionId: string, projectId: unknown) {
  if (!questionUuid(workspaceId) || !questionUuid(questionId) || !questionUuid(projectId)) throw new Error('PROJECT_QUESTION_INVALID')
  const { data, error } = await createSupabaseAdminClient().rpc('link_gizmo_question_to_project', {
    p_org_id: ctx.orgId, p_actor_id: ctx.userId, p_workspace_id: workspaceId, p_question_id: questionId, p_project_id: projectId,
  })
  if (['42883', 'PGRST202'].includes(error?.code || '')) throw new Error('PROJECT_QUESTION_SCHEMA')
  if (error || data?.question_id !== questionId || data?.project_id !== projectId || typeof data.linked_at !== 'string' || typeof data.actor_name !== 'string') {
    throw new Error(error?.message.match(/PROJECT_QUESTION_[A-Z_]+/)?.[0] || 'PROJECT_QUESTION_FAILED')
  }
  return { questionId, projectId, linkedAt: data.linked_at, actorName: data.actor_name }
}

export async function standaloneQuestionReturnProject(ctx: Context, workspaceId: string, questionId: string, projectId: string) {
  if (![workspaceId, questionId, projectId].every(questionUuid)) return undefined
  const link = await createSupabaseAdminClient().from('action_case_question_project_links').select('project_id')
    .eq('org_id', ctx.orgId).eq('workspace_id', workspaceId).eq('question_id', questionId).eq('project_id', projectId).maybeSingle()
  return link.error ? undefined : link.data?.project_id as string | undefined
}
