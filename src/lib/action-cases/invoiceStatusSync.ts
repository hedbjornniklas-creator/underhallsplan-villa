import 'server-only'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { getLeasedInvoiceStatusToken } from '@/lib/fortnox/server'
import { fortnoxInvoiceDraft } from '@/lib/fortnox/invoiceDraft'
import { readFortnoxDirectoryCustomer } from '@/lib/fortnox/provider'
import { billingTotals, billingValidateFlow } from './billingFlow'
import { pickChecks, readyInvoices, type StatusRow } from './invoiceStatus'

type Lease = StatusRow & {
  action_case_id: string; org_id: string; connection_version: number; lease_id: string; customer_name: string
}
type Request = { caseId: string; orgId: string; force: boolean }
const normalized = (name: string) => name.trim().replace(/\s+/gu, ' ').toLowerCase()

// Overlap windows; a duplicate change hint is harmless. Periodic full checks also
// cover sends and attachment replacements not reported by the list endpoint.
function since(cursor: string) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Stockholm', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).format(new Date(Date.parse(cursor) - 120000))
}

export async function syncInvoiceStatus(stopAt: number, request?: Request) {
  const db = createSupabaseAdminClient()
  const claim = await db.rpc('claim_gizmo_invoice_status', {
    p_org: request?.orgId ?? null, p_case: request?.caseId ?? null, p_force: !!request?.force,
  })
  if (claim.error) throw new Error('BILLING_DRAFT_FAILED')
  const job = claim.data as Lease | null
  if (!job) return false
  const started = Date.now(), at = new Date(started).toISOString()
  const finish = async (patch: Partial<StatusRow>, delay: number) => {
    const saved = await db.from('gizmo_invoice_status').update({
      ...patch, next_run_at: new Date(Date.now() + delay).toISOString(), lease_until: null, lease_id: null,
    }).eq('org_id', job.org_id).eq('action_case_id', job.action_case_id).eq('lease_id', job.lease_id)
      .gt('lease_until', new Date().toISOString()).select('action_case_id').single()
    if (saved.error) throw new Error('BILLING_DRAFT_FAILED')
  }
  try {
    const result = await db.from('action_case_billing_flows').select('body')
      .eq('org_id', job.org_id).eq('action_case_id', job.action_case_id).single()
    if (result.error) throw new Error('BILLING_DRAFT_FAILED')
    const flow: unknown = result.data.body
    billingValidateFlow(flow)
    const token = await getLeasedInvoiceStatusToken(job.org_id, job.tenant_id, Number(job.connection_version))
    const customer = await readFortnoxDirectoryCustomer(token, job.customer_number)
    if (customer.number !== job.customer_number || normalized(customer.name) !== normalized(job.customer_name))
      throw new Error('BILLING_DRAFT_CUSTOMER')
    const api = fortnoxInvoiceDraft(token)
    const changes = job.cursor_at && !request?.force
      ? await api.changedNumbers(job.customer_number, since(job.cursor_at)).catch(() => null) : new Set<string>()
    const { checks, queue } = pickChecks(readyInvoices(flow), job, changes ?? new Set(), started, !!request?.force)
    const bases = new Map(flow.bases.map(b => [b.id, b]))
    let failed = false, done = 0, attempts = 0
    for (const draft of queue) {
      if (Date.now() >= stopAt || attempts >= 40) break
      const basis = bases.get(draft.basisId)
      if (!basis || basis.status === 'cancelled') continue
      attempts++
      try {
        const check = await api.inspect({ ...draft, ...billingTotals(basis.lines), vatRate: basis.lines[0].vatRate })
        checks[draft.basisId] = { ...check, reference: draft.reference, checkedAt: at }
        done++
      } catch (error) {
        // A single invalid link must not prevent checks of unrelated invoices.
        failed = true
        if (!(error instanceof Error) || error.message !== 'BILLING_DRAFT_MISMATCH') break
      }
      if (attempts < queue.length) await new Promise(resolve => setTimeout(resolve, 450))
    }
    await finish({ checks, cursor_at: changes && !failed ? at : job.cursor_at, failed_at: failed || !changes ? at : null },
      done < queue.length ? 60000 : 540000)
    return true
  } catch {
    await finish({ failed_at: at }, 120000)
    throw new Error('BILLING_DRAFT_FAILED')
  }
}

export async function runInvoiceStatusBatch(stopAt: number) {
  let projects = 0
  while (Date.now() < stopAt && projects < 10 && await syncInvoiceStatus(stopAt)) projects++
  return projects
}
