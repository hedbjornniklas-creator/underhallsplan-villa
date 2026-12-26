import 'server-only'
import { createHash, randomUUID } from 'node:crypto'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { getFortnoxDraftAccess } from '@/lib/fortnox/server'
import { fortnoxInvoiceDraft } from '@/lib/fortnox/invoiceDraft'
import { readFortnoxDirectoryCustomer } from '@/lib/fortnox/provider'
import { billingDraftEligible, billingFail, billingTotals, fortnoxDraftProjectPattern, type BillingFortnoxDraft, type BillingWorkspace } from './billingFlow'
import { getBillingFlow, saveFortnoxDraftStep } from './billingFlowServer'
import { renderBillingPdf } from './billingPdfServer'
import { administrationUuid } from './projectCompletion'

type Context = { orgId: string; userId: string; isOrgAdmin: boolean }
const lease = () => Date.now() + 120_000
const clean = (s: string) => s.trim().replace(/\s+/gu, ' ').toLowerCase()

export async function projectFortnoxDraft(ctx: Context, caseId: string, basisId: string, payload: Record<string, unknown>) {
  if (!ctx.isOrgAdmin || !administrationUuid(basisId)) billingFail('FORBIDDEN')
  return handleDraft(ctx, caseId, basisId, payload, await getBillingFlow(ctx, caseId))
}

// Only for a server-calculated, unsaved basis. The caller cannot choose an operation.
export async function previewUnsavedDraft(ctx: Context, caseId: string, basisId: string, data: BillingWorkspace) {
  if (!ctx.isOrgAdmin || !administrationUuid(basisId)) billingFail('FORBIDDEN')
  return handleDraft(ctx, caseId, basisId, { operation: 'preview', revision: data.revision, contextHash: data.contextHash }, data)
}

async function handleDraft(ctx: Context, caseId: string, basisId: string, payload: Record<string, unknown>, data: BillingWorkspace) {
  if (!data.fortnoxDraftEnabled || !data.canManage || data.cancelled || data.flow.economyClosed) billingFail('FORBIDDEN')
  const statusOnly = payload.operation === 'status'
  if (!statusOnly && (payload.revision !== data.revision || payload.contextHash !== data.contextHash)) billingFail('STALE')
  const basis = data.flow.bases.find(b => b.id === basisId) ?? billingFail('NOT_FOUND')
  const saved = data.flow.fortnoxDrafts?.find(d => d.basisId === basisId)
  // List views can read a confirmed link, never create, reconcile or change a draft.
  if (statusOnly && saved?.stage !== 'ready') billingFail('DRAFT_INVALID')
  const checking = payload.operation === 'reconcile' || statusOnly
  if (checking && (!saved || !['creating', 'attaching', 'ready'].includes(saved.stage) ||
      data.flow.invoices.some(i => i.lines.some(l => l.basisId === basisId)))) billingFail('DRAFT_INVALID')
  if (saved && ((!checking && saved.stage === 'ready') || saved.busyUntil > Date.now())) billingFail('DRAFT_LOCKED')
  // An expired upload has not reached POST /invoices. Replacing the claim
  // changes its reference, so a delayed first worker can no longer advance.
  const prior = saved?.stage === 'uploading' ? undefined : saved
  if (saved && !prior) data.flow.fortnoxDrafts = data.flow.fortnoxDrafts!.filter(d => d !== saved)
  if (!prior && !billingDraftEligible(data.flow, basis)) billingFail('DRAFT_INVALID')
  const recipientChanged = basis.recipient !== data.recipient
  if (!data.billingCustomerId || basis.issuer !== data.issuer ||
      (recipientChanged && !prior && clean(basis.recipient) !== clean(data.projectCustomerName ?? ''))) billingFail('DRAFT_CUSTOMER')
  const db = createSupabaseAdminClient()
  const { data: customer, error } = await db.from('organization_customers')
    .select('name,fortnox_customer_number,fortnox_tenant_id')
    .eq('org_id', ctx.orgId).eq('id', data.billingCustomerId).eq('is_active', true).maybeSingle()
  if (error || !customer?.fortnox_customer_number || !customer.fortnox_tenant_id) billingFail('DRAFT_CUSTOMER')
  const access = await getFortnoxDraftAccess(ctx.orgId, { tenantId: customer.fortnox_tenant_id })
  if (access.profileId !== ctx.userId || access.tenantId !== customer.fortnox_tenant_id) billingFail('FORBIDDEN')
  const remote = await readFortnoxDirectoryCustomer(access.accessToken, customer.fortnox_customer_number)
  // A basis created before the customer link can contain the project's original customer name.
  const previous = basis.recipient.trim()
  const alias = previous.match(/^[^()\r\n]+ \(([^()\r\n]+)\)$/u)?.[1]
  if (remote.number !== customer.fortnox_customer_number ||
      clean(remote.name) !== clean(customer.name) || clean(data.recipient.split('\n')[0]) !== clean(customer.name) ||
      (recipientChanged && clean(alias ?? previous) !== clean(customer.name)) ||
      (prior && (prior.customerNumber !== remote.number || prior.tenantId !== access.tenantId))) billingFail('DRAFT_CUSTOMER')

  const totals = billingTotals(basis.lines)
  const vatRate = basis.lines[0].vatRate
  const api = fortnoxInvoiceDraft(access.accessToken)
  if (statusOnly) {
    if (!prior || prior.stage !== 'ready') billingFail('DRAFT_INVALID')
    return { completed: await api.completed({ ...prior, ...totals, vatRate }) }
  }
  if (checking && prior) {
    const target = { ...prior, ...totals, vatRate }
    const number = prior.number || await api.find(target)
    const check = await api.inspect({ ...target, number })
    // Never replace a file or mark anything invoiced here. Only resolve a lost receipt in Gizmo.
    if (prior.stage === 'ready' || check.amountChanged || check.state === 'cancelled' ||
        (check.attachment !== 'original' && check.attachment !== 'external')) return check
    const next = structuredClone(data.flow)
    const matched = next.fortnoxDrafts!.find(d => d.basisId === basisId)!
    Object.assign(matched, { number, stage: 'ready', busyUntil: 0 })
    if (check.attachment === 'external') matched.externalAttachment = true
    await saveFortnoxDraftStep(ctx, caseId, data, next, basisId, 'reconciled')
    return { ...check, updated: true }
  }
  const resume = prior?.stage === 'year_rejected' || prior?.stage === 'invoice_rejected'
  // An internal Gizmo project number is not necessarily a Fortnox project number.
  let linkedProject = ''
  if (!prior || resume) {
    const link = await db.from('gizmo_fortnox_project_links').select('project_number')
      .eq('org_id', ctx.orgId).eq('tenant_id', access.tenantId).eq('case_id', caseId).maybeSingle()
    if (link.error || (link.data && (typeof link.data.project_number !== 'string' ||
        !fortnoxDraftProjectPattern.test(link.data.project_number)))) billingFail('DRAFT_PROJECT')
    linkedProject = link.data?.project_number ?? ''
  }
  const selection = createHash('sha256').update(JSON.stringify([ctx.orgId, caseId, basisId, data.revision, data.contextHash,
    access.tenantId, data.billingCustomerId, remote.number, remote.name, prior?.reference, prior?.stage,
    basis.recipient, data.recipient, linkedProject])).digest('hex')
  if (payload.operation === 'preview') return {
    selection, customerName: remote.name, customerNumber: remote.number,
    destination: createHash('sha256').update(JSON.stringify([ctx.orgId, caseId, access.tenantId, data.billingCustomerId, remote.number, remote.name, linkedProject])).digest('hex'),
    companyName: access.companyName,
    projectNumber: linkedProject || prior?.projectNumber || '', projectLinked: Boolean(linkedProject),
    previousRecipient: recipientChanged ? previous : undefined,
    description: prior?.description ?? [basis.projectTitle, basis.title].join(', ').replace(/\s+/gu, ' ').slice(0, 130) + ', enligt bifogad specifikation',
    retry: Boolean(prior), resume, ...totals, vatRate,
  }
  if (payload.operation !== (resume ? 'resume' : prior ? 'retry' : 'create') || payload.confirmed !== true || payload.selection !== selection) billingFail('STALE')
  if (recipientChanged && payload.confirmRecipient !== true) billingFail('DRAFT_CUSTOMER')
  const projectNumber = payload.projectNumber === undefined ? linkedProject || prior?.projectNumber || '' : payload.projectNumber
  if (typeof projectNumber !== 'string' || (projectNumber && !fortnoxDraftProjectPattern.test(projectNumber)) ||
      (linkedProject && projectNumber !== linkedProject) || (prior && !resume && projectNumber !== (prior.projectNumber ?? ''))) {
    billingFail('DRAFT_PROJECT')
  }
  const flow = structuredClone(data.flow)
  const frozen = flow.bases.find(b => b.id === basisId)!
  let draft: BillingFortnoxDraft
  let pdfBytes: Uint8Array | undefined
  if (prior) {
    draft = flow.fortnoxDrafts!.find(d => d.basisId === basisId)!
    draft.archiveFileId ??= await api.resolveArchiveFileId(draft.fileId, basisId)
    if (draft.stage === 'creating' || resume) {
      draft.number = await api.find({ ...draft, ...totals, vatRate }, resume)
      draft.stage = draft.number ? 'attaching' : 'creating'
      if (!draft.number) draft.projectNumber = projectNumber || undefined
    }
    // Consume a confirmed rejection under the revision lock before another POST can run.
    draft.busyUntil = lease()
    await saveFortnoxDraftStep(ctx, caseId, data, flow, basisId, draft.stage === 'creating' ? 'creating' : 'retry')
  } else {
    const { description, originals } = payload
    if (typeof description !== 'string' || !description.trim() || description.length > 200 || /[\r\n]/.test(description) ||
      !Array.isArray(originals) || originals.length > 100 || originals.some(k => typeof k !== 'string' || k.length > 200)) billingFail()
    frozen.status = 'exported'
    frozen.exportedAt ??= new Date().toISOString()
    const pdfBasis = recipientChanged ? { ...frozen, recipient: remote.name } : frozen
    pdfBytes = await renderBillingPdf(ctx, caseId, data, pdfBasis, originals)
    draft = { basisId, reference: 'GZ' + randomUUID().replaceAll('-', '').slice(0, 22), description: description.trim(),
      projectNumber: projectNumber || undefined,
      customerNumber: remote.number, tenantId: access.tenantId, fileId: '', number: '', stage: 'uploading', busyUntil: lease() }
    flow.fortnoxDrafts ??= []
    flow.fortnoxDrafts.push(draft)
    // Only the winner of this revision check may start an external write.
    await saveFortnoxDraftStep(ctx, caseId, data, flow, basisId, 'uploading')
  }

  async function advance(stage: BillingFortnoxDraft['stage'] | 'upload_failed' | 'attachment_failed', patch: Partial<BillingFortnoxDraft> = {}) {
    const fresh = await getBillingFlow(ctx, caseId)
    const next = structuredClone(fresh.flow)
    const current = next.fortnoxDrafts?.find(d => d.basisId === basisId)
    if (!current || current.reference !== draft.reference || current.stage !== draft.stage || current.busyUntil !== draft.busyUntil) billingFail('STALE')
    if (stage === 'creating' && (fresh.contextHash !== data.contextHash || fresh.billingCustomerId !== data.billingCustomerId)) billingFail('SOURCE_CHANGED')
    if (stage === 'upload_failed') next.fortnoxDrafts = next.fortnoxDrafts!.filter(d => d !== current)
    else Object.assign(current, patch, { stage: stage === 'attachment_failed' ? 'attaching' : stage })
    await saveFortnoxDraftStep(ctx, caseId, fresh, next, basisId, stage)
    draft = current
  }
  if (!prior) {
    try {
      const upload = await api.upload(pdfBytes!, basisId)
      await advance('creating', upload)
    } catch (error) {
      await advance('upload_failed')
      throw error
    }
  }
  if (draft.stage === 'creating' && (!prior || resume)) {
    // Only a known rejection is retryable. A lost response remains lookup-only.
    try {
      const number = await api.create({ ...draft, ...totals, vatRate })
      await advance('attaching', { number, busyUntil: lease() })
    } catch (error) {
      if (error instanceof Error && (error.message === 'BILLING_DRAFT_YEAR' || error.message === 'BILLING_DRAFT_REJECTED')) {
        await advance(error.message === 'BILLING_DRAFT_YEAR' ? 'year_rejected' : 'invoice_rejected', { busyUntil: 0 })
        throw error
      }
      await advance('creating', { busyUntil: 0 }).catch(() => undefined)
      billingFail('DRAFT_UNKNOWN')
    }
  }
  try {
    await api.attach({ ...draft, ...totals, vatRate })
    await advance('ready', { busyUntil: 0 })
  } catch (error) {
    await advance('attachment_failed', { busyUntil: 0 })
    throw error
  }
  return { number: draft.number }
}
