import 'server-only'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { administrationUuid, normalizeInvoiceBasis } from '@/lib/action-cases/projectCompletion'
import { getSupplierInvoiceWorkspace } from './server'
import type { ProjectInvoiceWorkspace, SupplierInvoiceBasisLink } from './contracts'
import { projectInvoiceCustomerPrices } from './economy'
import { billingSourceContext } from '../action-cases/billingFlowSources'
import { billingSupplierDefaults, billingSupplierQueue, billingValidateFlow, emptyBillingFlow } from '../action-cases/billingFlow'
import { supplierInvoiceBillingProgress } from './billingProgress'
import { readInvoiceStatus } from '../action-cases/invoiceStatus'
import { confirmedBasisKeys } from '../action-cases/billingFlow'

type Context = { orgId: string; userId: string }
function checked(error: { code?: string; message?: string } | null) {
  if (!error) return
  if (['42P01', '42703', '42883', 'PGRST202', 'PGRST205'].includes(error.code || '')) throw new Error('INVOICE_SCHEMA_REQUIRED')
  throw new Error(error.message?.match(/INVOICE_[A-Z_]+|PROJECT_ADMIN_[A-Z_]+|BILLING_[A-Z_]+/)?.[0] || 'INVOICE_FAILED')
}
export async function getProjectSupplierInvoiceContext(ctx: Context, caseId: string) {
  if (!administrationUuid(caseId)) throw new Error('INVOICE_INVALID')
  const result = await createSupabaseAdminClient().rpc('project_supplier_invoice_context', { p_org: ctx.orgId, p_case: caseId, p_actor: ctx.userId })
  checked(result.error)
  return result.data as Pick<ProjectInvoiceWorkspace, 'invoiceImports' | 'userId' | 'status' | 'targets' | 'projectExclusionsAvailable' | 'rowBillingAvailable'>
}
export async function getProjectSupplierInvoices(ctx: Context, caseId: string): Promise<ProjectInvoiceWorkspace> {
  const project = await getProjectSupplierInvoiceContext(ctx, caseId), all = await getSupplierInvoiceWorkspace(ctx), db = createSupabaseAdminClient()
  let customerPrices: ProjectInvoiceWorkspace['customerPrices']
  let billingCandidates: ProjectInvoiceWorkspace['billingCandidates']
  let billing: ReturnType<typeof billingSourceContext> | undefined
  if (project.projectExclusionsAvailable) {
    const pricing = await db.rpc('read_project_billing_flow', { p_org: ctx.orgId, p_case: caseId, p_actor: ctx.userId })
    if (pricing.error && !['42P01', '42883', 'PGRST202', 'PGRST205'].includes(pricing.error.code || '')) checked(pricing.error)
    if (!pricing.error) {
      customerPrices = projectInvoiceCustomerPrices(project.targets, pricing.data?.source)
      billing = billingSourceContext(pricing.data?.source, ctx.userId, pricing.data?.body?.agreements)
      if (project.rowBillingAvailable) billingCandidates = billing.candidates.filter(c => c.group !== 'separate')
    }
  }
  const links: SupplierInvoiceBasisLink[] = []
  for (let offset = 0; ; offset += 500) {
    const result = await db.from('supplier_invoice_basis_sources').select('invoice_id,allocation_id,basis_id,line_id,customer_net_ore,agreement')
      .eq('org_id', ctx.orgId).eq('action_case_id', caseId).order('invoice_id').order('allocation_id').range(offset, offset + 499)
    checked(result.error)
    const page = result.data ?? []
    links.push(...page.map(r => ({ invoiceId: r.invoice_id, allocationId: r.allocation_id, basisId: r.basis_id, lineId: r.line_id, customerNetOre: Number(r.customer_net_ore), agreement: r.agreement })))
    if (page.length < 500) break
  }
  const flow = await db.from('action_case_billing_flows').select('revision,body').eq('org_id', ctx.orgId).eq('action_case_id', caseId).maybeSingle()
  if (flow.error && !['42P01', 'PGRST205'].includes(flow.error.code || '')) checked(flow.error)
  const billingClaims: NonNullable<ProjectInvoiceWorkspace['billingClaims']> = []
  if (flow.data?.revision) for (let offset = 0; ; offset += 500) {
    const claims = await db.from('action_case_billing_supplier_claims').select('invoice_id,allocation_id,protected')
      .eq('org_id', ctx.orgId).eq('action_case_id', caseId).order('invoice_id').order('allocation_id').range(offset, offset + 499)
    checked(claims.error)
    const page = claims.data ?? []
    billingClaims.push(...page.map(r => ({ invoiceId: r.invoice_id, allocationId: r.allocation_id, protected: r.protected === true })))
    if (page.length < 500) break
  }
  const invoices = all.invoices.filter(i => i.allocations.some(a => a.caseId === caseId) || i.projectExclusions?.some(e => e.caseId === caseId))
  const ledger: unknown = flow.error ? null : flow.data ? flow.data.body : emptyBillingFlow()
  if (ledger !== null) billingValidateFlow(ledger)
  const queue = ledger && billing ? new Map(billingSupplierQueue(ledger, billing).map(row => [row.source.key, row])) : undefined
  const billingProgress = ledger ? Object.fromEntries(invoices.map(i => [i.id, supplierInvoiceBillingProgress(i, caseId, ledger, links, billing?.suppliers, queue)])) : undefined
  const billingDefaults = ledger && project.rowBillingAvailable ? Object.fromEntries([...billingSupplierDefaults(ledger)]
    .map(([key, a]) => [key, { markupPercent: a.markupPercent!, vatRate: a.vatRate, evidence: a.evidence }])) : undefined
  const status = ledger && billing ? await readInvoiceStatus(db, ctx.orgId, caseId, ledger) : undefined
  return { ...project, billingDefaults, ...(customerPrices ? { customerPrices } : {}), ...(billingCandidates ? { billingCandidates } : {}), ...(billingProgress ? { billingProgress } : {}), invoices, links, billingFlowActive: Boolean(flow.data?.revision), billingClaims,
    ...(status && { confirmedBases: Array.from(confirmedBasisKeys(caseId, status)), statusPending: status.pending,
      statusFailedAt: status.failedAt, statusLastCheck: status.lastCheck }) }
}
export async function createProjectSupplierBasis(ctx: Context, caseId: string, value: Record<string, unknown>) {
  await getProjectSupplierInvoiceContext(ctx, caseId)
  if (!administrationUuid(value.id) || !administrationUuid(value.requestId) || value.confirmed !== true || !Array.isArray(value.sources) || value.sources.length < 1 || value.sources.length > 100) throw new Error('INVOICE_INVALID')
  const sources = value.sources.map(raw => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('INVOICE_INVALID')
    const s = raw as Record<string, unknown>
    for (const key of ['invoiceId', 'allocationId', 'lineId']) if (!administrationUuid(s[key])) throw new Error('INVOICE_INVALID')
    if (!Number.isSafeInteger(s.revision) || Number(s.revision) < 1 || typeof s.markupPercent !== 'number' || !Number.isFinite(s.markupPercent) || s.markupPercent < 0 || s.markupPercent > 1000 || Math.abs(s.markupPercent * 100 - Math.round(s.markupPercent * 100)) > .00001 || ![0, 6, 12, 25].includes(Number(s.vatRate)) || typeof s.vatRate !== 'number' || typeof s.description !== 'string' || !s.description.trim() || s.description.length > 1500 || typeof s.agreement !== 'string' || !s.agreement.trim() || s.agreement.length > 1000) throw new Error('INVOICE_INVALID')
    if (s.part !== undefined && !['combined', 'labour', 'material'].includes(String(s.part))) throw new Error('INVOICE_INVALID')
    return { invoiceId: s.invoiceId, allocationId: s.allocationId, lineId: s.lineId, revision: s.revision, part: s.part ?? 'combined', markupPercent: s.markupPercent, vatRate: s.vatRate, description: s.description.trim(), agreement: s.agreement.trim() }
  })
  const request = { id: value.id, requestId: value.requestId, confirmed: true, body: normalizeInvoiceBasis(value.body), sources }
  const result = await createSupabaseAdminClient().rpc('create_supplier_invoice_basis', { p_org: ctx.orgId, p_case: caseId, p_actor: ctx.userId, p_request: request })
  checked(result.error)
  return result.data as { id: string; revision: number }
}
