'use client'

import { createContext, useContext, useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import {
  ArrowRight, BarChart3, Bell, CalendarClock, ChevronDown, ChevronRight, ChevronUp,
  ClipboardCheck, ClipboardList, Folder, House, Menu, MessageCircle, Plus, ReceiptText,
  UserRoundCheck, X,
} from 'lucide-react'
import type { ActionCaseWorkspace } from '@/lib/action-cases/contracts'
import { projectStatus, projectUrl } from '@/lib/action-cases/projectNavigation'
import type { TaskWorkspace } from '@/lib/tasks/contracts'
import type { LobbyView } from '@/lib/tasks/lobbyNavigation'
import UppdragBrand from './UppdragBrand'
import './gizmo-lobby.css'

const views = [
  { id: 'overview', label: 'Startsida', icon: House },
  { id: 'current', label: 'Att göra', icon: ClipboardList },
  { id: 'action_cases', label: 'Projekt', icon: Folder },
  { id: 'supplier_invoices', label: 'Leverantörsfakturor', icon: ReceiptText },
  { id: 'statistics', label: 'Statistik', icon: BarChart3 },
] as const

export type LobbyTaskFilter = 'active' | 'overdue' | 'my_ball' | 'review' | 'unread'

const desktopQuery = '(min-width: 760px)'
function subscribeToDesktop(callback: () => void) {
  const media = window.matchMedia(desktopQuery)
  media.addEventListener('change', callback)
  return () => media.removeEventListener('change', callback)
}
const isDesktop = () => window.matchMedia(desktopQuery).matches

export const GizmoUnreadKey = createContext<string | null>(null)

export function GizmoLobbyShell({ view, onView, onTodo, user, unread, preview, accountControls, navigationOnly, children }: {
  view: LobbyView
  onView: (view: LobbyView) => void
  onTodo: (filter: LobbyTaskFilter) => void
  user?: string
  unread?: number
  preview: boolean
  accountControls?: ReactNode
  navigationOnly?: boolean
  children?: ReactNode
}) {
  const desktop = useSyncExternalStore(subscribeToDesktop, isDesktop, () => true)
  const [menuOverride, setMenuOverride] = useState<boolean | null>(null)
  const menuOpen = menuOverride ?? (!navigationOnly && desktop)
  const shell = useRef<HTMLDivElement>(null)
  const unreadKey = useContext(GizmoUnreadKey)
  useEffect(() => {
    if (!unreadKey || navigationOnly || !user || unread === undefined) return
    try { sessionStorage.setItem(unreadKey, String(unread)) } catch { /* Optional, per-tab badge. */ }
  }, [unreadKey, navigationOnly, user, unread])
  useEffect(() => {
    if (!navigationOnly || !menuOpen) return
    const dismiss = (event: Event) => {
      if (event.target instanceof Node && !shell.current?.contains(event.target)) setMenuOverride(false)
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('focusin', dismiss)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('focusin', dismiss)
    }
  }, [navigationOnly, menuOpen])
  const menuButton = useRef<HTMLButtonElement>(null)
  const menuId = useId()
  const currentLabel = views.find(({ id }) => id === view)?.label
  const initials = user?.split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]).join('').toLocaleUpperCase('sv-SE')

  function closeMenu() {
    setMenuOverride(false)
    menuButton.current?.focus()
  }

  return <div ref={shell} className={navigationOnly ? 'gizmo-lobby gizmo-navigation-only' : 'gizmo-lobby'} onKeyDown={event => {
    if (event.key === 'Escape' && menuOpen
      && (event.target === menuButton.current || (event.target instanceof Element && event.target.closest('.gizmo-lobby-nav')))) {
      closeMenu()
    }
  }}>
    <header className={`gizmo-lobby-topbar${accountControls ? ' gizmo-lobby-topbar-live' : ''}`} data-app-topbar="true">
      <button ref={menuButton} type="button" className="gizmo-lobby-menu-toggle" aria-expanded={menuOpen} aria-label="Meny"
        aria-controls={menuId} onClick={() => setMenuOverride(!menuOpen)}>
        {menuOpen ? <X size={19} aria-hidden /> : <Menu size={19} aria-hidden />} <span>Meny</span>
      </button>
      <button type="button" className="gizmo-lobby-brand" onClick={() => onView('overview')} aria-label="Gizmo startsida"><UppdragBrand /></button>
      <div className="gizmo-lobby-topbar-actions">
        {preview && <span className="gizmo-lobby-test-label">Lokalt test</span>}
        <button type="button" className="gizmo-lobby-notifications" title="Olästa meddelanden"
          aria-label={unread === undefined ? 'Olästa meddelanden' : `Olästa meddelanden: ${unread}`} onClick={() => onTodo('unread')} disabled={!user}>
          <Bell size={20} aria-hidden />
          {!!unread && <span className="gizmo-lobby-nav-count" aria-hidden>{unread}</span>}
        </button>
        {user && <span className="gizmo-lobby-user" title={user}><span className="gizmo-lobby-avatar" aria-hidden>{initials}</span><span>{user}</span></span>}
        {accountControls}
      </div>
    </header>
    <div className="gizmo-lobby-body" data-menu-open={menuOpen}>
      <nav id={menuId} className="gizmo-lobby-nav" aria-label="Gizmo huvudmeny" hidden={!menuOpen}>
        {views.map(({ id, label, icon: Icon }) => <button key={id} type="button" aria-current={id === view ? 'page' : undefined}
          className="gizmo-lobby-nav-link" onClick={() => { closeMenu(); onView(id) }}>
          <Icon size={18} strokeWidth={1.8} aria-hidden /><span>{label}</span>
          {id === 'current' && !!unread && <span className="gizmo-lobby-nav-count" aria-label={`${unread} olästa meddelanden`}
            title="Visa olästa meddelanden" onClick={event => { event.stopPropagation(); closeMenu(); onTodo('unread') }}>{unread}</span>}
        </button>)}
      </nav>
      {!navigationOnly && <div className="gizmo-lobby-main">
        <div className="gizmo-lobby-subbar">
          <span><span>Gizmo</span><ChevronRight size={13} aria-hidden /><span aria-current="page">{currentLabel}</span></span>
          {view === 'overview' && <button type="button" onClick={() => onView('statistics')}>Statistik <ArrowRight size={14} aria-hidden /></button>}
        </div>
        {children}
      </div>}
    </div>
  </div>
}

const attention = [
  { filter: 'overdue', key: 'overdue', icon: CalendarClock, tone: 'urgent', label: 'Försenade uppgifter', detail: 'Svarstiden har passerat.' },
  { filter: 'review', key: 'awaitingReview', icon: ClipboardCheck, tone: 'review', label: 'Att kontrollera', detail: 'Svar och tidsförfrågningar som väntar på dig.' },
  { filter: 'unread', key: 'unreadMessages', icon: MessageCircle, tone: 'message', label: 'Olästa meddelanden', detail: 'Nya meddelanden i frågor och uppdrag.' },
  { filter: 'my_ball', key: 'userHasBall', icon: UserRoundCheck, tone: 'action', label: 'Din åtgärd', detail: 'Frågor och uppdrag där nästa steg är ditt.' },
] as const

export function GizmoLobbyOverview({ workspace, projects, projectsError, openingQuestion, createError, onCreate, onView, onTodo }: {
  workspace: TaskWorkspace
  projects: ActionCaseWorkspace | null
  projectsError: string | null
  openingQuestion: boolean
  createError: string
  onCreate: () => void
  onView: (view: LobbyView) => void
  onTodo: (filter: LobbyTaskFilter) => void
}) {
  const [queueOpen, setQueueOpen] = useState(true)
  const queueId = useId()
  const queue = attention.filter(({ key }) => workspace.summary[key] > 0)
  const recent = [...(projects?.cases ?? [])].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 4)
  const projectMetrics = [
    { label: 'Aktiva projekt', value: projects?.summary.active },
    { label: 'Åtgärder att prissätta', value: projects?.summary.pricingNeeded },
    { label: 'Åtgärder väntar på UE', value: projects?.summary.waitingSubcontractor },
    { label: 'Väntar på kund', value: projects?.summary.awaitingCustomer },
  ]

  return <div className="gizmo-lobby-overview">
    <header className="gizmo-lobby-heading">
      <h1>Välkommen{workspace.currentUser.name.trim() ? `, ${workspace.currentUser.name.trim().split(/\s+/)[0]}` : ''}</h1>
      <button className="gizmo-lobby-primary" type="button" disabled={openingQuestion} onClick={onCreate}>
        <Plus size={19} aria-hidden /> {openingQuestion ? 'Öppnar…' : 'Ny fråga'}
      </button>
    </header>
    {createError && <p className="gizmo-question-error" role="alert">{createError}</p>}
    <section className="gizmo-lobby-banner" aria-label="Aktuellt i Gizmo">
      <span className="gizmo-lobby-banner-icon"><ClipboardList size={23} strokeWidth={1.7} aria-hidden /></span>
      <div><h2>{workspace.summary.totalActive} aktiva frågor och uppdrag</h2>
        <p>Fristående och projektkopplade uppgifter på samma ställe.</p></div>
      <button type="button" onClick={() => onTodo('active')}>Öppna Att göra <ArrowRight size={17} aria-hidden /></button>
    </section>
    <div className="gizmo-lobby-columns">
      <section className="gizmo-lobby-queue" aria-label="Att göra">
        <header className="gizmo-lobby-section-head">
          <h2>Att göra <span className="gizmo-lobby-count" aria-label={`${queue.length} kategorier`}>{queue.length}</span></h2>
          <button type="button" className="gizmo-lobby-text-button" aria-expanded={queueOpen} aria-controls={queueId}
            onClick={() => setQueueOpen(open => !open)}>
            {queueOpen ? <>Minimera <ChevronUp size={16} aria-hidden /></> : <>Visa <ChevronDown size={16} aria-hidden /></>}
          </button>
        </header>
        <div id={queueId} hidden={!queueOpen}>
          {queue.length > 0 ? <ul className="gizmo-lobby-queue-list">
            {queue.map(({ filter, key, icon: Icon, tone, label, detail }) => <li key={filter}>
              <button type="button" className="gizmo-lobby-queue-row" onClick={() => onTodo(filter)}>
                <span><strong>{label} <span className="gizmo-lobby-queue-number">{workspace.summary[key]}</span></strong>
                  <span className="gizmo-lobby-row-detail">{detail}</span></span>
                <span className="gizmo-lobby-row-icon" data-tone={tone}><Icon size={20} strokeWidth={1.8} aria-hidden /></span>
                <ChevronRight className="gizmo-lobby-row-arrow" size={16} aria-hidden />
              </button>
            </li>)}
          </ul> : <p className="gizmo-lobby-empty">Inget behöver din uppmärksamhet just nu.</p>}
          <button className="gizmo-lobby-text-button gizmo-lobby-section-link" type="button" onClick={() => onView('current')}>
            Visa Att göra <ArrowRight size={15} aria-hidden />
          </button>
        </div>
      </section>
      <section className="gizmo-lobby-projects" aria-label="Projektöversikt">
        <header className="gizmo-lobby-section-head">
          <h2>Projektöversikt</h2>
          <button type="button" className="gizmo-lobby-text-button" onClick={() => onView('action_cases')}>Alla projekt <ArrowRight size={15} aria-hidden /></button>
        </header>
        {projects ? <>
          <dl className="gizmo-lobby-metrics">
            {projectMetrics.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value ?? '–'}</dd></div>)}
          </dl>
          <h3>Senast uppdaterade projekt</h3>
          {recent.length > 0 ? <ul className="gizmo-lobby-project-list">
            {recent.map(project => <li key={project.id}><a href={projectUrl(project.id)}>
              <Folder size={17} aria-hidden /><strong>{project.title}</strong>
              <span>{projectStatus[project.status]}</span><ChevronRight size={16} aria-hidden />
            </a></li>)}
          </ul> : <p className="gizmo-lobby-empty">Inga projekt ännu.</p>}
        </> : <p role={projectsError ? 'alert' : undefined} className="gizmo-lobby-empty">{projectsError || 'Inga projektuppgifter tillgängliga.'}</p>}
      </section>
    </div>
  </div>
}
