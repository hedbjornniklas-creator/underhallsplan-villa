'use client'

import { useId, useState, type ReactNode } from 'react'
import { ArrowRight, LockKeyhole, Pencil, Plus, Trash2, Undo2 } from 'lucide-react'
import {
  billingCanReturnPayment, billingEntryBalance, billingMoney as money, billingNet, billingParseAmount,
  billingPlanBalance, billingPlanSettlement, billingPlanPart, billingTotals, billingSelectionMatches, type BillingCandidate, type BillingEntry,
  type BillingFlow, type BillingRate, type BillingWorkspace, type PlannedPayment,
} from '@/lib/action-cases/billingFlow'
import Drawer from './BillingDrawer'

export type ScheduleView = { version: number; orderId?: string; document: ReactNode; onSaved: () => void }
type ScheduleProps = {
  view: ScheduleView; data: BillingWorkspace | null; editable: boolean; busy: boolean; notice: ReactNode
  onCommand: (command: Record<string, unknown>) => Promise<BillingWorkspace | null>
  onReview: (lines: { id: string; netOre: number; planned: boolean }[]) => void
}
const gross = (netOre: number, vatRate: BillingRate) => billingTotals([{ netOre, vatRate }]).grossOre
const inputValue = (ore: number) => (ore / 100).toFixed(2).replace('.', ',')

function entryStage(b: ReturnType<typeof billingPlanSettlement>) {
  if (b.cancelled) return 'Stäm av makulering'
  if (b.mismatch) return 'Stäm av belopp'
  if (b.blocked) return 'Inväntar kredit'
  if (b.availableOre) return b.availableOre < 0 ? 'Att kreditera' : 'Att fakturera'
  if (b.reservedOre) return 'I underlag'
  if (b.invoicedOre) return b.invoicedOre < 0 ? 'Krediterad' : 'Fakturerad'
  return 'Avstådd'
}

export default function ProjectInvoiceSchedule({ data, view, editable, busy, notice, onCommand, onReview }: ScheduleProps) {
  const [picked, setPicked] = useState<string[]>([])
  const [dialog, setDialog] = useState<{ revision: number; editor?: PlannedPayment | 'new'; partKey?: string; remove?: PlannedPayment } | null>(null)
  // A retry can complete via the shared save handler, outside this dialog.
  const { editor, remove, partKey } = dialog && dialog.revision === data?.revision ? dialog : {}
  const [receipt, setReceipt] = useState('')
  const flow = data?.flow
  const [filter,setFilter] = useState(view.orderId || '')
  const available = data?.candidates.filter(c => billingPlanPart(c) && (c.addition || data.paymentPlanVersion === view.version)) ?? []
  const orders = new Map(available.flatMap(p => p.addition ? [[p.addition.orderId,p.addition.title] as const] : []))
  const chosen = filter === 'base' || orders.has(filter) ? filter : ''
  const parts = available.filter(part => !chosen || (part.addition?.orderId ?? 'base') === chosen)
  const visible = (key: string) => !chosen || parts.some(p=>p.key === key)
  if (!view.version && !available.length && !notice) return null
  const drafts = flow?.plannedPayments ?? []
  const balances = flow ? parts.map(part => ({ part, ...billingPlanBalance(flow, part, 25) })) : []
  const needsReview = !!data?.legacyCount && !flow?.legacyConfirmed
  const writable = editable && !flow?.economyClosed && !needsReview
  const known = (p: PlannedPayment) => balances.some(b => b.part.key === p.key && b.part.fingerprint === p.fingerprint && !b.stale)
  const rows = [
    ...drafts.map(p => ({ key: p.key, row: p, stage: known(p) ? 'Planerad' : 'Ändrat avtal' })),
    ...(flow?.entries ?? []).flatMap(e => {
      const a = flow?.agreements.find(t => t.id === e.agreementId)
      if (!flow || e.superseded || !a || !billingPlanPart(a) || !visible(a.key)) return []
      const settlement = billingPlanSettlement(flow, e, data?.invoiceStatus)
      return [{ key:a.key, row:e, settlement, stage:entryStage(settlement) }]
    }),
  ].filter(r=>visible(r.key)).sort((a,b) => a.row.date.localeCompare(b.row.date))
  const summary = orders.has(chosen) ? rows.reduce((totals, r) => {
    if ('settlement' in r) {
      const { row, settlement } = r
      totals.invoiced += gross(settlement.invoicedOre, row.vatRate)
      totals.reserved += gross(settlement.reservedOre, row.vatRate)
      totals.remaining += gross(Math.max(0,settlement.availableOre), row.vatRate)
    } else if (known(r.row)) {
      totals.remaining += gross(r.row.netOre, r.row.vatRate)
    }
    return totals
  }, { invoiced:0, reserved:0, remaining:balances.reduce((n,b)=>n+gross(Math.max(0,b.remaining),b.vat),0) }) : null
  const selectable = (row: PlannedPayment | BillingEntry) => {
    if (!('agreementId' in row)) return known(row) ? row.netOre : 0
    return flow && row.fromPlan ? billingEntryBalance(flow, row).availableOre : 0
  }
  const selected = rows.flatMap(({ row }) => {
    const netOre = selectable(row)
    return picked.includes(row.id) && netOre > 0
      ? [{ id: row.id, netOre, vatRate: row.vatRate, planned: !('agreementId' in row) }] : []
  })
  const exact = billingSelectionMatches(selected)
  const agreed = selected.reduce((sum,row) => sum + gross(row.netOre,row.vatRate),0)

  async function save(command: Record<string, unknown>, message: string) {
    setReceipt('')
    const saved = await onCommand(command)
    if (!saved) return
    setDialog(null); setPicked([]); setReceipt(message)
  }

  return <section data-additions={!!orders.size} className="gbf gbf-plan" aria-label="Betalningsplan">
    <div className="gbf-toolbar"><h3>Avtalad betalningsplan</h3>
      {orders.size > 0 && <select className="min-w-0 max-w-full rounded border p-2 text-sm" aria-label="Visa avtal eller tillägg"
        value={chosen} onChange={event=>{setFilter(event.target.value); setPicked([]); setDialog(null); setReceipt('')}}>
        <option value="">Alla avtal och tillägg</option>
        {available.some(p=>!p.addition) && <option value="base">Grundavtal</option>}
        {Array.from(orders,([id,title])=><option key={id} value={id}>Tillägg · {title}</option>)}
      </select>}
      {view.version > 0 && !orders.size && <span className="gbf-plan-lock"><LockKeyhole size={15} />Låst · Version {view.version}</span>}
    </div>
    {balances.length ? <>
      <div className="gbf-table gbf-register"><table className="gbf-plan-contracts" aria-label="Avtalade belopp inklusive moms">
        <thead><tr>{!!orders.size && <th>Avser</th>}<th>Avtalsdel</th><th className="gbf-number">Avtalat inkl. moms</th><th className="gbf-number">Kvar att planera</th>{!!orders.size && <th aria-label="Planering"/>}</tr></thead>
        <tbody>{balances.map(b => <tr key={b.part.key}>
          {!!orders.size && <td>{b.part.addition?.title ?? 'Grundavtal'}</td>}
          <td>{b.part.title}{b.part.addition && <small>{b.part.conditions} {b.part.addition.date}</small>}</td>
          <td className="gbf-number">{money(b.part.fixedGrossOre!)}</td>
          <td className="gbf-number">{b.stale ? 'Ändrat avtal' : money(gross(b.remaining, b.vat))}</td>
          {!!orders.size && <td>{b.part.addition && b.remaining > 0 && data?.canManage &&
            <button type="button" className="gizmo-button" disabled={!writable || b.stale}
              onClick={()=>setDialog({revision:data.revision,editor:'new',partKey:b.part.key})}>Planera</button>}</td>}
        </tr>)}</tbody>
        <tfoot><tr><td colSpan={orders.size ? 2 : 1}>Summa</td><td className="gbf-number">{money(parts.reduce((sum,p)=>sum+(p.fixedGrossOre ?? 0),0))}</td>
          <td className="gbf-number">{!balances.some(b => b.stale) && money(balances.reduce((sum,b) => sum + gross(b.remaining,b.vat), 0))}</td>
          {!!orders.size && <td/>}
        </tr></tfoot>
      </table></div>
      {parts.some(p=>!p.addition) && <details className="gbf-plan-terms"><summary>Avtalade villkor</summary>{view.document}</details>}
      {summary && <div className="flex flex-wrap gap-x-5 gap-y-1 py-2 text-sm" aria-label="Tilläggets saldo inklusive moms">
        <span>Reserverat: {money(summary.reserved)}</span>
        <span>Fakturerat: {money(summary.invoiced)}</span>
        <strong>Kvar för nya underlag inkl. moms: {money(summary.remaining)}</strong>
      </div>}
    </> : view.document}
    <div className="gbf-toolbar"><h3>Faktureringsplan</h3>
      <div>
        {data?.canManage && parts.length > 0 && <button className="gizmo-button" type="button" onClick={() => setDialog({ revision: data.revision, editor: 'new' })}
          disabled={!writable || !balances.some(b => !b.stale && b.remaining > 0)}><Plus size={16} />Ny delbetalning</button>}</div>
    </div>
    {!editor && !remove && notice}
    {!data && !notice && <p role="status">Hämtar faktureringsplan…</p>}
    {data && flow && <>
      {!parts.length && <p className="gbf-warning">Det finns ingen komplett låst betalningsplan för den här avtalsversionen.</p>}
      {needsReview && <p className="gbf-warning">Tidigare underlag behöver stämmas av under Underlag och fakturor.</p>}
      {(!data.canManage || data.cancelled || flow.economyClosed) && <p className="gbf-status">Faktureringsplanen är skrivskyddad.</p>}
      {!rows.length && parts.length > 0 && <p className="gbf-plan-empty">Inga delbetalningar planerade.</p>}
      {rows.length > 0 && <div className="gbf-table gbf-register"><table aria-label="Delbetalningar" className="gbf-plan-rows">
        <thead><tr><th aria-label="Välj" /><th>Planerat datum</th>{!!orders.size && <th>Avser</th>}<th>Delbetalning</th><th className="gbf-number">Belopp inkl. moms</th><th>Status</th><th aria-label="Åtgärder" /></tr></thead>
        <tbody>{rows.map(({ row, key, stage }) => {
          const draft = !('agreementId' in row)
          const pickedNow = selected.some(p => p.id === row.id)
          const part = parts.find(c => c.key === key) ?? flow.agreements.find(a => a.key === key)
          const title = part?.title
          return <tr key={row.id} data-picked={pickedNow}>
            <td>{selectable(row) > 0 && <input type="checkbox" aria-label={'Välj ' + row.description} checked={pickedNow}
              disabled={!writable || (!pickedNow && selected.length >= 100)}
              onChange={() => { setReceipt(''); setPicked(pickedNow ? picked.filter(v => v !== row.id) : [...picked,row.id]) }} />}</td>
            <td><time>{row.date}</time></td>
            {!!orders.size && <td>{part?.addition?.title ?? 'Grundavtal'}</td>}
            <td>{row.description}{title !== row.description && <small>{title}</small>}{part?.addition && <small>{part.conditions}</small>}</td>
            <td className="gbf-number">{money(gross(draft ? row.netOre : row.netOre - (row.adjustedOre ?? 0) - row.waivedOre, row.vatRate))}</td>
            <td><span className="gbf-plan-stage" data-stage={stage}>{stage}</span>
              {!draft && flow.bases.filter(b=>b.status !== 'cancelled' && b.lines.some(l=>l.entryId===row.id)).map(b=>{
                const check=data.invoiceStatus?.checks[b.id]
                return check && <small key={b.id}>Faktura {check.number}{check.booked && ' · Bokförd'}{check.sent && ' · Skickad'}</small>
              })}</td>
            <td><div className="gbf-row-actions">
              {draft && data.canManage && <>
                <button className="gizmo-text-button" type="button" title="Ändra delbetalning" aria-label={'Ändra ' + row.description} disabled={!writable || !parts.length} onClick={() => setDialog({ revision: data.revision, editor: row })}><Pencil size={16} /></button>
                <button className="gizmo-text-button" type="button" title="Ta bort delbetalning" aria-label={'Ta bort ' + row.description} disabled={!writable} onClick={() => setDialog({ revision: data.revision, remove: row })}><Trash2 size={16} /></button>
              </>}
              {!draft && data.canManage && parts.some(c => c.key === key) && billingCanReturnPayment(flow,row) &&
                <button className="gizmo-text-button" type="button" title="Tillbaka till planen" aria-label={'Tillbaka till planen: ' + row.description} disabled={!writable}
                  onClick={() => void save({ operation: 'return_planned_payment', id: row.id, newId: crypto.randomUUID() }, 'Delbetalningen är tillbaka i planen.')}><Undo2 size={16} /></button>}
            </div></td>
          </tr>
        })}</tbody>
      </table></div>}
      {rows.some(({ row }) => selectable(row) > 0) && data.canManage && <div className="gbf-toolbar">
        <strong>{selected.length} valda · {money(agreed)} inkl. moms</strong>
        {!exact && <span role="alert">Underlaget blir {money(billingTotals(selected).grossOre)} efter momsavrundning. Välj delarna var för sig.</span>}
        <button type="button" className="gizmo-button gizmo-primary" disabled={!exact || !writable || !selected.length}
          onClick={() => onReview(selected)}>Skapa fakturaunderlag<ArrowRight size={16} /></button>
      </div>}
      {receipt && !notice && <p role="status" className="gbf-status">{receipt}</p>}
      {editor && parts.length > 0 && <PaymentEditor flow={flow} partKey={partKey} parts={parts} payment={editor === 'new' ? null : editor}
        disabled={!writable} notice={notice} onClose={() => { if (!busy) setDialog(null) }} onSave={command => void save(command, 'Delbetalning sparad.')} />}
      {remove && <Drawer title="Ta bort delbetalning?" onClose={() => { if (!busy) setDialog(null) }}
        footer={<><button type="button" className="gizmo-button" disabled={busy} onClick={() => setDialog(null)}>Avbryt</button>
          <button type="button" className="gizmo-button gizmo-primary" disabled={!writable} onClick={() => void save({ operation: 'remove_planned_payment', id: remove.id }, 'Delbetalning borttagen.')}>Ta bort</button></>}>
        {notice}<p>{remove.date} · {remove.description} · {money(gross(remove.netOre, remove.vatRate))} inkl. moms</p>
      </Drawer>}
    </>}
  </section>
}

function PaymentEditor({ flow, parts, partKey, payment, disabled, notice, onClose, onSave }: {
  partKey?: string; flow: BillingFlow; parts: BillingCandidate[]; payment: PlannedPayment | null; disabled: boolean; notice: ReactNode
  onClose: () => void; onSave: (command: Record<string, unknown>) => void
}) {
  const formId = useId()
  const [key, setKey] = useState(payment?.key ?? partKey ?? parts.find(p => {
    const b = billingPlanBalance(flow,p,25)
    return b.remaining > 0 && !b.stale
  })?.key)
  const initialPart = parts.find(p=>p.key === key)
  const [date, setDate] = useState(payment?.date ?? initialPart?.addition?.date ?? '')
  const [description, setDescription] = useState(payment?.description ?? (initialPart?.addition ? initialPart.title : ''))
  const [value, setValue] = useState(payment ? inputValue(gross(payment.netOre, payment.vatRate)) :
    initialPart?.addition ? inputValue(initialPart.fixedGrossOre!) : '')
  const [vat, setVat] = useState<BillingRate>(payment?.vatRate ?? 25)
  const part = parts.find(p => p.key === key)
  const base = payment ? { ...flow, plannedPayments: flow.plannedPayments?.filter(p => p.id !== payment.id) } : flow
  const balance = part && billingPlanBalance(base, part, vat)
  const vatRate = balance?.vat ?? vat
  const remaining = balance && gross(balance.remaining, vatRate)
  let amount: number | null = null
  try { amount = billingParseAmount(value.replaceAll(/\s/g,'')) } catch { /* Invalid while typing. */ }
  const problem = !part || balance?.stale ? 'Välj en aktuell avtalsdel.' : !value ? '' :
    !amount || amount <= 0 ? 'Ange ett positivt belopp med högst två decimaler.' :
    amount > (remaining ?? 0) ? 'Beloppet överstiger vad som återstår av avtalsdelen.' :
    gross(billingNet(amount, vatRate), vatRate) !== amount ? 'Justera med ett öre för att få exakt belopp med vald moms.' : ''
  const valid = !disabled && !problem && date && description.trim() && amount
  return <Drawer title={payment ? 'Ändra delbetalning' : 'Ny delbetalning'} onClose={onClose} footer={<>
    <button className="gizmo-button" type="button" onClick={onClose}>Avbryt</button>
    <button className="gizmo-button gizmo-primary" type="submit" form={formId} disabled={!valid}>Spara delbetalning</button>
  </>}>
    {notice}
    <form id={formId} onSubmit={event => {
      event.preventDefault()
      if (valid && part) onSave({ operation: 'save_planned_payment', edit: !!payment, id: payment?.id ?? crypto.randomUUID(),
        key: part.key, fingerprint: part.fingerprint, grossOre: amount, vatRate, date, description })
    }}>
      <fieldset className="gbf-fields" disabled={disabled}>
        <label className="gbf-wide">Avtalsdel<select value={part?.key ?? ''} required disabled={!!payment && !!initialPart?.addition} onChange={e => {
          const next = parts.find(p=>p.key === e.target.value)
          if (part?.addition || next?.addition) {
            setDate(next?.addition?.date ?? ''); setDescription(next?.addition ? next.title : '')
            setValue(next?.addition ? inputValue(next.fixedGrossOre!) : '')
          }
          setKey(e.target.value)
        }}>
          {!part && <option value="">Välj avtalsdel</option>}
          {parts.map(p => <option value={p.key} key={p.key}>{p.title}</option>)}
        </select></label>
        {part?.conditions && <p className="gbf-wide gbf-plan-condition">{part.conditions}</p>}
        <label className="gbf-wide">Beskrivning på underlaget<input required maxLength={1500} value={description} onChange={e => setDescription(e.target.value)} /></label>
        <label>Planerat fakturadatum<input required type="date" value={date} onChange={e => setDate(e.target.value)} /></label>
        <label>Moms<select value={vatRate} disabled={balance?.fixedVat} onChange={e => setVat(Number(e.target.value) as BillingRate)}>
          {[25,12,6,0].map(rate => <option key={rate} value={rate}>{rate} %</option>)}
        </select></label>
        <label>Belopp inkl. moms (kr)<input readOnly={!!part?.addition} required inputMode="decimal" value={value} onChange={e => setValue(e.target.value)} /></label>
        {!part?.addition && remaining !== undefined && !balance?.stale && <div className="gbf-plan-remainder">Kvar att planera inkl. moms
          <button type="button" className="gizmo-text-button" disabled={remaining <= 0} title="Använd återstående belopp" onClick={() => setValue(inputValue(remaining))}>{money(remaining)}</button></div>}
      </fieldset>
      {problem && <p role="alert" className="gbf-error">{problem}</p>}
    </form>
  </Drawer>
}
