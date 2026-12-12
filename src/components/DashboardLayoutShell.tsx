'use client'

import React from 'react'
import { usePathname, useSearchParams } from 'next/navigation'
import Topbar from '@/components/Topbar'
import OrganizationContextProvider from '@/components/organizations/OrganizationContextProvider'
import SessionAccessGuard from '@/components/auth/SessionAccessGuard'

export default function DashboardLayoutShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const embed = searchParams.get('embed')
  const isEmbed = embed === '1' || embed === 'true'

  const isLandingPage = pathname === '/'
  const isGizmoLobby = pathname === '/uppdrag'
  const isUppdrag = isGizmoLobby || pathname.startsWith('/uppdrag/')

  if (isLandingPage) return <OrganizationContextProvider><main className="min-h-screen bg-white">{children}</main></OrganizationContextProvider>

  if (isEmbed) {
    return <OrganizationContextProvider><main className="min-h-screen bg-white"><SessionAccessGuard>{children}</SessionAccessGuard></main></OrganizationContextProvider>
  }

  return (
    <OrganizationContextProvider><div className="flex min-h-screen bg-gray-50 print:block print:min-h-0 print:bg-white">
      <div className={`flex min-h-0 flex-1 flex-col print:block print:min-h-0${isUppdrag ? ' min-w-0' : ''}`}>
        {!isGizmoLobby && <div className="print:hidden">
          <Topbar />
        </div>}
        <main className="min-h-0 flex-1 overflow-auto print:block print:min-h-0 print:overflow-visible">
          <SessionAccessGuard>{children}</SessionAccessGuard>
        </main>
      </div>
    </div></OrganizationContextProvider>
  )
}
