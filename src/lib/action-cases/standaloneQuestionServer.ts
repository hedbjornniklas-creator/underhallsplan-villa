import 'server-only'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { questionUuid } from './projectQuestions'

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
