import { redirect } from 'next/navigation'
import TimeApp from '@/components/gizmo-mobile/TimeApp'
import { requireModuleAccess, requireProductAccess } from '@/lib/access/server'
import { getProjectSwitchOptions } from '@/lib/action-cases/projectSwitcherServer'
import { authLoginUrl } from '@/lib/auth/returnPath'
import { authRecoveryReason } from '@/lib/auth/serverRecovery'
import { requireOrganizationContext } from '@/lib/organizations/administration'

export const dynamic = 'force-dynamic'

const route = '/gizmo-mobil/projekt'

async function loadProjects() {
  // Read an existing membership only. The assignment setup flow can provision one.
  const { profileId, organization } = await requireOrganizationContext()
  await requireProductAccess('dashboard')
  const { identity } = await requireModuleAccess({
    productKey: 'dashboard',
    moduleKey: 'tasks',
    scopeType: 'organization',
    scopeId: organization.id,
  })
  if (identity.profileId !== profileId) throw new Error('UNAUTHORIZED')

  const options = await getProjectSwitchOptions({ orgId: organization.id })
  const names = identity.fullName?.trim().split(/\s+/) ?? []
  return {
    scope: `org:${organization.id}:user:${profileId}`,
    company: organization.name,
    initials: names.filter((_, i) => i === 0 || i === names.length - 1)
      .map(name => name.charAt(0)).join('').toLocaleUpperCase('sv-SE') || '–',
    projects: options.filter(({ status }) => status !== 'completed' && status !== 'cancelled')
      .map(({ id, title }) => ({ id, title })),
  }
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

  if (!data.projects.length) {
    return <ProjectStatus message={`Det finns inga aktiva projekt i ${data.company}.`} />
  }
  return <TimeApp key={data.scope} {...data} demo={false} />
}
