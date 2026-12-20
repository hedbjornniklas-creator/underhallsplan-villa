'use client'

import { useSyncExternalStore, type ReactNode } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'
import Topbar from '@/components/Topbar'
import { gizmoLobbyUrl } from '@/lib/tasks/lobbyNavigation'
import { GizmoLobbyShell, GizmoUnreadKey } from './GizmoLobby'
import './uppdrag-theme.css'

function subscribeToStorage(notify: () => void) {
  window.addEventListener('storage', notify)
  return () => window.removeEventListener('storage', notify)
}

function SectionHeader({ current, unreadKey }: { current: boolean; unreadKey: string }) {
  // Reuse the last known count instead of loading the entire task list on every project.
  const unread = useSyncExternalStore(subscribeToStorage, () => {
    try {
      const last = sessionStorage.getItem(unreadKey)
      return last && /^\d+$/.test(last) ? Number(last) : undefined
    } catch { return undefined }
  }, () => undefined)

  return <div className="uppdrag-scope print:hidden">
    <Topbar layout="gizmo-actions" renderGizmo={(user, controls) =>
      <GizmoLobbyShell navigationOnly view={current ? 'current' : 'action_cases'} preview={false}
        user={user} unread={unread} accountControls={controls}
        onView={view => window.location.assign(gizmoLobbyUrl(view))}
        onTodo={() => window.location.assign(gizmoLobbyUrl('current', 'filter=unread'))} />
    } />
  </div>
}

export default function GizmoNavigation({ children, unreadKey }: { children: ReactNode; unreadKey: string }) {
  const path = usePathname()
  const embed = useSearchParams().get('embed')
  const nested = path !== '/uppdrag' && embed !== '1' && embed !== 'true'
  return <GizmoUnreadKey.Provider value={unreadKey}>
    {nested && <SectionHeader key={path} current={path.startsWith('/uppdrag/fragor/')} unreadKey={unreadKey} />}
    {children}
  </GizmoUnreadKey.Provider>
}
