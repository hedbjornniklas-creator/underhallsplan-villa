'use client'

import Link from 'next/link'
import Image from 'next/image'
import { Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { LayoutGrid, Power, UserRound } from 'lucide-react'
import { supabase } from '@/lib/supabaseClient'
import { useProfile } from '@/hooks/useProfile'
import ActiveOrganizationSwitcher from '@/components/organizations/ActiveOrganizationSwitcher'

type TopbarProps = {
  layout?: 'full' | 'gizmo-actions'
  renderGizmo?: (user: string | undefined, controls: ReactNode) => ReactNode
}

export default function Topbar({ layout = 'full', renderGizmo }: TopbarProps) {
  return (
    <Suspense fallback={layout === 'full' ? <TopbarFallback /> : null}>
      <TopbarContent layout={layout} renderGizmo={renderGizmo} />
    </Suspense>
  )
}

function TopbarFallback() {
  return (
    <header
      data-app-topbar="true"
      className="sticky top-0 z-50 h-14 border-b border-black/5 bg-white/90 backdrop-blur-sm"
      aria-label="Laddar navigering"
    />
  )
}

function TopbarContent({ layout, renderGizmo }: TopbarProps) {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const { profile } = useProfile()
  const [email, setEmail] = useState<string | null>(null)
  const [isLoggedIn, setIsLoggedIn] = useState(false)
  const [isMobileCompact, setIsMobileCompact] = useState(false)
  const [moduleMenuOpen, setModuleMenuOpen] = useState(false)
  const lastScrollYRef = useRef(0)
  const moduleMenuRef = useRef<HTMLDivElement | null>(null)
  const gizmoActions = layout === 'gizmo-actions'

  useEffect(() => {
    let mounted = true

    const loadUser = async () => {
      const { data } = await supabase.auth.getUser()
      if (!mounted) return

      const user = data?.user ?? null
      setIsLoggedIn(!!user)
      setEmail(user?.email ?? null)
    }

    void loadUser()

    return () => {
      mounted = false
    }
  }, [])

  useEffect(() => {
    if (gizmoActions) return

    const mobileQuery = window.matchMedia('(max-width: 767px)')
    lastScrollYRef.current = window.scrollY

    const updateCompactState = () => {
      if (!mobileQuery.matches) {
        setIsMobileCompact(false)
        return
      }

      const currentY = window.scrollY
      const previousY = lastScrollYRef.current
      const delta = currentY - previousY

      if (currentY < 24) {
        setIsMobileCompact(false)
      } else if (delta > 8) {
        setIsMobileCompact(true)
      } else if (delta < -8) {
        setIsMobileCompact(false)
      }

      lastScrollYRef.current = currentY
    }

    const handleMediaChange = () => {
      if (!mobileQuery.matches) {
        setIsMobileCompact(false)
      }
      lastScrollYRef.current = window.scrollY
    }

    window.addEventListener('scroll', updateCompactState, { passive: true })
    mobileQuery.addEventListener('change', handleMediaChange)
    updateCompactState()

    return () => {
      window.removeEventListener('scroll', updateCompactState)
      mobileQuery.removeEventListener('change', handleMediaChange)
    }
  }, [gizmoActions])

  useEffect(() => {
    if (!moduleMenuOpen) return

    const handlePointerDown = (event: PointerEvent) => {
      if (moduleMenuRef.current?.contains(event.target as Node)) return
      setModuleMenuOpen(false)
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setModuleMenuOpen(false)
    }

    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)

    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [moduleMenuOpen])

  const displayName = profile?.full_name?.trim() || null
  const organizationId = searchParams.get('orgId')
  const organizationHref = (path: string) =>
    organizationId ? `${path}?orgId=${encodeURIComponent(organizationId)}` : path
  const hasUser = isLoggedIn
  const normalizedPath = (pathname || '').toLowerCase()
  const isAdminContext = normalizedPath.startsWith('/admin')
  const isSettingsContext = normalizedPath === '/settings' || normalizedPath.startsWith('/settings/')
  const isDashboardLanding = normalizedPath === '/dashboard-v1'
  const isObHome = normalizedPath === '/ob'
  const isEbHome = normalizedPath === '/eb'
  const isTuHome = normalizedPath === '/tu'
  const isMoistureHome = normalizedPath === '/fuktsakerhet'
  const isTasksHome = normalizedPath === '/uppdrag'
  const isObContext = normalizedPath.includes('/ob')
  const isEbContext = normalizedPath.includes('/eb')
  const isTuContext = normalizedPath.includes('/tu')
  const isMoistureContext = isMoistureHome || normalizedPath.startsWith('/fuktsakerhet/')
  const isTasksContext = isTasksHome || normalizedPath.startsWith('/uppdrag/')
  const showModuleSwitcher =
    hasUser &&
    !isDashboardLanding &&
    (isObContext ||
      isEbContext ||
      isTuContext ||
      isMoistureContext ||
      isTasksContext ||
      normalizedPath.startsWith('/inspections'))
  const modules = [
    {
      code: 'ÖB',
      label: 'Överlåtelsebesiktning',
      description: 'ÖB / insida och utsida',
      href: organizationHref('/ob'),
      active: isObContext || normalizedPath.startsWith('/inspections'),
    },
    {
      code: 'EB',
      label: 'Entreprenadbesiktning',
      description: 'EB / projekt och utlåtanden',
      href: '/eb',
      active: isEbContext,
    },
    {
      code: 'TU',
      label: 'Tekniska utredningar',
      description: 'TU / uppdrag och utlåtanden',
      href: organizationHref('/tu'),
      active: isTuContext,
    },
    {
      code: 'FS',
      label: 'Fuktsäkerhet',
      description: 'Fuktsäkerhet / uppdrag och underlag',
      href: organizationHref('/fuktsakerhet'),
      active: isMoistureContext,
    },
    {
      code: 'GZ',
      label: 'Gizmo',
      description: 'Gizmo / projekt, uppgifter och uppföljning',
      href: '/uppdrag',
      active: isTasksContext,
    },
  ]
  const activeModule = modules.find((module) => module.active) ?? null

  const logoHref = isAdminContext
    ? '/admin'
    : isDashboardLanding
      ? '/'
      : isSettingsContext || isObHome || isEbHome || isTuHome || isMoistureHome || isTasksHome
        ? '/dashboard-v1'
        : isEbContext
          ? '/eb'
          : isTuContext
            ? organizationHref('/tu')
            : isMoistureContext
              ? organizationHref('/fuktsakerhet')
              : isTasksContext
                ? '/uppdrag'
                : isObContext || normalizedPath.startsWith('/inspections')
                  ? organizationHref('/ob')
                  : '/'
  const logoSrc = isAdminContext || isDashboardLanding ? '/landing/Hushub-check2.png' : '/report-assets/BesiktApp.png'
  const logoAlt = isAdminContext || isDashboardLanding ? 'HusHub' : 'BesiktApp'
  const srLabel = isAdminContext ? 'HusHub Admin' : isDashboardLanding ? 'HusHub' : 'BesiktApp'

  const handleLogout = async () => {
    await supabase.auth.signOut()
    router.replace('/login')
    router.refresh()
  }

  const actions = (
        <div className={gizmoActions ? 'gizmo-lobby-account-actions' : 'flex items-center justify-end gap-2'}>
          {showModuleSwitcher ? (
            <div ref={moduleMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setModuleMenuOpen((current) => !current)}
                className={gizmoActions ? 'gizmo-lobby-account-control gizmo-lobby-module-button' : `inline-flex items-center justify-center gap-1.5 rounded-full border border-emerald-200 bg-white px-3 text-xs font-semibold text-emerald-800 shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:bg-emerald-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 md:h-10 md:px-4 md:text-sm ${
                  isMobileCompact ? 'h-8 px-2' : 'h-10'
                }`}
                aria-label="Välj modul"
                aria-expanded={moduleMenuOpen}
                aria-haspopup="menu"
                title="Välj modul"
              >
                <LayoutGrid size={isMobileCompact ? 14 : 16} aria-hidden strokeWidth={2.25} />
                {activeModule && !gizmoActions ? (
                  <span className="inline-flex min-w-7 items-center justify-center rounded-full bg-emerald-700 px-1.5 py-0.5 text-[11px] font-bold leading-none text-white">
                    {activeModule.code}
                  </span>
                ) : null}
                <span className={gizmoActions ? 'gizmo-lobby-module-label' : 'hidden sm:inline'}>Moduler</span>
              </button>

              {moduleMenuOpen ? (
                <div
                  role="menu"
                  className={gizmoActions ? 'gizmo-lobby-module-menu' : 'absolute right-0 top-full mt-2 w-72 overflow-hidden rounded-lg border border-emerald-100 bg-white py-1 text-left shadow-xl ring-1 ring-black/5'}
                >
                  {modules.map((module) => (
                    <Link
                      key={module.href}
                      href={module.href}
                      role="menuitem"
                      onClick={() => setModuleMenuOpen(false)}
                      className={gizmoActions ? 'gizmo-lobby-module-item' : `block px-4 py-3 transition hover:bg-emerald-50 ${
                        module.active ? 'bg-emerald-50 text-emerald-950' : 'text-gray-900'
                      }`}
                      aria-current={module.active ? 'page' : undefined}
                    >
                      <span className="flex items-center justify-between gap-3">
                        <span className="block text-sm font-semibold">{module.label}</span>
                        <span
                          className={`inline-flex min-w-8 items-center justify-center rounded-full px-2 py-0.5 text-xs font-bold ${gizmoActions ? '' :
                            module.active ? 'bg-emerald-700 text-white' : 'bg-gray-100 text-gray-600'
                          }`}
                        >
                          {module.code}
                        </span>
                      </span>
                      <span className="mt-0.5 block text-xs text-gray-500">{module.description}</span>
                    </Link>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
          {hasUser ? (
            <Link
              href={organizationHref('/settings')}
              aria-label="Öppna profil och inställningar"
              title={displayName ? `Profil och inställningar – ${displayName}` : 'Profil och inställningar'}
              className={gizmoActions ? 'gizmo-lobby-account-control' : `inline-flex items-center justify-center rounded-full border border-gray-200 bg-white text-gray-600 shadow-sm transition hover:-translate-y-0.5 hover:bg-gray-50 hover:text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 md:h-10 md:w-10 ${
                isMobileCompact ? 'h-8 w-8' : 'h-10 w-10'
              }`}
            >
              <UserRound size={isMobileCompact ? 15 : 18} aria-hidden strokeWidth={2.1} />
            </Link>
          ) : null}
          <button
            onClick={handleLogout}
            className={gizmoActions ? 'gizmo-lobby-account-control' : `inline-flex items-center justify-center rounded-full bg-gradient-to-b from-rose-400 to-red-600 p-[3px] shadow-[0_10px_18px_-10px_rgba(185,28,28,0.95)] transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_14px_20px_-10px_rgba(185,28,28,0.95)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500 focus-visible:ring-offset-2 md:h-10 md:w-10 ${
              isMobileCompact ? 'h-8 w-8' : 'h-10 w-10'
            }`}
            type="button"
            aria-label="Logga ut"
            title="Logga ut"
          >
            {gizmoActions ? <Power size={18} aria-hidden /> : <span className="flex h-full w-full items-center justify-center rounded-full bg-white ring-1 ring-red-200/70 shadow-inner">
              <Power
                size={isMobileCompact ? 15 : 18}
                aria-hidden
                className="text-red-500"
                strokeWidth={2.25}
              />
            </span>}
          </button>
        </div>
  )

  if (gizmoActions && renderGizmo) return renderGizmo(displayName || email || undefined, hasUser ? actions : null)
  if (gizmoActions) return hasUser ? actions : null
  return (
    <header
      data-app-topbar="true"
      className={`sticky top-0 z-50 border-b border-black/5 bg-white/90 backdrop-blur-sm transition-[transform,box-shadow] duration-200 ease-out md:translate-y-0 ${
        isMobileCompact ? '-translate-y-full shadow-none' : 'translate-y-0'
      }`}
    >
      <div
        className={`mx-auto grid w-full max-w-6xl grid-cols-3 items-center px-3 transition-[height,padding] duration-200 ease-out md:h-14 md:px-6 ${
          isMobileCompact ? 'h-11 shadow-sm' : 'h-14'
        }`}
      >
        <div className="min-w-0">
          <Link href={logoHref} className="inline-flex max-w-full items-center gap-2 text-sm font-medium text-gray-800 transition hover:text-gray-900">
            <Image src={logoSrc} alt={logoAlt} width={148} height={36}
              className={`w-auto object-contain transition-[height] duration-200 ease-out md:h-8 ${isMobileCompact ? 'h-6' : 'h-8'}`} />
            {isAdminContext || isDashboardLanding ? <span className={`font-semibold tracking-tight text-stone-900 transition-all duration-200 md:text-2xl ${isMobileCompact ? 'text-lg' : 'text-2xl'}`}>HusHub</span> : null}
            <span className="sr-only">{srLabel}</span>
          </Link>
        </div>

        <div className="min-w-0 px-3 text-center">
          <ActiveOrganizationSwitcher isLoggedIn={hasUser} displayName={displayName} email={email} compact={isMobileCompact} />
        </div>
        {actions}
      </div>
    </header>
  )
}
