import { redirect } from 'next/navigation'
import TimeApp from '@/components/gizmo-mobile/TimeApp'
import { requireTimeAccount, timeProjects } from '@/lib/gizmo-mobile/access'
import { authLoginUrl } from '@/lib/auth/returnPath'
import { authRecoveryReason } from '@/lib/auth/serverRecovery'

export const dynamic = 'force-dynamic'

const route = '/gizmo-mobil/projekt'

async function loadProjects() {
  const { orgId, scope, company, initials } = await requireTimeAccount()
  return { scope, company, initials, projects: await timeProjects(orgId) }
}

function ProjectStatus({ message }: { message: string }) {
  return (
    <main className="mx-auto max-w-md bg-white px-5 py-10 text-[#252a2d]">
      <h1 className="text-2xl font-extrabold">Gizmo Mobil</h1>
      <p className="my-4" role="status">{message}</p>
      <form action={route} method="get">
        <button className="min-h-12 w-full rounded-lg bg-[#252a2d] font-bold text-white" type="submit">
          Försök igen
        </button>
      </form>
    </main>
  )
}

export default async function ProjectTimePage() {
  let data
  try {
    data = await loadProjects()
  } catch (error) {
    if (error instanceof Error && error.message === 'UNAUTHORIZED') redirect(authLoginUrl(route))
    return <ProjectStatus message={authRecoveryReason(error) === 'forbidden'
      ? 'Ditt konto saknar åtkomst till Gizmo. Kontakta företagets administratör.'
      : 'Det gick inte att läsa in dina projekt just nu.'} />
  }

  // Even when the last project has closed, the user's history and running
  // clock must remain reachable. TimeApp prevents new work without a project.
  return <TimeApp key={data.scope} {...data} demo={false} />
}
