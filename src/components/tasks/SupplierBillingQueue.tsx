'use client'

import { useId, useState, type ReactNode } from 'react'
import { ArrowUpRight, Check, X } from 'lucide-react'
import { billingMatchesTarget, billingMoney as money, billingSupplierDefaults, billingSupplierQueue,
  type BillingAgreement, type BillingWorkspace } from '@/lib/action-cases/billingFlow'
import Drawer from './BillingDrawer'

type QueueRow = ReturnType<typeof billingSupplierQueue>[number]
type Props = {
  data: BillingWorkspace
  editable: boolean
  selected?: BillingAgreement
  focusInvoice?: string
  error: string
  recovery: ReactNode
  onOpenSupplier?: (invoiceId: string) => void
  onRegister: (key: string) => void
  onCost: (agreementId: string, supplierKey: string, costId?: string) => void
  onCommand: (command: Record<string, unknown>) => Promise<BillingWorkspace | null>
  onReviewed: (lines: { entryId: string; charge: number }[]) => void
}

const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' })
const total = (rows: QueueRow[]) => money(rows.reduce((sum, r) => sum + (r.charge ?? 0), 0))

export default function SupplierBillingQueue(props: Props) {
  const { data, editable, selected, focusInvoice, onOpenSupplier, onCost, onRegister, onCommand } = props
  const [picked, setPicked] = useState<string[]>([]), [review, setReview] = useState(false)
  const rows = billingSupplierQueue(data.flow, data).sort((a, b) => b.source.date.localeCompare(a.source.date))
  const ready = rows.filter(r => r.ready)
  const incomplete = rows.filter(r => !r.excluded && !r.ready)
  const missing = data.incompleteInvoices ?? []
  const incompleteCount = incomplete.length + missing.length
  const linked = rows.filter(r => r.used || r.source.customerBilling?.mode === 'fixed' && !r.source.legacy)
  const chosen = ready.filter(r => picked.includes(r.source.key))
  const presets = billingSupplierDefaults(data.flow)
  const blocked = !editable || data.legacyCount > 0 && !data.flow.legacyConfirmed
  const group = (credit: boolean) => {
    const list = ready.filter(r => (r.source.netOre < 0) === credit)
    if (!list.length) return null
    const otherKind = chosen.length > 0 && (chosen[0].source.netOre < 0) !== credit
    const all = !otherKind && chosen.length === list.length
    const title = credit ? 'Att kreditera' : 'Klara för fakturering'
    return <div key={title} className="gbf-table gbf-ready">
      <table aria-label={title}><thead><tr>
        <th><input type="checkbox" aria-label={credit ? 'Välj alla returer' : 'Välj alla klara kostnader'}
          checked={all} disabled={blocked || otherKind || list.length > 100}
          ref={node => { if (node) node.indeterminate = !otherKind && !all && chosen.length > 0 }}
          onChange={e => setPicked(e.target.checked ? list.map(r => r.source.key) : [])} /></th>
        <th>{title} ({list.length})</th><th>Moment / ÄTA</th>
        <th className="gbf-number">Inköp</th><th className="gbf-number">Påslag</th><th className="gbf-number">Kund exkl. moms</th>
      </tr></thead><tbody>{list.map(({ source: s, charge, candidate }) => {
        const checked = picked.includes(s.key)
        return <tr key={s.key} data-picked={checked}>
          <td><input type="checkbox" aria-label={'Välj ' + s.title} checked={checked} disabled={blocked || otherKind || !checked && picked.length >= 100}
            onChange={e => setPicked(e.target.checked ? [...picked, s.key] : picked.filter(k => k !== s.key))} /></td>
          <td>{invoice(s)}</td><td>{s.targetTitle || candidate?.title}</td><td className="gbf-number">{money(s.netOre)}</td>
          <td className="gbf-number">{candidate?.markupPercent?.toLocaleString('sv-SE')} %</td><td className="gbf-number">{money(charge!)}</td>
        </tr>
      })}</tbody></table>
    </div>
  }
  function invoice(s: Pick<QueueRow['source'], 'invoiceId' | 'title'>) {
    return onOpenSupplier ? <button type="button" className="gizmo-text-button gbf-source" disabled={!editable} title={s.title}
      onClick={() => onOpenSupplier(s.invoiceId)}><span>{s.title}</span><ArrowUpRight size={14} /></button> : <strong>{s.title}</strong>
  }
  function pendingRow({ source, used, registered, candidate, issues }: QueueRow) {
    const link = registered ?? (selected && billingMatchesTarget(source, selected) ? selected : undefined)
    const register = candidate && !registered && candidate.group !== 'separate' && source.customerBilling?.mode === 'agreement' &&
      source.customerBilling.version === 2 && source.customerBilling.fingerprint === candidate.fingerprint
    const caption = used ? used.waived ? 'Undantagen' : used.reviewed ? 'Hanterad' : 'Påbörjad kostnad' :
      source.customerBilling?.mode === 'fixed' ? 'Ingår i fast pris' : issues.join(' ')
    return <div key={source.key} className="gbf-supplier-row">
      <div>{invoice(source)}<small>{source.targetTitle ? source.targetTitle + ' · ' : ''}{money(source.netOre)} · {caption}</small></div>
      {used ? <button type="button" disabled={!editable} className="gizmo-text-button" onClick={() => onCost(used.agreementId, source.key, used.id)}>Öppna kopplad kostnad</button> :
        register ? <button type="button" disabled={!editable} className="gizmo-text-button" onClick={() => onRegister(candidate.key)}>Registrera överenskommelse</button> :
        link && <button type="button" disabled={!editable} className="gizmo-text-button" onClick={() => onCost(link.id, source.key)}>Koppla kostnadsdel</button>}
    </div>
  }
  if (!ready.length && !incompleteCount && !linked.length && !presets.size) return null
  return <section className="gbf-supplier-handoff" aria-label="Projektets leverantörskostnader">
    <div className="gbf-toolbar"><h4>Leverantörskostnader</h4>
      {!!ready.length && <div className="gbf-selection"><span role="status">{chosen.length ? chosen.length + ' valda · ' + total(chosen) + ' exkl. moms' : ready.length + ' att granska'}</span>
        <button type="button" className="gizmo-button gizmo-primary" disabled={blocked || !chosen.length} onClick={() => setReview(true)}>Granska valda</button>
      </div>}
    </div>
    {group(false)}{group(true)}
    {ready.length > 100 && <p>Högst 100 kostnadsdelar per granskning.</p>}
    {!!incompleteCount && <details open={!ready.length || incomplete.some(r => r.source.invoiceId === focusInvoice)}>
      <summary>Behöver kompletteras ({incompleteCount})</summary>{incomplete.map(pendingRow)}
      {missing.map(s => <div key={s.invoiceId} className="gbf-supplier-row"><div>{invoice(s)}<small>Kontrollera och spara fördelningen på den äldre fakturan.</small></div></div>)}
    </details>}
    {!!linked.length && <details open={linked.some(r => r.source.invoiceId === focusInvoice)}>
      <summary>Kopplade kostnader och fast pris ({linked.length})</summary>{linked.map(pendingRow)}
    </details>}
    {!!presets.size && <details><summary>Förval per moment ({presets.size})</summary>
      {[...presets].map(([key, a]) => <div key={key} className="gbf-supplier-row"><div>
        <strong>{rows.find(r => r.source.targetKey === key)?.source.targetTitle || a.title}</strong>
        <small>{a.markupPercent} % arvode · {a.vatRate} % moms · {a.evidence}</small></div>
        <button type="button" className="gizmo-text-button" disabled={!editable}
          onClick={() => void onCommand({ operation: 'forget_supplier_default', targetKey: key, agreementId: a.id })}><X size={15} />Ta bort förval</button>
      </div>)}
    </details>}
    {review && <Review {...props} rows={chosen} close={() => setReview(false)} />}
  </section>
}

function Review({ rows, editable, onCommand, onReviewed, close, error, recovery }: Props & { rows: QueueRow[]; close: () => void }) {
  const formId = useId()
  const credit = rows[0].source.netOre < 0
  const needsApproval = rows.some(r => !r.registered && !r.reuse)
  const defaults = new Map<string, QueueRow>()
  for (const r of rows) {
    if (r.candidate?.group === 'separate' && !r.reuse && r.source.targetTitle && r.source.targetKey !== 'base:common' &&
      rows.every(other => other.source.targetKey !== r.source.targetKey || other.candidate?.group !== 'separate' ||
        other.candidate.markupPercent === r.candidate?.markupPercent && other.candidate.customerVatRate === r.candidate?.customerVatRate &&
        other.candidate.conditions === r.candidate?.conditions)) defaults.set(r.source.targetKey, r)
  }
  return <Drawer title={credit ? 'Granska returer' : 'Granska leverantörskostnader'} onClose={close}
    footer={<><button type="button" className="gizmo-text-button" onClick={close}>Avbryt</button>
      <button form={formId} type="submit" className="gizmo-button gizmo-primary" disabled={!editable}><Check size={16} />{credit ? 'Gör krediterbara' : 'Gör fakturerbara'}</button></>}>
    <form id={formId} className="gbf-review-selection" onSubmit={async e => {
      e.preventDefault()
      const fields = new FormData(e.currentTarget)
      const lines = rows.map(r => ({ key: r.source.key, revision: r.source.revision, charge: r.charge!,
        costId: crypto.randomUUID(), agreementId: crypto.randomUUID(), entryId: crypto.randomUUID(),
        remember: fields.has('remember:' + r.source.key) }))
      const saved = await onCommand({ operation: 'review_suppliers', lines, date: today(), confirmed: fields.has('confirm'),
        approvedBy: fields.get('name'), approvedOn: fields.get('date'), reason: fields.get('reason') })
      if (saved) onReviewed(lines)
    }}>
      {rows.map(r => {
        const approval = r.registered || r.reuse
        return <div key={r.source.key} className="gbf-review-source">
          <strong>{r.source.title}</strong>
          <span>{r.source.targetTitle} · {money(r.source.netOre)} med {r.candidate?.markupPercent} % arvode · {approval?.vatRate ?? r.candidate?.customerVatRate} % moms</span>
          <span>{r.candidate?.title} · {money(r.charge!)} exkl. moms</span>
          <small>{approval ? approval.evidence + ' · ' + approval.approvedBy + ' · ' + approval.approvedOn : r.candidate?.conditions}</small>
        </div>
      })}
      <strong>{rows.length} valda · {total(rows)} exkl. moms</strong>
      {needsApproval && <>
        <label>Godkänt av beställare<input required name="name" maxLength={250} /></label>
        <label>Datum för godkännande<input required name="date" type="date" /></label>
      </>}
      {[...defaults.values()].map(row => <label key={row.source.key} className="gbf-review-check">
        <input type="checkbox" name={'remember:' + row.source.key} />Spara som förval för {row.source.targetTitle} i detta projekt
      </label>)}
      {credit && <label>Skäl till kreditering<input required name="reason" maxLength={2000} /></label>}
      <label className="gbf-review-check"><input type="checkbox" name="confirm" required />Jag har kontrollerat valda kostnader, kundbelopp och överenskommelser.</label>
      {error && <div role="alert" className="gbf-error">{error}</div>}{recovery}
    </form>
  </Drawer>
}
