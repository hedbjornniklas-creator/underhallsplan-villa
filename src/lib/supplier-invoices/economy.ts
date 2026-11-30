import type { ProjectInvoiceTarget, ProjectInvoiceWorkspace } from './contracts'
// @ts-expect-error Shared Node strip-types tests require the extension.
import { normalizeContractPricing, contractFixedAmount, contractRowAmount } from '../action-cases/contractPricing.ts'
// @ts-expect-error Shared Node strip-types tests require the extension.
import { normalizeProjectCustomerPricing, customerPricingParts } from '../action-cases/projectCustomerPricing.ts'
// @ts-expect-error Shared Node strip-types tests require the extension.
import { normalizeChoiceOffer, choiceOfferForEditing } from '../action-cases/choiceOffer.ts'
// @ts-expect-error Shared Node strip-types tests require the extension.
import { displayedCustomerAmount } from '../action-cases/customerPresentation.ts'

type Json = Record<string, unknown>
const object = (value: unknown): Json => value && typeof value === 'object' && !Array.isArray(value) ? value as Json : {}
const rows = (value: unknown): Json[] => Array.isArray(value) ? value.map(object) : []
// This is a read-only quoted-price comparison, not approval or billing eligibility.
export function projectInvoiceCustomerPrices(targets: ProjectInvoiceTarget[], source: unknown): NonNullable<ProjectInvoiceWorkspace['customerPrices']> {
  const raw = object(source), frozen = object(raw.frozen), locked = Object.keys(frozen).length > 0
  const document = locked ? object(frozen.snapshot) : object(raw.draft)
  const summary = (grossOre: number | null, label: string) => ({ netOre: displayedCustomerAmount(grossOre, 'excl'), label })
  const termsPrice = (terms: unknown, label: string) => {
    const p = normalizeProjectCustomerPricing(terms), parts = customerPricingParts(p)
    if (parts.some(p => p.charge.status === 'awaiting')) return summary(null, 'Pris inväntas')
    if (parts.some(p => p.charge.mode !== 'fixed')) return summary(null, parts.every(p => p.charge.mode === 'budget') ? 'Planeringsbudget, inte fast kundpris' : 'Löpande eller blandat pris')
    return summary(parts.every(p => p.charge.fixedOre !== null) ? parts.reduce((s, p) => s + p.charge.fixedOre!, 0) : null, label)
  }
  return Object.fromEntries(targets.map(target => {
    let price = summary(null, 'Kundpris saknas')
    try {
      if (target.kind === 'item') {
        const p = document.contractPricing ? normalizeContractPricing(document.contractPricing) : null
        const row = p?.rows.find(r => r.sourceItemId === target.id)
        const label = locked ? 'Fast pris i sparad avtals-/offertversion' : 'Fast kundpris i utkast'
        if (row?.projectPricing) price = termsPrice(row.projectPricing.terms, label)
        else if (row && p) price = p.mode === 'fixed' || p.mode === 'mixed' && row.kind === 'fixed'
          ? summary(contractRowAmount(p, row), label) : summary(null, p.budget ? 'Planeringsbudget, inte fast kundpris' : 'Löpande räkning')
        else if (!locked) {
          const live = rows(raw.prices).find(r => r.id === target.id)
          if (live?.terms) price = termsPrice(live.terms, label)
        }
      } else {
        const choice = rows(raw.choices).find(r => r.id === target.id)
        if (choice) {
          const offer = choice.offer ? normalizeChoiceOffer(choice.offer) : choiceOfferForEditing({ budgetOre: typeof choice.budgetOre === 'number' ? choice.budgetOre : null }), p = offer.pricing
          price = p.mode === 'fixed' ? summary(offer.priceNeutral ? 0 : contractFixedAmount(p), offer.kind === 'change' ? 'Fast pris på ÄTA-underlaget' : 'Offererat fast pris, inte beställningsbekräftelse')
            : summary(null, p.budget ? 'Planeringsbudget, inte fast kundpris' : 'Löpande eller blandat pris')
        }
      }
    } catch { /* Incomplete legacy prices stay unknown, never zero or a live replacement for a locked price. */ }
    return [target.id, price]
  }))
}
export function invoiceContribution(customerNetOre: number | null | undefined, costNetOre: number, hasCosts: boolean) {
  if (customerNetOre == null || !hasCosts) return { contributionOre: null, marginPercent: null }
  const contributionOre = customerNetOre - costNetOre
  return { contributionOre, marginPercent: customerNetOre > 0 ? contributionOre / customerNetOre * 100 : null }
}
