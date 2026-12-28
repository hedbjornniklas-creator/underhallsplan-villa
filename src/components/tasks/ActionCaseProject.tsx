'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { createQuestionListLoader, type InitialQuestionList } from '@/lib/action-cases/projectQuestionList'
import { useRouter } from 'next/navigation'
import dynamic from 'next/dynamic'
import PendingLink from '@/components/ui/PendingLink'
import { ArrowLeft, ArrowRight, CalendarClock, Eye, FileText, FilePenLine, FolderOpen, LayoutDashboard, ListChecks, Loader2, MapPin, Menu, MessageSquare, NotebookPen, Pencil, Save, Settings2, WalletCards, Wrench, X } from 'lucide-react'
import { useToast } from '@/components/ui/AppToastProvider'
import type { ActionCaseWorkspace, ActionCaseAttachmentView, ActionCaseStatus } from '@/lib/action-cases/contracts'
import type { TaskPerson } from '@/lib/tasks/contracts'
import type { CustomerOfferWorkspace } from '@/lib/action-cases/customerOffers'
import { parseProjectView, projectFilePilotView, projectStatus as statusLabels, projectUrl, type ProjectView } from '@/lib/action-cases/projectNavigation'
import type { CustomerEditorView } from './CustomerOfferEditor'
import ProjectScheduleEditor from './ProjectScheduleEditor'
import type { ProjectSchedule, ProjectScheduleRow } from '@/lib/action-cases/projectSchedule'
import { emptyContractParties, type ContractContractor } from '@/lib/action-cases/customerContractParties'
import ProjectBillingEditor from './ProjectBillingEditor'
import { activeSigningVersion } from '@/lib/action-cases/contractSigning'
import ProjectQuestions, { type QuestionOpenRequest } from './ProjectQuestions'
import ProjectOverview from './ProjectOverview'
import ProjectCompletion from './ProjectCompletion'
import type { OverviewPaymentTab } from '@/lib/action-cases/projectOverview'
import ProjectCostOverview from './ProjectCostOverview'
import ProjectManagerField from './ProjectManagerField'
import ProjectCustomerSharing from './ProjectCustomerSharing'
import ProjectDiary from './ProjectDiary'
import { sharedWorkScopeKey } from '@/lib/action-cases/contractWork'
import CustomerContractSenderProfile from './CustomerContractSenderProfile'
import { ProjectSaveProtectionProvider, useProjectSaveNavigation, useProjectSaveProtection } from './ProjectSaveProtection'
import ProjectSwitcher from './ProjectSwitcher'
import ProjectCustomerPresentation from './ProjectCustomerPresentation'
import { CustomerPriceDisplay } from './CustomerPriceDisplay'
import type { ProjectSwitchOption } from '@/lib/action-cases/projectSwitcher'

const sections = [
  { key: 'overview', label: 'Översikt', icon: LayoutDashboard },
  { key: 'work', label: 'Kalkyl', icon: Wrench },
  { key: 'offer', label: 'Offert', icon: FileText },
  { key: 'contract', label: 'Avtal', icon: FilePenLine },
  { key: 'choices', label: 'Val och tillval', icon: ListChecks },
  { key: 'payments', label: 'Ekonomi', icon: WalletCards },
  { key: 'schedule', label: 'Tidsplan', icon: CalendarClock },
  { key: 'questions', label: 'Frågor och beslut', icon: MessageSquare },
  { key: 'diary', label: 'Dagbok', icon: NotebookPen },
  { key: 'files', label: 'Bilder och filer', icon: FolderOpen },
  { key: 'properties', label: 'Projektegenskaper', icon: Settings2 },
] as const
const filePilotTab = { key: projectFilePilotView, label: 'Projektfiler (pilot)', icon: FolderOpen } as const
const simpleProjectViews = new Set<ProjectView>(['overview', 'payments', 'files', 'properties', projectFilePilotView])
const loading = () => <p role="status" className="gizmo-secondary py-3">Laddar…</p>
const ProjectFileLibrary = dynamic(() => import('./ProjectFileLibrary'), { loading })
const ActionCaseWorkspaceTools = dynamic(() => import('./ActionCaseWorkspace'), { loading })
const CustomerOfferEditor = dynamic(() => import('./CustomerOfferEditor'), { loading })

// Keep editors mounted after the first visit so drafts, uploads and save guards survive tab switches.
function useVisited(active: boolean) {
  const [visited, setVisited] = useState(active)
  if (active && !visited) setVisited(true)
  return active || visited
}

function warmEditor(view: ProjectView) {
  if (view === 'work' || view === 'files') void import('./ActionCaseWorkspace').catch(() => {})
  else if (offerViews[view]) void import('./CustomerOfferEditor').catch(() => {})
  else if (view === projectFilePilotView) void import('./ProjectFileLibrary').catch(() => {})
}
const offerViews: Partial<Record<ProjectView, CustomerEditorView>> = { offer: 'edit', contract: 'contract', choices: 'planning', payments: 'payments', review: 'document', offerReview: 'offerDocument' }
const projectViews: Record<CustomerEditorView, ProjectView> = { edit: 'offer', contract: 'contract', planning: 'choices', payments: 'payments', customer: 'customer', document: 'review', offerDocument: 'offerReview' }
const nameIconButton = 'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md border border-[#D5DCDD] bg-white disabled:opacity-50'
const projectMenuPreference = 'gizmo-project-menu-collapsed'

function availableProjectView(value: string | null, fileLibraryPilot: boolean, isBuildingProject: boolean) {
  const view = parseProjectView(value, fileLibraryPilot)
  return isBuildingProject || simpleProjectViews.has(view) ? view : 'overview'
}

function ProjectBuildingSetup({ caseId, customerName, propertyAddress }: { caseId: string; customerName: string; propertyAddress: string }) {
  const router = useRouter()
  const [values, setValues] = useState({ customerName, propertyAddress, firstItemTitle: '' })
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')
  const running = useRef(false)
  const fields = [
    { key: 'customerName', label: 'Beställare' },
    { key: 'propertyAddress', label: 'Fastighetsadress' },
    { key: 'firstItemTitle', label: 'Första arbetsdelen' },
  ] as const
  const dirty = values.customerName !== customerName || values.propertyAddress !== propertyAddress || Boolean(values.firstItemTitle)
  useProjectSaveProtection({ label: 'Byggprojekt', pending: !saved && (busy || dirty), detail: 'Bygguppgifterna är inte sparade.', view: 'properties' })

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (running.current || saved || fields.some(({ key }) => !values[key].trim())) return
    running.current = true
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/action-cases', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'enable_building_project', payload: { caseId, ...values } }),
        signal: AbortSignal.timeout(30_000),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Byggfunktionerna kunde inte aktiveras.')
      if (result.caseId !== caseId) throw new Error('Byggfunktionerna kunde inte bekräftas. Försök igen.')
      setSaved(true)
      router.refresh()
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Byggfunktionerna kunde inte aktiveras.')
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  return <details className="gizmo-home-manager">
    <summary>Aktivera byggfunktioner</summary>
    <form className="max-w-xl space-y-3 pb-4" aria-busy={busy || saved} onSubmit={save}>
      <p className="text-sm">Fyll i bygguppgifterna för att öppna kalkyl, avtal och andra byggfunktioner. Projektnummer och historik följer med.</p>
      {fields.map(({ key, label }) => <label key={key} className="grid gap-1 text-sm font-medium">{label}
        <input className="min-h-11 rounded-md border border-[#D5DCDD] bg-white px-3 text-base sm:text-sm" maxLength={250} required value={values[key]} disabled={busy || saved} onChange={(event) => {
          setValues(previous => ({ ...previous, [key]: event.target.value }))
          setError('')
        }} />
      </label>)}
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      <button type="submit" className="gizmo-button" disabled={busy || saved || fields.some(({ key }) => !values[key].trim())}>
        {busy || saved ? <Loader2 className="animate-spin" size={17} /> : <Save size={17} />}{saved ? 'Öppnar byggfunktionerna…' : busy ? 'Sparar…' : 'Aktivera byggfunktioner'}
      </button>
    </form>
  </details>
}

function ProjectContent({ caseId, initialWorkspace, initialQuestionList, initialSchedule, initialOffer, initialOfferError, initialView = 'overview', fileLibraryPilot = false, canEnableBuildingProject = false, people = [], issuerName, replyEmail, contractorSource, locate, projectOptions = [], projectOptionsError }: {
  caseId: string
  initialWorkspace: ActionCaseWorkspace
  initialQuestionList?: InitialQuestionList
  initialSchedule?: Promise<ProjectSchedule | null>
  initialOffer: CustomerOfferWorkspace | null
  initialOfferError?: string | null
  initialView?: ProjectView
  fileLibraryPilot?: boolean
  canEnableBuildingProject?: boolean
  people?: TaskPerson[]
  issuerName: string
  replyEmail: string
  contractorSource?: Partial<ContractContractor>
  projectOptions?: ProjectSwitchOption[]
  projectOptionsError?: string | null
  locate: { current: (view: ProjectView) => void }
}) {
  const protectNavigation = useProjectSaveNavigation()
  const [workspace, setWorkspace] = useState(initialWorkspace)
  const storedProject = workspace.cases.find((item) => item.id === caseId)!
  const isBuildingProject = storedProject.isBuildingProject !== false
  const [renamedTitle, setRenamedTitle] = useState<string | null>(null)
  const [projectStatus, setProjectStatus] = useState<ActionCaseStatus | null>(null)
  const [, setCompletionDirty] = useState(false)
  const receiveStatus = useCallback((status: ActionCaseStatus) => setProjectStatus(status), [])
  const [renameOpen, setRenameOpen] = useState(false), [nameDraft, setNameDraft] = useState('')
  const [renameBusy, setRenameBusy] = useState(false), [renameError, setRenameError] = useState('')
  const nameInput = useRef<HTMLInputElement>(null), renameButton = useRef<HTMLButtonElement>(null), renameRunning = useRef(false), wasRenaming = useRef(false)
  const toast = useToast()
  const [offer, setOffer] = useState(initialOffer)
  const [estimate, setEstimate] = useState<CustomerOfferWorkspace | null>(() => initialOffer ? {
    ...initialOffer, ...initialOffer.offerDraft, offerDraft: undefined,
  } : null)
  const [estimateDirty, setEstimateDirty] = useState(false)
  const [senderPending, setSenderPending] = useState(false), [senderReset, setSenderReset] = useState(0)
  const [customerSelectionPending, setCustomerSelectionPending] = useState(false), [customerSelectionDirty, setCustomerSelectionDirty] = useState(false)
  const [offerDirty, setOfferDirty] = useState(false)
  const [billingDirty, setBillingDirty] = useState(false)
  const billingSection = useRef<HTMLDivElement>(null)
  const focusBilling = useRef(false)
  const [workBusy, setWorkBusy] = useState(false)
  const [pilotFilesBusy, setPilotFilesBusy] = useState(false)
  const [workDirty, setWorkDirty] = useState(false)
  const [workOpenRequest, setWorkOpenRequest] = useState<{ itemId: string; token: string } | null>(null)
  const [scheduleDirty, setScheduleDirty] = useState(false)
  const [questionsDirty, setQuestionsDirty] = useState(false)
  const [diaryDirty, setDiaryDirty] = useState(false)
  const [sharingDirty, setSharingDirty] = useState(false)
  const [questionsRefresh, setQuestionsRefresh] = useState(0)
  // Changing manager invalidates the register's permissions for the same project.
  const loadQuestionList = useMemo(() => createQuestionListLoader(caseId, questionsRefresh === 0 ? initialQuestionList : undefined),
    [caseId, initialQuestionList, questionsRefresh])
  const [overviewRefresh, setOverviewRefresh] = useState(0)
  const [paymentRequest, setPaymentRequest] = useState<{ tab: OverviewPaymentTab }>()
  const overviewChanged = useCallback(() => setOverviewRefresh(value => value + 1), [])
  const [questionOpenRequest, setQuestionOpenRequest] = useState<QuestionOpenRequest | null>(null)
  const [questionFromTodo, setQuestionFromTodo] = useState(false)
  useEffect(() => {
    if (!isBuildingProject) return
    const query = new URLSearchParams(window.location.search)
    const id = query.get('question')
    if (query.get('view') === 'questions' && id && /^[0-9a-f-]{36}$/i.test(id)) {
      setQuestionFromTodo(query.get('from') === 'todo')
      setQuestionOpenRequest({ id, token: Date.now() })
    }
  }, [caseId, isBuildingProject])
  const questionOpened = useCallback((id: string) => {
    const url = new URL(window.location.href)
    url.searchParams.set('question', id)
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}`)
  }, [])
  const questionClosed = useCallback(() => {
    if (questionFromTodo) { window.location.href = '/uppdrag?view=current'; return }
    const url = new URL(window.location.href)
    url.searchParams.delete('question'); url.searchParams.delete('from')
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}`)
    setQuestionOpenRequest(null)
  }, [questionFromTodo])
  const managerChanged = useCallback(() => setQuestionsRefresh(v => v + 1), [])
  const questionFiles = useCallback((files: ActionCaseAttachmentView[]) => {
    setWorkspace(current => ({ ...current, cases: current.cases.map(c => c.id === caseId ? { ...c, attachments: files } : c) }))
  }, [caseId])
  const [sharedSchedule, setSharedSchedule] = useState<ProjectScheduleRow[]>([])
  const scheduleLoaded = useRef(false)
  const receiveSchedule = useCallback((rows: ProjectScheduleRow[]) => {
    setSharedSchedule(rows)
    if (scheduleLoaded.current) overviewChanged()
    scheduleLoaded.current = true
  }, [overviewChanged])
  const [customerRefresh, setCustomerRefresh] = useState(0)
  const estimateScope = useRef(sharedWorkScopeKey(estimate?.draft.items ?? []))
  const receiveEstimate = useCallback((next: CustomerOfferWorkspace) => {
    const key = sharedWorkScopeKey(next.draft.items)
    if (key !== estimateScope.current) { estimateScope.current = key; setCustomerRefresh(value => value + 1) }
    setEstimate(next)
  }, [])
  const contractState = useRef(JSON.stringify([initialOffer?.revision, initialOffer?.signingVersions, initialOffer?.offers.map(o => [o.id, o.status])]))
  const receiveContract = useCallback((next: CustomerOfferWorkspace) => {
    const signature = JSON.stringify([next.revision, next.signingVersions, next.offers.map(o => [o.id, o.status])])
    if (signature !== contractState.current) {
      contractState.current = signature
      setCustomerRefresh(value => value + 1)
    }
    setOffer(next)
  }, [])
  const customerChanged = useCallback(() => {
    setSharedSchedule([])
    setCustomerRefresh((value) => value + 1)
  }, [])
  const [view, setView] = useState(() => availableProjectView(initialView, fileLibraryPilot, isBuildingProject))
  const showWork = useVisited(view === 'work' || view === 'files' || customerRefresh > 0)
  const showOffer = useVisited(view === 'offer' || view === 'offerReview')
  const showContract = useVisited(Boolean(offerViews[view]) && view !== 'offer' && view !== 'offerReview')
  const [compactViewport, setCompactViewport] = useState(false)
  const [desktopMenuOpen, setDesktopMenuOpen] = useState(true)
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const menuToggle = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const narrow = window.matchMedia('(max-width: 767px)')
    const update = () => { setCompactViewport(narrow.matches); setMobileMenuOpen(false) }
    update()
    narrow.addEventListener('change', update)
    try { setDesktopMenuOpen(window.localStorage.getItem(projectMenuPreference) !== 'true') } catch { /* Preferences are optional. */ }
    return () => narrow.removeEventListener('change', update)
  }, [])
  const displayedView = useRef(view)
  useEffect(() => {
    displayedView.current = view
    // These editors can persist changes without replacing the project workspace.
    if (view === 'payments' || view === 'choices' || view === 'contract') overviewChanged()
  }, [view, overviewChanged])
  const header = useRef<HTMLElement>(null), heading = useRef<HTMLHeadingElement>(null)
  const previousView = useRef(view)
  const keyboardTabChange = useRef(false)
  // A late response from an already-running work save cannot restore the old header name.
  const project = { ...storedProject, title: renamedTitle ?? storedProject.title, status: projectStatus ?? storedProject.status }
  const customer = offer?.recipient ?? project.participants.find(p => p.role === 'customer')
  const billingParties = offer?.draft.contractParties ?? emptyContractParties(customer?.name ?? project.customerName,
    customer?.email ?? '', customer?.phone ?? '', { companyName: issuerName, email: replyEmail, ...contractorSource })
  const renameDirty = renameOpen && nameDraft.trim() !== project.title
  useEffect(() => {
    if (renameOpen) { wasRenaming.current = true; nameInput.current?.focus(); nameInput.current?.select() }
    else if (wasRenaming.current) { wasRenaming.current = false; renameButton.current?.focus() }
  }, [renameOpen])
  useProjectSaveProtection({ label: 'Projektnamn', pending: renameDirty || renameBusy, detail: renameBusy ? 'Namnbytet sparas.' : 'Det nya namnet är inte sparat.', view: 'properties' })
  function closeRename() {
    if (renameRunning.current) return
    setRenameOpen(false); setRenameError(''); renameButton.current?.focus()
  }
  async function saveName() {
    if (renameRunning.current || !nameDraft.trim() || nameDraft.trim().length > 250) return
    renameRunning.current = true; setRenameBusy(true); setRenameError('')
    try {
      const response = await fetch(`/api/action-cases/${caseId}/name`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: nameDraft, expectedTitle: project.title }) })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Projektnamnet kunde inte sparas.')
      if (result.project?.id !== caseId || typeof result.project.title !== 'string') throw new Error('Svaret kunde inte bekräftas. Försök igen.')
      setRenamedTitle(result.project.title)
      setWorkspace((current) => ({ ...current, cases: current.cases.map((item) => item.id === caseId ? { ...item, title: result.project.title, updatedAt: result.project.updatedAt } : item) }))
      setRenameOpen(false); renameButton.current?.focus(); toast.success('Projektnamnet sparades.')
    } catch (error) { setRenameError(error instanceof Error ? error.message : 'Projektnamnet kunde inte sparas.') }
    finally { renameRunning.current = false; setRenameBusy(false) }
  }
  const navigate = useCallback((next: ProjectView, source?: 'arrows' | 'menu' | 'billing', paymentTab?: OverviewPaymentTab) => {
    if (senderPending || customerSelectionPending) return
    next = availableProjectView(next, fileLibraryPilot, isBuildingProject)
    const change = () => {
      keyboardTabChange.current = source === 'arrows' && next !== displayedView.current
      focusBilling.current = source === 'billing'
      if (next === 'payments' && paymentTab) setPaymentRequest({ tab: paymentTab })
      setView(next)
      if (source === 'menu' && !compactViewport) setDesktopMenuOpen(false)
      setMobileMenuOpen(false)
      if (mobileMenuOpen && next === displayedView.current) menuToggle.current?.focus()
      if (new URLSearchParams(window.location.search).get('view') !== next) window.history.pushState(null, '', projectUrl(caseId, next))
    }
    if (protectNavigation) void protectNavigation(change); else change()
  }, [caseId, senderPending, customerSelectionPending, protectNavigation, mobileMenuOpen, compactViewport, fileLibraryPilot, isBuildingProject])
  locate.current = next => {
    const available = availableProjectView(next, fileLibraryPilot, isBuildingProject)
    setView(available); window.history.pushState(null, '', projectUrl(caseId, available))
  }
  const navigateOffer = useCallback((next: CustomerEditorView) => navigate(projectViews[next]), [navigate])
  useEffect(() => {
    const onBack = () => {
      if (window.location.pathname !== `/uppdrag/${caseId}`) return
      const next = availableProjectView(new URLSearchParams(window.location.search).get('view'), fileLibraryPilot, isBuildingProject)
      window.history.replaceState(window.history.state, '', projectUrl(caseId, displayedView.current))
      const change = () => { setView(next); window.history.replaceState(window.history.state, '', projectUrl(caseId, next)) }
      if (protectNavigation) void protectNavigation(change); else change()
    }
    window.addEventListener('popstate', onBack)
    return () => window.removeEventListener('popstate', onBack)
  }, [caseId, fileLibraryPilot, isBuildingProject, protectNavigation])
  useEffect(() => {
    if (previousView.current === view) return
    previousView.current = view
    if (keyboardTabChange.current) { keyboardTabChange.current = false; return }
    if (focusBilling.current && view === 'properties') {
      focusBilling.current = false
      billingSection.current?.focus({ preventScroll: true })
      billingSection.current?.scrollIntoView({ block: 'center' })
      return
    }
    heading.current?.focus({ preventScroll: true })
    header.current?.scrollIntoView({ block: 'start', behavior: 'instant' })
  }, [view])
  const accepted = offer?.offers.find((item) => item.status === 'accepted')
  const published = offer?.offers.find((item) => item.status === 'published')
  const paper = activeSigningVersion(offer?.signingVersions)
  const senderLocked = Boolean(accepted || paper || offer?.signingVersions?.some(version => version.delivery?.signedCopy))
  const sharedSettingBlocked = billingDirty || offerDirty || estimateDirty || workBusy || workDirty || scheduleDirty || renameBusy || renameDirty
  const senderBlocked = sharedSettingBlocked || customerSelectionPending || customerSelectionDirty
  function applyProjectSender(next: CustomerOfferWorkspace) {
    receiveContract(next)
    receiveEstimate({ ...next, ...next.offerDraft, offerDraft: undefined })
    setSenderReset(value => value + 1)
  }
  async function reloadProjectSender() {
    if (sharedSettingBlocked || customerSelectionPending || senderPending) return false
    try {
      const response = await fetch(`/api/action-cases/${caseId}/customer-offers`, { cache: 'no-store' })
      const result = await response.json()
      if (!response.ok || !Number.isSafeInteger(result.revision) || !result.draft || !Array.isArray(result.offers)) return false
      applyProjectSender(result)
      return true
    } catch { return false }
  }
  const contract = accepted ?? published ?? paper
  const currentSection = view === 'review' ? 'contract' : view === 'offerReview' ? 'offer' : view
  const projectSections = fileLibraryPilot ? [...sections.slice(0, -1), filePilotTab, sections[sections.length - 1]] : sections
  const visibleSections = isBuildingProject ? projectSections : projectSections.filter(section => simpleProjectViews.has(section.key))
  const menuId = `project-menu-${caseId}`
  const menuOpen = compactViewport ? mobileMenuOpen : desktopMenuOpen
  const menuLabel = menuOpen ? 'Fäll in projektmenyn' : 'Fäll ut projektmenyn'
  const selectedTab = visibleSections.some(section => section.key === currentSection) ? currentSection : visibleSections[0].key
  const sectionLabel = view === 'customer' ? 'Visa som beställare' : view === 'review' ? 'Granska avtal' : view === 'offerReview' ? 'Granska offert' : visibleSections.find((item) => item.key === view)?.label
  const open = (next: ProjectView, label: string) => <button className="gizmo-text-button" onClick={() => navigate(next)}>{label}<ArrowRight size={17} /></button>
  function openQuestion(id: string | null) {
    setQuestionOpenRequest(current => ({ id, token: (current?.token ?? 0) + 1 }))
    navigate('questions')
  }
  return <CustomerPriceDisplay value={offer?.customerPresentation?.value}><main className="gizmo-project-page">
    <header ref={header} className="gizmo-project-header">
      <h1 ref={heading} tabIndex={-1} className="sr-only">{project.title}</h1>
      <button ref={menuToggle} type="button" className="gizmo-project-menu-toggle" aria-controls={menuId} aria-expanded={menuOpen} aria-label={menuLabel} title={menuLabel} onClick={() => {
        if (compactViewport) setMobileMenuOpen(open => !open)
        else {
          setDesktopMenuOpen(!desktopMenuOpen)
          try { window.localStorage.setItem(projectMenuPreference, String(desktopMenuOpen)) } catch { /* Preferences are optional. */ }
        }
      }}><Menu size={19} aria-hidden="true" /></button>
      <PendingLink autoPending icon={<ArrowLeft size={17} aria-hidden="true" />} title="Alla projekt" aria-label="Alla projekt" pendingLabel="Öppnar projektlistan…" className="gizmo-back" href="/uppdrag?view=projects" onClick={(event) => {
        if (protectNavigation && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) { event.preventDefault(); void protectNavigation(() => { window.location.href = '/uppdrag?view=projects' }) }
      }}>Alla projekt</PendingLink>
      <ProjectSwitcher current={project} projects={projectOptions} error={projectOptionsError} compact />
      {(project.projectNumber != null || project.propertyAddress && project.propertyAddress.trim() !== project.title.trim()) && <p className="gizmo-address" title={project.propertyAddress || undefined}>
        {project.projectNumber != null && <span className="shrink-0" aria-label={`Projektnummer ${project.projectNumber}`}>Nr {project.projectNumber}</span>}
        {project.propertyAddress && project.propertyAddress.trim() !== project.title.trim() && <><MapPin size={16} aria-hidden="true" /><span>{project.propertyAddress}</span></>}
      </p>}
      {isBuildingProject && <button type="button" className="gizmo-button gizmo-project-preview" title={view === 'customer' ? 'Till intern vy' : 'Visa som beställare'} aria-label={view === 'customer' ? 'Till intern vy' : 'Visa som beställare'} aria-pressed={view === 'customer'} onClick={() => navigate(view === 'customer' ? 'overview' : 'customer')}><Eye size={18} aria-hidden="true" /><span>{view === 'customer' ? 'Till intern vy' : 'Visa som beställare'}</span></button>}
    </header>
    <div className="gizmo-project-layout" data-desktop-menu={desktopMenuOpen ? 'open' : 'compact'} data-mobile-menu={mobileMenuOpen ? 'open' : 'closed'}>
      <nav id={menuId} className="gizmo-project-nav" role="tablist" aria-label="Projektnavigering" aria-orientation="vertical" onKeyDown={(event) => {
        if (event.altKey || event.ctrlKey || event.metaKey) return
        if (event.key === 'Escape' && compactViewport) {
          event.preventDefault(); setMobileMenuOpen(false); menuToggle.current?.focus(); return
        }
        if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
        event.preventDefault()
        const focused = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>('[data-project-tab]')?.dataset.projectTab : null
        const index = Math.max(0, visibleSections.findIndex(section => section.key === (focused ?? selectedTab)))
        const step = event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 1
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? visibleSections.length - 1 : (index + step + visibleSections.length) % visibleSections.length
        if (!compactViewport) navigate(visibleSections[next].key, 'arrows')
        event.currentTarget.querySelector<HTMLElement>(`[data-project-tab="${visibleSections[next].key}"]`)?.focus()
      }}>
        {visibleSections.map(({ key, label, icon: Icon }) => <a role="tab" data-project-tab={key} key={key} href={projectUrl(caseId, key)} aria-label={label} title={desktopMenuOpen ? undefined : label} aria-selected={currentSection === key} tabIndex={selectedTab === key ? 0 : -1}
          id={`project-tab-${key}`} aria-controls={`project-content-${caseId}`} aria-current={currentSection === key ? 'page' : undefined}
          onPointerEnter={() => warmEditor(key)} onFocus={() => warmEditor(key)}
          onClick={(event) => { if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey && event.button === 0) { event.preventDefault(); navigate(key, 'menu') } }}><Icon size={17} aria-hidden="true" /><span>{label}</span></a>)}
      </nav>
      <div className="gizmo-project-content" id={`project-content-${caseId}`} role="tabpanel" aria-label={sectionLabel}>
        {isBuildingProject ? <ProjectOverview key={`overview:${caseId}`} project={project} offer={offer} initialSchedule={initialSchedule} loadQuestionList={loadQuestionList} active={view === 'overview'} refreshKey={questionsRefresh + overviewRefresh}
          questionsDirty={questionsDirty} scheduleDirty={scheduleDirty} economyDirty={offerDirty || billingDirty}
          onNavigate={(target, tab) => navigate(target, undefined, tab)} onQuestion={openQuestion} /> : view === 'overview' && <section aria-label="Projektöversikt" className="gizmo-project-properties">
          <div className="gizmo-section-heading"><h2>Projektöversikt</h2></div>
          <dl className="my-4 flex flex-wrap gap-6">
            <div><dt className="gizmo-secondary">Projekttyp</dt><dd>Enkelt projekt</dd></div>
            {project.projectNumber != null && <div><dt className="gizmo-secondary">Projektnummer</dt><dd>{project.projectNumber}</dd></div>}
            <div><dt className="gizmo-secondary">Status</dt><dd>{project.status === 'preparing' ? 'Ej påbörjat' : statusLabels[project.status]}</dd></div>
            {project.customerName && <div><dt className="gizmo-secondary">Beställare</dt><dd>{project.customerName}</dd></div>}
          </dl>
          {project.description && <p className="my-3 whitespace-pre-wrap">{project.description}</p>}
        </section>}
        {!isBuildingProject && view === 'payments' && <ProjectCostOverview caseId={caseId} />}
        <div hidden={view !== 'properties' && view !== 'customer'}>
        <section className="gizmo-project-properties" hidden={view !== 'properties'}>
          <div className="gizmo-section-heading"><h2>Projektegenskaper</h2></div>
          <div className="gizmo-property-name">
            <h3>Projektnamn</h3>
            <div className="gizmo-property-name-current"><span>{project.title}</span><button ref={renameButton} type="button" className={nameIconButton} aria-label="Byt projektnamn" title="Byt projektnamn" aria-expanded={renameOpen} disabled={renameBusy} onClick={() => {
              if (renameOpen) closeRename()
              else { setNameDraft(project.title); setRenameError(''); setRenameOpen(true) }
            }}><Pencil size={17} aria-hidden="true" /></button></div>
            {renameOpen && <form className="mt-2 max-w-xl" aria-label="Byt projektnamn" aria-busy={renameBusy} onSubmit={(event) => { event.preventDefault(); void saveName() }} onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); closeRename() } }}>
              <label className="sr-only" htmlFor="project-name-input">Nytt projektnamn</label>
              <div className="flex flex-wrap gap-2"><input ref={nameInput} id="project-name-input" className="min-h-11 min-w-0 flex-1 rounded-md border border-[#D5DCDD] bg-white px-3 text-base sm:text-sm" maxLength={250} required value={nameDraft} disabled={renameBusy} onChange={(event) => { setNameDraft(event.target.value); setRenameError('') }} />
                <button type="submit" className="gizmo-button" disabled={renameBusy || !nameDraft.trim() || nameDraft.trim().length > 250}>{renameBusy ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}Spara</button>
                <button type="button" className={nameIconButton} aria-label="Avbryt namnbyte" title="Avbryt" disabled={renameBusy} onClick={closeRename}><X size={17} /></button>
              </div>
              {renameError ? <p role="alert" className="mt-1 text-sm text-rose-700">{renameError}</p> : renameBusy ? <p className="mt-1 text-sm" role="status">Sparar…</p> : null}
            </form>}
          </div>
          <ProjectManagerField key={`manager:${caseId}`} caseId={caseId} active={view === 'properties'} disabled={questionsDirty || sharingDirty} onChanged={managerChanged} />
          {!isBuildingProject && canEnableBuildingProject && <ProjectBuildingSetup caseId={caseId} customerName={project.customerName} propertyAddress={project.propertyAddress} />}
          {isBuildingProject && (offer ? <><ProjectCustomerPresentation key={`customer:${senderReset}`} caseId={caseId} workspace={offer} active={view === 'properties'} locked={senderLocked}
            blocked={sharedSettingBlocked || senderPending || Boolean(published)} onPending={setCustomerSelectionPending} onDirty={setCustomerSelectionDirty} onApplied={applyProjectSender} onReload={reloadProjectSender} />
          <div ref={billingSection} tabIndex={-1} role="region" aria-label="Fakturakund">
            <ProjectBillingEditor caseId={caseId} parties={billingParties} active={view === 'properties'} onDirtyChange={setBillingDirty} />
          </div>
          <details className="gizmo-home-manager"><summary>Projektets avsändarprofil · {offer.draft.senderProfile?.name ?? issuerName}{senderLocked ? ' · Låst' : ''}</summary>
            {senderLocked ? <p className="py-3 text-sm">{offer.draft.senderProfile?.legalName ?? issuerName}{offer.draft.senderProfile && <> · {offer.draft.senderProfile.organizationNumber}</>}</p> : <CustomerContractSenderProfile project caseId={caseId} organizationId={offer.customerLink?.organizationId}
              selected={offer.draft.senderProfile ?? null} revision={offer.revision} currentCompanyName={issuerName} active={view === 'properties'}
              blockedReason={senderBlocked ? 'Vänta tills pågående ändringar är sparade innan du byter avsändarprofil.' : published ? 'Återkalla det utskickade avtalet innan du byter avsändarprofil.' : null}
              onPendingChange={setSenderPending} onApplied={applyProjectSender} onReload={reloadProjectSender} />}
          </details></> : <p className="gizmo-secondary py-3" role="status">Beställare, moms och avsändarprofil kunde inte hämtas.</p>)}
        </section>
        {isBuildingProject && <div className={view === 'properties' ? 'gizmo-project-properties mt-5' : undefined}>
          <ProjectCustomerSharing key={caseId} caseId={caseId} active={view === 'properties' || view === 'customer'} preview={view === 'customer'} refreshKey={questionsRefresh} onDirty={setSharingDirty} onPreview={() => navigate('customer')} />
          <div hidden={view !== 'properties'}>
            <ProjectCompletion key={caseId} caseId={caseId} active={view === 'properties'} refreshKey={questionsRefresh + overviewRefresh}
              blocked={senderBlocked || senderPending || pilotFilesBusy || questionsDirty || diaryDirty || sharingDirty}
              onStatus={receiveStatus} onDirty={setCompletionDirty} />
          </div>
        </div>}
        </div>
        {/* Keep the existing editors mounted so switching sections cannot discard drafts or uploads. */}
        {isBuildingProject && <>
          <ProjectQuestions caseId={caseId} loadQuestionList={loadQuestionList} active={view === 'questions'} refreshKey={questionsRefresh} openRequest={questionOpenRequest} files={project.attachments} onFiles={questionFiles} onDirty={setQuestionsDirty} onWorkspaceChanged={overviewChanged} projectClosed={project.status === 'completed'} contractVersions={offer?.signingVersions} onOpenContract={() => navigate('contract')} projectTitle={project.title} returnToTodo={questionFromTodo} onOpened={questionOpened} onClosed={questionClosed} />
          <ProjectDiary key={caseId} caseId={caseId} active={view === 'diary'} refreshKey={questionsRefresh} onDirty={setDiaryDirty} />
        </>}
        {showWork && <ActionCaseWorkspaceTools initialWorkspace={workspace} initialError={null} caseId={caseId} people={people}
          customerRefresh={customerRefresh} openWorkRequest={workOpenRequest}
          section={view === 'work' || view === 'files' ? view : 'hidden'} onWorkspaceChange={setWorkspace} onBusyChange={setWorkBusy} onDirtyChange={setWorkDirty} />}
        {fileLibraryPilot && view === projectFilePilotView && <section aria-label={filePilotTab.label}>
          <div className="gizmo-section-heading"><h2>{filePilotTab.label}</h2></div>
          <ProjectFileLibrary key={caseId} caseId={caseId} onBusyChange={setPilotFilesBusy} />
        </section>}
        {isBuildingProject && <><div hidden={!offerViews[view] || view === 'offer' || view === 'offerReview'}>
          {initialOffer ? showContract && <CustomerOfferEditor key={`contract:${senderReset}`} paymentRequest={paymentRequest} actionCase={project} initial={offer ?? initialOffer} issuerName={issuerName} replyEmail={replyEmail} contractorSource={contractorSource} projectOperationPending={senderPending}
            embedded draftTarget="contract" linkedRevision={Math.max(0, ...project.items.map(item => item.contractWork?.revision ?? 0))} offerItems={estimate?.draft.items ?? []} active={Boolean(offerViews[view]) && view !== 'offer' && view !== 'offerReview'} view={view !== 'offer' && view !== 'offerReview' ? offerViews[view] ?? 'contract' : 'contract'} onViewChange={navigateOffer} onWorkspaceChange={receiveContract} onCustomerChanged={customerChanged} onDirtyChange={setOfferDirty} sharedSchedule={sharedSchedule} sourcePending={workDirty || workBusy || scheduleDirty} />
            : <section className="gizmo-empty" role="alert"><h2>{sectionLabel}</h2><p>{initialOfferError || 'Offertuppgifterna kunde inte hämtas. Kalkyl och filer är fortfarande tillgängliga.'}</p><button className="gizmo-button" onClick={() => window.location.reload()}>Försök igen</button></section>}
        </div>
        <div hidden={view !== 'offer' && view !== 'offerReview'}>
          {showOffer && estimate && <CustomerOfferEditor key={`offer:${senderReset}`} actionCase={project} initial={estimate} issuerName={issuerName} replyEmail={replyEmail} contractorSource={contractorSource} projectOperationPending={senderPending}
            embedded draftTarget="offer" projectDetails={offer?.offerProjectDetails} active={view === 'offer' || view === 'offerReview'} view={view === 'offerReview' ? 'offerDocument' : 'edit'}
            onEditProjectWork={itemId => { if (senderPending || workDirty || workBusy) return; if (itemId) setWorkOpenRequest({ itemId, token: crypto.randomUUID() }); navigate('work') }}
            onViewChange={navigateOffer} onWorkspaceChange={receiveEstimate} onDirtyChange={setEstimateDirty} sourcePending={workDirty || workBusy || scheduleDirty} />}
        </div>
        <section hidden={view !== 'schedule'}>
          <div className="gizmo-section-heading"><h2>Tidsplan</h2></div>
          <ProjectScheduleEditor caseId={caseId} initialSchedule={initialSchedule} items={project.items} onDirty={setScheduleDirty} onShared={receiveSchedule} customerRefresh={customerRefresh} />
          <section className="gizmo-schedule-section"><h3>{accepted || paper?.delivery?.signedCopy ? 'Avtalade tider' : published ? 'Tider i publicerat avtal' : paper ? 'Tider i låst avtalsversion' : 'Planerade tider i avtalsutkast'}</h3>
            <p className="whitespace-pre-wrap">{(contract?.snapshot.schedule ?? offer?.draft.schedule)?.trim() || 'Inga tider angivna.'}</p>
            {contract ? <p className="gizmo-secondary">Grundavtal version {contract.version}{accepted ? ' · Godkänt' : ' · Inte godkänt'}</p> : open('contract', 'Ange tider i grundavtalet')}
          </section>
          <section className="gizmo-schedule-section"><h3>Beslutsdatum för val och tillval</h3>
            {offer?.planning?.items.some((item) => item.decisionBy) ? <dl className="gizmo-dates">{offer.planning.items.filter((item) => item.decisionBy).map((item) => <div key={item.id}><dt>{item.title}</dt><dd>{item.decisionBy}</dd></div>)}</dl> : <p>Inga beslutsdatum angivna.</p>}
            {open('choices', 'Öppna val och tillval')}
          </section>
        </section>
        </>}
      </div>
    </div>
  </main></CustomerPriceDisplay>
}

export default function ActionCaseProject(props: Omit<Parameters<typeof ProjectContent>[0], 'locate'>) {
  const locate = useRef<(view: ProjectView) => void>(() => {})
  return <ProjectSaveProtectionProvider onLocate={view => locate.current(view)}><ProjectContent {...props} locate={locate} /></ProjectSaveProtectionProvider>
}
