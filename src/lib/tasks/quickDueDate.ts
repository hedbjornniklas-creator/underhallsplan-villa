import type { TaskView, TaskWorkspace } from './contracts'
import { taskDateTimeInputToIso, taskIsoToDateTimeInput } from './dateTime'
import { postInbox } from './quickActions'

export function quickDueTarget(row: TaskView, raw: TaskWorkspace) {
  const q = row.projectQuestion
  const task = q ? raw.tasks.find(t => t.id === q.activeTaskId) : row
  if (row.status === 'approved' || row.status === 'cancelled' || q?.body.status === 'closed') return null
  if (!task || task.status === 'approved' || task.status === 'cancelled' || task.recurrenceInterval ||
    task.deadlineRequests.some(r => r.status === 'pending')) return null
  if (q) return q.managerId === raw.currentUser.id && !q.projectClosed ? task : null
  return !task.detailsManaged && (task.canEditDueDate || task.canEditDetails) ? task : null
}

export async function saveQuickDueDate(row: TaskView, raw: TaskWorkspace, date: string) {
  const task = quickDueTarget(row, raw)
  if (!task) throw new Error('Slutdagen kan inte ändras i listan.')
  const q = row.projectQuestion
  const zone = q ? 'Europe/Stockholm' : task.dueTimeZone
  const time = taskIsoToDateTimeInput(task.dueAt, zone)?.time ?? '16:00'
  const dueAt = taskDateTimeInputToIso(date, time, zone)
  if (!dueAt) throw new Error('Klockslaget finns inte den dagen. Välj ett annat klockslag i ärendet.')

  let fresh: TaskWorkspace | undefined
  if (q) {
    const result = await postInbox({ operation: 'reschedule', questionId: q.id, revision: q.revision,
      requestId: crypto.randomUUID(), taskId: task.id, taskVersion: task.version, dueAt },
    '/api/action-cases/' + q.caseId + '/questions')
    if (result.questionId !== q.id) throw new Error('Kunde inte bekräfta datumändringen.')
    // The question endpoint acknowledges the ID, not the updated task version or question revision.
    const response = await fetch('/api/tasks', { cache: 'no-store' }).catch(() => null)
    if (response?.ok) fresh = (await response.json().catch(() => null))?.workspace
  } else {
    const payload = { taskId: task.id, version: task.version, dueAt }
    const followup = task.nextFollowupAt && Date.parse(task.nextFollowupAt)
    const nextFollowupAt = !followup || followup === Date.parse(task.dueAt ?? '') || followup > Date.parse(dueAt)
      ? dueAt : task.nextFollowupAt
    const result = await postInbox(task.canEditDueDate ? { action: 'set_personal_due_date', payload } : {
      action: 'edit_task_details', payload: { ...payload, nextFollowupAt, title: task.title,
        description: task.description ?? '', contextLabel: task.contextLabel ?? '',
        assigneeRef: task.assignee.kind + ':' + task.assignee.id, confirmRecipientChange: false,
        primaryChannel: task.primaryChannel, fallbackChannel: task.fallbackChannel },
    }, '/api/tasks')
    fresh = result.workspace
  }

  const saved = fresh?.tasks.find(t => t.id === task.id)
  const question = q && fresh?.projectQuestions?.find(t => t.id === q.id)
  if (!saved || fresh?.currentUser.id !== raw.currentUser.id || (q && !question)) {
    throw new Error('Datumet sparades, men listan kunde inte uppdateras. Läs in den igen.')
  }
  // Other rows may have been completed, read or rescheduled while this request was in flight.
  return (previous: TaskWorkspace): TaskWorkspace => ({
    ...previous,
    tasks: previous.tasks.map(t => t.id === task.id && t.version === task.version ? saved : t),
    projectQuestions: question ? previous.projectQuestions?.map(t =>
      t.id === question.id && t.version === row.version ? question : t) : previous.projectQuestions,
  })
}
