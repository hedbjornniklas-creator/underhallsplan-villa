import { authLoginUrl } from '@/lib/auth/returnPath'
import { currentAuthReturnPath } from '@/lib/auth/serverRecovery'
import { notFound, redirect } from 'next/navigation'
import ActionCaseProject from '@/components/tasks/ActionCaseProject'
import UppdragScope from '@/components/tasks/UppdragScope'
import { requireOrgContext } from '@/lib/assignments/server'
import { requireModuleAccess } from '@/lib/access/server'
import { startProjectWorkspace } from '@/lib/action-cases/server'
import { getProjectSchedule } from '@/lib/action-cases/projectScheduleServer'
import { getCustomerOfferWorkspace } from '@/lib/action-cases/customerOffersServer'
import { getProjectQuestionList } from '@/lib/action-cases/projectQuestionsServer'
import { getTaskPeople } from '@/lib/tasks/server'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { parseProjectView } from '@/lib/action-cases/projectNavigation'
import { readOrganizationBranding } from '@/lib/organizations/companyProfile'
import { getProjectSwitchOptions } from '@/lib/action-cases/projectSwitcherServer'

export const dynamic = 'force-dynamic'

export default async function ProjectPage({ params, searchParams }: {
  params: Promise<{ caseId: string }>
  searchParams: Promise<{ view?: string; question?: string }>
}) {
  const { caseId } = await params
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(caseId)) notFound()
  const org = await requireOrgContext().catch(async (error: unknown) => {
    if (error instanceof Error && error.message === 'UNAUTHORIZED') redirect(authLoginUrl(await currentAuthReturnPath(`/uppdrag/${encodeURIComponent(caseId)}`)))
    throw error
  })
  await requireModuleAccess({ productKey: 'dashboard', moduleKey: 'tasks', scopeType: 'organization', scopeId: org.orgId })
  const ctx = { orgId: org.orgId, userId: org.userId }
  const projectRead = startProjectWorkspace({ ...ctx, isOrgAdmin: org.role === 'admin' }, caseId)
  const workspaceRead = projectRead.then(async start => {
    if (!start) notFound()
    const workspace = await start.workspace
    const project = workspace.cases.find(item => item.id === caseId)
    if (!project) notFound()
    return { workspace, project }
  })
  const peopleRead = getTaskPeople({ ...ctx, isOrgAdmin: org.role === 'admin' }).then((people) => ({ people, unavailable: false }))
    .catch(() => ({ people: [], unavailable: true }))
  // Both panels consume the same initial read. Later refreshes always use the live API.
  const initialSchedule = projectRead.then(start => start?.isBuildingProject ? getProjectSchedule(ctx, caseId) : null)
    .catch(() => null)
  const initialQuestionList = projectRead.then(async start => {
    if (!start?.isBuildingProject) return null
    const query = await searchParams
    const view = query.view || 'overview'
    if (view !== 'overview' && (view !== 'questions' || query.question)) return null
    const list = await getProjectQuestionList(ctx, caseId, peopleRead.then(result => result.people))
    return { caseId, list }
  }).catch(() => null)
  const db = createSupabaseAdminClient()
  const [{ workspace, project }, offerResult, peopleResult, organization, profile, company, projectOptions] = await Promise.all([
    workspaceRead,
    projectRead.then(start => start?.isBuildingProject ? getCustomerOfferWorkspace(ctx, caseId) : null).then((data) => ({ data, error: null })).catch(() => ({
      data: null, error: 'Offertuppgifterna kunde inte hämtas. Försök igen. Kalkyl och filer är fortfarande tillgängliga.',
    })),
    peopleRead,
    db.from('organizations').select('name').eq('id', org.orgId).maybeSingle(),
    db.from('profiles').select('full_name,email,phone').eq('id', org.userId).maybeSingle(),
    readOrganizationBranding(org.orgId).then((data) => ({ data, unavailable: false })).catch(() => ({ data: null, unavailable: true })),
    getProjectSwitchOptions(ctx).then(projects => ({ projects, error: null }))
      .catch(() => ({ projects: [], error: 'Projektlistan kunde inte hämtas.' })),
  ])
  const fileLibraryPilot = org.role === 'admin' && project.fileLibraryPilot === true
  return <UppdragScope><div className="gizmo-workspace">
    {peopleResult.unavailable && <p className="mx-auto max-w-7xl px-6 py-3 text-sm" role="alert">Kontaktlistan kunde inte hämtas. Mottagare kan fortfarande anges manuellt.</p>}
    {company.unavailable && project.isBuildingProject !== false && <p className="mx-auto max-w-7xl px-6 py-3 text-sm" role="alert">Entreprenörens företagsuppgifter kunde inte hämtas. De kan fyllas i under Avtal.</p>}
    <ActionCaseProject key={`${caseId}:${project.isBuildingProject}`} caseId={caseId} initialWorkspace={workspace} initialOffer={offerResult.data} initialOfferError={offerResult.error} projectOptions={projectOptions.projects} projectOptionsError={projectOptions.error}
      initialQuestionList={initialQuestionList} initialSchedule={initialSchedule} canEnableBuildingProject={project.canEnableBuildingProject}
      initialView={parseProjectView((await searchParams).view, fileLibraryPilot)} fileLibraryPilot={fileLibraryPilot} people={peopleResult.people} issuerName={company.data?.name ?? organization.data?.name ?? ''} replyEmail={profile.data?.email ?? ''}
      contractorSource={{ companyName: company.data?.name ?? organization.data?.name ?? '',
        organizationNumber: company.data?.organizationNumber ?? '', street: company.data?.address ?? '',
        postalCode: company.data?.postalCode ?? '', city: company.data?.city ?? '',
        contactName: profile.data?.full_name ?? '', mobile: profile.data?.phone ?? '', email: profile.data?.email ?? '' }} />
  </div></UppdragScope>
}
