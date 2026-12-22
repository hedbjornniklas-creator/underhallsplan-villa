import 'server-only'
import { createHash } from 'node:crypto'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { normalizeOrganizationCustomerIdentity, parseOrganizationCustomerInput } from '@/lib/customers/domain'
import { buildFortnoxCustomerIdentity } from '@/lib/fortnox/domain'
import { getFortnoxCustomerDirectoryAccess } from '@/lib/fortnox/server'
import { readFortnoxDirectoryCustomer, searchFortnoxDirectory } from '@/lib/fortnox/provider'
import { offerId } from './customerOffers'
import { getProjectBilling } from './projectBillingServer'
import type { FortnoxBillingMatch } from './projectBilling'

type Context = { orgId: string; userId: string; isOrgAdmin: boolean }

// Compare the fields the user actually saw and the verified tenant, not a client-supplied customer record.
function selection(tenant: string, row: Omit<FortnoxBillingMatch, 'selection'>) {
  return createHash('sha256').update(JSON.stringify([
    tenant, row.number, row.name, row.address, row.postalCode, row.city,
  ])).digest('hex')
}

export async function projectFortnoxCustomer(ctx: Context, caseId: string, body: Record<string, unknown>) {
  if (!ctx.isOrgAdmin) throw new Error('CUSTOMER_REGISTRY_FORBIDDEN')
  const workspace = await getProjectBilling(ctx, caseId)
  if (!workspace.available) throw new Error('PROJECT_BILLING_SCHEMA')
  if (!workspace.registry.organization.canManage) throw new Error('CUSTOMER_REGISTRY_FORBIDDEN')
  if (body.operation !== 'search' && body.operation !== 'link') throw new Error('FORTNOX_REQUEST_INVALID')
  const access = await getFortnoxCustomerDirectoryAccess(ctx.orgId)
  if (access.profileId !== ctx.userId) throw new Error('CUSTOMER_REGISTRY_FORBIDDEN')
  if (body.operation === 'search') {
    if (typeof body.query !== 'string') throw new Error('FORTNOX_REQUEST_INVALID')
    const rows = await searchFortnoxDirectory(access.accessToken, body.query)
    return { matches: rows.map(row => ({ ...row, selection: selection(access.tenantId, row) })) }
  }

  if (body.confirmed !== true || typeof body.number !== 'string' || typeof body.selection !== 'string' ||
      !Number.isSafeInteger(body.revision) || Number(body.revision) < 0 ||
      (body.customerId !== null && (!Number.isSafeInteger(body.customerVersion) || Number(body.customerVersion) < 1))) {
    throw new Error('FORTNOX_REQUEST_INVALID')
  }
  const requestId = offerId(body.requestId)
  const localId = body.customerId === null ? null : offerId(body.customerId)
  const customers = workspace.registry.customers
  const local = customers.find(c => c.id === localId)
  if (localId && !local?.isActive) throw new Error('PROJECT_BILLING_CUSTOMER')
  const remote = await readFortnoxDirectoryCustomer(access.accessToken, body.number)
  if (selection(access.tenantId, remote) !== body.selection) throw new Error('FORTNOX_DIRECTORY_CHANGED')
  const customerType = remote.private ? 'private' : 'business'
  const identity = normalizeOrganizationCustomerIdentity(remote.identity, customerType)
  if (local && ((local.customerType === 'private') !== remote.private ||
      (local.fortnoxCustomerNumber && local.fortnoxCustomerNumber !== remote.number) ||
      (!remote.private && !identity) ||
      (local.identityNumber && remote.identity && local.identityNumber !== identity))) {
    throw new Error('FORTNOX_DIRECTORY_CONFLICT')
  }
  if (remote.reference && /^HH[0-9A-F]{32}$/i.test(remote.reference) &&
      (!local || buildFortnoxCustomerIdentity(local.id, local.customerNumber).externalReference !== remote.reference)) {
    throw new Error('FORTNOX_DIRECTORY_CONFLICT')
  }
  const other = customers.some(c => c.id !== localId && c.fortnoxCustomerNumber !== remote.number && (
    (identity && c.identityNumber === identity && (c.customerType === 'private') === remote.private) ||
    (!local && (c.name.toLowerCase() === remote.name.toLowerCase() ||
      (remote.email && c.email?.toLowerCase() === remote.email.toLowerCase())))
  ))
  if (other) throw new Error('FORTNOX_DIRECTORY_DUPLICATE')
  const target = local ? { customerId: local.id, customerVersion: body.customerVersion } : {
    customer: parseOrganizationCustomerInput({
      customerType, identityNumber: remote.private ? null : identity,
      name: remote.name, address: remote.address, addressLine2: remote.addressLine2,
      postalCode: remote.postalCode, city: remote.city, countryCode: remote.countryCode,
      email: remote.email, invoiceSameAsCustomer: true,
    }),
  }
  const { error } = await createSupabaseAdminClient().rpc('link_action_case_fortnox_customer', {
    p_org_id: ctx.orgId, p_case_id: caseId, p_user_id: ctx.userId,
    p_tenant_id: access.tenantId, p_number: remote.number,
    p_data: { requestId, revision: body.revision, ...target },
  })
  if (error) {
    if (['PGRST202', '42883'].includes(error.code)) throw new Error('PROJECT_BILLING_SCHEMA')
    if (error.code === '23505') throw new Error('FORTNOX_DIRECTORY_DUPLICATE')
    throw new Error(error.message?.match(/^(PROJECT_BILLING_STALE|PROJECT_BILLING_CUSTOMER|CUSTOMER_REGISTRY_FORBIDDEN|FORTNOX_DIRECTORY_CONFLICT|FORTNOX_DIRECTORY_CHANGED)$/)?.[0] ?? 'PROJECT_BILLING_FAILED')
  }
  return getProjectBilling(ctx, caseId)
}
