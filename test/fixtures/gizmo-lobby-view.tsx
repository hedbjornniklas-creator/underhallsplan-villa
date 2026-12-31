import { createRoot } from 'react-dom/client'
import Link from 'next/link'
import Topbar from '@/components/Topbar'
import GizmoNavigation from '@/components/tasks/GizmoNavigation'
import ActionCaseWorkspace from '@/components/tasks/ActionCaseWorkspace'
import ProjectQuestions from '@/components/tasks/ProjectQuestions'
import StandaloneQuestion from '@/components/tasks/StandaloneQuestion'
import TaskDashboardClient from '@/components/tasks/TaskDashboardClient'
import UppdragScope from '@/components/tasks/UppdragScope'
import { AppToastProvider } from '@/components/ui/AppToastProvider'
import type { ActionCaseView, ActionCaseWorkspace as Projects } from '@/lib/action-cases/contracts'
import { projectQuestionTask, type QuestionInboxEntry } from '@/lib/action-cases/questionActivity'
import { emptyQuestion, type ProjectQuestion, type QuestionBody } from '@/lib/action-cases/projectQuestions'
import type { SupplierInvoice } from '@/lib/supplier-invoices/contracts'
import { buildTaskAnalyticsScope } from '@/lib/tasks/analytics'
import type { TaskView, TaskWorkspace } from '@/lib/tasks/contracts'
import { parseGizmoLobbyView } from '@/lib/tasks/lobbyNavigation'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const now = '2026-12-12T10:00:00Z'
const inboxId = id(90)
const person = { id: id(1), kind: 'profile' as const, name: 'Alex Lind', email: 'alex@example.invalid' }
const colleague = { id: id(2), kind: 'contact' as const, name: 'Kim Berg', email: 'kim@example.invalid' }
const projectNames = ['Ekdungen 12', 'Kvarteret Verkstaden', 'Björkallén 8', 'Brf Växthuset', 'Stenbacka 4', 'Bryggan 6']
const projectRegisterScenario = new URLSearchParams(location.search).get('scenario') === 'project-register'
const quickScenario = new URLSearchParams(location.search).get('scenario') === 'quick'
const finished = new Set<string>()
const reopened = new Set<string>()
const mutations: Record<string, unknown>[] = []
const quickFetches: string[] = []
let heldCompletion: Promise<boolean> | undefined
let heldReply: Promise<boolean> | undefined
const many = quickScenario && new URLSearchParams(location.search).has('many')
const deadlines = new Map<string, string>()
if (quickScenario) Object.assign(window, { quickMutations: mutations, quickFetches,
  holdCompletion: () => { heldCompletion = new Promise<boolean>(resolve => Object.assign(window, { releaseCompletion: resolve })) },
  holdReply: () => { heldReply = new Promise<boolean>(resolve => Object.assign(window, { releaseReply: resolve })) },
})
const projectsKey = 'gizmo-lobby-fixture-projects'
const projects: Projects = JSON.parse(sessionStorage.getItem(projectsKey) ?? 'null') ?? {
  nextProjectNumber: 7,
  cases: projectNames.map((title, index): ActionCaseView => ({
    id: id(10 + index), title, customerName: `Testbeställare ${index + 1}`, customerEmail: null, customerPhone: null,
    projectNumber: index + 1, isBuildingProject: !projectRegisterScenario || index < projectNames.length - 1,
    propertyAddress: title, sourceKind: 'manual', sourceReference: null, description: null,
    status: (['in_progress', 'pricing', 'awaiting_customer', 'pricing', 'in_progress', 'approved'] as const)[index],
    siteVisitAt: null, createdAt: now, updatedAt: `2026-12-${String(12 - index).padStart(2, '0')}T09:00:00Z`,
    items: [], participants: [], attachments: [],
  })),
  summary: { active: 6, pricingNeeded: 2, waitingSubcontractor: 0, awaitingCustomer: 1, readyToSchedule: 1, readyToInvoice: 0 },
}

function makeQuestion(number: number, title: string, project: ActionCaseView | null, kind: 'overdue' | 'review' | 'unread' | 'draft') {
  const body: QuestionBody = { ...emptyQuestion(), title, description: 'Fiktivt underlag för layoutprovet.',
    assignee: kind === 'draft' ? null : colleague, status: kind === 'review' ? 'answered' : 'open' }
  const shared = kind !== 'draft'
  const questionId = id(50 + number)
  const entry: QuestionInboxEntry = {
    id: questionId, caseId: project?.id ?? inboxId, number, projectTitle: project?.title ?? '',
    managerId: quickScenario && kind === 'unread' ? null : person.id, activeTaskId: null,
    body, revision: 1, createdAt: now, updatedAt: now, taskIds: [], standalone: !project,
    activity: { shared, responsibleShared: shared, awaitingDispatch: false,
      dueAt: kind === 'overdue' ? '2026-12-10T15:00:00Z' : null,
      latestReply: kind === 'review' || kind === 'unread' ? { actorName: colleague.name, createdAt: now, source: 'task' } : null },
  }
  const task: TaskView = { ...projectQuestionTask(entry, [], person.name),
    risk: kind === 'overdue' ? 'red' : 'green', unreadMessageCount: kind === 'unread' || kind === 'review' ? 1 : 0 }
  if (quickScenario && kind === 'unread') entry.unreadReplyIds = [id(910)]
  const question: ProjectQuestion = { id: questionId, number, revision: 1, body, activity: entry.activity,
    createdAt: now, updatedAt: now, attachmentIds: [], participants: [], tasks: [], events: [] }
  return { task, question, caseId: entry.caseId }
}

const sample = [
  makeQuestion(1, 'Bekräfta mått för nya dörrar', projects.cases[0], 'overdue'),
  makeQuestion(2, 'Granska offert för markarbete', projects.cases[1], 'review'),
  makeQuestion(3, 'Stäm av ritningsrevision', projects.cases[2], 'unread'),
  makeQuestion(4, 'Förbered underlag inför byggmöte', null, 'draft'),
  makeQuestion(5, 'Ta in pris på belysning', null, 'draft'),
]
for (const {task,question} of sample) {
  const saved = sessionStorage.getItem('test-internal-due:' + task.id)
  if (!saved) continue
  const {revision,dueAt} = JSON.parse(saved)
  question.activity!.internalDueAt = dueAt
  question.revision = task.projectQuestion!.revision = task.version = revision
  task.dueAt = dueAt
}
const draftKey = 'gizmo-lobby-fixture-draft'
const savedDraft = () => JSON.parse(sessionStorage.getItem(draftKey) ?? 'null') as ProjectQuestion | null
function taskWorkspace(): TaskWorkspace {
  const draft = savedDraft()
  const questions = sample.map(({ task }) => task)
  if (many) {
    const q = questions[0].projectQuestion!
    const dueAt = deadlines.get(id(904)) ?? questions[0].dueAt
    questions[0] = { ...questions[0], dueAt, projectQuestion: { ...q, activeTaskId: id(904), taskIds: [id(904)], activity: { ...q.activity, dueAt } } }
  }
  if (draft) questions.push(projectQuestionTask({
    id: draft.id, caseId: inboxId, number: draft.number, projectTitle: '', managerId: person.id, body: draft.body,
    revision: draft.revision, createdAt: now, updatedAt: now, taskIds: [], standalone: true,
    activity: { shared: false, responsibleShared: false, awaitingDispatch: false, dueAt: null, latestReply: null },
  }, [], person.name))
  const scope = buildTaskAnalyticsScope({ asOf: now, deadlineRequests: [], tasks: questions.map(task => ({
    ...task, submittedForReviewAt: null, approvedAt: null,
  })) })
  return { timeZone: 'Europe/Stockholm', currentUser: { id: person.id, name: person.name, isOrgAdmin: projectRegisterScenario },
    tasks: quickScenario ? Array.from({ length: many ? 112 : 3 }, (_, i) => i + 1).map((n): TaskView => ({
      ...questions[0], projectQuestion: undefined, detailsManaged: false, canCompleteManually: true,
      canEditDueDate: n !== 3, canEditDetails: true, createdAt: n === 2 ? '2026-03-04T08:30:00Z' : now,
      dueAt: deadlines.get(id(900+n)) ?? '2026-12-10T15:00:00Z',
      id: id(900+n), rootTaskId:id(900+n), title: n===3 ? 'Stäm av med Kim' : 'Mejl ' + n,
      contextLabel:'Ekdungen 12', status:'assigned', risk:'green', assignee:{ ...questions[0].assignee, ...(n===3 ? colleague : person) },
      latestMessage:{ id:id(920+n), actorName:'Kim', message:'Längre text '.repeat(500),createdAt:now,authorSide:'other' },
    })).map((t): TaskView => finished.has(t.id)
      ? { ...t, version: 8, status: 'approved', completionMethod: 'manual', canReopenPersonal: t.assignee.id === person.id }
      : reopened.has(t.id) ? { ...t, version: 9 } : t) : [], projectQuestions: questions.filter(t => !finished.has(t.id)), people: [],
    summary: { totalActive: 0, userHasBall: 0, awaitingReview: 0, overdue: 0, green: 0, yellow: 0, red: 0, unreadMessages: 0 },
    analytics: { asOf: now, defaultPeriod: '90d', self: scope, issuedByMe: { ...scope, assignees: [] } },
    limits: { maxDepth: 2, maxOpenChildren: 5, maxActiveDescendants: 15 },
  }
}

const invoices: SupplierInvoice[] = [{
  id: id(70), revision: 1, source: 'manual', externalId: null, supplierName: 'Exempelmaterial AB', supplierOrgNumber: '',
  invoiceNumber: 'TEST-1042', invoiceDate: '2026-12-02', dueDate: '2026-12-30', documentKind: 'invoice',
  creditReferenceInvoiceId: null, currency: 'SEK', netAmountOre: 483000, vatAmountOre: 120750,
  approvalStatus: 'registered', paymentStatus: 'unpaid', paidOn: null, notes: '', sourceText: '',
  allocations: [{ caseId: projects.cases[0].id, itemId: null, category: 'material', description: 'Testmaterial', amountOre: 300000 }],
  createdAt: now, updatedAt: now, attachments: [],
}]

window.fetch = async (input, options) => {
  const url = new URL(String(input), location.origin)
  const method = options?.method ?? 'GET'
  const path = url.pathname
  if (quickScenario && path === '/api/tasks/quick') {
    if (method === 'GET') {
      const latest = url.searchParams.get('view') === 'latest'
      quickFetches.push(url.search)
      return Response.json({ ...(latest ? {} : { notes: [{ id:id(975), created_at:now, message:'En tidigare anteckning' }] }), ...(url.searchParams.has('caseId') ? {
      dialogue: { questionId:url.searchParams.get('id'), version:1, sharedAt:now, viewerId:person.id,
        participants:[{...colleague,shared:true}],messages:[{ id:id(910),participantId:colleague.id,operation:'reply',actorName:'Kim',
          text:'Kan jag börja på fredag?',createdAt:now,files:[] }] },
      } : {}) })
    }
    const body = JSON.parse(String(options?.body))
    mutations.push(body)
    if (body.action === 'reply' || body.action === 'note') {
      const wait = heldReply
      heldReply = undefined
      if (wait && !await wait) return Response.json({ error: 'Testfel för snabbsvar.' }, { status: 409 })
    }
    if (body.action === 'complete') {
      const wait = heldCompletion
      heldCompletion = undefined
      if (wait && !await wait) return Response.json({ error: 'Uppgiften har ändrats.' }, { status: 409 })
      for (const item of body.items) finished.add(item.id)
      return Response.json({ completed: body.items.length })
    }
    return Response.json({ saved: body.requestId })
  }
  if (quickScenario && method === 'POST' && path === '/api/tasks') {
    const body = JSON.parse(String(options?.body))
    mutations.push(body)
    if (body.action === 'reopen_personal') {
      if (body.payload.version !== 8 || !finished.delete(body.payload.taskId)) return Response.json({ error: 'Fel version' }, { status: 409 })
      reopened.add(body.payload.taskId)
      return Response.json({ workspace: taskWorkspace() })
    }
    deadlines.set(body.payload.taskId, body.payload.dueAt)
    return Response.json({ workspace: taskWorkspace() })
  }
  if (quickScenario && method === 'POST' && path.includes('/questions')) {
    const body = JSON.parse(String(options?.body))
    mutations.push(body)
    if (body.operation === 'reschedule') deadlines.set(body.taskId, body.dueAt)
    if (body.operation === 'set_internal_due') {
      const saved = { questionId:body.questionId, revision:body.revision+1, updatedAt:now, dueAt:body.dueAt }
      sessionStorage.setItem('test-internal-due:' + body.questionId,JSON.stringify(saved))
      return Response.json(saved)
    }
    return Response.json({ messageId:body.requestId, questionId:body.questionId || path.split('/').at(-2) })
  }
  if (url.origin !== location.origin) return Response.json({ error: 'Endast lokala testuppgifter.' }, { status: 403 })
  if (method === 'GET') {
    if (path === '/api/tasks') return Response.json({ workspace: taskWorkspace() })
    if (path === '/api/action-cases') return Response.json({ workspace: projects })
    if (path === '/api/supplier-invoices') return Response.json({ invoices })
    const match = /^\/api\/action-cases\/([^/]+)\/questions$/.exec(path)
    if (match) {
      const questions = sample.filter(q => q.caseId === match[1]).map(q => q.question)
      const draft = savedDraft()
      if (draft && match[1] === inboxId) questions.push(draft)
      return Response.json({ userId: person.id, managerId: person.id, canManageParticipants: false,
        assignees: [person, colleague], questions, privateFiles: [] })
    }
    if (path.endsWith('/dialogue')) return Response.json({ questionId: path.split('/').at(-2), version: 0,
      sharedAt: null, snapshot: null, status: 'open', canManage: false, viewerId: person.id, participants: [], messages: [], deliveries: [] })
  }
  if (method === 'POST' && path === '/api/action-cases/standalone-questions') return Response.json({ caseId: inboxId })
  if (method === 'POST' && path === '/api/action-cases' && projectRegisterScenario) {
    const { action, payload } = JSON.parse(String(options?.body))
    const currentNumber = projects.nextProjectNumber ?? 1
    if (action === 'set_next_project_number') {
      const { nextProjectNumber } = payload
      if (!Number.isInteger(nextProjectNumber) || nextProjectNumber < currentNumber || nextProjectNumber > 2_147_483_647) {
        return Response.json({ error: 'Ogiltigt projektnummer.' }, { status: 400 })
      }
      projects.nextProjectNumber = nextProjectNumber
      sessionStorage.setItem(projectsKey, JSON.stringify(projects))
      return Response.json({ workspace: projects })
    }
    if (action === 'create_case') {
      const caseId = id(100 + projects.cases.length)
      projects.cases.unshift({ ...projects.cases[0], id: caseId, title: payload.title,
        projectNumber: currentNumber, isBuildingProject: payload.isBuildingProject, customerName: payload.customerName ?? '',
        propertyAddress: payload.propertyAddress ?? '', status: 'preparing', updatedAt: new Date().toISOString() })
      projects.nextProjectNumber = currentNumber + 1
      projects.summary.active++
      sessionStorage.setItem(projectsKey, JSON.stringify(projects))
      return Response.json({ workspace: projects, caseId })
    }
  }
  if (method === 'POST' && path === `/api/action-cases/${inboxId}/questions`) {
    const request = JSON.parse(String(options?.body)) as { operation: string; questionId: string; body: QuestionBody }
    const existing = savedDraft()
    if (request.operation === 'create' || (request.operation === 'update' && existing?.id === request.questionId)) {
      const draft: ProjectQuestion = { id: request.questionId, number: 6, revision: (existing?.revision ?? 0) + 1,
        body: request.body, createdAt: now, updatedAt: now, attachmentIds: [], participants: [], tasks: [], events: [] }
      sessionStorage.setItem(draftKey, JSON.stringify(draft))
      return Response.json({ questionId: draft.id })
    }
  }
  return Response.json({ error: 'Åtgärden är inte ansluten i den lokala testversionen.' }, { status: 403 })
}

function View() {
  const query = new URLSearchParams(location.search)
  const question = query.get('question')
  if (location.pathname.startsWith('/uppdrag/fragor/')) {
    return <StandaloneQuestion caseId={inboxId} questionId={question === 'new' ? null : question} draftId={query.get('draft') ?? undefined} />
  }
  const project = projects.cases.find(entry => location.pathname === `/uppdrag/${entry.id}`)
  if (project) return <UppdragScope><main className="gizmo-workspace gizmo-index">
    <div className="gizmo-index-inner"><Link className="gizmo-button" href={`/uppdrag?view=projects${projectRegisterScenario ? '&scenario=project-register' : ''}`}>Alla projekt</Link><h1>{project.title}</h1>
      {question ? <ProjectQuestions caseId={project.id} projectTitle={project.title} active openRequest={{ id: question, token: 1 }}
        returnToTodo files={[]} onFiles={() => {}} onDirty={() => {}} onClosed={() => { location.href = '/uppdrag?view=current' }} />
        : <ActionCaseWorkspace initialWorkspace={projects} initialError={null} caseId={project.id} />}
    </div>
  </main></UppdragScope>
  return <main><TaskDashboardClient initialWorkspace={taskWorkspace()} initialError={null} initialActionCases={projects}
    initialActionCasesError={null} initialView={parseGizmoLobbyView(query.get('view'), query.get('task'))}
    initialTaskId={query.get('task') ?? undefined} preview={!quickScenario}
    accountControls={query.get('account') === 'test' ? <Topbar layout="gizmo-actions" /> : undefined} /></main>
}

createRoot(document.getElementById('root')!).render(<AppToastProvider><GizmoNavigation unreadKey="fixture-unread"><View /></GizmoNavigation></AppToastProvider>)
