import { authLoginUrl } from '@/lib/auth/returnPath'
import { currentAuthReturnPath } from '@/lib/auth/serverRecovery'
import { redirect } from 'next/navigation'
import TaskDashboardClient from '@/components/tasks/TaskDashboardClient'
import Topbar from '@/components/Topbar'
import { parseGizmoLobbyView } from '@/lib/tasks/lobbyNavigation'
import { requireModuleAccess } from '@/lib/access/server'
import { requireOrgContext } from '@/lib/assignments/server'
import { getTaskWorkspace } from '@/lib/tasks/server'
import type { TaskWorkspace } from '@/lib/tasks/contracts'
import { getActionCaseWorkspace } from '@/lib/action-cases/server'
import type { ActionCaseWorkspace } from '@/lib/action-cases/contracts'

export const dynamic = 'force-dynamic'

export default async function TasksPage({ searchParams }: { searchParams: Promise<{ view?: string; task?: string; embed?: string }> }) {
  const query = await searchParams
  let initialWorkspace: TaskWorkspace | null = null
  let initialError: string | null = null
  let initialActionCases: ActionCaseWorkspace | null = null
  let initialActionCasesError: string | null = null

  try {
    const context = await requireOrgContext()
    await requireModuleAccess({
      productKey: 'dashboard',
      moduleKey: 'tasks',
      scopeType: 'organization',
      scopeId: context.orgId,
    })
    const [tasks, projects] = await Promise.all([
      getTaskWorkspace({ orgId: context.orgId, userId: context.userId, isOrgAdmin: context.role === 'admin' }),
      getActionCaseWorkspace({ orgId: context.orgId, userId: context.userId, isOrgAdmin: context.role === 'admin' })
        .then(workspace => ({ workspace, error: null }))
        .catch((error: unknown) => ({ workspace: null, error: error instanceof Error && error.message === 'ACTION_CASES_SCHEMA_REQUIRED'
          ? 'Kör databasmigrationen för åtgärdsärenden för att aktivera vyn.'
          : 'Kunde inte läsa åtgärdsärendena just nu.' })),
    ])
    initialWorkspace = tasks
    initialActionCases = projects.workspace
    initialActionCasesError = projects.error
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    if (message === 'UNAUTHORIZED') redirect(authLoginUrl(await currentAuthReturnPath('/uppdrag')))
    initialError = message === 'TASKS_SCHEMA_REQUIRED'
      ? 'Gizmos databasmigration behöver köras innan sidan kan användas.'
      : 'Kunde inte läsa uppgifterna just nu.'
  }

  const embedded = query.embed === '1' || query.embed === 'true'
  return <TaskDashboardClient initialWorkspace={initialWorkspace} initialError={initialError} initialActionCases={initialActionCases} initialActionCasesError={initialActionCasesError}
    initialView={parseGizmoLobbyView(query.view, query.task)} initialTaskId={query.task}
    accountControls={embedded ? null : <Topbar layout="gizmo-actions" />} />
}
