import type { CustomerPlanning } from './customerPlanning'
// @ts-expect-error Node strip-types tests require the explicit extension.
import { billingBasisRemaining, billingNet, billingPosted, billingTotals, type BillingWorkspace } from './billingFlow.ts'
// @ts-expect-error Node strip-types tests require the explicit extension.
import { choiceRows, choiceCostLine } from './customerChoiceCosting.ts'
// @ts-expect-error Node strip-types tests require the explicit extension.
import { calculationMargin, workItemCost } from './workSums.ts'
import type { timeOutcome } from './projectTime'

export function economyOverview(data: BillingWorkspace, approved: boolean, planning?: CustomerPlanning | null) {
  const { flow } = data
  const base = approved && data.baseFixedGrossOre !== null ? billingNet(data.baseFixedGrossOre,25) : null
  const additions = new Map<string,{title:string; amount:number; cost:number | null; billed:number}>()
  for (const part of data.candidates) {
    const a = part.addition
    // The total belongs to the order, not to each installment.
    if (!a || additions.has(a.orderId) || part.customerVatRate === undefined) continue
    const lines = choiceRows(planning?.costing?.[a.optionId], a.optionId).map(choiceCostLine)
    const cost = workItemCost({costLines:lines, lumpSum:null})
    additions.set(a.orderId, { title:a.title, amount:billingNet(a.totalOre,part.customerVatRate),
      cost:lines.length && !cost.partial ? cost.amountOre : null, billed:0 })
  }
  const entries = new Map(flow.entries.map(e => [e.id,e]))
  const agreements = new Map(flow.agreements.map(a => [a.id,a]))
  const costs = new Map(flow.costs.map(c => [c.id,c]))
  const purchases = new Map<string,{title:string; billed:number; discount:number; fee:number; complete:boolean}>()
  let baseBilled=0, otherBilled=0, billed=0, review=0
  for (const basis of flow.bases) {
    if (basis.status === 'cancelled') continue
    const check = data.invoiceStatus?.checks[basis.id]
    const draft = flow.fortnoxDrafts?.find(d => d.basisId === basis.id)
    const matching = check && draft?.number && check.number === draft.number && check.state !== 'cancelled'
      && check.amountChanged === false && (check.netOre === undefined || check.netOre === billingTotals(basis.lines).netOre)
    if (check && !matching) { review++; continue }
    if (!check && draft?.number && basis.lines.some(l => billingBasisRemaining(flow,basis.id,l.id))) review++
    for (const line of basis.lines) {
      const net = billingPosted(flow,basis.id,line.id) +
        (matching && check.booked && check.sent ? billingBasisRemaining(flow,basis.id,line.id) : 0)
      if (!net) continue
      billed += net
      const entry = entries.get(line.entryId)
      const origin = entry?.creditsEntryId ? entries.get(entry.creditsEntryId) : entry
      const agreement = origin && agreements.get(origin.agreementId)
      const order = agreement?.addition && additions.get(agreement.addition.orderId)
      const supplier = origin?.costId && costs.get(origin.costId)?.supplier
      if (supplier) {
        const row = purchases.get(supplier.targetKey) ?? { title:supplier.targetTitle || agreement?.title || 'Inköp', billed:0, discount:0, fee:0, complete:true }
        row.billed += net
        const price = line.details?.price
        if (!price || net !== line.netOre || line.details?.partial) row.complete = false
        else { row.discount += price.discountOre; row.fee += price.feeOre }
        purchases.set(supplier.targetKey,row)
      } else if (order) order.billed += net
      else if (agreement?.group === 'base' && agreement.mode === 'fixed') baseBilled += net
      else otherBilled += net
    }
  }
  const orders = [...additions.values()]
  const fixed = base === null && !orders.length ? null : orders.reduce((s,o)=>s+o.amount,base ?? 0)
  const fixedBilled = orders.reduce((s,o)=>s+o.billed,baseBilled)
  return { base, baseBilled, orders, fixed, fixedBilled, purchases:[...purchases.values()], otherBilled, billed, review }
}

// The project home only needs totals and the most recent user action, not the ledger or invoices.
export function projectBillingSummary(data: BillingWorkspace) {
  const { base, baseBilled, orders, billed, review } = economyOverview(data, true)
  const latest = data.history.filter(event => !event.operation.startsWith('fortnox_draft_') || event.operation === 'fortnox_draft_ready')
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0]
  return {
    // The calling view still has to check whether the base version is signed.
    baseCandidate: base, baseBilled, billed, review,
    additions: orders.length ? orders.reduce((sum, order) => sum + order.amount, 0) : null,
    additionsBilled: orders.reduce((sum, order) => sum + order.billed, 0),
    latest: latest ? { operation: latest.operation, at: latest.at } : null,
  }
}

export function projectPerformance(overview: ReturnType<typeof economyOverview> | null,
  baseCost: number | null, purchases: number | null, labor: ReturnType<typeof timeOutcome>) {
  const parts = [
    ...(overview && overview.base !== null
      ? [{title:'Grundavtal',amount:overview.base,billed:overview.baseBilled,cost:baseCost}] : []),
    ...(overview?.orders ?? []),
  ]
  const targetCost = parts.length ? parts.reduce<number | null>((sum,p)=>
    sum === null || p.cost === null ? null : sum+p.cost,0) : null
  const target = calculationMargin(overview?.fixed ?? null,targetCost)
  const spent = purchases !== null && labor?.knownCost != null
    ? purchases + labor.knownCost : null
  const actual = calculationMargin(overview && !overview.review ? overview.billed : null,spent)
  return {parts,targetCost,target,spent,actual}
}
