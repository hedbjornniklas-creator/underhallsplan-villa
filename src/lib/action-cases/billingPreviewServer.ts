import 'server-only'
import { applyBillingCommand, billingDraftEligible, billingErrors, billingFail, billingTotals, type BillingWorkspace } from './billingFlow'
import { billingOriginals } from './billingOriginals'
import { renderBillingPdf } from './billingPdfServer'
import { previewUnsavedDraft } from './fortnoxDraftServer'

// Use the same validation, prices, PDF and original-file allowlist as the final
// reservation. applyBillingCommand returns a clone; never persist this projection.
export async function projectBillingPreview(ctx: Parameters<typeof billingOriginals>[0], caseId: string,
  current: BillingWorkspace, request: Record<string, unknown>) {
  if (!current.canManage || current.cancelled) billingFail('FORBIDDEN')
  if (current.revision !== request.revision || current.contextHash !== request.contextHash) billingFail('STALE')
  const command = request.command as Record<string, unknown>
  if (command?.operation !== 'reserve_basis') billingFail()
  const now = new Date().toISOString()
  const flow = applyBillingCommand(current.flow, command, current, now)
  const data = { ...current, flow }
  const basis = flow.bases.find(b => b.id === command.id) ?? billingFail('NOT_FOUND')
  const eligible = !!(ctx.isOrgAdmin && current.fortnoxDraftEnabled && billingDraftEligible(flow, basis))
  const { options } = await billingOriginals(ctx, caseId, data, basis)
  const pdf = await renderBillingPdf(ctx, caseId, data, { ...basis, exportedAt: now }, [])
  const result = { pdf: Buffer.from(pdf).toString('base64'), options, eligible, ...billingTotals(basis.lines) }
  if (!eligible || request.includeDraft !== true) return result
  try {
    const draft = await previewUnsavedDraft(ctx, caseId, basis.id, data)
    return { ...result, draft }
  } catch (error) {
    // An unavailable integration must not block a standalone basis.
    return { ...result, draftError: billingErrors[error instanceof Error ? error.message : ''] || 'Kunde inte hämta uppgifter från Fortnox.' }
  }
}
