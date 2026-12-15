import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import TaskDashboardClient from '@/components/tasks/TaskDashboardClient'
import ProjectQuestions from '@/components/tasks/ProjectQuestions'
import StandaloneQuestion from '@/components/tasks/StandaloneQuestion'
import UppdragScope from '@/components/tasks/UppdragScope'
import { AppToastProvider } from '@/components/ui/AppToastProvider'
import { emptyQuestion, type ProjectQuestion, type QuestionWorkspace } from '@/lib/action-cases/projectQuestions'
import { projectQuestionTask, questionAppearsInTodo, type QuestionInboxEntry } from '@/lib/action-cases/questionActivity'
import type { TaskWorkspace } from '@/lib/tasks/contracts'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const manager = { kind: 'profile' as const, id: id(9), name: 'Testledare', email: 'manager@example.invalid' }
const recipient = { kind: 'contact' as const, id: id(10), name: 'Testperson A', email: 'a@example.invalid' }
const now = '2026-11-30T08:00:00Z', caseId = id(99), personalWorkspace = id(98)
const make = (number: number, replied = false): ProjectQuestion => {
  const body = { ...emptyQuestion(), title: number === 21 ? 'Ta in offert från plattsättare' : 'Kontrollera ritningsunderlaget', description: 'Fiktiv testfråga. Ta in ett specificerat underlag för granskning. Inga verkliga personer eller utskick används.', assignee: recipient }
  return { id: id(number), number, revision: 1, body, createdAt: now, updatedAt: now, attachmentIds: [], participants: [],
    activity: { shared: replied, responsibleShared: replied, awaitingDispatch: false, dueAt: replied ? '2026-12-04T15:00:00Z' : null, latestReply: replied ? { actorName: recipient.name, createdAt: now, source: 'task' } : null },
    events: [{ id: id(number + 100), operation: 'create', actorName: manager.name, createdAt: now, body, text: '', reportedBy: '', revision: 1, taskId: null, files: [] },
      { id: id(number + 200), operation: 'note', actorName: manager.name, createdAt: now, body, text: 'PRIVAT TESTANTECKNING – får bara synas internt', reportedBy: '', revision: 1, taskId: null, files: [] }],
    tasks: replied ? [{ id: id(50), status: 'in_progress', active: true, awaitingDispatch: false, version: 1, canCancel: true, dueAt: '2026-12-04T15:00:00Z', assigneeName: recipient.name,
      replyTarget: { taskId: id(50), name: recipient.name, recipient: { kind: 'contact', id: recipient.id, email: recipient.email } },
      events: [{ id: id(51), actorName: recipient.name, type: 'comment', text: 'Jag har granskat ritningen. Här är mitt svar.', createdAt: now, fileIds: [id(80)] }],
      files: [{ id: id(80), name: 'Fiktiv svarsbild.png', text: null, createdAt: now, image: true }] }] : [] }
}
const questions = [make(21), make(22, true)]
const workspace: QuestionWorkspace = { userId: manager.id, managerId: manager.id, canManageParticipants: true, assignees: [manager, recipient], questions, privateFiles: [] }
const entries: QuestionInboxEntry[] = questions.map(q => ({ id: q.id, caseId, number: q.number, projectTitle: 'Fiktivt testprojekt', managerId: manager.id, body: q.body, revision: q.revision, createdAt: now, updatedAt: now, taskIds: q.tasks.map(t => t.id), activity: q.activity! }))
const inbox: TaskWorkspace = { timeZone: 'Europe/Stockholm', currentUser: { id: manager.id, name: manager.name, isOrgAdmin: false }, tasks: [], projectQuestions: entries.filter(questionAppearsInTodo).map(q => projectQuestionTask(q, [], manager.name)), people: [],
  summary: { totalActive: 2, userHasBall: 1, awaitingReview: 0, overdue: 0, green: 2, yellow: 0, red: 0, unreadMessages: 0 }, analytics: { defaultPeriod: '90d' } as TaskWorkspace['analytics'], limits: { maxDepth: 2, maxOpenChildren: 5, maxActiveDescendants: 15 } }
const requests: string[] = []
const savedStandalone = () => JSON.parse(localStorage.getItem('test-new-standalone') || 'null') as { stored: ProjectQuestion; entry: QuestionInboxEntry } | null
const currentInbox = (saved = savedStandalone()) => saved && questionAppearsInTodo(saved.entry)
  ? { ...inbox, projectQuestions: [...inbox.projectQuestions || [], projectQuestionTask(saved.entry, [], manager.name)] } : inbox
const projectFile = { id: id(81), actionCaseItemId: null, type: 'document' as const, title: null, fileName: 'Fiktiv projektbilaga.pdf',
  contentType: 'application/pdf', fileSizeBytes: 1234, createdAt: now, grantedParticipantIds: [] }
window.fetch = async (input, options) => {
  const url = new URL(String(input), location.origin)
  if (url.origin !== location.origin) throw Error('No external traffic in fixture')
  if (url.pathname.endsWith('/project') && url.pathname.includes(personalWorkspace)) {
    const saved = savedStandalone()
    if (!saved || !url.pathname.includes(saved.stored.id)) return Response.json({ error: 'Saknar testfråga' }, {status:404})
    if (!options?.method) return Response.json({ projects: [{ id: caseId, title: 'Fiktivt testprojekt', status: 'pricing' }] })
    const { projectId } = JSON.parse(String(options.body))
    if (projectId !== caseId) return Response.json({ error: 'Okänt testprojekt' }, {status:400})
    const projectLink = { projectId, projectTitle: 'Fiktivt testprojekt', linkedAt: now, actorName: manager.name }
    saved.stored.projectLink = projectLink
    saved.entry.projectLink = projectLink
    localStorage.setItem('test-new-standalone', JSON.stringify(saved))
    return Response.json({ questionId: saved.stored.id, ...projectLink })
  }
  if (options?.method) {
    const request = JSON.parse(String(options.body)); requests.push(request.operation)
    if (url.pathname === '/api/action-cases/standalone-questions') return Response.json({ caseId: personalWorkspace })
    if (url.pathname.includes(personalWorkspace) && ['create', 'update'].includes(request.operation)) {
      const previous = savedStandalone()?.stored
      const stored: ProjectQuestion = previous && previous.id === request.questionId
        ? { ...previous, body: request.body, revision: previous.revision + 1 }
        : { ...make(23), id: request.questionId, body: request.body, revision: 1 }
      const entry: QuestionInboxEntry = { ...entries[0], id: stored.id, body: stored.body, number: stored.number, caseId: personalWorkspace, standalone: true, taskIds: [] }
      if (stored.projectLink) entry.projectLink = stored.projectLink
      localStorage.setItem('test-new-standalone', JSON.stringify({ stored, entry }))
      return Response.json({ questionId: request.questionId })
    }
    if (request.operation === 'task_reply' && request.fileIds?.join() === projectFile.id) {
      const q = questions[1], task = q.tasks[0]
      task.files.push({ id: id(82), name: projectFile.fileName, text: null, createdAt: now })
      task.events.push({ id: id(83), actorName: manager.name, type: 'comment', text: request.text, createdAt: now, fileIds: [id(82)] })
      return Response.json({ questionId: q.id, messageId: request.requestId })
    }
    if (request.operation !== 'update') return Response.json({ error: 'Utskick spärrade i testvyn.' }, { status: 403 })
    const q = questions.find(q => q.id === request.questionId)!
    q.body = request.body; q.revision++; return Response.json({ questionId: q.id })
  }
  if (url.pathname.endsWith('/dialogue')) {
    const q = questions.find(q => url.pathname.includes(q.id))!
    return Response.json({ questionId: q.id, version: 0, sharedAt: q.activity?.shared ? now : null, snapshot: null, status: q.body.status, managerId: manager.id, canManage: true, viewerId: id(90), participants: [manager, recipient].map((p, i) => ({ id: id(90 + i), personId: p.id, kind: p.kind, name: p.name, email: p.email, shared: Boolean(q.activity?.shared) })), messages: [], deliveries: [] })
  }
  const saved = savedStandalone()
  return Response.json(url.pathname === '/api/tasks' ? { workspace: currentInbox(saved) }
    : url.pathname.includes(personalWorkspace) ? { ...workspace, questions: saved ? [saved.stored] : [] }
    : { ...workspace, linkedQuestions: saved?.entry.projectLink ? [saved.entry] : [] })
}
function View() {
  const saved = savedStandalone()
  const [openRequest, setOpenRequest] = useState<{ id: string | null; token: number } | null>(() => {
    const q = new URLSearchParams(location.search).get('question')
    return q ? { id: q, token: 1 } : null
  })
  const inProject = location.pathname.startsWith('/uppdrag/')
  const todo = new URLSearchParams(location.search).get('from') === 'todo'
  if (!inProject) return <TaskDashboardClient initialWorkspace={currentInbox(saved)} initialError={null} initialActionCases={null} initialActionCasesError={null} initialView="current" />
  if (location.pathname.startsWith('/uppdrag/fragor/')) return <StandaloneQuestion caseId={personalWorkspace} questionId={openRequest?.id === 'new' ? null : openRequest?.id || null}
    draftId={new URLSearchParams(location.search).get('draft') ?? undefined}
    returnProject={new URLSearchParams(location.search).get('fromProject') === saved?.entry.projectLink?.projectId ? saved?.entry.projectLink?.projectId : undefined} />
  return <UppdragScope><main style={{ padding: 24 }}><h1>Fiktivt testprojekt</h1><ProjectQuestions caseId={caseId} active openRequest={openRequest} projectTitle="Fiktivt testprojekt" returnToTodo={todo} onClosed={() => { if (todo) location.href = '/'; else setOpenRequest(null) }} files={[projectFile]} onFiles={() => {}} onDirty={() => {}} /></main></UppdragScope>
}
createRoot(document.getElementById('root')!).render(<AppToastProvider><View /></AppToastProvider>)
