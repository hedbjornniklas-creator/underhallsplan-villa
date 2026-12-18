import 'server-only'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import type { QuestionBody } from './projectQuestions'
import type { QuestionActivity, QuestionInboxEntry } from './questionActivity'

type Context = { orgId: string; userId: string }
async function pages<Row>(query: (from: number, to: number) => PromiseLike<{ data: Row[] | null; error: { code?: string } | null }>, optionalSchema = false) {
  const rows: Row[] = []
  for (let from = 0; ; from += 400) {
    const result = await query(from, from + 399)
    if (optionalSchema && ['42P01', 'PGRST205'].includes(result.error?.code || '')) return []
    if (result.error) throw new Error('PROJECT_QUESTION_READ_FAILED')
    rows.push(...result.data || [])
    if ((result.data?.length || 0) < 400) return rows
  }
}
export async function loadProjectLinkedQuestions(ctx: Context, projectId: string, questionId?: string): Promise<QuestionInboxEntry[]> {
  const db = createSupabaseAdminClient()
  const links = await pages((a, b) => {
    let query = db.from('action_case_question_project_links').select('question_id').eq('org_id', ctx.orgId).eq('project_id', projectId)
    if (questionId) query = query.eq('question_id', questionId)
    return query.order('question_id').range(a, b)
  }, true)
  const result: QuestionInboxEntry[] = []
  for (let i = 0; i < links.length; i += 80) {
    const visible = await loadQuestionInbox(ctx, links.slice(i, i + 80).map(link => link.question_id))
    result.push(...visible.filter(question => question.projectLink?.projectId === projectId))
  }
  return result
}
// All queries are read-only. Scope is the same active internal membership as the question editor,
// not organization-wide admin access, task ownership, a matching name, or a shared external link.
export async function loadQuestionInbox(ctx: Context, requestedIds?: string[], includeReads = false, projectId?: string): Promise<QuestionInboxEntry[]> {
  const db = createSupabaseAdminClient()
  const memberships = await pages((a, b) => {
    let query = db.from('action_case_question_participants').select('question_id,action_case_id').eq('org_id', ctx.orgId)
      .eq('person_kind', 'profile').eq('person_id', ctx.userId).eq('active', true)
    if (requestedIds) query = query.in('question_id', requestedIds)
    if (projectId) query = query.eq('action_case_id', projectId)
    return query.order('question_id').range(a, b)
  })
  const ids = [...new Set(memberships.map(m => String(m.question_id)))]
  if (!ids.length) return []
  const loadBatch = async (batch: string[]) => {
    const result: QuestionInboxEntry[] = []
    const questions = await pages((a, b) => db.from('action_case_questions').select('id,action_case_id,number,body,revision,updated_at')
      .eq('org_id', ctx.orgId).in('id', batch).order('id').range(a, b))
    const caseIds = [...new Set(questions.map(q => String(q.action_case_id)))]
    if (!caseIds.length) return result
    const [projects, participants, events, messages, conversations, receipts] = await Promise.all([
      pages((a, b) => db.from('action_cases').select('id,title,status,manager_profile_id,question_workspace_owner_id').eq('org_id', ctx.orgId).in('id', caseIds).order('id').range(a, b)),
      pages((a, b) => db.from('action_case_question_participants').select('id,question_id,person_kind,person_id,name,active,shared').eq('org_id', ctx.orgId).in('question_id', batch).order('id').range(a, b)),
      // Deliberately no note text, internal files, or message bodies in this overview.
      pages((a, b) => db.from('action_case_question_events').select('id,question_id,operation,actor_name,reported_by,task_id,created_at,revision,internal_due_at:request->>internalDueAt').eq('org_id', ctx.orgId).in('question_id', batch).order('question_id').order('revision').range(a, b)),
      pages((a, b) => db.from('action_case_question_messages').select('id,question_id,participant_id,operation,actor_name,created_at').in('question_id', batch).eq('operation', 'reply').order('created_at').order('id').range(a, b)),
      pages((a, b) => db.from('action_case_question_conversations').select('question_id,shared_at').in('question_id', batch).order('question_id').range(a, b)),
      includeReads ? pages((a, b) => db.from('question_inbox_reads').select('message_id').eq('profile_id', ctx.userId)
        .in('question_id', batch).order('question_id').order('message_id').range(a, b)) : [],
    ])
    const readIds = new Set(receipts.map(r => r.message_id))
    const standaloneIds = new Set(projects.filter(project => project.question_workspace_owner_id).map(project => project.id))
    const linkedIds = questions.filter(question => standaloneIds.has(question.action_case_id)).map(question => question.id)
    const projectLinks = linkedIds.length ? await pages((a, b) => db.from('action_case_question_project_links')
      .select('question_id,workspace_id,project_id,linked_at,linked_by_name').eq('org_id', ctx.orgId).in('question_id', linkedIds).order('question_id').range(a, b), true) : []
    const linkedProjects = projectLinks.length ? await pages((a, b) => db.from('action_cases').select('id,title').eq('org_id', ctx.orgId)
      .in('id', [...new Set(projectLinks.map(link => link.project_id))]).order('id').range(a, b)) : []
    const linkedByQuestion = new Map(projectLinks.map(link => [link.question_id, link]))
    const titleByProject = new Map(linkedProjects.map(project => [project.id, project.title]))
    const taskIds = [...new Set(events.flatMap(e => e.task_id ? [String(e.task_id)] : []))]
    const tasks: { id: string; updated_at: string; archived_at: string | null; status: string; due_at: string | null;
      issuer_profile_id: string; assignee_profile_id: string | null; assignee_contact_id: string | null }[] = []
    const rules: { task_id: string; initial_dispatch_pending: boolean }[] = []
    const replies: { id: string; task_id: string; actor_contact_id: string | null; actor_profile_id: string | null;
      actor_name: string; created_at: string }[] = []
    for (let start = 0; start < taskIds.length; start += 80) {
      const part = taskIds.slice(start, start + 80)
      const loaded = await Promise.all([
        pages((a, b) => db.from('operational_tasks').select('id,issuer_profile_id,assignee_profile_id,assignee_contact_id,due_at,archived_at,status,updated_at').eq('org_id', ctx.orgId).in('id', part).order('id').range(a, b)),
        pages((a, b) => db.from('task_followup_rules').select('task_id,initial_dispatch_pending').eq('org_id', ctx.orgId).in('task_id', part).order('task_id').range(a, b)),
        pages((a, b) => db.from('task_events').select('id,task_id,event_type,actor_profile_id,actor_contact_id,actor_name,created_at').eq('org_id', ctx.orgId).in('task_id', part).in('event_type', ['comment', 'task_submitted_for_review']).order('created_at').order('id').range(a, b)),
      ])
      tasks.push(...loaded[0]); rules.push(...loaded[1]); replies.push(...loaded[2])
    }
    for (const question of questions) {
      const project = projects.find(p => p.id === question.action_case_id)
      if (!project || !memberships.some(m => m.question_id === question.id && m.action_case_id === project.id)) continue
      const body = question.body as QuestionBody
      const history = events.filter(e => e.question_id === question.id)
      const linkedIds = [...new Set(history.flatMap(e => e.task_id ? [String(e.task_id)] : []))]
      const linked = tasks.filter(t => linkedIds.includes(t.id)).sort((a, b) => String(a.updated_at).localeCompare(String(b.updated_at)))
      const current = linked.findLast(t => !t.archived_at && !['approved', 'cancelled'].includes(t.status)) || linked.at(-1)
      const activeTaskId = current && !current.archived_at && !['approved','cancelled'].includes(current.status) ? current.id : null
      // A newer dispatch supersedes the internal date, even after its task has been closed.
      const lastChange = history.at(-1)
      const lastDeadline = history.findLast(e => e.task_id || e.operation === 'send' || e.internal_due_at)
      const internalDueAt = !activeTaskId && lastDeadline?.internal_due_at
      const pending = Boolean(current && rules.some(r => r.task_id === current.id && r.initial_dispatch_pending))
      const matches = current && body.assignee && (body.assignee.kind === 'profile' ? current.assignee_profile_id === body.assignee.id : current.assignee_contact_id === body.assignee.id)
      const roster = participants.filter(p => p.question_id === question.id)
      const responsibleShared = Boolean(roster.some(p => p.active && p.shared && p.person_kind === body.assignee?.kind && p.person_id === body.assignee?.id)
        || (matches && !pending && !current.archived_at))
      const incoming: Array<NonNullable<QuestionActivity['latestReply']> & { id: string }> = []
      const unreadReplyIds: string[] = []
      for (const message of messages.filter(m => m.question_id === question.id)) {
        const author = roster.find(p => p.id === message.participant_id)
        if (includeReads && author && !(author.person_kind === 'profile' && author.person_id === ctx.userId) && !readIds.has(message.id)) unreadReplyIds.push(message.id)
        if (author && (author.person_kind !== 'profile' || author.person_id !== project.manager_profile_id)) incoming.push({ id: message.id, actorName: message.actor_name, createdAt: message.created_at, source: 'dialogue' })
      }
      for (const reply of replies.filter(r => linkedIds.includes(r.task_id))) {
        const task = linked.find(t => t.id === reply.task_id)
        // Reassignment changes the task's current assignee, not the author of old replies.
        if (task && (reply.actor_contact_id || (reply.actor_profile_id && reply.actor_profile_id !== task.issuer_profile_id))) incoming.push({ id: reply.id, actorName: reply.actor_name, createdAt: reply.created_at, source: 'task' })
      }
      for (const event of history.filter(e => e.operation === 'answer')) incoming.push({ id: event.id, actorName: event.reported_by || event.actor_name, createdAt: event.created_at, source: 'recorded' })
      incoming.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
      const latest = incoming.at(-1)
      const link = linkedByQuestion.get(question.id)
      const linkedTitle = link ? titleByProject.get(link.project_id) : undefined
      const projectLink = link && link.workspace_id === project.id && typeof linkedTitle === 'string'
        ? { projectId: link.project_id, projectTitle: linkedTitle, linkedAt: link.linked_at, actorName: link.linked_by_name } : undefined
      result.push({ id: question.id, caseId: project.id, projectTitle: project.title, managerId: project.manager_profile_id,
        ...(project.question_workspace_owner_id ? { standalone: true } : {}),
        ...(projectLink ? { projectLink } : {}),
        number: question.number, body, revision: question.revision, createdAt: history.find(e => e.operation === 'create')?.created_at || null,
        updatedAt: question.updated_at, taskIds: linkedIds,
        ...(projectId ? { activeTaskId, lastChange: lastChange && { operation: lastChange.operation, actorName: lastChange.actor_name, createdAt: lastChange.created_at } } : {}),
        ...(includeReads ? { unreadReplyIds, projectClosed: ['completed','cancelled'].includes(project.status), activeTaskId } : {}),
        activity: { shared: Boolean(conversations.find(c => c.question_id === question.id)?.shared_at || history.some(e => e.operation === 'send')),
          responsibleShared, awaitingDispatch: pending, dueAt: current?.due_at || null,
          ...(internalDueAt ? { internalDueAt } : {}),
          latestReply: latest ? { actorName: latest.actorName, createdAt: latest.createdAt, source: latest.source } : null } })
    }
    return result
  }
  // Run at most two batches of already authorized questions, preserving membership order.
  const result: QuestionInboxEntry[] = []
  const size = 80
  for (let offset = 0; offset < ids.length; offset += 2 * size) {
    const [first, second] = await Promise.all([
      loadBatch(ids.slice(offset, offset + size)),
      offset + size < ids.length ? loadBatch(ids.slice(offset + size, offset + 2 * size)) : [],
    ])
    result.push(...first, ...second)
  }
  return result
}
