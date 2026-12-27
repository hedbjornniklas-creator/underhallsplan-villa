import 'server-only'
import { getBillingFlow } from '../action-cases/billingFlowServer'
import { billingSupplierQueue, confirmedBasisKeys } from '../action-cases/billingFlow'
import { readInvoiceStatus } from '../action-cases/invoiceStatus'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { supplierInvoiceBillingProgress } from './billingProgress'
import { confirmedBillingWork, projectInvoiceWorkStatus, reservedDrafts, type RegisterWork } from './listView'
import type { SupplierInvoice } from './contracts'

// One authorized billing snapshot per project. Only return the derived stages to the company register.
export async function registerWork(ctx: { orgId: string; userId: string }, invoices: SupplierInvoice[]) {
  const work: RegisterWork = {}
  const confirmed = new Set<string>()
  const groups = new Map<string, SupplierInvoice[]>()
  for (const invoice of invoices) {
    work[invoice.id] = { revision: invoice.revision, projects: {} }
    for (const id of new Set(invoice.allocations.map(a => a.caseId))) {
      if (!groups.has(id)) groups.set(id, [])
      groups.get(id)!.push(invoice)
    }
  }
  const projects = Array.from(groups)
  for (let start = 0; start < projects.length; start += 4) {
    await Promise.all(projects.slice(start, start + 4).map(async ([id, group]) => {
      try {
        const data = await getBillingFlow({ userId: ctx.userId, orgId: ctx.orgId }, id)
        const status = await readInvoiceStatus(createSupabaseAdminClient(), ctx.orgId, id, data.flow)
        for (const key of confirmedBasisKeys(id, status)) confirmed.add(key)
        const queue = new Map(billingSupplierQueue(data.flow, data).map(r => [r.source.key, r]))
        const revisions = new Map(data.suppliers.map(s => [s.invoiceId, s.revision]))
        for (const invoice of group) {
          if (revisions.get(invoice.id) !== invoice.revision) continue
          const progress = supplierInvoiceBillingProgress(invoice, id, data.flow, [], data.suppliers, queue)
          const row = work[invoice.id]
          row.projects[id] = projectInvoiceWorkStatus(invoice, id, progress).key
          if (row.projects[id] === 'reserved') {
            const ids = reservedDrafts(progress)
            if (ids.length) (row.drafts ??= {})[id] = ids
          }
        }
      } catch {
        // An inaccessible or unavailable project cannot prove completion. Keep the invoice in review.
      }
    }))
  }
  return confirmedBillingWork(work, confirmed)
}
