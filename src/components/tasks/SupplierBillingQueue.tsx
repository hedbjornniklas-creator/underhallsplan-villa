'use client'

import { useState } from 'react'
import { ArrowUpRight, ChevronDown, ChevronRight, Pencil, Search, Undo2, X } from 'lucide-react'
import { BillingFilters, useBillingSort } from './BillingListControls'
import './supplier-invoice-register.css'
import { billingMatchesTarget, billingMoney as money, billingParseAmount, billingSupplierDefaults,
  billingTotals, type billingWorklist, type SupplierQueueRow as QueueRow, type BillingAgreement, type BillingWorkspace } from '@/lib/action-cases/billingFlow'

type Props = {
  data: BillingWorkspace
  list: ReturnType<typeof billingWorklist>
  editable: boolean
  selected?: BillingAgreement
  focusInvoice?: string
  checked: Record<string, string>
  onSelect: (selection: Record<string, string>) => void
  onAction: (kind: 'waive' | 'basis' | 'credit', id?: string) => void
  onOpenSupplier?: (invoiceId: string) => void
  onCost: (agreementId: string, supplierKey: string, costId?: string) => void
  onCommand: (command: Record<string, unknown>) => Promise<BillingWorkspace | null>
}

const amountText = (ore: number) => String(ore / 100).replace('.', ',')
function readAmount(value: string) {
  try { return billingParseAmount(value) } catch { return null }
}

export default function SupplierBillingQueue(props: Props) {
  const { data, editable, selected, focusInvoice, onOpenSupplier, onCost, onCommand, onAction, checked, onSelect } = props
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const [kind, setKind] = useState('all')
  const [expanded, setExpanded] = useState('')
  const order = useBillingSort<'date' | 'name' | 'target' | 'purchase' | 'markup' | 'available' | 'gross'>('date')
  const search = query.trim().toLocaleLowerCase('sv-SE')
  const rows = props.list.suppliers
  const incomplete = rows.filter(r => !r.excluded && !r.ready)
  const missing = data.incompleteInvoices ?? []
  const incompleteCount = incomplete.length + missing.length
  const linked = rows.filter(r => r.used && !r.replace || r.source.customerBilling?.mode === 'fixed' && !r.source.legacy)
  const presets = billingSupplierDefaults(data.flow)
  const blocked = !editable || data.legacyCount > 0 && !data.flow.legacyConfirmed
  const items = props.list.items.map(item => {
    const { entry, availableOre } = item
    const selected = Object.hasOwn(checked, entry.id)
    const amount = selected ? readAmount(checked[entry.id]) : availableOre
    const valid = !!amount && Math.sign(amount) === Math.sign(availableOre) && Math.abs(amount) <= Math.abs(availableOre)
    const { supplier, draft, stale, blocked, reservedOre } = item
    const source = supplier?.source
    const agreement = data.flow.agreements.find(a => a.id === entry.agreementId)
    const markup = draft ? supplier?.candidate?.markupPercent : agreement?.markupPercent
    const status = stale || blocked ? 'review' : availableOre ? 'ready' : reservedOre ? 'reserved' : 'done'
    const values = {
      date: source?.date ?? entry.date, name: source?.title ?? entry.description, target: source?.targetTitle || agreement?.title,
      purchase: source?.netOre, markup: supplier ? markup : null, available: stale ? null : availableOre,
      gross: availableOre ? billingTotals([{ netOre: availableOre, vatRate: entry.vatRate }]).grossOre : null,
    }
    return { ...item, selected, amount, valid, values, status }
  }).sort((a, b) => order.compare(a.values[order.field], b.values[order.field]))
  // Keep the entire selection visible, including rows picked before the filter changed.
  const visible = items.filter(({ entry, selected, supplier, status }) => {
    if (selected) return true
    if (filter !== 'all' && filter !== status) return false
    if (kind === 'debit' && entry.netOre < 0 || kind === 'credit' && entry.netOre >= 0) return false
    if (!search) return true
    const source = supplier?.source
    const agreement = data.flow.agreements.find(a => a.id === entry.agreementId)
    return [entry.description, source?.title, source?.targetTitle, source?.invoiceNumber, agreement?.title]
      .join(' ').toLocaleLowerCase('sv-SE').includes(search)
  })
  const chosen = items.filter(r => r.selected)
  const sign = Math.sign(chosen[0]?.availableOre ?? 0)
  const valid = chosen.length > 0 && chosen.length <= 100 && chosen.length === Object.keys(checked).length &&
    chosen.every(r => r.valid && Math.sign(r.availableOre) === sign)
  const total = valid ? chosen.reduce((sum, r) => sum + r.amount!, 0) : 0
  const group = (credit: boolean) => {
    const list = visible.filter(r => (r.entry.netOre < 0) === credit)
    if (!list.length) return null
    const otherKind = !!sign && (sign < 0) !== credit
    const canPick = list.filter(r => r.availableOre && !r.stale)
    const all = !otherKind && canPick.length > 0 && canPick.every(r => r.selected)
    const title = credit ? 'Att kreditera' : 'Att fakturera'
    return <div key={title} className="gbf-table gbf-ready sir-scroll" role="region" aria-label={title} tabIndex={0}>
      <table className="sir-table" aria-label={title}><thead><tr>
        <th className="sir-pick"><input type="checkbox" aria-label={credit ? 'Välj alla returer' : 'Välj alla klara kostnader'}
          checked={all} disabled={blocked || otherKind || !canPick.length || canPick.length > 100}
          ref={node => { if (node) node.indeterminate = !otherKind && !all && chosen.length > 0 }}
          onChange={e => onSelect(e.target.checked ? Object.fromEntries(canPick.map(r => [r.entry.id, checked[r.entry.id] ?? amountText(r.availableOre)])) : {})} /></th>
        {order.heading('date', 'Datum')}
        {order.heading('name', credit ? title : 'Faktureringspost')}
        {order.heading('target', 'Moment / ÄTA')}
        {order.heading('purchase', 'Inköp exkl. moms', true)}
        {order.heading('markup', 'Arvode', true)}
        {order.heading('available', 'Att hantera exkl. moms', true)}
        {order.heading('gross', 'Kundpris inkl. moms', true)}
        <th><span className="sr-only">Åtgärder</span></th>
      </tr></thead><tbody>{list.map(({ entry: e, supplier, draft, stale, availableOre, reservedOre, invoicedOre, selected: picked, amount, valid, blocked: dependent, values, status }) => {
        const gross = valid ? billingTotals([{ netOre: amount!, vatRate: e.vatRate }]).grossOre : null
        const open = expanded === e.id
        const Chevron = open ? ChevronDown : ChevronRight
        return <tr key={e.id} data-picked={picked} data-status={status} data-open={open}>
          <td className="sir-pick"><input type="checkbox" aria-label={'Välj ' + e.description} checked={picked} disabled={blocked || otherKind || !availableOre || !!stale || !picked && chosen.length >= 100}
            onChange={ev => {
              const next = { ...checked }
              if (ev.target.checked) next[e.id] = amountText(availableOre)
              else delete next[e.id]
              onSelect(next)
            }} /></td>
          <td>{values.date}</td>
          <td><div className="gbf-entry">
            <button type="button" className="gbf-row-toggle" aria-expanded={open} aria-label={'Detaljer: ' + values.name}
              title={open ? 'Dölj detaljer' : 'Visa detaljer'} onClick={() => setExpanded(open ? '' : e.id)}><Chevron size={15} /></button>
            <span className="sr-only">{{ review: 'Att granska', ready: title, reserved: 'I underlag', done: 'Klar' }[status]}: </span>
            {supplier ? invoice(supplier.source, !open) : <span title={e.description}>{e.description}</span>}
          </div>
          <div className={open ? 'gbf-entry-info' : 'sr-only'}>
            <small>{values.date} · {values.target}</small>
            {supplier && e.description !== supplier.source.title && <small>{e.description}</small>}
            {draft && supplier?.replace && <small>Uppdaterad från leverantörsfakturan</small>}
            {stale && <small>Kontrollera kopplad kostnad</small>}
            {dependent && <small>Inväntar registrerad kredit</small>}
            {!!reservedOre && <small>Reserverat: {money(reservedOre)}</small>}
            {!!invoicedOre && <small>Fakturerat netto: {money(invoicedOre)}</small>}
            {!!e.waivedOre && <small>Prissänkning inkl. arvode: {money(e.waivedOre)} exkl. moms</small>}
            {supplier && <small>Inköp: {money(supplier.source.netOre)}{values.markup != null && ' · Arvode: ' + values.markup.toLocaleString('sv-SE') + ' %'}</small>}
            {gross !== null && <small>Kundpris inkl. moms: {money(gross)}</small>}
          </div></td>
          <td title={values.target}>{values.target}</td>
          <td className="gbf-number">{supplier && money(supplier.source.netOre)}</td>
          <td className="gbf-number">{supplier && values.markup != null && values.markup.toLocaleString('sv-SE') + ' %'}</td>
          <td className="gbf-number">{picked ? <input className="gbf-amount" inputMode="decimal" aria-label={'Belopp för ' + e.description}
            aria-invalid={!valid} value={checked[e.id]} onChange={ev => onSelect({ ...checked, [e.id]: ev.target.value })} /> :
            stale ? 'Ej tillgänglig' : money(availableOre)}</td>
          <td className="gbf-number">{gross !== null && money(gross)}</td>
          <td><div className="gbf-row-actions">
            {!supplier && !!availableOre && !stale && <button type="button" className="gizmo-text-button gbf-adjust-price" title="Justera kundpris"
              aria-label={'Justera kundpris för ' + e.description} disabled={blocked} onClick={() => onAction('waive', e.id)}><Pencil size={15} /><span>Justera kundpris</span></button>}
            {e.netOre > 0 && !!invoicedOre && <button type="button" className="gizmo-text-button" title="Kreditera eller rätta"
              aria-label={'Kreditera ' + e.description} disabled={blocked} onClick={() => onAction('credit', e.id)}><Undo2 size={16} /></button>}
          </div></td>
        </tr>
      })}</tbody></table>
    </div>
  }
  function invoice(s: QueueRow['source'] | Pick<QueueRow['source'], 'invoiceId' | 'title'>, compact = false) {
    const text = compact && 'supplierName' in s && s.supplierName
      ? [s.supplierName, s.invoiceNumber].filter(Boolean).join(' / ') : s.title
    return onOpenSupplier ? <button type="button" className="gizmo-text-button gbf-source" disabled={!editable} title={s.title}
      onClick={() => onOpenSupplier(s.invoiceId)}><span>{text}</span><ArrowUpRight size={14} /></button> : <strong title={s.title}>{text}</strong>
  }
  function pendingRow({ source, used, registered, issues }: QueueRow) {
    const link = registered ?? (selected && billingMatchesTarget(source, selected) ? selected : undefined)
    const caption = used ? used.waived ? 'Undantagen' : used.reviewed ? 'Hanterad' : 'Påbörjad kostnad' :
      source.customerBilling?.mode === 'fixed' ? 'Ingår i fast pris' : issues.join(' ')
    return <div key={source.key} className="gbf-supplier-row">
      <div>{invoice(source)}<small>{source.targetTitle ? source.targetTitle + ' · ' : ''}{money(source.netOre)} · {caption}</small></div>
      {used ? <button type="button" disabled={!editable} className="gizmo-text-button" onClick={() => onCost(used.agreementId, source.key, used.id)}>Öppna kopplad kostnad</button> :
        link && <button type="button" disabled={!editable} className="gizmo-text-button" onClick={() => onCost(link.id, source.key)}>Koppla kostnadsdel</button>}
    </div>
  }
  return <section className="gbf-supplier-handoff sir" aria-label="Projektets faktureringsposter">
    <div className="sir-bar">
      <label className="sir-search"><Search size={16} aria-hidden />
        <input type="search" aria-label="Sök faktureringsposter" placeholder="Inköp, moment eller fakturanr" value={query} onChange={e => setQuery(e.target.value)} />
      </label>
      {items.some(i => i.entry.netOre < 0) && <label className="sir-project">
        <select aria-label="Typ av faktureringspost" value={kind} onChange={e => setKind(e.target.value)}>
          <option value="all">Alla typer</option>
          <option value="debit">Debiteringar</option>
          <option value="credit">Krediteringar</option>
        </select>
      </label>}
      <div className="gbf-selection"><span role="status">{valid ? chosen.length + ' valda · ' + money(total) + ' exkl. moms' :
      chosen.length ? 'Kontrollera markerade belopp.' : ''}</span></div>
      <button type="button" className="gizmo-button gizmo-primary" disabled={blocked || !valid} onClick={() => onAction('basis')}>Skapa fakturaunderlag</button>
    </div>
    <BillingFilters label="Filtrera faktureringsposter" value={filter} onChange={setFilter} colored
      options={[[ 'all', 'Alla' ], ['review', 'Att granska'], ['ready', 'Att fakturera'], ['reserved', 'I underlag'], ['done', 'Klar']]}
      count={visible.length + ' av ' + items.length} />
    {group(false)}{group(true)}
    {!visible.length && <p className="gbf-empty">{items.length ? 'Inga poster i urvalet.' : 'Inga poster att fakturera.'}</p>}
    {items.length > 100 && <p>Högst 100 poster per underlag.</p>}
    {!!incompleteCount && <details open={!items.some(i => i.availableOre) || incomplete.some(r => r.source.invoiceId === focusInvoice || r.changed)}>
      <summary>Behöver kompletteras ({incompleteCount})</summary>{incomplete.map(pendingRow)}
      {missing.map(s => <div key={s.invoiceId} className="gbf-supplier-row"><div>{invoice(s)}<small>Kontrollera och spara fördelningen på den äldre fakturan.</small></div></div>)}
    </details>}
    {!!linked.length && <details open={linked.some(r => r.source.invoiceId === focusInvoice)}>
      <summary>Kopplade kostnader och fast pris ({linked.length})</summary>{linked.map(pendingRow)}
    </details>}
    {!!presets.size && <details><summary>Förval per moment ({presets.size})</summary>
      {[...presets].map(([key, a]) => <div key={key} className="gbf-supplier-row"><div>
        <strong>{rows.find(r => r.source.targetKey === key)?.source.targetTitle || a.title}</strong>
        <small>{a.markupPercent} % arvode · {a.vatRate} % moms{a.evidence && ' · ' + a.evidence}</small></div>
        <button type="button" className="gizmo-text-button" disabled={!editable}
          onClick={() => void onCommand({ operation: 'forget_supplier_default', targetKey: key, agreementId: a.id })}><X size={15} />Ta bort förval</button>
      </div>)}
    </details>}
  </section>
}

export function SupplierConfirmation({ rows, onRate, requireCheck }: { rows: QueueRow[]; requireCheck: boolean; onRate: (key: string, rate: BillingAgreement['vatRate']) => void }) {
  const credit = rows.some(r => r.source.netOre < 0)
  const newTerms = new Map(rows.filter(r => !r.registered && r.candidate && r.candidate.customerVatRate === undefined)
    .map(r => [r.candidate!.key, r]))
  const defaults = new Map<string, QueueRow>()
  for (const r of rows) {
    if (r.candidate?.group === 'separate' && !r.reuse && r.source.targetTitle && !['base:common', 'base:other'].includes(r.source.targetKey) &&
      rows.every(other => other.source.targetKey !== r.source.targetKey || other.candidate?.group !== 'separate' ||
        other.candidate.markupPercent === r.candidate?.markupPercent && other.candidate.customerVatRate === r.candidate?.customerVatRate &&
        other.candidate.conditions === r.candidate?.conditions)) defaults.set(r.source.targetKey, r)
  }
  return <div className="gbf-wide gbf-review-selection">
      {rows.map(r => {
        const approval = r.registered || r.reuse
        const next = r.charge! - r.preview!.waivedOre
        const before = r.replace && r.replace.netOre - r.replace.waivedOre
        return <div key={r.source.key} className="gbf-review-source">
          <strong>{r.source.title}</strong>
          <span>{r.source.targetTitle} · {r.candidate?.markupPercent} % arvode · {r.preview!.vatRate} % moms</span>
          {before !== undefined && <span>Tidigare kundpris: {money(before)} exkl. moms</span>}
          <span>Kundpris före eventuell ny justering: {money(next)} exkl. moms</span>
          {!!r.replace?.waivedOre && !r.preview!.waivedOre && <strong>Tidigare rabatt kan inte föras över. Kontrollera slutpriset.</strong>}
          <small>{approval ? [approval.evidence, approval.approvedBy, approval.approvedOn].filter(Boolean).join(' · ') : r.candidate?.conditions}</small>
        </div>
      })}
      {[...newTerms].map(([key, r]) => <label key={key}>Kundmoms · {r.candidate!.title}
        <select value={r.preview!.vatRate} onChange={e => onRate(key, Number(e.target.value) as BillingAgreement['vatRate'])}>
          {[0, 6, 12, 25].map(rate => <option key={rate} value={rate}>{rate} %</option>)}
        </select>
      </label>)}
      {[...defaults.values()].map(row => <label key={row.source.key} className="gbf-review-check">
        <input type="checkbox" name={'remember:' + row.source.key} />Spara som förval för {row.source.targetTitle} i detta projekt
      </label>)}
      {credit && <label>Skäl till kreditering<input required name="reason" maxLength={2000} /></label>}
      {requireCheck && <label className="gbf-review-check"><input key={rows.map(r => r.preview!.vatRate).join(':')} type="checkbox" name="confirm" required />Jag har kontrollerat valda kostnader och kundbelopp.</label>}
  </div>
}
