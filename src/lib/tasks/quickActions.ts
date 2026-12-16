import type { TaskView, TaskWorkspace } from './contracts'
import { canManuallyCompleteTask, manualCompletionGaps } from './manualCompletion'
import type { QuestionDialogue } from '../action-cases/questionDialogue'

export type Completion = {
  id: string; caseId?: string; revision?: number; taskId?: string; taskVersion?: number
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

export function incomingReplyIds(data: QuestionDialogue) {
  return data.messages.filter(m => m.operation === 'reply' && m.participantId !== data.viewerId).map(m => m.id)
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
