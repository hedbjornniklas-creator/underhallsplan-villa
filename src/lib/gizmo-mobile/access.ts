import 'server-only'
import { requireModuleAccess, requireProductAccess } from '@/lib/access/server'
import { getProjectSwitchOptions } from '@/lib/action-cases/projectSwitcherServer'
import { requireOrganizationContext } from '@/lib/organizations/administration'

// Resolve the active membership again on every request. Never select an
// organization, user or project list based on a client-supplied identity.
export async function requireTimeAccount() {
  const { profileId, organization } = await requireOrganizationContext()
  await requireProductAccess('dashboard')
  const { identity } = await requireModuleAccess({
    productKey: 'dashboard',
    moduleKey: 'tasks',
    scopeType: 'organization',
    scopeId: organization.id,
  })
  if (identity.profileId !== profileId) throw new Error('UNAUTHORIZED')
  const names = identity.fullName?.trim().split(/\s+/) ?? []
  return {
    orgId: organization.id,
    profileId,
    scope: `org:${organization.id}:user:${profileId}`,
    company: organization.name,
    initials: names.filter((_, i) => i === 0 || i === names.length - 1)
      .map(name => name.charAt(0)).join('').toLocaleUpperCase('sv-SE') || '–',
  }
}

export async function timeProjects(orgId: string) {
  const options = await getProjectSwitchOptions({ orgId })
  return options.filter(({ status }) => status !== 'completed' && status !== 'cancelled')
    .map(({ id, title }) => ({ id, title }))
}
