'use client'

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { questionInboxWorkspace, questionInboxUrl, questionSharingLabel, questionReplyLabel, standaloneQuestionUrl } from '@/lib/action-cases/questionActivity'
import { questionStatuses } from '@/lib/action-cases/projectQuestions'
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BarChart3,
  ChevronDown,
  ChevronLeft,
  CheckCircle2,
  ChevronRight,
  ChevronsUpDown,
  CircleDot,
  Clock3,
  FileText,
  ListFilter,
  MessageCircle,
  Plus,
  Repeat2,
  RefreshCw,
  RotateCcw,
  Search,
  UserRoundCheck,
  Wrench,
  X,
} from 'lucide-react'
import Protected from '@/components/Protected'
import { useToast } from '@/components/ui/AppToastProvider'
import type {
  TaskActionResponse,
  TaskAnalyticsPeriod,
  TaskView,
  TaskWorkspace,
} from '@/lib/tasks/contracts'
import {
  formatTaskDateTime,
  normalizeTaskTimeZone,
  taskTimeZoneLabel,
} from '@/lib/tasks/dateTime'
import TaskComposerSheet from './TaskComposerSheet'
import TaskDetailSheet from './TaskDetailSheet'
import TaskIssuerAnalyticsPanel from './TaskIssuerAnalyticsPanel'
import ActionCaseWorkspace from './ActionCaseWorkspace'
import SupplierInvoiceWorkspace from './SupplierInvoiceWorkspace'
import { GizmoLobbyOverview, GizmoLobbyShell, type LobbyTaskFilter } from './GizmoLobby'
import { gizmoLobbyUrl, parseGizmoLobbyView, type LobbyView } from '@/lib/tasks/lobbyNavigation'
import type { ActionCaseWorkspace as ActionCaseWorkspaceData } from '@/lib/action-cases/contracts'
import UppdragScope from './UppdragScope'
import { TaskRiskDot, TaskStatusBadge, taskStatusLabel } from './TaskStatusBadge'
import { parseTaskEstimate, taskEstimateLabel, taskHasMyBall, taskIsTimeCandidate, TASK_ESTIMATE_PRESETS } from '@/lib/tasks/timeEstimate'
import { compareTaskList as compareTasks, EMPTY_TASK_FACETS, readTaskFacets, taskFacetOptions, taskMatchesFacets, TASK_SORT_FIELDS,
  type TaskFacetKey, type TaskListFacets, type TaskSortField as SortField, type TaskSortDirection as SortDirection } from '@/lib/tasks/listView'

type FilterKey = 'all' | 'active' | 'closed' | 'my_ball' | 'review' | 'overdue' | 'unread'
type WorkspaceView = LobbyView
type TaskListMode = 'grouped' | 'all' | 'attention'
const TASK_LIST_STORAGE_KEY = 'hushub:tasks:list-view:v1'
const TASK_PAGE_SIZE_OPTIONS = [10, 25, 50] as const
const TASK_FACET_LABELS: Record<TaskFacetKey, string> = {
  assignee: 'Mottagare', issuer: 'Uppdragsansvarig', ball: 'Bollen hos', status: 'Status', context: 'Projekt / sammanhang',
}
const TASK_SORT_OPTIONS = [
  ['due:asc', 'Slutdatum, tidigast'], ['due:desc', 'Slutdatum, senast'],
  ['assignee:asc', 'Mottagare A–Ö'], ['assignee:desc', 'Mottagare Ö–A'],
  ['ball:asc', 'Bollen hos A–Ö'], ['ball:desc', 'Bollen hos Ö–A'],
  ['issuer:asc', 'Uppdragsansvarig A–Ö'], ['issuer:desc', 'Uppdragsansvarig Ö–A'],
  ['context:asc', 'Projekt A–Ö'], ['context:desc', 'Projekt Ö–A'],
  ['title:asc', 'Uppgift A–Ö'], ['title:desc', 'Uppgift Ö–A'],
  ['status:asc', 'Status, stigande'], ['status:desc', 'Status, fallande'],
  ['updated:desc', 'Senaste aktivitet, nyast'], ['updated:asc', 'Senaste aktivitet, äldst'],
  ['created:desc', 'Skapad, nyast'], ['created:asc', 'Skapad, äldst'],
  ['estimate:asc', 'Tidsåtgång, kortast'], ['estimate:desc', 'Tidsåtgång, längst'],
] as const

type Props = {
  initialWorkspace: TaskWorkspace | null
  initialError: string | null
  initialActionCases: ActionCaseWorkspaceData | null
  initialActionCasesError: string | null
  initialView?: WorkspaceView
  lobby?: 'development' | 'fixture'
}

type TaskDrilldown = {
  label: string
  taskIds: string[]
}

type TaskGroupStats = {
  total: number
  completed: number
  unread: number
  overdue: number
  awaitingDecision: number
}

function taskMatchesFilter(task: TaskView, filter: FilterKey, userId: string) {
  if (filter === 'active') return !['approved', 'cancelled'].includes(task.status)
  if (filter === 'closed') return ['approved', 'cancelled'].includes(task.status)
  if (filter === 'unread') return task.unreadMessageCount > 0
  if (filter === 'overdue') return task.risk === 'red' && !['approved', 'cancelled'].includes(task.status)
  if (filter === 'review') {
    return (
      task.issuerId === userId &&
      (task.status === 'ready_for_review' ||
        task.deadlineRequests.some((request) => request.status === 'pending'))
    )
  }
  if (filter === 'my_ball') {
    return taskHasMyBall(task, userId)
  }
  return true
}

function taskNeedsAttention(task: TaskView, userId: string) {
  return (
    task.unreadMessageCount > 0
    || taskMatchesFilter(task, 'overdue', userId)
    || taskMatchesFilter(task, 'review', userId)
  )
}

function ballText(task: TaskView) {
  return task.ballHolder === 'issuer'
    ? task.issuerName
    : task.ballHolder === 'assignee'
      ? task.assignee.name
      : 'Avslutad'
}

function taskMatchesSearch(task: TaskView, term: string) {
  if (!term) return true
  return [task.title, task.description, task.contextLabel, task.assignee.name, task.issuerName]
    .filter(Boolean)
    .some((value) => String(value).toLocaleLowerCase('sv-SE').includes(term))
}

function latestMessageLabel(task: TaskView) {
  if (task.projectQuestion) {
    const activity = task.projectQuestion.activity
    return activity.latestReply ? `${questionReplyLabel(activity)} · ${formatTaskDateTime(activity.latestReply.createdAt, 'Europe/Stockholm', 'compact')}` : 'Visa kommunikation'
  }
  if (!task.latestMessage) return 'Inga meddelanden'
  return `${task.latestMessage.actorName}: ${task.latestMessage.message}`
}

function recurrenceShortLabel(task: TaskView) {
  if (task.recurrenceInterval === 'weekly') return 'Varje vecka'
  if (task.recurrenceInterval === 'monthly') return 'Varje månad'
  if (task.recurrenceInterval === 'quarterly') return 'Varje kvartal'
  if (task.recurrenceInterval === 'yearly') return 'Varje år'
  return null
}

function SortButton({
  field,
  label,
  activeField,
  direction,
  onChange,
}: {
  field: SortField
  label: string
  activeField: SortField
  direction: SortDirection
  onChange: (field: SortField) => void
}) {
  const active = field === activeField
  return (
    <button
      type="button"
      onClick={() => onChange(field)}
      className="inline-flex items-center gap-1 font-semibold text-slate-600 hover:text-slate-950"
    >
      {label}
      {active ? direction === 'asc' ? <ArrowUp size={13} aria-hidden="true" /> : <ArrowDown size={13} aria-hidden="true" />
        : <ChevronsUpDown size={13} className="text-slate-300" aria-hidden="true" />}
      <span className="sr-only">{active ? `Sorterat ${direction === 'asc' ? 'stigande' : 'fallande'}` : 'Sortera'}</span>
    </button>
  )
}

function SummaryCard({
  label,
  value,
  icon,
  tone,
  onClick,
  active,
}: {
  label: string
  value: number
  icon: React.ReactNode
  tone: string
  onClick: () => void
  active: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className="gizmo-task-stat min-w-0 text-left"
    >
      <span className={`inline-flex shrink-0 items-center justify-center ${tone}`}>{icon}</span>
      <span className="text-xl font-semibold">{value}</span>
      <span className="text-xs font-medium text-[#596368] sm:text-sm">{label}</span>
    </button>
  )
}

function TaskCard({
  task,
  parentTitle,
  groupStats,
  onClick,
}: {
  task: TaskView
  parentTitle: string | null
  groupStats?: TaskGroupStats | null
  onClick: () => void
}) {
  const holder = ballText(task)
  const effectiveTimeZone = normalizeTaskTimeZone(task.dueTimeZone)
  return (
    <button
      type="button"
      aria-label={`Öppna uppdraget ${task.title}`}
      onClick={onClick}
      className={`group w-full rounded-2xl border p-4 text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-md ${
        task.unreadMessageCount > 0
          ? 'border-blue-300 bg-blue-50/80 ring-1 ring-blue-100'
          : task.depth > 0
            ? 'border-slate-200 border-l-4 border-l-slate-300 bg-white'
            : 'border-slate-200 bg-white'
      }`}
    >
      {parentTitle ? (
        <p className="mb-2 truncate text-xs font-medium text-slate-400">
          {'↳ '.repeat(Math.min(task.depth, 2))}{parentTitle}
        </p>
      ) : null}
      <div className="flex items-start gap-3">
        <div className="pt-1.5"><TaskRiskDot risk={task.risk} /></div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            {task.projectQuestion ? <span className="text-xs font-semibold text-[#3D6763]">{questionStatuses[task.projectQuestion.body.status]}</span> : <TaskStatusBadge status={task.status} />}
            {recurrenceShortLabel(task) ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-800">
                <Repeat2 size={12} /> {recurrenceShortLabel(task)}
              </span>
            ) : null}
            {task.unreadMessageCount > 0 ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-blue-600 px-2 py-1 text-[11px] font-semibold text-white">
                <MessageCircle size={12} /> {task.unreadMessageCount} nya
              </span>
            ) : null}
            {task.contextLabel ? <span className="truncate text-xs font-medium text-slate-500">{task.contextLabel}</span> : null}
          </div>
          <h2 className={`mt-2 text-base leading-snug text-slate-950 ${task.unreadMessageCount > 0 ? 'font-bold' : 'font-semibold'}`}>{task.title}</h2>
          {task.projectQuestion && <p className="mt-1 text-xs text-[#596368]">{questionSharingLabel(task.projectQuestion.activity)} · {questionReplyLabel(task.projectQuestion.activity)}</p>}
          <p className="mt-1 text-xs font-medium text-[#596368]">Tidsåtgång: {taskEstimateLabel(task.estimatedMinutes)}</p>
          {task.description ? <p className="mt-1 line-clamp-2 text-sm leading-6 text-slate-600">{task.description}</p> : null}
          <div className="mt-3 grid gap-2 text-xs text-slate-500 sm:grid-cols-2">
            <span className="flex min-w-0 items-center gap-1.5">
              <UserRoundCheck size={14} className="shrink-0" />
              <span className="truncate">Bollen hos: <strong className="font-semibold text-slate-700">{holder}</strong></span>
            </span>
            <span className="flex items-center gap-1.5">
              <Clock3 size={14} className="shrink-0" />
              {task.dueAt ? `Klart ${formatTaskDateTime(task.dueAt, effectiveTimeZone, 'compact')}` : 'Utan datum'}
            </span>
          </div>
          {task.dueAt ? <p className="mt-1 text-xs text-slate-400">{taskTimeZoneLabel(effectiveTimeZone)}</p> : null}
          {task.latestMessage ? (
            <p className="mt-3 line-clamp-2 rounded-xl border border-blue-100 bg-white/80 px-3 py-2 text-xs leading-5 text-slate-600">
              <span className="font-semibold text-slate-800">{task.latestMessage.actorName}:</span>{' '}
              {task.latestMessage.message}
            </p>
          ) : null}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {groupStats && groupStats.total > 0 ? (
              <>
                <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600">
                  {groupStats.completed}/{groupStats.total} underuppgifter klara
                </span>
                {groupStats.overdue > 0 ? (
                  <span className="rounded-full bg-rose-100 px-2.5 py-1 text-xs font-semibold text-rose-700">
                    {groupStats.overdue} {groupStats.overdue === 1 ? 'försenad' : 'försenade'}
                  </span>
                ) : null}
                {groupStats.unread > 0 ? (
                  <span className="rounded-full bg-blue-100 px-2.5 py-1 text-xs font-semibold text-blue-700">
                    {groupStats.unread} olästa i underuppdrag
                  </span>
                ) : null}
                {groupStats.awaitingDecision > 0 ? (
                  <span className="rounded-full bg-violet-100 px-2.5 py-1 text-xs font-semibold text-violet-700">
                    {groupStats.awaitingDecision} väntar på ditt beslut
                  </span>
                ) : null}
              </>
            ) : task.childCount > 0 ? (
              <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600">
                {task.openChildCount}/{task.childCount} underuppgifter öppna
              </span>
            ) : null}
            {task.requirements.length > 0 ? (
              <span className="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800">
                {task.requirements.filter((item) => ['verified', 'not_required', 'waived'].includes(item.status)).length}/{task.requirements.length} kontroller
              </span>
            ) : null}
          </div>
        </div>
        <ChevronRight className="mt-1 shrink-0 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-slate-500" size={20} />
      </div>
    </button>
  )
}

function TaskTableRow({
  task,
  parentTitle,
  groupStats,
  expanded,
  matchingChildCount,
  onToggle,
  onClick,
}: {
  task: TaskView
  parentTitle: string | null
  groupStats?: TaskGroupStats | null
  expanded?: boolean
  matchingChildCount?: number
  onToggle?: () => void
  onClick: () => void
}) {
  return (
    <tr
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onClick()
        }
      }}
      aria-label={`Öppna uppdraget ${task.title}${task.unreadMessageCount > 0 ? `, ${task.unreadMessageCount} olästa meddelanden` : ''}`}
      className={`cursor-pointer border-b border-slate-100 outline-none transition last:border-b-0 hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-amber-400 ${
        task.unreadMessageCount > 0
          ? 'bg-blue-50/70 hover:bg-blue-50'
          : parentTitle
            ? 'bg-slate-50/60'
            : 'bg-white'
      }`}
    >
      <td className="px-3 py-3 align-middle"><TaskRiskDot risk={task.risk} /></td>
      <td className="px-3 py-3 align-middle">
        <div className={parentTitle ? 'pl-5' : ''}>
          <p className={`truncate text-slate-950 ${task.unreadMessageCount > 0 ? 'font-bold' : 'font-semibold'}`}>{task.title}</p>
          <p className="mt-0.5 truncate text-xs text-slate-500">
            {recurrenceShortLabel(task) ? `${recurrenceShortLabel(task)} · ` : ''}
            {parentTitle ? `↳ ${parentTitle}` : task.contextLabel || 'Inget projekt angivet'}
          </p>
          {groupStats && groupStats.total > 0 ? (
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                {groupStats.completed}/{groupStats.total} klara
              </span>
              {groupStats.overdue > 0 ? (
                <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-semibold text-rose-700">
                  {groupStats.overdue} försenade
                </span>
              ) : null}
              {groupStats.unread > 0 ? (
                <span className="rounded-full bg-blue-100 px-2 py-0.5 text-[11px] font-semibold text-blue-700">
                  {groupStats.unread} olästa
                </span>
              ) : null}
              {groupStats.awaitingDecision > 0 ? (
                <span className="rounded-full bg-violet-100 px-2 py-0.5 text-[11px] font-semibold text-violet-700">
                  {groupStats.awaitingDecision} beslut
                </span>
              ) : null}
              {onToggle ? (
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation()
                    onToggle()
                  }}
                  className="inline-flex min-h-8 items-center gap-1 rounded-lg px-2 text-[11px] font-semibold text-slate-600 hover:bg-slate-100 hover:text-slate-950"
                  aria-expanded={expanded}
                >
                  {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  {expanded ? 'Dölj' : 'Visa'} {matchingChildCount !== undefined ? `${matchingChildCount} matchande` : ''} underuppdrag
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      </td>
      <td className="px-3 py-3 align-middle">{task.projectQuestion ? <div className="text-xs"><strong className="text-[#3D6763]">{questionStatuses[task.projectQuestion.body.status]}</strong><p>{questionSharingLabel(task.projectQuestion.activity)}</p><p className="mt-1">{questionReplyLabel(task.projectQuestion.activity)}</p></div> : <TaskStatusBadge status={task.status} />}</td>
      <td className="whitespace-nowrap px-3 py-3 align-middle text-sm" title="Uppskattad tidsåtgång">{taskEstimateLabel(task.estimatedMinutes)}</td>
      <td className="px-3 py-3 align-middle">
        <p className="truncate font-medium text-slate-800">{task.assignee.name}</p>
        <p className="mt-0.5 truncate text-xs text-slate-500">Bollen hos {ballText(task)}</p>
      </td>
      <td className="px-3 py-3 align-middle font-medium">
        <span className="block whitespace-nowrap">{formatTaskDateTime(task.dueAt, task.dueTimeZone, 'compact')}</span>
        {task.dueAt ? <span className="mt-0.5 block text-[11px] font-normal text-slate-400">{taskTimeZoneLabel(task.dueTimeZone)}</span> : null}
      </td>
      <td className="px-3 py-3 align-middle">
        <div className="flex min-w-0 items-center gap-2">
          {task.unreadMessageCount > 0 ? (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-blue-600 px-2 py-1 text-[11px] font-semibold text-white">
              <MessageCircle size={11} /> {task.unreadMessageCount}
            </span>
          ) : <MessageCircle size={15} className="shrink-0 text-slate-300" />}
          <p className="truncate text-xs text-slate-600" title={latestMessageLabel(task)}>{latestMessageLabel(task)}</p>
        </div>
      </td>
    </tr>
  )
}

export default function TaskDashboardClient({ initialWorkspace, initialError, initialActionCases, initialActionCasesError, initialView = 'action_cases', lobby }: Props) {
  const router = useRouter()
  const { success: showSuccess, error: showError, warning: showWarning } = useToast()
  const deepLinkHandled = useRef(false)
  const taskListRef = useRef<HTMLElement>(null)
  const [rawWorkspace, setWorkspace] = useState(initialWorkspace)
  const workspace = useMemo(() => rawWorkspace ? questionInboxWorkspace(rawWorkspace) : null, [rawWorkspace])
  const [workspaceError, setWorkspaceError] = useState(initialError)
  const [busy, setBusy] = useState(false)
  const [workspaceView, setWorkspaceView] = useState<WorkspaceView>(initialView)
  const [lobbyProjects, setLobbyProjects] = useState(initialActionCases)
  const [analyticsPeriod, setAnalyticsPeriod] = useState<TaskAnalyticsPeriod>(
    initialWorkspace?.analytics.defaultPeriod ?? '90d'
  )
  const [taskDrilldown, setTaskDrilldown] = useState<TaskDrilldown | null>(null)
  const [filter, setFilter] = useState<FilterKey>('active')
  const [search, setSearch] = useState('')
  const [facets, setFacets] = useState<TaskListFacets>({ ...EMPTY_TASK_FACETS })
  const [listMode, setListMode] = useState<TaskListMode>('grouped')
  const [timeBudgetMode, setTimeBudgetMode] = useState('all'), [customTimeBudget, setCustomTimeBudget] = useState('')
  const timeBudgetActive = workspace?.timeEstimatesAvailable === true && timeBudgetMode !== 'all'
  const effectiveListMode = timeBudgetActive ? 'all' : listMode
  let timeBudget: number | null = null, invalidTimeBudget = false
  if (timeBudgetActive) {
    try { timeBudget = parseTaskEstimate(timeBudgetMode === 'custom' ? customTimeBudget : timeBudgetMode); invalidTimeBudget = timeBudget === null }
    catch { invalidTimeBudget = true }
  }
  const [expandedGroupIds, setExpandedGroupIds] = useState<Set<string>>(() => new Set())
  const [collapsedFilteredGroupIds, setCollapsedFilteredGroupIds] = useState<Set<string>>(() => new Set())
  const workspaceTimeZone = normalizeTaskTimeZone(workspace?.timeZone)
  const [sortField, setSortField] = useState<SortField>('due')
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc')
  const [pageSize, setPageSize] = useState<number>(25)
  const [page, setPage] = useState(1)
  const [listPreferencesLoaded, setListPreferencesLoaded] = useState(false)
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null)
  const [composerOpen, setComposerOpen] = useState(false)
  const [composerParentId, setComposerParentId] = useState<string | null>(null)
  const [openingQuestion, setOpeningQuestion] = useState(false)
  const [openingQuestionError, setOpeningQuestionError] = useState('')

  const navigateLobbyView = useCallback((view: LobbyView) => {
    setWorkspaceView(view)
    if (!lobby) return
    const url = gizmoLobbyUrl(view)
    if (window.location.pathname + window.location.search !== url) window.history.pushState(null, '', url)
  }, [lobby])

  useEffect(() => {
    if (!lobby) return
    const readView = () => {
      const query = new URLSearchParams(window.location.search)
      setWorkspaceView(parseGizmoLobbyView(query.get('view'), query.get('task')))
    }
    window.addEventListener('popstate', readView)
    return () => window.removeEventListener('popstate', readView)
  }, [lobby])

  const selectedTask = workspace?.tasks.find((task) => task.id === selectedTaskId) ?? null
  function openTask(id: string) {
    const question = workspace?.tasks.find(t => t.id === id || t.projectQuestion?.taskIds.includes(id))?.projectQuestion
    if (question) { router.push(questionInboxUrl(question.caseId, question.id, question.standalone)); return }
    setSelectedTaskId(id)
  }
  const composerParent = workspace?.tasks.find((task) => task.id === composerParentId) ?? null
  const facetOptions = useMemo(() => taskFacetOptions(workspace?.tasks ?? []), [workspace])
  const activeFacetKeys = (Object.keys(facets) as TaskFacetKey[]).filter(key => facets[key])
  const narrowGroupResults = Boolean(search.trim() || activeFacetKeys.length || taskDrilldown)

  useEffect(() => {
    if (!workspace) return
    setFacets(current => {
      const valid = readTaskFacets(current, facetOptions)
      return (Object.keys(valid) as TaskFacetKey[]).every(key => valid[key] === current[key]) ? current : valid
    })
  }, [facetOptions, workspace])

  useEffect(() => {
    if (deepLinkHandled.current || !workspace) return

    deepLinkHandled.current = true
    const taskId = new URLSearchParams(window.location.search).get('task')
    if (taskId && workspace.tasks.some((task) => task.id === taskId || task.projectQuestion?.taskIds.includes(taskId))) {
      setWorkspaceView('current')
      openTask(taskId)
    }
  }, [workspace])

  const drilldownTaskIds = useMemo(
    () => taskDrilldown ? new Set(taskDrilldown.taskIds) : null,
    [taskDrilldown]
  )

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(TASK_LIST_STORAGE_KEY)
      if (stored) {
        const parsed = JSON.parse(stored) as Partial<{
          filter: FilterKey
          search: string
          sortField: SortField
          sortDirection: SortDirection
          pageSize: number
          listMode: TaskListMode
          facets: TaskListFacets
        }>
        if (['all', 'active', 'closed', 'my_ball', 'review', 'overdue', 'unread'].includes(parsed.filter ?? '')) {
          setFilter(parsed.filter as FilterKey)
        }
        if (typeof parsed.search === 'string') setSearch(parsed.search)
        if (TASK_SORT_FIELDS.includes(parsed.sortField as SortField)) {
          setSortField(parsed.sortField as SortField)
        }
        if (parsed.sortDirection === 'asc' || parsed.sortDirection === 'desc') {
          setSortDirection(parsed.sortDirection)
        }
        if (TASK_PAGE_SIZE_OPTIONS.includes(parsed.pageSize as 10 | 25 | 50)) {
          setPageSize(parsed.pageSize as number)
        }
        if (parsed.listMode === 'grouped' || parsed.listMode === 'all' || parsed.listMode === 'attention') {
          setListMode(parsed.listMode)
        }
        setFacets(readTaskFacets(parsed.facets, initialWorkspace ? taskFacetOptions(initialWorkspace.tasks) : undefined))
      }
    } catch {
      // A corrupt local preference must never block the task list.
    } finally {
      setListPreferencesLoaded(true)
    }
  }, [])

  useEffect(() => {
    if (!listPreferencesLoaded) return
    try {
      window.localStorage.setItem(TASK_LIST_STORAGE_KEY,
        JSON.stringify({ filter, search, sortField, sortDirection, pageSize, listMode, facets }))
    } catch {
      // Filtering still works when the browser refuses local preferences.
    }
  }, [facets, filter, listMode, listPreferencesLoaded, pageSize, search, sortDirection, sortField])

  useEffect(() => {
    setPage(1)
    setCollapsedFilteredGroupIds(new Set())
  }, [drilldownTaskIds, facets, filter, listMode, pageSize, search, sortDirection, sortField, timeBudgetMode, customTimeBudget])

  const taskHierarchy = useMemo(() => {
    const tasks = workspace?.tasks ?? []
    const byId = new Map(tasks.map((task) => [task.id, task]))
    const rootIdByTask = new Map<string, string>()
    const descendantsByRoot = new Map<string, TaskView[]>()

    for (const task of tasks) {
      let current = task
      const visited = new Set<string>([task.id])
      while (current.parentTaskId && byId.has(current.parentTaskId) && !visited.has(current.parentTaskId)) {
        visited.add(current.parentTaskId)
        current = byId.get(current.parentTaskId)!
      }
      rootIdByTask.set(task.id, current.id)
      if (current.id !== task.id) {
        const descendants = descendantsByRoot.get(current.id) ?? []
        descendants.push(task)
        descendantsByRoot.set(current.id, descendants)
      }
    }

    const roots = tasks.filter((task) => rootIdByTask.get(task.id) === task.id)
    const groupStatsByRoot = new Map<string, TaskGroupStats>()
    for (const root of roots) {
      const descendants = descendantsByRoot.get(root.id) ?? []
      groupStatsByRoot.set(root.id, {
        total: descendants.length,
        completed: descendants.filter((task) => ['approved', 'cancelled'].includes(task.status)).length,
        unread: descendants.reduce((total, task) => total + task.unreadMessageCount, 0),
        overdue: descendants.filter((task) => taskMatchesFilter(task, 'overdue', workspace?.currentUser.id ?? '')).length,
        awaitingDecision: descendants.filter((task) => taskMatchesFilter(task, 'review', workspace?.currentUser.id ?? '')).length,
      })
    }

    return { byId, roots, rootIdByTask, descendantsByRoot, groupStatsByRoot }
  }, [workspace])

  const matchesTaskSelection = useCallback((task: TaskView, nextFilter: FilterKey = filter) => {
    if (!workspace) return false
    return (!drilldownTaskIds || drilldownTaskIds.has(task.id) || task.projectQuestion?.taskIds.some(id => drilldownTaskIds.has(id)))
      && taskMatchesFilter(task, nextFilter, workspace.currentUser.id)
      && taskMatchesSearch(task, search.trim().toLocaleLowerCase('sv-SE'))
      && taskMatchesFacets(task, facets)
      && (effectiveListMode !== 'attention' || taskNeedsAttention(task, workspace.currentUser.id))
      && (!timeBudgetActive || taskIsTimeCandidate(task, workspace.currentUser.id))
  }, [drilldownTaskIds, facets, filter, search, effectiveListMode, timeBudgetActive, workspace])

  const matchingTaskIds = useMemo(() => new Set((workspace?.tasks ?? [])
    .filter(task => matchesTaskSelection(task)).map(task => task.id)), [matchesTaskSelection, workspace])

  const matchingTasks = useMemo(() => {
    if (!workspace) return []
    const candidates = effectiveListMode === 'all' ? workspace.tasks : taskHierarchy.roots
    return candidates
      .filter((task) => {
        const groupedTasks = effectiveListMode === 'all'
          ? [task]
          : [task, ...(taskHierarchy.descendantsByRoot.get(task.id) ?? [])]
        return groupedTasks.some(item => matchingTaskIds.has(item.id))
      })
      .sort((a, b) => compareTasks(a, b, sortField, sortDirection))
      .map((task) => ({
        task,
        parentTitle: effectiveListMode === 'all' && task.parentTaskId
          ? taskHierarchy.byId.get(task.parentTaskId)?.title ?? null
          : null,
      }))
  }, [effectiveListMode, matchingTaskIds, sortDirection, sortField, taskHierarchy, workspace])
  const visibleTasks = useMemo(() => timeBudgetActive ? matchingTasks.filter(({ task }) => task.estimatedMinutes != null && timeBudget !== null && task.estimatedMinutes <= timeBudget) : matchingTasks, [matchingTasks, timeBudget, timeBudgetActive])
  const unestimatedTasks = useMemo(() => timeBudgetActive ? matchingTasks.filter(({ task }) => task.estimatedMinutes == null) : [], [matchingTasks, timeBudgetActive])

  const filterCounts = useMemo(() => {
    if (!workspace) return { all: 0, active: 0, closed: 0, my_ball: 0, review: 0, overdue: 0, unread: 0 }
    const candidates = (effectiveListMode === 'all' ? workspace.tasks : taskHierarchy.roots)
      .filter(task => !timeBudgetActive || (taskIsTimeCandidate(task, workspace.currentUser.id) && task.estimatedMinutes != null && timeBudget !== null && task.estimatedMinutes <= timeBudget))
    const groupFor = (task: TaskView) => effectiveListMode === 'all'
      ? [task]
      : [task, ...(taskHierarchy.descendantsByRoot.get(task.id) ?? [])]
    const count = (nextFilter: FilterKey) => candidates.filter((task) => {
      const group = groupFor(task)
      return group.some(item => matchesTaskSelection(item, nextFilter))
    }).length
    return {
      all: count('all'),
      active: count('active'),
      closed: count('closed'),
      my_ball: count('my_ball'),
      review: count('review'),
      overdue: count('overdue'),
      unread: count('unread'),
    }
  }, [effectiveListMode, matchesTaskSelection, taskHierarchy, workspace, timeBudgetActive, timeBudget])

  const totalPages = Math.max(1, Math.ceil(visibleTasks.length / pageSize))
  const currentPage = Math.min(page, totalPages)
  const pagedTasks = visibleTasks.slice((currentPage - 1) * pageSize, currentPage * pageSize)
  const groupedList = effectiveListMode !== 'all'
  const toggleTaskGroup = (taskId: string) => {
    if (narrowGroupResults) {
      setCollapsedFilteredGroupIds(current => {
        const next = new Set(current)
        if (next.has(taskId)) next.delete(taskId)
        else next.add(taskId)
        return next
      })
      return
    }
    setExpandedGroupIds((current) => {
      const next = new Set(current)
      if (next.has(taskId)) next.delete(taskId)
      else next.add(taskId)
      return next
    })
  }
  const sortedGroupChildren = (taskId: string) => (
    [...(taskHierarchy.descendantsByRoot.get(taskId) ?? [])]
      .filter(task => !narrowGroupResults || matchingTaskIds.has(task.id))
      .sort((a, b) => compareTasks(a, b, sortField, sortDirection))
  )

  const taskGroupExpanded = (taskId: string, childCount: number) => groupedList && childCount > 0 &&
    (narrowGroupResults ? !collapsedFilteredGroupIds.has(taskId) : expandedGroupIds.has(taskId))

  const changeFacet = (key: TaskFacetKey, value: string) => {
    setFacets(current => ({ ...current, [key]: value }))
    if (key === 'status' && value && ((filter === 'active' && ['approved', 'cancelled'].includes(value)) ||
      (filter === 'closed' && !['approved', 'cancelled'].includes(value)))) setFilter('all')
  }

  const clearTaskFilters = () => {
    setFacets({ ...EMPTY_TASK_FACETS }); setSearch(''); setFilter('active')
    setTimeBudgetMode('all'); setCustomTimeBudget(''); setTaskDrilldown(null)
  }
  const hasTaskFilters = Boolean(activeFacetKeys.length || search || filter !== 'active' || timeBudgetActive || taskDrilldown)

  const changeSort = (field: SortField) => {
    if (sortField === field) {
      setSortDirection((current) => (current === 'asc' ? 'desc' : 'asc'))
      return
    }
    setSortField(field)
    setSortDirection(field === 'updated' || field === 'created' ? 'desc' : 'asc')
  }

  const selectTaskFilter = (nextFilter: FilterKey) => {
    setTaskDrilldown(null)
    setFilter(nextFilter)
  }

  const openAnalyticsDrilldown = (label: string, taskIds: string[]) => {
    setTaskDrilldown({ label, taskIds })
    setFilter('all')
    setSearch('')
    setFacets({ ...EMPTY_TASK_FACETS })
    setTimeBudgetMode('all')
    navigateLobbyView('current')
  }

  const openLobbyTodo = (nextFilter: LobbyTaskFilter) => {
    clearTaskFilters()
    selectTaskFilter(nextFilter)
    setPage(1)
    navigateLobbyView('current')
  }

  useEffect(() => {
    if (workspaceView !== 'current' || !taskDrilldown) return
    const frame = window.requestAnimationFrame(() => {
      taskListRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [taskDrilldown, workspaceView])

  const refresh = async () => {
    setBusy(true)
    setOpeningQuestionError('')
    try {
      const response = await fetch('/api/tasks', { cache: 'no-store' })
      const body = (await response.json().catch(() => ({}))) as { workspace?: TaskWorkspace; error?: string }
      if (!response.ok || !body.workspace) throw new Error(body.error || 'Kunde inte hämta uppgifterna.')
      setWorkspace(body.workspace)
      return true
    } catch (refreshError) {
      const message = refreshError instanceof Error ? refreshError.message : 'Kunde inte hämta uppgifterna.'
      if (workspace) showError(message)
      else setWorkspaceError(message)
      return false
    } finally {
      setBusy(false)
    }
  }

  const runAction = async (
    action: string,
    payload: Record<string, unknown>,
    options: { showResultToast?: boolean; showErrorToast?: boolean } = {}
  ): Promise<TaskActionResponse> => {
    setBusy(true)
    try {
      const response = await fetch('/api/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, payload }),
      })
      const body = (await response.json().catch(() => ({}))) as Partial<TaskActionResponse> & { error?: string }
      if (!response.ok || !body.workspace) throw new Error(body.error || 'Åtgärden misslyckades.')
      const result: TaskActionResponse = {
        workspace: body.workspace,
        notice: body.notice,
        warning: body.warning,
        accessUrl: body.accessUrl,
        createdTaskId: body.createdTaskId,
      }
      setWorkspace(result.workspace)
      if (options.showResultToast !== false) {
        if (result.warning) showWarning(result.warning)
        else showSuccess(result.notice ?? 'Sparat.')
      }
      return result
    } catch (actionError) {
      if (options.showErrorToast !== false) {
        showError(actionError instanceof Error ? actionError.message : 'Åtgärden misslyckades.')
      }
      throw actionError
    } finally {
      setBusy(false)
    }
  }

  const uploadEvidence = async (taskId: string, formData: FormData, transcribe = false) => {
    setBusy(true)
    try {
      const endpoint = transcribe
        ? `/api/tasks/${taskId}/transcribe`
        : `/api/tasks/${taskId}/attachments`
      const response = await fetch(endpoint, { method: 'POST', body: formData })
      const body = (await response.json().catch(() => ({}))) as Partial<TaskActionResponse> & {
        error?: string
        transcript?: string
      }
      if (!response.ok || !body.workspace) throw new Error(body.error || 'Kunde inte spara underlaget.')
      setWorkspace(body.workspace)
      if (body.warning) showWarning(body.warning)
      else showSuccess(body.notice ?? 'Underlaget sparades.')
    } catch (uploadError) {
      showError(uploadError instanceof Error ? uploadError.message : 'Kunde inte spara underlaget.')
      throw uploadError
    } finally {
      setBusy(false)
    }
  }

  const updateTranscript = async (taskId: string, attachmentId: string, transcript: string) => {
    setBusy(true)
    try {
      const response = await fetch(
        `/api/tasks/${encodeURIComponent(taskId)}/attachments/${encodeURIComponent(attachmentId)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ transcript }),
        }
      )
      const body = (await response.json().catch(() => ({}))) as Partial<TaskActionResponse> & {
        error?: string
      }
      if (!response.ok || !body.workspace) {
        throw new Error(body.error || 'Transkriberingen kunde inte uppdateras.')
      }
      setWorkspace(body.workspace)
      showSuccess(body.notice ?? 'Transkriberingen uppdaterades.')
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Transkriberingen kunde inte uppdateras.'
      showError(message)
      throw error
    } finally {
      setBusy(false)
    }
  }

  const uploadInitialAttachments = async (taskId: string, files: File[]) => {
    if (files.length === 0) return { uploaded: 0, failed: [] as string[] }
    setBusy(true)
    const failed: string[] = []
    let uploaded = 0
    try {
      for (const file of files) {
        try {
          const formData = new FormData()
          formData.append('file', file)
          formData.append('title', file.name)
          formData.append('completionEvidence', 'false')
          const response = await fetch(`/api/tasks/${taskId}/attachments`, {
            method: 'POST',
            body: formData,
          })
          const body = (await response.json().catch(() => ({}))) as Partial<TaskActionResponse> & {
            error?: string
          }
          if (!response.ok || !body.workspace) throw new Error(body.error || 'Uppladdningen misslyckades.')
          setWorkspace(body.workspace)
          uploaded += 1
        } catch {
          failed.push(file.name)
        }
      }
    } finally {
      setBusy(false)
    }
    return { uploaded, failed }
  }

  const openComposer = (parent: TaskView | null = null) => {
    setComposerParentId(parent?.id ?? null)
    setComposerOpen(true)
  }
  const openNewQuestion = async () => {
    if (openingQuestion) return
    setOpeningQuestion(true)
    setWorkspaceError(null)
    try {
      const response = await fetch('/api/action-cases/standalone-questions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      const data = await response.json()
      if (!response.ok || !data.caseId) throw new Error(data.error || 'Frågan kunde inte öppnas.')
      router.push(standaloneQuestionUrl(data.caseId, null))
    } catch (error) {
      setOpeningQuestionError(error instanceof Error ? error.message : 'Frågan kunde inte öppnas.')
    } finally { setOpeningQuestion(false) }
  }

  const invoiceView = workspaceView === 'supplier_invoices'
  const WorkspaceRoot = lobby ? 'div' : 'main'

  const content = workspace && lobby && workspaceView === 'overview' ? <>
    <GizmoLobbyOverview workspace={workspace} projects={lobbyProjects} projectsError={initialActionCasesError}
      openingQuestion={busy || openingQuestion} onCreate={() => void openNewQuestion()}
      onView={navigateLobbyView} onTodo={openLobbyTodo} />
    {openingQuestionError && <p className="gizmo-question-error" role="alert">{openingQuestionError}</p>}
  </> : (
      <WorkspaceRoot className={`gizmo-workspace gizmo-index${invoiceView ? ' gizmo-invoice-index' : ''}`}>
        <div className="gizmo-index-inner">
          <div className={invoiceView ? 'gizmo-invoice-navigation' : undefined}>
            <header className="gizmo-index-header flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
              <div className={invoiceView ? 'gizmo-invoice-title' : undefined}>
                {!lobby && <p className="gizmo-eyebrow">Gizmo</p>}
                <h1>{invoiceView ? 'Leverantörsfakturor' : workspaceView === 'action_cases' ? 'Projekt' : workspaceView === 'statistics' ? 'Statistik' : workspaceView === 'overview' ? 'Startsida' : 'Att göra'}</h1>
              </div>
              {workspaceView === 'current' && <button
                type="button"
                onClick={() => void openNewQuestion()}
                disabled={!workspace || busy || openingQuestion}
                className={`min-h-12 items-center justify-center gap-2 rounded-xl bg-slate-950 px-5 text-sm font-semibold text-white shadow-lg shadow-slate-900/15 hover:bg-slate-800 disabled:opacity-50 ${workspaceView === 'current' ? 'hidden sm:inline-flex' : 'hidden'}`}
              >
                <Plus size={18} /> Ny fråga
              </button>}
            </header>
            {workspaceView === 'current' && openingQuestionError && <p className="gizmo-question-error" role="alert">{openingQuestionError}</p>}

            {workspace && !lobby && (
              <div
                className="gizmo-index-tabs mt-6 inline-flex w-full flex-wrap gap-1 rounded-2xl border border-slate-200 bg-white p-1 shadow-sm sm:w-auto"
                role="tablist"
                aria-label="Välj uppdragsvy"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={workspaceView === 'action_cases'}
                  onClick={() => setWorkspaceView('action_cases')}
                  className={`inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold transition sm:flex-none ${workspaceView === 'action_cases' ? 'bg-slate-950 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-50 hover:text-slate-950'}`}
                >
                  <Wrench size={17} aria-hidden="true" /> Projekt
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={workspaceView === 'current'}
                  onClick={() => setWorkspaceView('current')}
                  className={`min-h-11 flex-1 rounded-xl px-4 text-sm font-semibold transition sm:flex-none ${workspaceView === 'current' ? 'bg-slate-950 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-50 hover:text-slate-950'}`}
                >
                  Att göra
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={invoiceView}
                  onClick={() => setWorkspaceView('supplier_invoices')}
                  className={`inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold transition sm:flex-none ${invoiceView ? 'bg-slate-950 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-50 hover:text-slate-950'}`}
                >
                  <FileText size={17} aria-hidden="true" /> Leverantörsfakturor
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={workspaceView === 'statistics'}
                  onClick={() => setWorkspaceView('statistics')}
                  className={`inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold transition sm:flex-none ${workspaceView === 'statistics' ? 'bg-slate-950 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-50 hover:text-slate-950'}`}
                >
                  <BarChart3 size={17} aria-hidden="true" /> Statistik
                </button>
              </div>
            )}
          </div>

          {!workspace ? (
            <section className="mt-8 rounded-3xl border border-slate-200 bg-white p-7 text-center shadow-sm sm:p-10">
              <span className="mx-auto inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-100 text-amber-800"><AlertTriangle size={23} /></span>
              <h2 className="mt-4 text-xl font-semibold text-slate-950">Gizmo är inte redo i databasen</h2>
              {workspaceError ? (
                <p role="alert" className="mx-auto mt-2 max-w-xl text-sm font-medium leading-6 text-rose-700">
                  {workspaceError}
                </p>
              ) : null}
              <p className="mx-auto mt-2 max-w-xl text-sm leading-6 text-slate-600">
                Kör Gizmo-migrationen och försök sedan igen. Inga befintliga EB-, TU- eller ÖB-data ändras av migrationen.
              </p>
              <button
                type="button"
                onClick={refresh}
                disabled={busy}
                className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-xl bg-slate-950 px-4 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                <RefreshCw className={busy ? 'animate-spin' : ''} size={17} /> Försök igen
              </button>
            </section>
          ) : (
            <>
              {workspaceView === 'statistics' ? (
                <TaskIssuerAnalyticsPanel
                  analytics={workspace.analytics}
                  period={analyticsPeriod}
                  onPeriodChange={setAnalyticsPeriod}
                  onDrilldown={openAnalyticsDrilldown}
                />
              ) : workspaceView === 'action_cases' ? (
                <ActionCaseWorkspace initialWorkspace={lobby ? lobbyProjects : initialActionCases} initialError={initialActionCasesError} people={workspace.people}
                  onWorkspaceChange={lobby ? setLobbyProjects : undefined} />
              ) : workspaceView === 'supplier_invoices' ? (
                <SupplierInvoiceWorkspace cases={(lobby ? lobbyProjects : initialActionCases)?.cases ?? []} canImportFortnox={workspace.currentUser.isOrgAdmin} />
              ) : (
                <>
                  <section className="gizmo-task-summary" aria-label="Filtrera uppgifter">
                    <SummaryCard label="Din åtgärd" value={workspace.summary.userHasBall} icon={<UserRoundCheck size={18} />} tone="text-[#206961]" onClick={() => selectTaskFilter('my_ball')} active={filter === 'my_ball'} />
                    <SummaryCard label="Att kontrollera" value={workspace.summary.awaitingReview} icon={<CheckCircle2 size={18} />} tone="text-[#206961]" onClick={() => selectTaskFilter('review')} active={filter === 'review'} />
                    <SummaryCard label="Nya meddelanden" value={workspace.summary.unreadMessages} icon={<MessageCircle size={18} />} tone="text-[#206961]" onClick={() => selectTaskFilter('unread')} active={filter === 'unread'} />
                    <SummaryCard label="Försenade" value={workspace.summary.overdue} icon={<AlertTriangle size={18} />} tone="text-[#A52E42]" onClick={() => selectTaskFilter('overdue')} active={filter === 'overdue'} />
                    <SummaryCard label="Aktiva totalt" value={workspace.summary.totalActive} icon={<CircleDot size={18} />} tone="text-[#596368]" onClick={() => selectTaskFilter('active')} active={filter === 'active'} />
                  </section>

                  <section ref={taskListRef} className="mt-4 scroll-mt-24">
                <div className="gizmo-task-toolbar">
                  <label className="relative block min-w-0 flex-1">
                    <Search className="pointer-events-none absolute left-3.5 top-3 text-slate-400" size={18} />
                    <input
                      value={search}
                      aria-label="Sök uppgifter"
                      onChange={(event) => setSearch(event.target.value)}
                      placeholder="Sök uppgift, projekt eller person"
                      className="min-h-11 w-full rounded-xl border border-slate-200 bg-white pl-10 pr-4 text-sm outline-none focus:border-amber-400 focus:ring-4 focus:ring-amber-100"
                    />
                  </label>
                  <label className="sr-only" htmlFor="task-list-selection">Uppgiftsurval</label>
                  <select id="task-list-selection" value={filter} onChange={event => selectTaskFilter(event.target.value as FilterKey)} className="min-h-11 rounded-md border border-[#D5DCDD] bg-white px-3 text-sm">
                    {([['active', 'Aktiva'], ['closed', 'Avslutade'], ['all', 'Alla'], ['my_ball', 'Din åtgärd'], ['review', 'Att kontrollera'], ['unread', 'Olästa'], ['overdue', 'Försenade']] as Array<[FilterKey, string]>).map(([key, label]) => <option key={key} value={key}>{label} ({filterCounts[key]})</option>)}
                  </select>
                  <label className="sr-only" htmlFor="task-list-sort">Sortering</label>
                  <select id="task-list-sort" value={`${sortField}:${sortDirection}`} onChange={event => {
                    const [field, direction] = event.target.value.split(':')
                    setSortField(field as SortField); setSortDirection(direction as SortDirection)
                  }} className="gizmo-task-sort min-h-11 rounded-md border border-[#D5DCDD] bg-white px-3 text-sm">
                    {TASK_SORT_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                {workspace.timeEstimatesAvailable && <div className="flex flex-wrap items-center gap-2">
                  <label className="text-sm font-medium text-slate-700">Jag har
                    <select aria-label="Jag har tid" value={timeBudgetMode} onChange={event => { setTimeBudgetMode(event.target.value); if (event.target.value !== 'all') { setSortField('estimate'); setSortDirection('asc') } }}
                      className="ml-2 min-h-10 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm">
                      <option value="all">Alla tider</option>{TASK_ESTIMATE_PRESETS.map(minutes => <option key={minutes} value={minutes}>{minutes} minuter</option>)}<option value="custom">Egen tid</option>
                    </select>
                  </label>
                  {timeBudgetMode === 'custom' && <label className="text-sm text-slate-700">Minuter
                    <input aria-label="Min tillgängliga tid i minuter" inputMode="numeric" type="text" value={customTimeBudget} onChange={event => { if (/^\d*$/.test(event.target.value)) setCustomTimeBudget(event.target.value) }}
                      className="ml-2 min-h-10 w-24 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm" aria-invalid={invalidTimeBudget} />
                  </label>}
                  {timeBudgetActive && <span className="text-sm text-[#596368]">Bollen hos mig</span>}
                  {invalidTimeBudget && <p role="alert" className="w-full text-sm text-[#A52E42]">Ange 1–10080 hela minuter.</p>}
                </div>}
                <details className="gizmo-task-options" onKeyDown={event => {
                  if (event.key === 'Escape') {
                    event.preventDefault(); event.currentTarget.open = false
                    event.currentTarget.querySelector('summary')?.focus()
                  }
                }}>
                  <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-md border border-[#D5DCDD] px-3 text-sm font-semibold [&::-webkit-details-marker]:hidden"><ListFilter size={17} aria-hidden="true" /> Fler filter{activeFacetKeys.length > 0 && <span className="gizmo-task-filter-count">{activeFacetKeys.length}</span>}</summary>
                  <div className="gizmo-task-options-panel">
                    <div className="gizmo-task-facets">
                      {(Object.keys(TASK_FACET_LABELS) as TaskFacetKey[]).map(key => <label key={key} className="gizmo-task-facet">
                        <span>{TASK_FACET_LABELS[key]}</span>
                        <select aria-label={`Filtrera ${TASK_FACET_LABELS[key].toLocaleLowerCase('sv-SE')}`} value={facets[key]} onChange={event => changeFacet(key, event.target.value)}>
                          <option value="">Alla</option>
                          {facetOptions[key].map(option => <option key={option.value} value={option.value}>
                            {key === 'status' ? taskStatusLabel(option.value as TaskView['status']) : option.label}
                          </option>)}
                        </select>
                      </label>)}
                    </div>
                <div className="flex flex-col gap-3">
                  <label className="flex flex-wrap items-center gap-2 text-sm">Visning
                    <select aria-label="Välj listvisning" value={effectiveListMode} disabled={timeBudgetActive} onChange={event => setListMode(event.target.value as TaskListMode)} className="min-h-11 rounded-md border border-[#D5DCDD] bg-white px-3">
                      <option value="grouped">Grupperad</option><option value="all">Alla uppgifter</option><option value="attention">Kräver uppmärksamhet</option>
                    </select>
                  </label>
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-xs font-medium text-slate-500">
                  <label className="inline-flex items-center gap-2">
                    Rader per sida
                    <select
                      aria-label="Rader per sida"
                      value={pageSize}
                      onChange={(event) => setPageSize(Number(event.target.value))}
                      className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-700"
                    >
                      {TASK_PAGE_SIZE_OPTIONS.map((size) => <option key={size} value={size}>{size}</option>)}
                    </select>
                  </label>
                </div>
                    <div className="gizmo-task-panel-actions">
                      {hasTaskFilters && <button type="button" className="gizmo-task-reset" onClick={event => {
                        clearTaskFilters(); event.currentTarget.closest('details')?.removeAttribute('open')
                      }}><RotateCcw size={15} aria-hidden="true" />Rensa filter</button>}
                      <button type="button" className="gizmo-button gizmo-primary" onClick={event => {
                        const panel = event.currentTarget.closest('details')
                        panel?.removeAttribute('open'); panel?.querySelector('summary')?.focus()
                      }}><CheckCircle2 size={16} aria-hidden="true" />Visa resultat</button>
                    </div>
                  </div>
                </details>
                </div>
                <div className="gizmo-task-filter-result">
                  <p className="text-xs font-medium text-[#596368]" role="status">{visibleTasks.length} {groupedList ? 'huvuduppdrag' : 'uppgifter'} visas · {effectiveListMode === 'grouped' ? 'Grupperad vy' : effectiveListMode === 'attention' ? 'Kräver uppmärksamhet' : 'Alla uppgifter'}{groupedList && narrowGroupResults ? ` · ${matchingTaskIds.size} matchande uppgifter` : ''}</p>
                  {hasTaskFilters && <button type="button" className="gizmo-task-reset" onClick={clearTaskFilters}><RotateCcw size={15} aria-hidden="true" />Rensa filter</button>}
                </div>
                {activeFacetKeys.length > 0 && <div className="gizmo-task-filter-chips" aria-label="Aktiva filter">
                  {activeFacetKeys.map(key => <span className="gizmo-task-filter-chip" key={key}>
                    <span>{TASK_FACET_LABELS[key]}: {key === 'status' ? taskStatusLabel(facets.status as TaskView['status']) : facetOptions[key].find(option => option.value === facets[key])?.label ?? 'Vald'}</span>
                    <button type="button" onClick={() => changeFacet(key, '')} aria-label={`Ta bort filtret ${TASK_FACET_LABELS[key]}`} title={`Ta bort filtret ${TASK_FACET_LABELS[key]}`}><X size={14} aria-hidden="true" /></button>
                  </span>)}
                </div>}

                {taskDrilldown ? (
                  <div className="mt-3 flex flex-wrap items-center gap-2" role="status">
                    <span className="inline-flex min-h-10 items-center gap-2 rounded-full border border-amber-300 bg-amber-50 px-3 text-sm font-semibold text-amber-950">
                      Visar: {taskDrilldown.label}
                      <span className="rounded-full bg-white px-2 py-0.5 text-xs text-amber-800">{visibleTasks.length}</span>
                      <button
                        type="button"
                        onClick={() => setTaskDrilldown(null)}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-full text-amber-800 hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
                        aria-label={`Ta bort filtret ${taskDrilldown.label}`}
                      >
                        <X size={15} aria-hidden="true" />
                      </button>
                    </span>
                  </div>
                ) : null}

                {visibleTasks.length > 0 ? (
                  <>
                    <div className="mt-3 space-y-3 md:hidden">
                      {pagedTasks.map(({ task, parentTitle }) => {
                        const groupStats = groupedList
                          ? taskHierarchy.groupStatsByRoot.get(task.id) ?? null
                          : null
                        const children = groupedList ? sortedGroupChildren(task.id) : []
                        const expanded = taskGroupExpanded(task.id, children.length)
                        return (
                          <Fragment key={task.id}>
                            <TaskCard
                              task={task}
                              parentTitle={parentTitle}
                              groupStats={groupStats}
                              onClick={() => openTask(task.id)}
                            />
                            {children.length > 0 ? (
                              <button
                                type="button"
                                onClick={() => toggleTaskGroup(task.id)}
                                aria-expanded={expanded}
                                className="-mt-1 ml-4 inline-flex min-h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 shadow-sm"
                              >
                                {expanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                                {expanded ? 'Dölj' : 'Visa'} {children.length} {narrowGroupResults ? 'matchande ' : ''}underuppgifter
                              </button>
                            ) : null}
                            {expanded ? (
                              <div className="ml-4 space-y-2 border-l-2 border-slate-200 pl-3">
                                {children.map((child) => (
                                  <TaskCard
                                    key={child.id}
                                    task={child}
                                    parentTitle={child.parentTaskId ? taskHierarchy.byId.get(child.parentTaskId)?.title ?? task.title : task.title}
                                    onClick={() => openTask(child.id)}
                                  />
                                ))}
                              </div>
                            ) : null}
                          </Fragment>
                        )
                      })}
                    </div>

                    <div className="mt-3 hidden overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm md:block">
                      <div className="overflow-x-auto">
                        <table className="min-w-full table-fixed text-left text-sm text-slate-800">
                          <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide">
                            <tr>
                              <th className="w-10 px-3 py-3"><span className="sr-only">Risk</span></th>
                              <th className="w-[26%] px-3 py-3"><SortButton field="title" label="Uppdrag" activeField={sortField} direction={sortDirection} onChange={changeSort} /></th>
                              <th className="w-[12%] px-3 py-3"><SortButton field="status" label="Status" activeField={sortField} direction={sortDirection} onChange={changeSort} /></th>
                              <th className="w-[10%] px-3 py-3" title="Uppskattad tidsåtgång"><SortButton field="estimate" label="Tid" activeField={sortField} direction={sortDirection} onChange={changeSort} /></th>
                              <th className="w-[18%] px-3 py-3"><SortButton field="assignee" label="Mottagare / boll" activeField={sortField} direction={sortDirection} onChange={changeSort} /></th>
                              <th className="w-[12%] px-3 py-3"><SortButton field="due" label="Slutdatum" activeField={sortField} direction={sortDirection} onChange={changeSort} /></th>
                              <th className="w-[22%] px-3 py-3"><SortButton field="updated" label="Senaste meddelande" activeField={sortField} direction={sortDirection} onChange={changeSort} /></th>
                            </tr>
                          </thead>
                          <tbody>
                            {pagedTasks.map(({ task, parentTitle }) => {
                              const groupStats = groupedList
                                ? taskHierarchy.groupStatsByRoot.get(task.id) ?? null
                                : null
                              const children = groupedList ? sortedGroupChildren(task.id) : []
                              const expanded = taskGroupExpanded(task.id, children.length)
                              return (
                                <Fragment key={task.id}>
                                  <TaskTableRow
                                    task={task}
                                    parentTitle={parentTitle}
                                    groupStats={groupStats}
                                    expanded={expanded}
                                    matchingChildCount={narrowGroupResults ? children.length : undefined}
                                    onToggle={children.length > 0 ? () => toggleTaskGroup(task.id) : undefined}
                                    onClick={() => openTask(task.id)}
                                  />
                                  {expanded
                                    ? children.map((child) => (
                                        <TaskTableRow
                                          key={child.id}
                                          task={child}
                                          parentTitle={child.parentTaskId ? taskHierarchy.byId.get(child.parentTaskId)?.title ?? task.title : task.title}
                                          onClick={() => openTask(child.id)}
                                        />
                                      ))
                                    : null}
                                </Fragment>
                              )
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    {totalPages > 1 ? (
                      <nav className="mt-4 flex items-center justify-between rounded-xl border border-slate-200 bg-white px-3 py-2" aria-label="Sidindelning">
                        <p className="text-xs text-slate-500">Sida {currentPage} av {totalPages}</p>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={currentPage <= 1}
                            onClick={() => setPage(Math.max(1, currentPage - 1))}
                            className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                          ><ChevronLeft size={15} /> Föregående</button>
                          <button
                            type="button"
                            disabled={currentPage >= totalPages}
                            onClick={() => setPage(Math.min(totalPages, currentPage + 1))}
                            className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                          >Nästa <ChevronRight size={15} /></button>
                        </div>
                      </nav>
                    ) : null}
                  </>
                ) : (
                  <div className="mt-4 rounded-3xl border border-dashed border-slate-300 bg-white/70 px-6 py-12 text-center">
                    <span className="mx-auto inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-500"><CheckCircle2 size={22} /></span>
                    <h2 className="mt-4 text-lg font-semibold text-slate-900">{timeBudgetActive ? 'Inga tidsuppskattade uppgifter matchar' : hasTaskFilters ? 'Inga uppgifter matchar filtren' : 'Inget här just nu'}</h2>
                    {!timeBudgetActive && <p className="mt-1 text-sm text-slate-500">Byt filter eller skapa en ny fråga.</p>}
                  </div>
                )}
                {unestimatedTasks.length > 0 && <details className="mt-4 border-y border-[#D5DCDD] py-3"><summary className="cursor-pointer text-sm font-semibold">Tid ej angiven ({unestimatedTasks.length})</summary>
                  <ul className="mt-2 divide-y divide-slate-200">{unestimatedTasks.map(({ task, parentTitle }) => <li key={task.id}>
                    <button type="button" className="flex min-h-11 w-full items-center gap-3 py-2 text-left text-sm" onClick={() => openTask(task.id)} aria-label={`Öppna uppdraget ${task.title}`}>
                      <span className="min-w-0 flex-1 break-words">{task.title}{parentTitle && <span className="block text-xs text-[#596368]">{parentTitle}</span>}</span><ChevronRight size={17} className="shrink-0" />
                    </button>
                  </li>)}</ul>
                </details>}
                  </section>
                </>
              )}
            </>
          )}
        </div>

        <button
          type="button"
          onClick={() => void openNewQuestion()}
          disabled={!workspace || busy || openingQuestion}
          className={`gizmo-task-create-mobile fixed bottom-[calc(1rem+env(safe-area-inset-bottom))] right-4 z-20 min-h-14 items-center gap-2 rounded-full bg-slate-950 px-5 text-sm font-semibold text-white shadow-2xl shadow-slate-950/30 disabled:opacity-50 sm:hidden ${workspaceView === 'current' ? 'inline-flex' : 'hidden'}`}
        >
          <Plus size={20} /> Ny fråga
        </button>

        {workspace ? (
          <>
            {selectedTask ? (
              <TaskDetailSheet
                key={selectedTask.id}
                task={selectedTask}
                workspace={workspace}
                busy={busy}
                onClose={() => setSelectedTaskId(null)}
                onAction={async (action, payload) => {
                  await runAction(action, payload, {
                    showResultToast: action !== 'mark_messages_read',
                    showErrorToast: action !== 'mark_messages_read',
                  })
                }}
                onUpload={uploadEvidence}
                onUpdateTranscript={updateTranscript}
                onCreateSubtask={(task) => {
                  setSelectedTaskId(null)
                  openComposer(task)
                }}
                onSelectTask={openTask}
                onReload={async () => { if (!await refresh()) throw new Error('Uppgiften kunde inte hämtas.') }}
              />
            ) : null}
            {composerOpen ? (
              <TaskComposerSheet
                key={`${composerParentId ?? 'root'}:manual`}
                open
                parentTask={composerParent}
                suggestion={null}
                people={workspace.people}
                currentUserId={workspace.currentUser.id}
                timeZone={workspaceTimeZone}
                timeEstimatesAvailable={workspace.timeEstimatesAvailable}
                busy={busy}
                onClose={() => {
                  setComposerOpen(false)
                }}
                onCreate={async (payload) => {
                  const { attachments, aiSubtasks, ...taskPayload } = payload
                  const isExternalRecipient = !payload.assigneeRef.startsWith('profile:')
                  const createsTaskTree = !payload.parentTaskId && aiSubtasks.length > 0
                  const deferAssignment = payload.dueAt !== null && (attachments.length > 0 || createsTaskTree)
                  const created = await runAction(
                    payload.parentTaskId ? 'create_subtask' : 'create_task',
                    {
                      ...taskPayload,
                      sendAssignment: !deferAssignment,
                    },
                    { showResultToast: !deferAssignment }
                  )
                  const createdTaskId = created.createdTaskId
                  if (!createdTaskId) {
                    const message = 'Uppgiften skapades men kunde inte öppnas för bilagor.'
                    showError(message)
                    throw new Error(message)
                  }
                  setComposerOpen(false)
                  setComposerParentId(null)

                  let latestResult = created
                  const createdTaskIds = [createdTaskId]
                  let treeFailure: string | null = null
                  if (createsTaskTree) {
                    const rootTask = latestResult.workspace.tasks.find((task) => task.id === createdTaskId)
                    if (!rootTask) {
                      treeFailure = 'Huvuduppdraget kunde inte läsas tillbaka efter skapandet.'
                    } else {
                      const inheritedAssigneeRef = `${rootTask.assignee.kind}:${rootTask.assignee.id}`
                      for (let index = 0; index < aiSubtasks.length; index += 1) {
                        const subtask = aiSubtasks[index]
                        const currentParent = latestResult.workspace.tasks.find(
                          (task) => task.id === createdTaskId
                        )
                        if (!currentParent) {
                          treeFailure = 'Huvuduppdragets aktuella version kunde inte läsas.'
                          break
                        }
                        try {
                          const childResult = await runAction(
                            'create_subtask',
                            {
                              ...taskPayload,
                              parentTaskId: createdTaskId,
                              recurrenceInterval: '',
                              parentVersion: currentParent.version,
                              sourceAiSuggestionId: null,
                              title: subtask.title,
                              description: subtask.description,
                              assigneeRef: inheritedAssigneeRef,
                              newContact: null,
                              evidenceRequirements: [],
                              sendAssignment: false,
                            },
                            { showResultToast: false, showErrorToast: false }
                          )
                          if (!childResult.createdTaskId) {
                            throw new Error('Underuppgiften saknar id efter skapandet.')
                          }
                          createdTaskIds.push(childResult.createdTaskId)
                          latestResult = childResult
                        } catch (error) {
                          const remaining = aiSubtasks.length - index
                          const detail = error instanceof Error ? error.message : 'Okänt fel.'
                          treeFailure = `${remaining} ${remaining === 1 ? 'underuppgift kunde' : 'underuppgifter kunde'} inte skapas. ${detail}`
                          break
                        }
                      }
                    }
                  }

                  const uploadResult = await uploadInitialAttachments(createdTaskId, attachments)
                  if (treeFailure) {
                    const attachmentFailure = uploadResult.failed.length > 0
                      ? ` Dessutom kunde ${uploadResult.failed.length} ${
                          uploadResult.failed.length === 1 ? 'bilaga' : 'bilagor'
                        } inte sparas: ${uploadResult.failed.join(', ')}.`
                      : ''
                    showWarning(
                      `Huvuduppdraget skapades och ${createdTaskIds.length - 1} ${
                        createdTaskIds.length - 1 === 1 ? 'underuppgift sparades' : 'underuppgifter sparades'
                      }, men hela trädet kunde inte slutföras. ${treeFailure}${attachmentFailure} Ingen mottagare har meddelats.`
                    )
                    setSelectedTaskId(createdTaskId)
                    return
                  }
                  if (uploadResult.failed.length > 0) {
                    let recipientNotice = ''
                    if (deferAssignment && !isExternalRecipient && !createsTaskTree) {
                      try {
                        const dispatched = await runAction(
                          'dispatch_assignment',
                          { taskId: createdTaskId },
                          { showResultToast: false, showErrorToast: false }
                        )
                        recipientNotice = ` ${dispatched.notice ?? 'Gizmo meddelar mottagaren.'}`
                      } catch {
                        recipientNotice = ' Mottagaren kunde inte meddelas automatiskt.'
                      }
                    }
                    showWarning(
                      `Uppgiften skapades och finns kvar i översikten.${recipientNotice} ${
                        uploadResult.failed.length
                      } ${
                        uploadResult.failed.length === 1 ? 'fil kunde' : 'filer kunde'
                      } inte laddas upp: ${uploadResult.failed.join(', ')}. Lägg till dem från uppdraget.${
                        deferAssignment && (isExternalRecipient || createsTaskTree)
                          ? ' Ingen mottagare har därför meddelats ännu.'
                          : ''
                      }`
                    )
                    setSelectedTaskId(createdTaskId)
                    return
                  }

                  if (!deferAssignment) return

                  let dispatchResult = created
                  const dispatchWarnings: string[] = []
                  if (deferAssignment) {
                    for (const taskId of createdTaskIds) {
                      const taskToDispatch = latestResult.workspace.tasks.find((task) => task.id === taskId)
                      if (!taskToDispatch) {
                        showWarning(
                          'Uppdraget och underlagen sparades, men ett uppdrag kunde inte förberedas för utskick. Ingen ytterligare mottagare har meddelats.'
                        )
                        setSelectedTaskId(createdTaskId)
                        return
                      }
                      try {
                        dispatchResult = taskToDispatch.assignee.kind === 'contact'
                          ? await runAction(
                              'issue_access_link',
                              {
                                taskId,
                                sendEmail: true,
                              },
                              { showResultToast: false, showErrorToast: false }
                            )
                          : await runAction(
                              'dispatch_assignment',
                              { taskId },
                              { showResultToast: false, showErrorToast: false }
                            )
                        latestResult = dispatchResult
                        if (dispatchResult.warning) dispatchWarnings.push(dispatchResult.warning)
                      } catch {
                        showWarning(
                          'Uppdraget och underlagen sparades, men alla mottagare kunde inte meddelas. Öppna uppdraget och försök skicka igen.'
                        )
                        setSelectedTaskId(createdTaskId)
                        return
                      }
                    }
                  }

                  const taskTreeMessage = createsTaskTree
                    ? `Huvuduppdraget och ${aiSubtasks.length} ${
                        aiSubtasks.length === 1 ? 'underuppgift skapades' : 'underuppgifter skapades'
                      }.`
                    : dispatchResult.notice ?? 'Uppgiften skapades.'
                  const attachmentMessage = uploadResult.uploaded > 0
                    ? ` ${uploadResult.uploaded} ${uploadResult.uploaded === 1 ? 'bilaga sparades' : 'bilagor sparades'}.`
                    : ''
                  const message = `${taskTreeMessage}${attachmentMessage}`
                  if (dispatchWarnings.length > 0) {
                    showWarning(`${message} ${[...new Set(dispatchWarnings)].join(' ')}`)
                  } else {
                    showSuccess(message)
                  }
                }}
              />
            ) : null}
          </>
        ) : null}
      </WorkspaceRoot>
  )

  return <Protected><UppdragScope>
    {lobby ? <GizmoLobbyShell view={workspaceView} onView={navigateLobbyView} onTodo={openLobbyTodo}
      user={workspace?.currentUser.name} unread={workspace?.summary.unreadMessages ?? 0}
      fixture={lobby === 'fixture'}>{content}</GizmoLobbyShell> : content}
  </UppdragScope></Protected>
}
