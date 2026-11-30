'use client'
import { Info } from 'lucide-react'
import type { BillingCandidate } from '@/lib/action-cases/billingFlow'
import type { SupplierCustomerBilling } from '@/lib/supplier-invoices/customerBilling'
import { invoiceBillingSelection, invoiceRunningChoices, invoiceRunningLabel } from '@/lib/supplier-invoices/rowBilling'

type Row = { id: string; description: string; itemId: string | null; changeId?: string | null; customerBilling?: SupplierCustomerBilling }
type Props = { row: Row; candidates: BillingCandidate[]; available: boolean; disabled: boolean; expanded: boolean; defaultDescription: string; onToggle: () => void; onChange: (value: SupplierCustomerBilling) => void }

export function SupplierRowBillingSelect({ row, candidates, available, disabled, expanded, defaultDescription, onToggle, onChange }: Props) {
  const selected = invoiceBillingSelection(row.customerBilling), choices = invoiceRunningChoices(row, candidates)
  const choiceValue = (c: BillingCandidate) => `basis:${c.key}@${c.fingerprint}`
  const missing = selected.startsWith('basis:') && !choices.some(c => selected === choiceValue(c))
  return <div className="psi-row-billing">
    <label><span className="psi-cell-label">Kunddebitering</span><select className="psi-field" aria-label="Kunddebitering" aria-invalid={missing || undefined} disabled={disabled || !available && row.customerBilling?.version === 2} value={selected} onChange={e => {
      const selection = e.target.value, version = available ? 2 : 1
      if (selection.startsWith('basis:')) {
        const candidate = choices.find(c => choiceValue(c) === selection)
        if (candidate) onChange({ version: 2, mode: 'agreement', agreementKey: candidate.key, fingerprint: candidate.fingerprint })
      } else if (selection === 'fixed' || selection === 'pending') onChange({ version: 2, mode: selection })
      else if (selection === 'separate') onChange(row.customerBilling?.mode === 'separate' ? row.customerBilling : { version, mode: 'separate', description: defaultDescription, markupPercent: null, vatRate: null, evidence: '' })
      else if (selection === 'none') onChange(version === 2 ? { version: 2, mode: 'none' } : { version: 1, mode: 'none' })
      else if (selection === 'legacy') onChange({ version: 1, mode: 'agreement' })
    }}>
      {selected === 'legacy' && <option value="legacy">Enligt avtal · ej preciserat</option>}
      {(available || selected === 'fixed') && <option value="fixed">Ingår i fast pris</option>}
      {available && choices.map(c => <option key={c.key} value={choiceValue(c)}>{invoiceRunningLabel(c, choices.length > 1)}</option>)}
      {missing && <option value={selected}>Tidigare prisgrund · kontrollera</option>}
      {(available || selected === 'pending') && <option value="pending">Behöver bedömas</option>}
      <option value="none">Ingen kunddebitering</option><option value="separate">Separat vidarefakturering</option>
    </select></label>
    <button type="button" className="gizmo-text-button" aria-label={`Visa prisgrund för ${row.description || 'kostnadsdelen'}`} title="Visa prisgrund och villkor" aria-expanded={expanded} aria-controls={`psi-billing-${row.id}`} onClick={onToggle}><Info size={16} /></button>
  </div>
}

export function SupplierRowBillingDetails({ row, candidates, disabled, notice, onChange }: { row: Row; candidates: BillingCandidate[]; disabled: boolean; notice?: string; onChange: (value: SupplierCustomerBilling) => void }) {
  const value = row.customerBilling, source = value?.version === 2 && value.mode === 'agreement' ? candidates.find(c => c.key === value.agreementKey && c.fingerprint === value.fingerprint && invoiceRunningChoices(row, [c]).length) : undefined
  return <section className="psi-row-billing-details" id={`psi-billing-${row.id}`} aria-label={`Prisgrund för ${row.description || 'kostnadsdelen'}`}>
    {notice && <p className="psi-linked">{notice}</p>}
    {value?.mode === 'fixed' ? <p>Kostnaden ingår i fast pris och ger ingen extra kunddebitering. Det fasta kundpriset och betalningsplanen ändras inte.</p>
      : value?.mode === 'pending' ? <p>Kostnaden finns kvar i projektets ekonomi. Prisgrunden behöver bedömas innan kostnadsdelen kan kunddebiteras.</p>
      : value?.mode === 'none' ? <p>Intern projektkostnad utan kunddebitering.</p>
      : value?.mode === 'separate' ? <SupplierSeparateBillingFields value={value} disabled={disabled} onChange={onChange} />
      : value?.version === 2 ? source ? <><p><strong>{source.title}</strong> · {source.reference}</p><p>{source.mode === 'budget' ? 'Löpande räkning mot planeringsbudget. ' : ''}Redovisad självkostnad + {source.markupPercent} % exkl. moms. {source.conditions}</p><p>Kundöverenskommelsen kontrolleras i Fakturering innan kostnadsdelen görs fakturerbar.</p></> : <p className="psi-error">Den tidigare prisgrunden är ändrad eller passar inte längre momentet. Välj prisgrund på nytt eller markera Behöver bedömas. Ingen ny kunddebitering kan skapas med den gamla kopplingen.</p>
      : <p>Tidigare val enligt avtal eller ÄTA behålls oförändrat. Välj en uttrycklig prisgrund för att skilja fast pris från löpande debitering. Kundens överenskommelse kontrolleras i Fakturering.</p>}
  </section>
}

function SupplierSeparateBillingFields({ value, disabled, onChange }: { value: Extract<SupplierCustomerBilling, { mode: 'separate' }>; disabled: boolean; onChange: (value: SupplierCustomerBilling) => void }) {
  return <fieldset disabled={disabled} className="psi-separate-fields">
    <label className="psi-billing-wide">Kundtext<input className="psi-field" maxLength={1500} value={value.description} onChange={e => onChange({ ...value, description: e.target.value })} /></label>
    <label>Entreprenörsarvode (%)<input className="psi-field" type="number" inputMode="decimal" min={0} max={1000} step="0.01" value={value.markupPercent ?? ''} onChange={e => onChange({ ...value, markupPercent: e.target.value && Number.isFinite(e.target.valueAsNumber) && e.target.valueAsNumber >= 0 && e.target.valueAsNumber <= 1000 ? e.target.valueAsNumber : null })} /></label>
    <label>Kundmoms<select className="psi-field" value={value.vatRate ?? ''} onChange={e => onChange({ ...value, vatRate: e.target.value === '' ? null : Number(e.target.value) as 0 | 6 | 12 | 25 })}><option value="">Välj kundmoms</option>{[0, 6, 12, 25].map(rate => <option key={rate} value={rate}>{rate} %</option>)}</select></label>
    <label className="psi-billing-wide">Överenskommelse med kunden<textarea className="psi-field" rows={2} maxLength={2000} value={value.evidence} onChange={e => onChange({ ...value, evidence: e.target.value })} /></label>
    <p className="psi-muted psi-billing-wide">Separat debitering utanför fastpriset. Kundmoms och entreprenörsarvode anges var för sig. Hänvisa till avtal, beställning eller mejl.</p>
  </fieldset>
}
