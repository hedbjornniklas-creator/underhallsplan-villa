'use client'

import { useId, useState, type ReactNode } from 'react'
import { ArrowRight, LockKeyhole, Pencil, Plus, Trash2, Undo2 } from 'lucide-react'
import {
  billingCanReturnPayment, billingEntryBalance, billingMoney as money, billingNet, billingParseAmount,
  billingPlanBalance, billingPlanPart, billingTotals, type BillingCandidate, type BillingEntry,
  type BillingFlow, type BillingRate, type BillingWorkspace, type PlannedPayment,
} from '@/lib/action-cases/billingFlow'
import Drawer from './BillingDrawer'

export type ScheduleView = { version: number; document: ReactNode; onSaved: () => void }
type ScheduleProps = {
  view: ScheduleView; data: BillingWorkspace | null; editable: boolean; busy: boolean; notice: ReactNode
  onCommand: (command: Record<string, unknown>) => Promise<BillingWorkspace | null>
  onReview: (lines: { id: string; netOre: number; planned: boolean }[]) => void
}
const gross = (netOre: number, vatRate: BillingRate) => billingTotals([{ netOre, vatRate }]).grossOre
const inputValue = (ore: number) => (ore / 100).toFixed(2).replace('.', ',')

function entryStage(flow: BillingFlow, row: BillingEntry) {
  const b = billingEntryBalance(flow, row)
  if (b.blocked) return 'Inväntar kredit'
  if (b.availableOre) return b.availableOre < 0 ? 'Att kreditera' : 'Att fakturera'
  if (b.reservedOre) return 'I underlag'
  if (b.invoicedOre) return b.invoicedOre < 0 ? 'Krediterad' : 'Fakturerad'
  return 'Avstådd'
}

export default function ProjectInvoiceSchedule({ data, view, editable, busy, notice, onCommand, onReview }: ScheduleProps) {
  const [picked, setPicked] = useState<string[]>([])
  const [dialog, setDialog] = useState<{ revision: number; editor?: PlannedPayment | 'new'; remove?: PlannedPayment } | null>(null)
  // A retry can complete via the shared save handler, outside this dialog.
  const { editor, remove } = dialog && dialog.revision === data?.revision ? dialog : {}
  const [receipt, setReceipt] = useState('')
  const flow = data?.flow
  const parts = data?.paymentPlanVersion === view.version ? data.candidates.filter(billingPlanPart) : []
  const drafts = flow?.plannedPayments ?? []
  const balances = flow ? parts.map(part => ({ part, ...billingPlanBalance(flow, part, 25) })) : []
  const needsReview = !!data?.legacyCount && !flow?.legacyConfirmed
  const writable = editable && !flow?.economyClosed && !needsReview
  const known = (p: PlannedPayment) => balances.some(b => b.part.key === p.key && b.part.fingerprint === p.fingerprint && !b.stale)
  const rows = [
    ...drafts.map(p => ({ key: p.key, row: p, stage: known(p) ? 'Planerad' : 'Ändrat avtal' })),
    ...(flow?.entries ?? []).flatMap(e => {
      const a = flow?.agreements.find(t => t.id === e.agreementId)
      return flow && !e.superseded && a && billingPlanPart(a) ? [{ key: a.key, row: e, stage: entryStage(flow, e) }] : []
    }),
  ].sort((a,b) => a.row.date.localeCompare(b.row.date))
  const selectable = (row: PlannedPayment | BillingEntry) => {
    if (!('agreementId' in row)) return known(row) ? row.netOre : 0
    return flow && row.fromPlan ? billingEntryBalance(flow, row).availableOre : 0
  }
  const selected = rows.flatMap(({ row }) => {
    const netOre = selectable(row)
    return picked.includes(row.id) && netOre > 0
      ? [{ id: row.id, netOre, vatRate: row.vatRate, planned: !('agreementId' in row) }] : []
  })

  async function save(command: Record<string, unknown>, message: string) {
    setReceipt('')
    const saved = await onCommand(command)
    if (!saved) return
    setDialog(null); setPicked([]); setReceipt(message)
  }

  return <section className="gbf gbf-plan" aria-label="Betalningsplan">
    <div className="gbf-toolbar"><h3>Avtalad betalningsplan</h3>
      <span className="gbf-plan-lock"><LockKeyhole size={15} />Låst · Version {view.version}</span>
    </div>
    {balances.length ? <>
      <div className="gbf-table gbf-register"><table aria-label="Avtalade belopp inklusive moms">
        <thead><tr><th>Avtalsdel</th><th className="gbf-number">Avtalat inkl. moms</th><th className="gbf-number">Kvar att planera</th></tr></thead>
        <tbody>{balances.map(b => <tr key={b.part.key}><td>{b.part.title}</td>
          <td className="gbf-number">{money(b.part.fixedGrossOre!)}</td>
          <td className="gbf-number">{b.stale ? 'Ändrat avtal' : money(gross(b.remaining, b.vat))}</td>
        </tr>)}</tbody>
        <tfoot><tr><td>Summa</td><td className="gbf-number">{money(data!.baseFixedGrossOre!)}</td>
          <td className="gbf-number">{!balances.some(b => b.stale) && money(balances.reduce((sum,b) => sum + gross(b.remaining,b.vat), 0))}</td>
        </tr></tfoot>
      </table></div>
      <details className="gbf-plan-terms"><summary>Avtalade villkor</summary>{view.document}</details>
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
        <thead><tr><th aria-label="Välj" /><th>Planerat datum</th><th>Delbetalning</th><th className="gbf-number">Belopp inkl. moms</th><th>Status</th><th aria-label="Åtgärder" /></tr></thead>
        <tbody>{rows.map(({ row, key, stage }) => {
          const draft = !('agreementId' in row)
          const pickedNow = selected.some(p => p.id === row.id)
          const title = parts.find(c => c.key === key)?.title ?? flow.agreements.find(a => a.key === key)?.title
          return <tr key={row.id} data-picked={pickedNow}>
            <td>{selectable(row) > 0 && <input type="checkbox" aria-label={'Välj ' + row.description} checked={pickedNow}
              disabled={!writable || (!pickedNow && selected.length >= 100)}
              onChange={() => { setReceipt(''); setPicked(pickedNow ? picked.filter(v => v !== row.id) : [...picked,row.id]) }} />}</td>
            <td><time>{row.date}</time></td>
            <td>{row.description}{title !== row.description && <small>{title}</small>}</td>
            <td className="gbf-number">{money(gross(draft ? row.netOre : row.netOre - (row.adjustedOre ?? 0) - row.waivedOre, row.vatRate))}</td>
            <td><span className="gbf-plan-stage" data-stage={stage}>{stage}</span></td>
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
        <strong>{selected.length} valda · {money(billingTotals(selected).grossOre)} inkl. moms</strong>
        <button type="button" className="gizmo-button gizmo-primary" disabled={!writable || !selected.length}
          onClick={() => onReview(selected)}>Skapa fakturaunderlag<ArrowRight size={16} /></button>
      </div>}
      {receipt && !notice && <p role="status" className="gbf-status">{receipt}</p>}
      {editor && parts.length > 0 && <PaymentEditor flow={flow} parts={parts} payment={editor === 'new' ? null : editor}
        disabled={!writable} notice={notice} onClose={() => { if (!busy) setDialog(null) }} onSave={command => void save(command, 'Delbetalning sparad.')} />}
      {remove && <Drawer title="Ta bort delbetalning?" onClose={() => { if (!busy) setDialog(null) }}
        footer={<><button type="button" className="gizmo-button" disabled={busy} onClick={() => setDialog(null)}>Avbryt</button>
          <button type="button" className="gizmo-button gizmo-primary" disabled={!writable} onClick={() => void save({ operation: 'remove_planned_payment', id: remove.id }, 'Delbetalning borttagen.')}>Ta bort</button></>}>
        {notice}<p>{remove.date} · {remove.description} · {money(gross(remove.netOre, remove.vatRate))} inkl. moms</p>
      </Drawer>}
    </>}
  </section>
}

function PaymentEditor({ flow, parts, payment, disabled, notice, onClose, onSave }: {
  flow: BillingFlow; parts: BillingCandidate[]; payment: PlannedPayment | null; disabled: boolean; notice: ReactNode
  onClose: () => void; onSave: (command: Record<string, unknown>) => void
}) {
  const formId = useId()
  const [key, setKey] = useState(payment?.key ?? parts.find(p => {
    const b = billingPlanBalance(flow,p,25)
    return b.remaining > 0 && !b.stale
  })?.key)
  const [date, setDate] = useState(payment?.date ?? '')
  const [description, setDescription] = useState(payment?.description ?? '')
  const [value, setValue] = useState(payment ? inputValue(gross(payment.netOre, payment.vatRate)) : '')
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
        <label className="gbf-wide">Avtalsdel<select value={part?.key ?? ''} required onChange={e => setKey(e.target.value)}>
          {!part && <option value="">Välj avtalsdel</option>}
          {parts.map(p => <option value={p.key} key={p.key}>{p.title}</option>)}
        </select></label>
        {part?.conditions && <p className="gbf-wide gbf-plan-condition">{part.conditions}</p>}
        <label className="gbf-wide">Beskrivning på underlaget<input required maxLength={1500} value={description} onChange={e => setDescription(e.target.value)} /></label>
        <label>Planerat fakturadatum<input required type="date" value={date} onChange={e => setDate(e.target.value)} /></label>
        <label>Moms<select value={vatRate} disabled={balance?.fixedVat} onChange={e => setVat(Number(e.target.value) as BillingRate)}>
          {[25,12,6,0].map(rate => <option key={rate} value={rate}>{rate} %</option>)}
        </select></label>
        <label>Belopp inkl. moms (kr)<input required inputMode="decimal" value={value} onChange={e => setValue(e.target.value)} /></label>
        {remaining !== undefined && !balance?.stale && <div className="gbf-plan-remainder">Kvar att planera inkl. moms
          <button type="button" className="gizmo-text-button" disabled={remaining <= 0} title="Använd återstående belopp" onClick={() => setValue(inputValue(remaining))}>{money(remaining)}</button></div>}
      </fieldset>
      {problem && <p role="alert" className="gbf-error">{problem}</p>}
    </form>
  </Drawer>
}
