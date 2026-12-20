import { authLoginUrl } from '@/lib/auth/returnPath'
import { authRecoveryReason, currentAuthReturnPath } from '@/lib/auth/serverRecovery'
import DashboardAccessRecovery from '@/components/auth/DashboardAccessRecovery'
import type { ReactNode } from 'react'
import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { requireModuleAccess } from '@/lib/access/server'
import { requireOrgContext } from '@/lib/assignments/server'
import GizmoNavigation from '@/components/tasks/GizmoNavigation'

export const metadata: Metadata = { title: 'Gizmo' }

export default async function TasksLayout({ children }: { children: ReactNode }) {
  let unreadKey: string
  try {
    const org = await requireOrgContext()
    await requireModuleAccess({
      productKey: 'dashboard',
      moduleKey: 'tasks',
      scopeType: 'organization',
      scopeId: org.orgId,
    })
    unreadKey = `gizmo:unread:${org.orgId}:${org.userId}`
  } catch (error) {
    const returnTo = await currentAuthReturnPath('/uppdrag')
    if (error instanceof Error && error.message === 'UNAUTHORIZED') {
      redirect(authLoginUrl(returnTo))
    }

    return <DashboardAccessRecovery reason={authRecoveryReason(error)} returnTo={returnTo} productLabel="Gizmo" />
  }
  return <GizmoNavigation key={unreadKey} unreadKey={unreadKey}>{children}</GizmoNavigation>
}
