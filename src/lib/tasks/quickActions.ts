import type { TaskView, TaskWorkspace } from './contracts'
import { canManuallyCompleteTask, manualCompletionGaps } from './manualCompletion'
import type { DialogueMessage, QuestionDialogue } from '../action-cases/questionDialogue'

export type Completion = {
  id: string; caseId?: string; revision?: number; taskId?: string; taskVersion?: number
}

// Project questions and their linked tasks are closed together by complete_gizmo_inbox.
// Only project that result onto the versions the server actually acknowledged.
export function applyConfirmedCompletions(raw: TaskWorkspace, items: Completion[]): TaskWorkspace {
  const versions = new Map(items.map(item => [item.taskId ?? item.id, item.taskVersion]))
  const revisions = new Map(items.filter(item => item.caseId).map(item => [item.id, item.revision]))
  const close = (t: TaskView): TaskView => ({ ...t, status: 'approved', ballHolder: 'nobody', risk: 'green', nextFollowupAt: null })
  return {
    ...raw,
    tasks: raw.tasks.map(t => versions.has(t.id) && versions.get(t.id) === t.version ? close(t) : t),
    projectQuestions: raw.projectQuestions?.map(t => {
      const q = t.projectQuestion
      if (!q || !revisions.has(t.id) || revisions.get(t.id) !== q.revision) return t
      return { ...close(t), projectQuestion: { ...q, activeTaskId: null, body: { ...q.body, status: 'closed' } } }
    }),
  }
}

export function completionChoice(row: TaskView, raw: TaskWorkspace) {
  const q = row.projectQuestion
  const task = q ? raw.tasks.find(t => t.id === q.activeTaskId) : row
  const userId = raw.currentUser.id
  let reason = ''
  if (['approved', 'cancelled'].includes(row.status)) reason = 'Avslutad'
  else if (q?.activeTaskId && !task) reason = 'Öppna frågan för att hantera uppdraget.'
  else if (task) {
    if (!canManuallyCompleteTask(task, userId) || (!q && task.detailsManaged)) reason = 'Öppna uppgiften för att hantera den.'
    else if (task.initialDispatchPending) reason = 'Uppdraget är inte skickat. Öppna det först.'
    else if (task.recurrenceInterval) reason = 'Öppna uppgiften för att hantera nästa tillfälle.'
    else if (task.openChildCount) reason = 'Avsluta underuppgifterna först.'
    else if (task.deadlineRequests.some(r => r.status === 'pending')) reason = 'Hantera begäran om mer tid först.'
    else if (manualCompletionGaps(task).hasGaps) reason = 'Öppna uppgiften för att granska kontrollpunkter och färdigbevis.'
  }
  const item: Completion = {
    id: row.id, ...(q ? { caseId: q.caseId, revision: q.revision } : {}),
    ...(task ? { taskId: task.id, taskVersion: task.version } : {}),
  }
  const notify = task && !(task.assignee.kind === 'profile' && task.assignee.id === userId) ? task.assignee.name : null
  return { item, notify, reason }
}

export function quickRecipient(row: TaskView, raw: TaskWorkspace) {
  const q = row.projectQuestion
  const target = q ? raw.tasks.find(t => t.id === q.activeTaskId) : row
  if (!target || target.initialDispatchPending || ['draft', 'approved', 'cancelled'].includes(target.status)) return null
  const me = raw.currentUser.id
  const person = target.issuerId === me ? target.assignee : target.assignee.kind === 'profile' && target.assignee.id === me
    ? raw.people.find(p => p.kind === 'profile' && p.id === target.issuerId) : null
  if (!person || (person.kind === 'profile' && person.id === me) || (q && !person.email)) return null
  return { taskId: target.id, name: person.name, recipient: { id: person.id, kind: person.kind, email: person.email } }
}

export async function postInbox(payload: Record<string, unknown>, endpoint = '/api/tasks/quick') {
  const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error || 'Kunde inte spara. Försök igen.')
  return result
}

export async function reopenPersonalTask(task: TaskView) {
  const result = await postInbox({
    action: 'reopen_personal', payload: { taskId: task.id, version: task.version },
  }, '/api/tasks')
  const workspace: TaskWorkspace | undefined = result.workspace
  const saved = workspace?.tasks.find(row => row.id === task.id)
  if (!saved || saved.version <= task.version || ['approved', 'cancelled'].includes(saved.status)) {
    throw new Error('Återöppningen kunde inte bekräftas. Uppdatera listan.')
  }
  // Other rows may have changed while this request was in flight.
  return (previous: TaskWorkspace): TaskWorkspace => ({
    ...previous,
    tasks: previous.tasks.map(row => row.id === task.id && row.version === task.version ? saved : row),
  })
}

export function incomingReplyIds(data: QuestionDialogue) {
  return data.messages.filter(m => m.operation === 'reply' && m.participantId !== data.viewerId).map(m => m.id)
}

export type QuickConversation = {
  full?: boolean
  dialogue?: Pick<QuestionDialogue, 'sharedAt' | 'viewerId' | 'version' | 'status'> & {
    participants: { id: string; name: string; shared: boolean }[]
    messages: (Pick<DialogueMessage, 'id' | 'operation' | 'actorName' | 'text' | 'createdAt' | 'participantId'> &
      { fileCount?: number; files?: DialogueMessage['files'] })[]
  }
  notes?: { id: string; created_at: string; actor_name?: string; message: string }[]
}

export function conversationLines(task: TaskView, sources: TaskView[], author: string, detail: QuickConversation) {
  const q = task.projectQuestion
  const unreadId = q?.unreadReplyIds?.at(-1)
  const lines = [
    ...sources.flatMap(t => {
      const last = t.unreadMessageCount ? t.latestIncomingMessageEventId : t.latestMessage?.id
      const comments = detail.full ? t.events.filter(e => e.type === 'comment') : []
      if (!detail.full && last) {
        const event = t.events.find(e => e.id === last && e.type === 'comment')
        if (event) comments.push(event)
        else if (t.latestMessage?.id === last) comments.push({ ...t.latestMessage, type: 'comment', fromStatus: null, toStatus: null })
      }
      return comments.map(e => ({
        id: e.id, actor: e.actorName, at: e.createdAt, text: e.message, label: q ? 'Enskilt' : '', files: e.attachmentIds?.length,
        unread: !!t.unreadMessageCount && e.id === t.latestIncomingMessageEventId,
      }))
    }),
    ...(detail.dialogue?.messages || []).filter(m => m.operation === 'reply').map(m => ({
      id: m.id, actor: m.actorName, at: m.createdAt, text: m.text, label: 'Delat', files: m.fileCount ?? m.files?.length, unread: m.id === unreadId,
    })),
    ...(detail.notes || []).map(n => ({
      id: n.id, actor: n.actor_name || author, at: n.created_at, text: n.message, label: 'Internt', files: 0, unread: false,
    })),
  ]
  lines.sort((a,b) => (!detail.full && Number(a.unread) - Number(b.unread)) || a.at.localeCompare(b.at) || a.id.localeCompare(b.id))
  return detail.full ? lines : lines.slice(-1)
}

export function visibleReceipts(task: TaskView, sources: TaskView[], detail: QuickConversation, visible: Set<string>) {
  const replies = detail.dialogue?.messages.filter(m => m.operation === 'reply' && visible.has(m.id) &&
    m.participantId !== detail.dialogue?.viewerId && task.projectQuestion?.unreadReplyIds?.includes(m.id)).map(m => m.id) ?? []
  const cursors = new Map<string, string>()
  for (const t of sources) {
    // A task cursor also consumes earlier replies. Wait for the full thread if any are hidden.
    const last = t.latestIncomingMessageEventId
    if (last && visible.has(last) && t.unreadMessageCount && (detail.full || t.unreadMessageCount === 1)) cursors.set(t.id, last)
  }
  return { replies, cursors }
}

export async function readDialogue(caseId: string, id: string, ids: string[]) {
  for (let offset = 0; offset < ids.length; offset += 80) {
    await postInbox({ action: 'read_dialogue', caseId, id, messageIds: ids.slice(offset, offset + 80) })
  }
}

// A late acknowledgement must not clear messages delivered after the panel opened.
export function applyInboxRead(raw: TaskWorkspace, id: string, replies: string[], cursors: Map<string, string>) {
  return { ...raw,
    tasks: raw.tasks.map(t => t.latestIncomingMessageEventId && cursors.get(t.id) === t.latestIncomingMessageEventId
      ? { ...t, unreadMessageCount: 0 } : t),
    projectQuestions: raw.projectQuestions?.map(row => {
      const q = row.projectQuestion
      if (row.id !== id || !q) return row
      const unreadReplyIds = (q.unreadReplyIds || []).filter(key => !replies.includes(key))
      const readCount = raw.tasks.reduce((n, t) => n + (q.taskIds.includes(t.id) && t.latestIncomingMessageEventId &&
        cursors.get(t.id) === t.latestIncomingMessageEventId ? t.unreadMessageCount : 0), 0)
      return { ...row, projectQuestion: { ...q, unreadReplyIds },
        unreadMessageCount: Math.max(0, row.unreadMessageCount - readCount - (q.unreadReplyIds?.length || 0) + unreadReplyIds.length) }
    }),
  }
}
