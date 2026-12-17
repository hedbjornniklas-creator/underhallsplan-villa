import type { QuestionBody } from './projectQuestions'
import type { TaskView } from '../tasks/contracts'

export type QuestionActivity = {
  shared: boolean
  responsibleShared: boolean
  awaitingDispatch: boolean
  dueAt: string | null
  internalDueAt?: string
  latestReply: { actorName: string; createdAt: string; source: 'dialogue' | 'task' | 'recorded' } | null
}
export type QuestionProjectLink = {
  projectId: string; projectTitle: string; linkedAt: string; actorName: string
}
export type QuestionInboxEntry = {
  id: string; caseId: string; projectTitle: string; managerId: string | null; number: number
  body: QuestionBody; revision: number; createdAt: string | null; updatedAt: string
  taskIds: string[]; activity: QuestionActivity; standalone?: boolean; projectLink?: QuestionProjectLink
  activeTaskId?: string | null
  lastChange?: { operation: string; createdAt: string; actorName: string }
  projectClosed?: boolean
  unreadReplyIds?: string[]
}
export function questionSharingLabel(activity: QuestionActivity) {
  if (activity.awaitingDispatch) return 'Ny ansvarig · ej skickad'
  if (activity.responsibleShared) return 'Delad med ansvarig'
  return activity.shared ? 'Delad med deltagare · inte med ansvarig' : 'Ej skickad'
}
export function questionReplyLabel(activity: QuestionActivity) {
  return activity.latestReply ? `Svar från ${activity.latestReply.actorName}` : 'Inget svar registrerat'
}
export function standaloneQuestionUrl(caseId: string, questionId: string | null, fromProject?: string) {
  return `/uppdrag/fragor/${encodeURIComponent(caseId)}?question=${encodeURIComponent(questionId ?? 'new')}${fromProject ? `&fromProject=${encodeURIComponent(fromProject)}` : ''}`
}
export function standaloneQuestionDraftUrl(caseId: string, draftId: string) {
  return `${standaloneQuestionUrl(caseId, null)}&draft=${encodeURIComponent(draftId)}`
}
export function questionInboxUrl(caseId: string, questionId: string, standalone = false) {
  if (standalone) return standaloneQuestionUrl(caseId, questionId)
  return `/uppdrag/${encodeURIComponent(caseId)}?view=questions&question=${encodeURIComponent(questionId)}&from=todo`
}

export function questionAppearsInTodo(entry: QuestionInboxEntry) {
  return entry.standalone === true || Boolean(entry.body.assignee || entry.activity.shared)
}

// These are overview rows, never new operational tasks or independent edit targets.
export function projectQuestionTask(entry: QuestionInboxEntry, tasks: TaskView[], managerName: string): TaskView {
  const linked = tasks.filter(t => entry.taskIds.includes(t.id))
  const current = linked.find(t => !['approved', 'cancelled'].includes(t.status)) || linked.at(-1)
  const closed = entry.body.status === 'closed'
  const internalDueAt = entry.activity.internalDueAt
  const status = closed ? 'approved' : entry.body.status === 'answered' ? 'ready_for_review'
    : !entry.activity.responsibleShared || current?.status === 'cancelled' ? 'draft' : current?.status === 'approved' ? 'ready_for_review' : current?.status || 'assigned'
  const assignee = entry.body.assignee
  return {
    id: entry.id, projectQuestion: entry, detailsManaged: true, parentTaskId: null, rootTaskId: entry.id, depth: 0,
    title: `F-${String(entry.number).padStart(3, '0')}: ${entry.body.title}`, description: entry.body.description,
    contextLabel: entry.projectLink?.projectTitle ?? (entry.standalone ? 'Fristående fråga' : entry.projectTitle), taskKind: 'general', status,
    risk: closed ? 'green' : internalDueAt ? (Date.parse(internalDueAt) < Date.now() ? 'red' : 'green') : current?.risk || 'green',
    ballHolder: closed ? 'nobody' : status === 'draft' || status === 'ready_for_review' ? 'issuer' : 'assignee',
    dueAt: internalDueAt ?? entry.activity.dueAt, dueTimeZone: internalDueAt ? 'Europe/Stockholm' : current?.dueTimeZone || 'Europe/Stockholm', nextFollowupAt: null,
    recurrenceInterval: null, recurrenceSequence: null, primaryChannel: 'email', fallbackChannel: null,
    evidenceRequirement: 'optional', evidenceRequirements: [], initialDispatchPending: !entry.activity.responsibleShared,
    issuerId: entry.managerId ?? 'missing', issuerName: managerName, canDelete: false,
    assignee: { id: assignee?.id || 'missing', kind: assignee?.kind === 'profile' ? 'profile' : 'contact',
      name: assignee?.name || 'Ej tilldelad', email: assignee?.email || null, companyName: null, phone: null, whatsappNumber: null, isActive: true },
    reviewRound: 0, version: entry.revision, childCount: 0, openChildCount: 0, requirements: [], events: [],
    deadlineRequests: [], attachments: [], aiSuggestions: [], unreadMessageCount: linked.reduce((n, t) => n + t.unreadMessageCount, entry.unreadReplyIds?.length ?? 0),
    latestMessage: current?.latestMessage || null, latestIncomingMessageEventId: null, notificationDeliveries: [], notificationDeliveryProblemCount: 0,
    createdAt: entry.createdAt || '', updatedAt: entry.updatedAt,
  }
}
export function mergeQuestionInbox(tasks: TaskView[], questions: TaskView[]) {
  const replaced = new Set(questions.flatMap(q => q.projectQuestion?.taskIds || []))
  return [...tasks.filter(t => !replaced.has(t.id)), ...questions]
}
export function questionInboxWorkspace<T extends import('../tasks/contracts').TaskWorkspace>(workspace: T): T {
  const tasks = mergeQuestionInbox(workspace.tasks, workspace.projectQuestions || [])
  const active = tasks.filter(t => !['approved', 'cancelled'].includes(t.status))
  return { ...workspace, tasks, summary: { ...workspace.summary,
    totalActive: active.length,
    userHasBall: active.filter(t => t.ballHolder === 'issuer' ? t.issuerId === workspace.currentUser.id : t.ballHolder === 'assignee' && t.assignee.kind === 'profile' && t.assignee.id === workspace.currentUser.id).length,
    awaitingReview: active.filter(t => t.issuerId === workspace.currentUser.id && (t.status === 'ready_for_review' || t.deadlineRequests.some(r => r.status === 'pending'))).length,
    overdue: active.filter(t => t.risk === 'red').length, green: active.filter(t => t.risk === 'green').length,
    yellow: active.filter(t => t.risk === 'yellow').length, red: active.filter(t => t.risk === 'red').length,
    unreadMessages: tasks.reduce((n, t) => n + t.unreadMessageCount, 0),
  } }
}
