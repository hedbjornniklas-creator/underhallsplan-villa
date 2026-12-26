// @ts-expect-error Shared with Node strip-types tests.
import { billingBasisRemaining, billingCostCharge, billingEntryBalance, billingSameSource, billingTotals, type BillingEntry, type BillingFlow, type BillingSupplierSource, type SupplierQueueRow } from '../action-cases/billingFlow.ts'
import type { SupplierInvoice, SupplierInvoiceBasisLink } from './contracts'

export const supplierBillingLabels = {
  unhandled: 'Ej hanterad', ready: 'Att fakturera', reserved: 'I underlag', partial: 'Delvis fakturerad',
  invoiced: 'Fakturerad', finished: 'Fakturerad / rest avstådd', fixed: 'Ingår i fast pris', excluded: 'Ingen extra kunddebitering',
  review: 'Behöver stämmas av', legacy: 'Stäm av äldre underlag', historical: 'Äldre underlag avstämt',
  waived: 'Debitering avstådd', settled: 'Ingen debitering kvar', void: 'Makulerad',
}
export type SupplierBillingStatus = keyof typeof supplierBillingLabels
export type SupplierBillingReference = { id: string; title: string; reserved?: boolean; linkedDraft?: boolean; invoices: { number: string; date: string; kind: 'invoice' | 'credit' }[] }
export type SupplierBillingProgress = {
  status: SupplierBillingStatus; needsHandling: boolean; availableOre: number | null; reservedOre: number; invoicedOre: number
  hasCredits: boolean; hasReserved: boolean; bases: SupplierBillingReference[]
  hasAvailable?: boolean; issue?: string
  customerGrossOre?: number
  priceEntryId?: string
}
export type SupplierInvoiceBillingProgress = SupplierBillingProgress & { rows: Record<string, SupplierBillingProgress> }

function customerPrice(entry: BillingEntry, editable: boolean) {
  const netOre = entry.netOre - entry.waivedOre - (entry.adjustedOre ?? 0)
  return {
    customerGrossOre: billingTotals([{ netOre, vatRate: entry.vatRate }]).grossOre,
    ...(editable && netOre !== 0 ? { priceEntryId: entry.id } : {}),
  }
}

export function billingPendingBases(flow: BillingFlow) {
  return flow.bases.filter(b => b.status !== 'cancelled' && !b.historical && b.lines.some(l => billingBasisRemaining(flow, b.id, l.id) !== 0))
}

function progress(status: SupplierBillingStatus, patch: Partial<SupplierBillingProgress> = {}): SupplierBillingProgress {
  return { status, needsHandling: ['unhandled', 'ready', 'reserved', 'partial', 'review', 'legacy'].includes(status),
    availableOre: null, reservedOre: 0, invoicedOre: 0, hasCredits: false, hasReserved: false, bases: [], ...patch }
}

/** Read-only projection. Unknown prices and old PDF links are never treated as invoice registrations. */
export function supplierInvoiceBillingProgress(invoice: SupplierInvoice, caseId: string, flow: BillingFlow,
  links: SupplierInvoiceBasisLink[] = [], sources?: BillingSupplierSource[], queue?: ReadonlyMap<string, SupplierQueueRow>): SupplierInvoiceBillingProgress {
  const rows: Record<string, SupplierBillingProgress> = {}
  const origin = (entryId: string): string | null => {
    const seen = new Set<string>()
    while (!seen.has(entryId)) {
      seen.add(entryId)
      const e = flow.entries.find(e => e.id === entryId)
      if (!e) return null
      if (e.costId) return e.costId
      if (!e.creditsEntryId && !e.dependsOn) return null
      entryId = e.creditsEntryId || e.dependsOn!
    }
    return null
  }
  for (const [index, row] of invoice.allocations.filter(a => a.caseId === caseId).entries()) {
    const key = row.id || `unlinked:${index}`
    if (invoice.approvalStatus === 'void') { rows[key] = progress('void'); continue }
    const legacy = links.filter(l => l.invoiceId === invoice.id && l.allocationId === row.id)
    if (legacy.length || sources?.some(s => s.invoiceId === invoice.id && s.allocationId === row.id && s.legacy)) {
      rows[key] = progress(flow.legacyConfirmed ? 'historical' : 'legacy', { bases: [...new Set(legacy.map(l => l.basisId))].map(id => ({ id, title: `Äldre underlag ${id.slice(0, 8)}`, invoices: [] })) })
      continue
    }
    const queued = row.id ? queue?.get(invoice.id + ':' + row.id) : undefined
    if (queued?.preview && queued.source.revision === invoice.revision) {
      const availableOre = queued.preview.netOre - queued.preview.waivedOre
      rows[key] = progress('ready', { availableOre, hasAvailable: true, hasCredits: availableOre < 0,
        ...customerPrice(queued.preview, !flow.economyClosed) })
      continue
    }
    const cost = row.id ? flow.costs.find(c => c.supplier?.invoiceId === invoice.id && c.supplier.allocationId === row.id) : undefined
    const agreement = flow.agreements.find(a => a.id === cost?.agreementId)
    if (agreement?.mode === 'fixed' || !cost && row.customerBilling?.mode === 'fixed') { rows[key] = progress('fixed', { availableOre: 0 }); continue }
    if (!cost && row.customerBilling?.mode === 'none') { rows[key] = progress('excluded', { availableOre: 0 }); continue }
    const entries = cost ? flow.entries.filter(e => !e.superseded && origin(e.id) === cost.id) : []
    if (cost?.waived && !entries.length) { rows[key] = progress('waived', { availableOre: 0 }); continue }
    const balances = entries.map(e => billingEntryBalance(flow, e))
    const reservedOre = balances.reduce((s, b) => s + b.reservedOre, 0), invoicedOre = balances.reduce((s, b) => s + b.invoicedOre, 0)
    const availableOre = balances.reduce((s, b) => s + b.availableOre, 0)
    const entryIds = new Set(entries.map(e => e.id))
    const bases = flow.bases.filter(b => b.status !== 'cancelled' && b.lines.some(l => entryIds.has(l.entryId))).map(b => ({
      reserved: b.lines.some(l => entryIds.has(l.entryId) && billingBasisRemaining(flow, b.id, l.id) !== 0),
      linkedDraft: flow.fortnoxDrafts?.some(d => d.basisId === b.id && d.stage === 'ready'),
      id: b.id, title: b.title, invoices: flow.invoices.filter(i => i.lines.some(l => l.basisId === b.id && b.lines.some(bl => bl.id === l.lineId && entryIds.has(bl.entryId))))
        .map(i => ({ number: i.number, date: i.date, kind: i.kind })),
    }))
    const hasCredits = entries.some(e => e.netOre < 0), posted = balances.some(b => b.invoicedOre !== 0)
    const open = balances.some(b => b.availableOre !== 0 || b.reservedOre !== 0 || b.blocked)
    let incomplete = !cost || !cost.reviewed || !entries.length || balances.some(b => b.blocked)
    if (cost && agreement) {
      try {
        incomplete ||= billingCostCharge(cost, agreement) !== flow.entries.filter(e => e.costId === cost.id && !e.superseded).reduce((s, e) => s + e.netOre - (e.adjustedOre ?? 0), 0)
      } catch { incomplete = true }
      if (cost.supplier && sources) incomplete ||= !billingSameSource(sources.find(s => s.key === cost.supplier!.key), cost.supplier)
    }
    const status: SupplierBillingStatus = posted ? open || incomplete ? 'partial' : entries.some(e => e.waivedOre !== 0) ? 'finished' : 'invoiced'
      : balances.some(b => b.reservedOre !== 0) ? 'reserved'
      : incomplete ? cost || row.customerBilling?.mode === 'pending' ? 'review' : 'unhandled'
      : balances.some(b => b.availableOre !== 0) ? 'ready' : entries.some(e => e.waivedOre !== 0) ? 'waived' : 'settled'
    // Show the total agreed price, never a partial outstanding balance or a correction chain.
    const price = !incomplete && entries.length === 1 && entries[0].costId === cost?.id
      ? customerPrice(entries[0], status === 'ready' && !flow.economyClosed) : {}
    rows[key] = progress(status, { ...price, availableOre: incomplete ? null : availableOre, reservedOre, invoicedOre, hasCredits, hasReserved: balances.some(b => b.reservedOre !== 0), bases,
      hasAvailable: !incomplete && balances.some(b => b.availableOre !== 0), issue: incomplete ? queued?.issues[0] : undefined })
  }
  const parts = Object.values(rows), relevant = parts.filter(p => !['fixed', 'excluded', 'waived', 'settled', 'void'].includes(p.status))
  const posted = parts.some(p => p.bases.some(b => b.invoices.length)), needsHandling = parts.some(p => p.needsHandling)
  const status: SupplierBillingStatus = invoice.approvalStatus === 'void' ? 'void' : !parts.length ? 'excluded'
    : posted ? needsHandling ? 'partial' : parts.some(p => p.status === 'finished') ? 'finished' : 'invoiced'
    : relevant.some(p => p.status === 'legacy') ? 'legacy' : relevant.some(p => p.status === 'reserved') ? 'reserved'
    : relevant.some(p => p.status === 'review') ? 'review' : relevant.some(p => p.status === 'unhandled') ? 'unhandled'
    : relevant.some(p => p.status === 'ready') ? 'ready' : parts.every(p => p.status === 'fixed') ? 'fixed'
    : relevant.some(p => p.status === 'historical') ? 'historical' : parts.every(p => p.status === 'waived') ? 'waived'
    : parts.every(p => p.status === 'settled') ? 'settled' : 'excluded'
  const references = new Map<string, SupplierBillingReference>()
  for (const b of parts.flatMap(p => p.bases)) {
    const previous = references.get(b.id)
    if (!previous || b.reserved) references.set(b.id, b)
  }
  return { ...progress(status), needsHandling, availableOre: parts.some(p => p.availableOre === null) ? null : parts.reduce((s, p) => s + p.availableOre!, 0),
    reservedOre: parts.reduce((s, p) => s + p.reservedOre, 0), invoicedOre: parts.reduce((s, p) => s + p.invoicedOre, 0), hasCredits: parts.some(p => p.hasCredits), hasReserved: parts.some(p => p.hasReserved),
    bases: [...references.values()], rows }
}
