'use client'

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { questionInboxWorkspace, questionInboxUrl, questionReplyLabel, standaloneQuestionDraftUrl } from '@/lib/action-cases/questionActivity'
import { questionStatuses } from '@/lib/action-cases/projectQuestions'
import { applyConfirmedCompletions, applyInboxRead, completionChoice, quickRecipient } from '@/lib/tasks/quickActions'
import TaskQuickConversation from './TaskQuickConversation'
import { useQuickCompletion } from './useQuickCompletion'
import './task-quick.css'
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronLeft,
  CheckCircle2,
  ChevronRight,
  ChevronsUpDown,
  Circle,
  CircleEllipsis,
  ListFilter,
  MessageSquarePlus,
  Plus,
  Repeat2,
  RefreshCw,
  RotateCcw,
  Search,
  Reply,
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
import { taskStatusLabel } from './TaskStatusBadge'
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
  initialTaskId?: string
  preview?: boolean
  accountControls?: ReactNode
}

type TaskDrilldown = {
  label: string
  taskIds: string[]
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
  return [task.title, task.description, task.contextLabel, task.assignee.name, task.issuerName, task.latestMessage?.message, task.projectQuestion?.body.source]
    .filter(Boolean)
    .some((value) => String(value).toLocaleLowerCase('sv-SE').includes(term))
}

function latestMessageLabel(task: TaskView) {
  const reply = task.projectQuestion?.activity.latestReply
  if (reply && (!task.latestMessage || reply.createdAt > task.latestMessage.createdAt)) {
    return questionReplyLabel(task.projectQuestion!.activity) + ' · ' + formatTaskDateTime(reply.createdAt, 'Europe/Stockholm', 'compact')
  }
  return task.latestMessage ? task.latestMessage.actorName + ': ' + task.latestMessage.message : '–'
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

function TaskQuickRow({ task, raw, child, contextOnly, childCount, expanded, toggle, selected, selecting, opened, busy, onSelect, onOpen, onQuick }: {
  task: TaskView; raw: TaskWorkspace; child: boolean; contextOnly: boolean; childCount: number
  expanded: boolean; toggle: () => void; selected: boolean; selecting: boolean; opened: boolean
  busy: boolean; onSelect: () => void; onOpen: () => void; onQuick: () => void
}) {
  const { reason } = completionChoice(task, raw)
  const closed = ['approved','cancelled'].includes(task.status)
  const title = contextOnly ? 'Huvuduppgift utanför urvalet' : reason || 'Klarmarkera ' + task.title
  const canReply = quickRecipient(task, raw) || task.projectQuestion?.activity.shared
  const quickLabel = closed ? 'Visa kommunikation' : canReply ? 'Snabbsvar' : 'Intern kommentar'
  const due = task.dueAt ? formatTaskDateTime(task.dueAt, task.dueTimeZone, 'compact') : ''
  const status = task.projectQuestion ? questionStatuses[task.projectQuestion.body.status] : taskStatusLabel(task.status)
  const preview = latestMessageLabel(task)
  return <div className="gq-row" data-open={opened || selected} data-child={child} data-unread={task.unreadMessageCount > 0}>
    <div className="gq-check" title={title}>
      {selecting ? <input type="checkbox" checked={selected} disabled={busy || !!reason || contextOnly}
        onChange={onSelect} aria-label={'Välj ' + task.title}/> :
        <button type="button" className="gq-icon" disabled={busy || closed || contextOnly} title={title} aria-label={title}
          onClick={reason ? onOpen : onSelect}>
          {closed ? <CheckCircle2 size={19}/> : reason ? <CircleEllipsis size={19}/> : <Circle size={19}/>}
        </button>}
    </div>
    <div className="gq-title">
      {childCount > 0 && <button className="gq-icon" onClick={toggle} aria-expanded={expanded}
        title={'Underuppgifter (' + childCount + ')'} aria-label={'Underuppgifter (' + childCount + ')'}>
        {expanded ? <ChevronDown size={16}/> : <ChevronRight size={16}/>}<span className="sr-only">{expanded ? 'Dölj' : 'Visa ' + childCount + ' matchande'}</span></button>}
      <button className="gq-cut" title={task.title + ' · ' + status} onClick={onQuick} aria-expanded={opened}>{task.title}</button>
      {task.estimatedMinutes != null && <span className="gq-sub">{taskEstimateLabel(task.estimatedMinutes)}</span>}
      {task.recurrenceInterval && <Repeat2 size={14} aria-label="Återkommande"/>}
    </div>
    <button className="gq-cut gq-project" title={task.contextLabel || ''} onClick={onOpen}>{task.contextLabel || '–'}</button>
    <span className="gq-cut gq-person" title={task.assignee.name + ' · Bollen hos ' + ballText(task)}>{task.assignee.name}</span>
    <span className="gq-cut gq-date" data-late={task.risk === 'red' && !closed} title={due && due + ' · ' + taskTimeZoneLabel(task.dueTimeZone)}>{task.dueAt ? new Intl.DateTimeFormat('sv-SE', { timeZone: normalizeTaskTimeZone(task.dueTimeZone), day:'numeric', month:'short', year:'2-digit' }).format(new Date(task.dueAt)) : '–'}</span>
    <button className="gq-message" title={preview} onClick={onQuick} aria-expanded={opened}>
      {task.unreadMessageCount > 0 && <span className="gq-badge" aria-label={task.unreadMessageCount + ' olästa meddelanden'}>{task.unreadMessageCount}</span>}
      <span className="gq-cut">{preview}</span>
    </button>
    <div className="gq-actions">
      <button className="gq-icon" title={quickLabel} aria-label={quickLabel + ': ' + task.title} onClick={onQuick} aria-expanded={opened}>
        {canReply || closed ? <Reply size={17}/> : <MessageSquarePlus size={17}/>}
      </button>
      <button className="gq-icon" title="Öppna hela ärendet" aria-label={'Öppna uppdraget ' + task.title} onClick={onOpen}><ChevronRight size={17}/></button>
    </div>
  </div>
}

export default function TaskDashboardClient({
  initialWorkspace, initialError, initialActionCases, initialActionCasesError,
  initialView = 'overview', initialTaskId, preview = false, accountControls,
}: Props) {
  const router = useRouter()
  const { success: showSuccess, error: showError, warning: showWarning } = useToast()
  const deepLinkHandled = useRef<string | null>(null)
  const taskListRef = useRef<HTMLElement>(null)
  const [rawWorkspace, setWorkspace] = useState(initialWorkspace)
  const workspace = useMemo(() => rawWorkspace ? questionInboxWorkspace(rawWorkspace) : null, [rawWorkspace])
  const [workspaceError, setWorkspaceError] = useState(initialError)
  const [busy, setBusy] = useState(false)
  const [workspaceView, setWorkspaceView] = useState<WorkspaceView>(initialView)
  const [projects, setProjects] = useState(initialActionCases)
  const [linkedTaskId, setLinkedTaskId] = useState<string | null>(initialTaskId ?? null)
  const [analyticsPeriod, setAnalyticsPeriod] = useState<TaskAnalyticsPeriod>(
    initialWorkspace?.analytics.defaultPeriod ?? '90d'
  )
  const [taskDrilldown, setTaskDrilldown] = useState<TaskDrilldown | null>(null)
  const [filter, setFilter] = useState<FilterKey>('active')
  const [search, setSearch] = useState('')
  const [facets, setFacets] = useState<TaskListFacets>({ ...EMPTY_TASK_FACETS })
  const [listMode, setListMode] = useState<TaskListMode>('grouped')
  const [quickId, setQuickId] = useState<string | null>(null)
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
    setLinkedTaskId(null)
    if (view !== 'current') setSelectedTaskId(null)
    const url = gizmoLobbyUrl(view, window.location.search)
    if (window.location.pathname + window.location.search !== url) window.history.pushState(null, '', url)
  }, [])

  useEffect(() => {
    setWorkspaceView(initialView)
    setLinkedTaskId(initialTaskId ?? null)
  }, [initialView, initialTaskId])

  useEffect(() => {
    const readView = () => {
      const query = new URLSearchParams(window.location.search)
      const taskId = query.get('task')
      setWorkspaceView(parseGizmoLobbyView(query.get('view'), taskId))
      setLinkedTaskId(taskId)
      setSelectedTaskId(null)
    }
    window.addEventListener('popstate', readView)
    return () => window.removeEventListener('popstate', readView)
  }, [])

  const selectedTask = workspace?.tasks.find((task) => task.id === selectedTaskId) ?? null
  const openTask = useCallback((id: string) => {
    const question = workspace?.tasks.find(t => t.id === id || t.projectQuestion?.taskIds.includes(id))?.projectQuestion
    if (question) { router.push(questionInboxUrl(question.caseId, question.id, question.standalone)); return }
    setSelectedTaskId(id)
  }, [router, workspace])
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
    if (!linkedTaskId) { deepLinkHandled.current = null; return }
    if (!workspace || deepLinkHandled.current === linkedTaskId) return
    if (workspace.tasks.some((task) => task.id === linkedTaskId || task.projectQuestion?.taskIds.includes(linkedTaskId))) {
      deepLinkHandled.current = linkedTaskId
      setWorkspaceView('current')
      openTask(linkedTaskId)
    }
  }, [workspace, linkedTaskId, openTask])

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
        setFacets(readTaskFacets(parsed.facets))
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
    setQuickId(null)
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
    return { byId, roots, rootIdByTask, descendantsByRoot }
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
    .filter(task => matchesTaskSelection(task) || (filter === 'unread' && quickId === task.id))
    .map(task => task.id)), [matchesTaskSelection, workspace, filter, quickId])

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
    setFacets({ ...EMPTY_TASK_FACETS }); setSearch(''); selectTaskFilter('active')
    setTimeBudgetMode('all'); setCustomTimeBudget('')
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
      router.push(standaloneQuestionDraftUrl(data.caseId, crypto.randomUUID()))
    } catch (error) {
      setOpeningQuestionError(error instanceof Error ? error.message : 'Frågan kunde inte öppnas.')
    } finally { setOpeningQuestion(false) }
  }

  const [syncNeeded, setSyncNeeded] = useState(false)
  const [savedNotice, setSavedNotice] = useState('')
  const quick = useQuickCompletion(rawWorkspace, saved => {
    if (saved.length) setWorkspace(previous => previous && applyConfirmedCompletions(previous, saved.map(p => p.item)))
    setSyncNeeded(true)
  }, showError)
  const [quickBusy, setQuickBusy] = useState(false)
  const [drafts] = useState(() => new Map<string, { text: string; requestId: string }>())
  const pendingIds = new Set([...quick.pending, ...quick.saving].map(p => p.item.id))
  const completing = pendingIds.size > 0
  const quickLocked = busy || quickBusy || !!quick.confirmation.length
  const pageRows = pagedTasks.flatMap(({task}) => {
    const children = groupedList ? sortedGroupChildren(task.id).filter(child => matchingTaskIds.has(child.id)) : []
    const expanded = taskGroupExpanded(task.id, children.length)
    return [{ task, child: false, childCount: children.length, expanded },
      ...(expanded ? children.map(task => ({ task, child: true, childCount: 0, expanded: false })) : [])]
  }).filter(({task}) => !pendingIds.has(task.id))
  const selectable = rawWorkspace ? pageRows.map(r => r.task).filter(t =>
    matchingTaskIds.has(t.id) && !completionChoice(t, rawWorkspace).reason) : []
  const selected = selectable.filter(t => quick.selection?.has(t.id))
  const allSelected = selected.length === selectable.length && selectable.length > 0

  useEffect(() => {
    if (!savedNotice) return
    const timer = window.setTimeout(() => setSavedNotice(''), 2300)
    return () => window.clearTimeout(timer)
  }, [savedNotice])

  useEffect(() => {
    function protect(e: BeforeUnloadEvent) {
      if (drafts.size || completing || quickBusy) { e.preventDefault(); e.returnValue = '' }
    }
    window.addEventListener('beforeunload', protect)
    return () => window.removeEventListener('beforeunload', protect)
  }, [drafts, completing, quickBusy])

  // Refresh counters when returning to Gizmo. Never replace an open editor or a pending mutation.
  useEffect(() => {
    if (busy || quickBusy || quickId || selectedTaskId || composerOpen || quick.selection || quick.confirmation.length ||
        completing || !workspace || preview || !['current','overview','action_cases','supplier_invoices','statistics'].includes(workspaceView)) return
    const controller = new AbortController()
    let last = syncNeeded ? 0 : Date.now(), running = false
    async function check() {
      if (document.visibilityState !== 'visible' || running || Date.now() - last < 15000) return
      running = true; last = Date.now()
      try {
        const response = await fetch('/api/tasks', { cache: 'no-store', signal: controller.signal })
        if (!response.ok) return
        const data = await response.json()
        if (!controller.signal.aborted && data.workspace?.currentUser.id === workspace?.currentUser.id) {
          setWorkspace(data.workspace)
          setSyncNeeded(false)
        }
      } catch { /* Leave the last successful list visible. */ }
      finally { running = false }
    }
    // Reconcile consecutive saves once the list is idle, never while another editor is in use.
    const idle = syncNeeded ? window.setTimeout(check, 700) : undefined
    const timer = window.setInterval(check, 90000)
    window.addEventListener('focus', check)
    return () => { controller.abort(); window.clearInterval(timer); window.clearTimeout(idle); window.removeEventListener('focus', check) }
  }, [workspaceView, workspace, quickBusy, quickId, selectedTaskId, composerOpen, busy, quick.selection, quick.confirmation, completing, preview, syncNeeded])

  function showFullTask(id: string) {
    if (quickBusy || quick.confirmation.length) return
    const question = workspace?.tasks.find(t => t.id === id)?.projectQuestion
    if (completing && question) {
      // Keep the list and its undo timer alive when opening another question.
      window.open(questionInboxUrl(question.caseId, question.id, question.standalone), '_blank', 'noopener')
      return
    }
    if (drafts.size && !window.confirm('Du har osparad text i snabbsvar. Öppna hela ärendet ändå?')) return
    setQuickId(null); openTask(id)
  }

  const invoiceView = workspaceView === 'supplier_invoices'

  const content = workspace && workspaceView === 'overview' ? (
    <GizmoLobbyOverview workspace={workspace} projects={projects} projectsError={initialActionCasesError} createError={openingQuestionError}
      openingQuestion={busy || openingQuestion} onCreate={() => void openNewQuestion()}
      onView={navigateLobbyView} onTodo={openLobbyTodo} />
  ) : (
      <div className={`gizmo-workspace gizmo-index${invoiceView ? ' gizmo-invoice-index' : workspaceView === 'current' ? ' gq-index' : ''}`}>
        <div className="gizmo-index-inner">
          <div className={invoiceView ? 'gizmo-invoice-navigation' : undefined}>
            <header className="gizmo-index-header flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
              <div className={invoiceView ? 'gizmo-invoice-title' : undefined}>
                <h1>{invoiceView ? 'Leverantörsfakturor' : workspaceView === 'action_cases' ? 'Projekt' : workspaceView === 'statistics' ? 'Statistik' : workspaceView === 'overview' ? 'Startsida' : 'Att göra'}</h1>
              </div>
              {workspaceView === 'current' && <button
                type="button"
                onClick={() => void openNewQuestion()}
                disabled={!workspace || quickLocked || completing || openingQuestion}
                className="gizmo-lobby-primary gizmo-lobby-task-create"
              >
                <Plus size={18} /> Ny fråga
              </button>}
            </header>
            {workspaceView === 'current' && openingQuestionError && <p className="gizmo-question-error" role="alert">{openingQuestionError}</p>}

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
                <ActionCaseWorkspace initialWorkspace={projects} initialError={initialActionCasesError} people={workspace.people}
                  canManageProjectNumber={workspace.currentUser.isOrgAdmin} onWorkspaceChange={setProjects} />
              ) : workspaceView === 'supplier_invoices' ? (
                <SupplierInvoiceWorkspace cases={projects?.cases ?? []} canImportFortnox={workspace.currentUser.isOrgAdmin} />
              ) : (
                <>
                  <section ref={taskListRef} className="gq-list scroll-mt-24">
                  <div className="gq-tabs" aria-label="Filtrera uppgifter">
                    {(['active','unread','closed','all'] as const).map(key =>
                      <button key={key} aria-pressed={filter === key} onClick={() => selectTaskFilter(key)}>
                        {{active:'Aktiva', unread:'Olästa', closed:'Avslutade', all:'Alla'}[key]}
                        <span className={key === 'unread' && filterCounts[key] ? 'gq-badge' : ''}>{filterCounts[key]}</span>
                      </button>)}
                  </div>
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
                  <select className="gq-filter" aria-label="Filtrera projekt / sammanhang" value={facets.context} onChange={event => changeFacet('context', event.target.value)}>
                    <option value="">Alla projekt</option>
                    {facetOptions.context.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                  </select>
                  <label className="sr-only" htmlFor="task-list-sort">Sortering</label>
                  <select id="task-list-sort" value={`${sortField}:${sortDirection}`} onChange={event => {
                    const [field, direction] = event.target.value.split(':')
                    setSortField(field as SortField); setSortDirection(direction as SortDirection)
                  }} className="gq-sort min-h-11 rounded-md border border-[#D5DCDD] bg-white px-3 text-sm">
                    {TASK_SORT_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                  <button className="gq-secondary" aria-pressed={!!quick.selection} disabled={quickLocked || preview}
                    onClick={() => { setQuickId(null); quick.setSelection(quick.selection ? null : new Set()) }}>
                    <CheckCircle2 size={16}/>Välj flera
                  </button>
                <details className="gizmo-task-options" onKeyDown={event => {
                  if (event.key === 'Escape') {
                    event.preventDefault(); event.currentTarget.open = false
                    event.currentTarget.querySelector('summary')?.focus()
                  }
                }}>
                  <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-md border border-[#D5DCDD] px-3 text-sm font-semibold [&::-webkit-details-marker]:hidden"><ListFilter size={17} aria-hidden="true" /> Fler filter{activeFacetKeys.length > 0 && <span className="gizmo-task-filter-count">{activeFacetKeys.length}</span>}</summary>
                  <div className="gizmo-task-options-panel">
                    <div className="gq-flex mb-3">
                  <label className="sr-only" htmlFor="task-list-selection">Uppgiftsurval</label>
                  <select id="task-list-selection" value={filter} onChange={event => selectTaskFilter(event.target.value as FilterKey)} className="min-h-11 rounded-md border border-[#D5DCDD] bg-white px-3 text-sm">
                    {([['active', 'Aktiva'], ['closed', 'Avslutade'], ['all', 'Alla'], ['my_ball', 'Din åtgärd'], ['review', 'Att kontrollera'], ['unread', 'Olästa'], ['overdue', 'Försenade']] as Array<[FilterKey, string]>).map(([key, label]) => <option key={key} value={key}>{label} ({filterCounts[key]})</option>)}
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
                    </div>
                    <div className="gizmo-task-facets">
                      {(Object.keys(TASK_FACET_LABELS) as TaskFacetKey[]).filter(key => key !== 'context').map(key => <label key={key} className="gizmo-task-facet">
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
                {quick.selection && !quick.confirmation.length && <div className="gq-flex gq-bulk">
                  <label><input type="checkbox" checked={allSelected} disabled={!selectable.length || quickLocked}
                    onChange={() => quick.setSelection(new Set(allSelected ? [] : selectable.map(t => t.id)))}/>Välj alla på sidan ({selectable.length})</label>
                  <button className="gq-primary" disabled={quickLocked || !selected.length || selected.length > 100} onClick={() => quick.complete(selected)}>
                    <CheckCircle2 size={16}/>Klarmarkera ({selected.length})</button>
                  <button className="gq-link" onClick={() => quick.setSelection(null)}>Avbryt</button>
                </div>}
                <div className="gq-feedback">
                  {quick.confirmation.length > 0 && <div className="gq-flex gq-bulk" role="alert">
                    <span>{quick.confirmation.length} {quick.confirmation.length === 1 ? 'uppgift' : 'uppgifter'} avslutas. Avisering kan skickas till {Array.from(new Set(quick.confirmation.map(p => p.notify).filter(Boolean))).join(', ')}.</span>
                    <button className="gq-primary" disabled={busy} onClick={quick.confirm}>Bekräfta Klar</button>
                    <button className="gq-link" onClick={quick.cancel}>Avbryt</button>
                  </div>}
                  {(completing || savedNotice) && <div className="gq-progress" role="status">
                    {quick.pending.length ? <><CheckCircle2 size={15}/>{quick.pending.length} {quick.pending.length === 1 ? 'klar' : 'klara'}
                      <button className="gq-link" onClick={quick.undo}><RotateCcw size={15}/>Ångra</button></>
                      : quick.saving.length ? <><RefreshCw size={13} className="motion-safe:animate-spin"/>Sparar…</>
                      : <><CheckCircle2 size={15}/>{savedNotice}</>}
                  </div>}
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
                    <div className="gq-table">
                      <div className="gq-head">
                        <span>Klar</span>
                        <SortButton field="title" label="Uppgift" activeField={sortField} direction={sortDirection} onChange={changeSort}/>
                        <SortButton field="context" label="Projekt" activeField={sortField} direction={sortDirection} onChange={changeSort}/>
                        <SortButton field="assignee" label="Ansvarig" activeField={sortField} direction={sortDirection} onChange={changeSort}/>
                        <SortButton field="due" label="Slutdag" activeField={sortField} direction={sortDirection} onChange={changeSort}/>
                        <span>Senaste meddelande</span>
                      </div>
                      {rawWorkspace && pageRows.map(({ task, child, childCount, expanded }) => <Fragment key={task.id}>
                        <TaskQuickRow task={task} raw={rawWorkspace} child={child} childCount={childCount} expanded={expanded}
                          toggle={() => toggleTaskGroup(task.id)} selected={!!quick.selection?.has(task.id)}
                          contextOnly={!matchingTaskIds.has(task.id)} selecting={!!quick.selection} opened={quickId === task.id}
                          busy={quickLocked || !!preview} onOpen={() => showFullTask(task.id)}
                          onQuick={() => { if (!quickLocked && !preview) setQuickId(quickId === task.id ? null : task.id) }}
                          onSelect={() => {
                            if (!quick.selection) { setQuickId(null); quick.complete([task]); return }
                            const ids = new Set(quick.selection)
                            if (ids.has(task.id)) ids.delete(task.id)
                            else ids.add(task.id)
                            quick.setSelection(ids)
                          }}/>
                        {quickId === task.id && <TaskQuickConversation task={task} raw={rawWorkspace} drafts={drafts}
                          onBusy={setQuickBusy} onClose={() => setQuickId(null)} onOpen={() => showFullTask(task.id)}
                          onRead={(ids, cursors) => setWorkspace(previous => previous && applyInboxRead(previous, task.id, ids, cursors))}
                          onSaved={notice => { setSavedNotice(notice); setQuickId(null); setSyncNeeded(true) }}/>}
                      </Fragment>)}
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
      </div>
  )

  return <Protected><UppdragScope>
    <GizmoLobbyShell view={workspaceView} onView={navigateLobbyView} onTodo={openLobbyTodo}
      user={workspace?.currentUser.name} unread={workspace?.summary.unreadMessages ?? 0}
      preview={preview} accountControls={accountControls}>{content}</GizmoLobbyShell>
  </UppdragScope></Protected>
}
