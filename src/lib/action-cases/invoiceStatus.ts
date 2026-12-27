import type { BillingFlow, BillingFortnoxDraft, DraftCheck, InvoiceStatus } from './billingFlow'
import type { createSupabaseAdminClient } from '../supabase/admin'

type StoredCheck = DraftCheck & { reference: string; checkedAt: string; retry?: boolean }
export type StatusRow = {
  tenant_id: string; customer_number: string; checks: Record<string, StoredCheck> | null
  cursor_at: string | null; failed_at: string | null
}
export function readyInvoices(flow: BillingFlow) {
  const invoiced = new Set(flow.invoices.flatMap(i => i.lines.map(l => l.basisId)))
  return flow.fortnoxDrafts?.filter(d => d.stage === 'ready' && !invoiced.has(d.basisId)) ?? []
}
export function matches(d: BillingFortnoxDraft, cache: StatusRow) {
  return d.customerNumber === cache.customer_number && d.tenantId === cache.tenant_id
}
function previous(d: BillingFortnoxDraft, cache: StatusRow) {
  const c = cache.checks?.[d.basisId]
  return c && c.reference === d.reference && c.number === d.number && matches(d, cache) ? c : undefined
}

export function visibleChecks(drafts: BillingFortnoxDraft[], cache: StatusRow | null): InvoiceStatus {
  const checks: Record<string, DraftCheck> = {}
  for (const draft of drafts) {
    const saved = cache && previous(draft, cache)
    if (!saved) continue
    const { number, booked, sent, netOre, state, attachment, amountChanged, checkedAt } = saved
    checks[draft.basisId] = { number, booked, sent, netOre, state, attachment, amountChanged, checkedAt }
  }
  return {
    checks, pending: Object.keys(checks).length < drafts.length,
    failedAt: cache?.failed_at ?? undefined, lastCheck: cache?.cursor_at ?? undefined,
  }
}

// Only after the caller has authorized access to this project's own ledger.
export async function readInvoiceStatus(db: ReturnType<typeof createSupabaseAdminClient>, org: string, project: string, flow: BillingFlow) {
  const drafts = readyInvoices(flow)
  if (!drafts.length) return undefined
  const result = await db.from('gizmo_invoice_status_targets')
    .select('tenant_id,customer_number,checks,failed_at,cursor_at')
    .eq('org_id', org).eq('action_case_id', project).maybeSingle()
  if (result.error) return { checks: {}, pending: false, failedAt: new Date().toISOString() }
  return result.data ? visibleChecks(drafts, result.data) : undefined
}

export function pickChecks(drafts: BillingFortnoxDraft[], cache: StatusRow, changed: Set<string>, now: number, force: boolean) {
  const checks: Record<string, StoredCheck> = {}
  const queue: { draft: BillingFortnoxDraft; rank: number; time: number }[] = []
  for (const draft of drafts) {
    if (!matches(draft, cache)) continue
    const saved = previous(draft, cache)
    if (saved) checks[draft.basisId] = saved
    const time = saved ? Date.parse(saved.checkedAt) : 0
    const closed = saved && (saved.state === 'cancelled' || saved.booked && saved.sent)
    const update = changed.has(draft.number)
    if (force || !saved || saved.retry || update || now - time >= (closed ? 86400000 : 600000)) {
      if (saved) checks[draft.basisId] = { ...saved, retry: true }
      queue.push({ draft, rank: !saved ? 0 : saved.retry || update ? 1 : !closed ? 2 : 3, time })
    }
  }
  return { checks, queue: queue.sort((a,b) => a.rank - b.rank || a.time - b.time).map(item => item.draft) }
}
