'use client'

import { useId, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowRight, ArrowUp, CalendarDays, LockKeyhole, Pencil, Plus, Trash2, Undo2 } from 'lucide-react'
import {
  billingCanReturnPayment, billingUnplannedAmount, type AgreedPayment, billingMoney as money, billingNet, billingParseAmount,
  billingPlanBalance, billingPlanSettlement, billingPlanPart, billingTotals, billingSelectionMatches, type BillingCandidate, type BillingEntry,
  type BillingFlow, type BillingRate, type BillingWorkspace, type PlannedPayment,
} from '@/lib/action-cases/billingFlow'
import Drawer from './BillingDrawer'

export type ScheduleView = { version: number; installments?: { id: string; plannedDate: string }[]; orderId?: string; document: ReactNode; onSaved: () => void }
type ScheduleProps = {
  view: ScheduleView; data: BillingWorkspace | null; editable: boolean; busy: boolean; notice: ReactNode
  onCommand: (command: Record<string, unknown>) => Promise<BillingWorkspace | null>
  onReview: (lines: { id: string; netOre: number; planned: boolean; agreed?: AgreedPayment }[]) => void
}
const gross = (netOre: number, vatRate: BillingRate) => billingTotals([{ netOre, vatRate }]).grossOre
const inputValue = (ore: number) => (ore / 100).toFixed(2).replace('.', ',')

type ScheduleRow = {
  id:string; part?:BillingCandidate; description:string; date:string; stage:string; amount:number; vatRate:BillingRate
  selectable:number; entry?:BillingEntry; payment?:PlannedPayment; agreed?:AgreedPayment
  settlement?:ReturnType<typeof billingPlanSettlement>
}
const filters=[['all','Alla'],['ready','Att fakturera'],['reserved','I underlag'],['done','Klar'],['review','Stäm av']] as const
const columns=[['source','Avser'],['description','Delbetalning'],['condition','Villkor'],['date','Planerat datum'],['amount','Belopp inkl. moms'],['stage','Status']] as const
function stageGroup(stage:string) {
  if (['Enligt villkor','Planerad','Att fakturera'].includes(stage)) return 'ready'
  if (stage==='I underlag') return 'reserved'
  if (['Fakturerad','Krediterad','Avstådd'].includes(stage)) return 'done'
  return 'review'
}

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
  const [stageFilter,setStageFilter]=useState<typeof filters[number][0]>('all')
  const [sort,setSort]=useState<{key:typeof columns[number][0];desc:boolean}>({key:'date',desc:false})
  const [picked, setPicked] = useState<string[]>([])
  const [dialog, setDialog] = useState<{ revision: number; editor?: PlannedPayment | 'new'; partKey?: string; dateOnly?: boolean; remove?: PlannedPayment } | null>(null)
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
  const contractDate = (part?:BillingCandidate) => part?.addition?.date ??
    view.installments?.find(i=>'base:payment:'+i.id === part?.key)?.plannedDate ?? ''
  const suggestions = balances.flatMap(b => {
    if (b.remaining <= 0) return []
    const {part} = b
    const amount = billingUnplannedAmount(part,b)
    const date = contractDate(part)
    const stage = b.stale ? 'Ändrat avtal' : gross(b.remaining,b.vat) !== amount ? 'Stäm av moms'
      : part.addition && part.fixedGrossOre !== amount ? 'Stäm av belopp' : date ? 'Planerad' : 'Enligt villkor'
    const agreed = {key:part.key, fingerprint:part.fingerprint, vatRate:b.vat, date}
    return [{part, id:'agreed:'+part.key, description:part.title, date, stage, amount, agreed,
      selectable:stageGroup(stage)==='ready' ? b.remaining : 0, vatRate:b.vat}]
  })
  const rows: ScheduleRow[] = [
    ...suggestions,
    ...drafts.filter(p=>visible(p.key)).map(p=>({
      id:p.id, description:p.description, date:p.date, payment:p, part:parts.find(c=>c.key===p.key),
      stage:!known(p) ? 'Ändrat avtal' : p.date ? 'Planerad' : 'Enligt villkor',
      selectable:known(p) ? p.netOre : 0, vatRate:p.vatRate, amount:gross(p.netOre,p.vatRate),
    })),
    ...(flow?.entries ?? []).flatMap(e=>{
      const a=flow?.agreements.find(t=>t.id===e.agreementId)
      if (!flow || e.superseded || !a || !billingPlanPart(a) || !visible(a.key)) return []
      const settlement=billingPlanSettlement(flow,e,data?.invoiceStatus)
      const selectable=e.fromPlan && !settlement.cancelled && !settlement.mismatch && !settlement.blocked
        ? Math.max(0,settlement.availableOre) : 0
      return [{id:e.id,part:a,entry:e,settlement,stage:entryStage(settlement),selectable,
        date:e.undatedPlan ? '' : e.date,description:e.description,vatRate:e.vatRate,
        amount:gross(e.netOre-(e.adjustedOre ?? 0)-e.waivedOre,e.vatRate)}]
    }),
  ]
  const summary=rows.reduce((totals,r)=>{
    if (r.settlement) {
      totals.invoiced+=gross(r.settlement.invoicedOre,r.vatRate)
      totals.reserved+=gross(r.settlement.reservedOre,r.vatRate)
    }
    totals.remaining+=gross(r.selectable,r.vatRate)
    return totals
  },{invoiced:0,reserved:0,remaining:0})
  const filtered=rows.filter(row=>stageFilter==='all' || stageGroup(row.stage)===stageFilter)
  const sortValue=(row:ScheduleRow) => {
    if (sort.key==='source') return row.part?.addition?.title ?? 'Grundavtal'
    if (sort.key==='condition') return row.part?.conditions ?? ''
    return row[sort.key]
  }
  filtered.sort((a,b)=>{
    const x=sortValue(a), y=sortValue(b)
    if (sort.key==='date' && (!x || !y)) return Number(!x)-Number(!y)
    return (sort.desc ? -1 : 1)*(typeof x==='number' && typeof y==='number' ? x-y
      : String(x).localeCompare(String(y),'sv',{numeric:true}))
  })
  const eligible=filtered.filter(r=>r.selectable>0)
  const selected=eligible.filter(r=>picked.includes(r.id)).map(r=>({
    id:r.id,netOre:r.selectable,vatRate:r.vatRate,planned:!r.entry,agreed:r.agreed,
  }))
  const exact=billingSelectionMatches(selected)
  const agreed=selected.reduce((sum,row)=>sum+gross(row.netOre,row.vatRate),0)
  const canSplit=balances.some(b=>!b.part.addition && !b.stale && b.remaining>0)
  function edit(row:ScheduleRow, dateOnly = false) {
    if (!data || !writable || row.entry || (row.agreed && row.stage==='Ändrat avtal')) return
    setDialog({revision:data.revision, editor:row.payment ?? 'new', partKey:row.part?.key, dateOnly})
  }
  function toggle(row:ScheduleRow) {
    setReceipt('')
    setPicked(old=>old.includes(row.id) ? old.filter(id=>id!==row.id) : [...old,row.id])
  }

  async function save(command: Record<string, unknown>, message: string) {
    setReceipt('')
    const saved = await onCommand(command)
    if (!saved) return
    setDialog(null); setPicked([]); setReceipt(message)
  }

  return <section className="gbf gbf-plan" aria-label="Betalningsplan">
    <div className="psi sir gbf-schedule">
      <div className="sir-bar">
        {orders.size > 0 && <select aria-label="Visa avtal eller tillägg" value={chosen}
          onChange={event=>{setFilter(event.target.value); setStageFilter('all'); setPicked([]); setDialog(null); setReceipt('')}}>
          <option value="">Alla avtal och tillägg</option>
          {available.some(p=>!p.addition) && <option value="base">Grundavtal</option>}
          {Array.from(orders,([id,title])=><option key={id} value={id}>Tillägg · {title}</option>)}
        </select>}
        {view.version > 0 && !orders.size && <span className="gbf-plan-lock"><LockKeyhole size={15}/>Grundavtal · Version {view.version}</span>}
        {data?.canManage && canSplit && <button className="gizmo-button" type="button" disabled={!writable}
          onClick={()=>setDialog({revision:data.revision, editor:'new'})}><Plus size={16}/>Ny delbetalning</button>}
      </div>
      {!editor && !remove && notice}
      {!data && !notice && <p role="status">Hämtar betalningsplan…</p>}
      {data && flow && <>
        {!parts.length && <p className="gbf-warning">Det finns ingen komplett låst betalningsplan för den här avtalsversionen.</p>}
        {needsReview && <p className="gbf-warning">Tidigare underlag behöver stämmas av under Underlag och fakturor.</p>}
        {(!data.canManage || data.cancelled || flow.economyClosed) && <p className="gbf-status">Betalningsplanen är skrivskyddad.</p>}
        {!!rows.length && <>
          <div className="sir-tools">
            <div role="group" aria-label="Filtrera delbetalningar">{filters.map(([key,label])=>{
              const count=key==='all' ? rows.length : rows.filter(r=>stageGroup(r.stage)===key).length
              if (!count && key==='review' && stageFilter!==key) return null
              return <button type="button" key={key} data-status={key} aria-pressed={stageFilter===key}
                onClick={()=>{setStageFilter(key);setPicked([]);setReceipt('')}}>{label} ({count})</button>
            })}</div>
            {data.canManage && <span className="gbf-selection">
              {!!selected.length && <strong>{selected.length} {selected.length === 1 ? 'vald' : 'valda'} · {money(agreed)} inkl. moms</strong>}
              <button type="button" className="gizmo-button gizmo-primary" disabled={!exact || !writable || !selected.length}
                onClick={()=>onReview(selected.map(row=>row.agreed ? {...row,id:crypto.randomUUID()} : row))}>
                Skapa fakturaunderlag<ArrowRight size={16}/></button>
            </span>}
          </div>
          {!exact && <p className="gbf-warning" role="alert">Underlaget blir {money(billingTotals(selected).grossOre)} efter momsavrundning. Välj delarna var för sig.</p>}
          <div className="sir-scroll" role="region" tabIndex={0} aria-label="Betalningsplanens rader">
            <table aria-label="Delbetalningar" className="sir-table gbf-plan-rows">
              <thead><tr>
                <th scope="col" className="gbf-pay-check">{data.canManage && !!eligible.length && <input type="checkbox"
                  aria-label="Välj alla delbetalningar i urvalet" checked={selected.length===eligible.length}
                  ref={e=>{if(e) e.indeterminate=!!selected.length && selected.length!==eligible.length}}
                  disabled={!writable || eligible.length>100}
                  onChange={e=>setPicked(e.target.checked ? eligible.map(r=>r.id) : [])}/>}</th>
                {columns.map(([key,label])=><th key={key} scope="col" data-field={key}
                  aria-sort={sort.key!==key ? 'none' : sort.desc ? 'descending' : 'ascending'}>
                  <button type="button" onClick={()=>setSort({key,desc:sort.key===key && !sort.desc})}>{label}
                    {sort.key===key && (sort.desc ? <ArrowDown size={14}/> : <ArrowUp size={14}/>)}</button>
                </th>)}
                <th scope="col" className="gbf-pay-tools" aria-label="Åtgärder"/>
              </tr></thead>
              <tbody>{filtered.map(row=>{
                const {part,entry,payment,description}=row
                const checked=selected.some(p=>p.id===row.id)
                const canEdit=!entry && data.canManage && !!parts.length && !(row.agreed && row.stage==='Ändrat avtal')
                const canPick=row.selectable>0 && data.canManage && writable && (checked || selected.length<100)
                const addition=part?.addition
                const prefix=addition ? 'Tillägg · '+addition.title+' · ' : ''
                const title=prefix && description.startsWith(prefix) ? description.slice(prefix.length) : description
                const contract=part && description!==part.title && !description.startsWith(part.title+' · ') ? part.title : ''
                const remaining=row.selectable>0 && gross(row.selectable,row.vatRate)!==row.amount ? 'Kvar: '+money(gross(row.selectable,row.vatRate)) : ''
                const invoices=entry ? flow.bases.flatMap(b=>{
                  if (b.status==='cancelled' || !b.lines.some(l=>l.entryId===entry.id)) return []
                  const check=data.invoiceStatus?.checks[b.id]
                  return check ? ['Faktura '+check.number+(check.booked?' · Bokförd':'')+(check.sent?' · Skickad':'')] : []
                }) : []
                return <tr key={row.id} data-status={stageGroup(row.stage)} data-picked={checked}
                  onClick={()=>{if(canPick) toggle(row)}} data-selectable={canPick}>
                  <td className="gbf-pay-check" onClick={e=>e.stopPropagation()}>{row.selectable>0 && data.canManage &&
                    <input type="checkbox" checked={checked} aria-label={'Välj '+description} disabled={!canPick} onChange={()=>toggle(row)}/>}</td>
                  <td data-field="source" title={addition?.title}>{addition?.title ?? 'Grundavtal'}</td>
                  <td data-field="description" title={[title,contract].filter(Boolean).join(' · ')}>{title}{contract && <small>{contract}</small>}</td>
                  <td data-field="condition" title={[part?.conditions,contractDate(part) && contractDate(part)!==row.date ? 'Avtalat datum: '+contractDate(part) : ''].filter(Boolean).join(' · ')}>{part?.conditions || '–'}{contractDate(part) && contractDate(part)!==row.date &&
                    <small>Avtalat datum: {contractDate(part)}</small>}</td>
                  <td data-field="date">{canEdit ? <button type="button" className="gbf-pay-date" disabled={!writable}
                    aria-label={'Planerat fakturadatum för '+description} title="Ändra planerat fakturadatum"
                    onClick={e=>{e.stopPropagation();edit(row,true)}}><CalendarDays size={14}/>{row.date || '–'}</button>
                    : row.date ? <time>{row.date}</time> : '–'}</td>
                  <td data-field="amount" title={remaining || undefined}>{money(row.amount)}
                    {remaining && <small>{remaining}</small>}</td>
                  <td data-field="stage" title={[row.stage,...invoices].join(' · ')}>{row.stage}
                    {invoices.length>0 && <small>{invoices.join(' · ')}</small>}
                  </td>
                  <td className="gbf-pay-tools" onClick={e=>e.stopPropagation()}><div className="gbf-row-actions">
                    {canEdit && <button type="button" title="Ändra delbetalning" aria-label={'Ändra '+description} disabled={!writable}
                      onClick={()=>edit(row)}><Pencil size={15}/></button>}
                    {payment && data.canManage && <button type="button" title="Ta bort planering" aria-label={'Ta bort planering för '+description}
                      disabled={!writable} onClick={()=>setDialog({revision:data.revision,remove:payment})}><Trash2 size={15}/></button>}
                    {entry && data.canManage && parts.some(c=>c.key===part?.key) && billingCanReturnPayment(flow,entry) &&
                      <button type="button" title="Tillbaka till planen" aria-label={'Tillbaka till planen: '+description} disabled={!writable}
                        onClick={()=>void save({operation:'return_planned_payment',id:entry.id,newId:crypto.randomUUID()},'Delbetalningen är tillbaka i planen.')}><Undo2 size={16}/></button>}
                  </div></td>
                </tr>
              })}</tbody>
            </table>
          </div>
          {!filtered.length && <p className="gbf-plan-empty">Inga delbetalningar i urvalet.</p>}
        </>}
        {!!parts.length && <div className="gbf-schedule-totals" aria-label={orders.has(chosen) ? 'Tilläggets saldo inklusive moms' : 'Saldo inklusive moms'}>
          <span>Avtalat inkl. moms: {money(parts.reduce((sum,p)=>sum+(p.fixedGrossOre ?? 0),0))}</span>
          <span>Reserverat: {money(summary.reserved)}</span>
          <span>Fakturerat: {money(summary.invoiced)}</span>
          <strong>Kvar för nya underlag inkl. moms: {money(summary.remaining)}</strong>
        </div>}
      </>}
    </div>
    {data && view.document && (!balances.length ? view.document : parts.some(p=>!p.addition) &&
      <details className="gbf-plan-terms"><summary>Avtalade villkor</summary>{view.document}</details>)}
    {data && flow && <>
      {receipt && !notice && <p role="status" className="gbf-status">{receipt}</p>}
      {editor && parts.length > 0 && <PaymentEditor contractDate={contractDate} flow={flow} partKey={partKey} parts={parts} payment={editor === 'new' ? null : editor}
        dateOnly={dialog?.dateOnly} disabled={!writable} notice={notice} onClose={() => { if (!busy) setDialog(null) }} onSave={command => void save(command, 'Delbetalning sparad.')} />}
      {remove && <Drawer title="Ta bort planeringen?" onClose={() => { if (!busy) setDialog(null) }}
        footer={<><button type="button" className="gizmo-button" disabled={busy} onClick={() => setDialog(null)}>Avbryt</button>
          <button type="button" className="gizmo-button gizmo-primary" disabled={!writable} onClick={() => void save({ operation: 'remove_planned_payment', id: remove.id }, 'Planeringen borttagen. Avtalsbeloppet finns kvar.')}>Ta bort</button></>}>
        {notice}<p>{remove.date && remove.date+' · '}{remove.description} · {money(gross(remove.netOre, remove.vatRate))} inkl. moms</p>
      </Drawer>}
    </>}
  </section>
}

function PaymentEditor({ contractDate, flow, parts, partKey, dateOnly, payment, disabled, notice, onClose, onSave }: {
  dateOnly?: boolean
  partKey?: string; flow: BillingFlow; parts: BillingCandidate[]; payment: PlannedPayment | null; disabled: boolean; notice: ReactNode
  contractDate: (part?:BillingCandidate)=>string
  onClose: () => void; onSave: (command: Record<string, unknown>) => void
}) {
  const formId = useId()
  const [key, setKey] = useState(payment?.key ?? partKey ?? parts.find(p => {
    const b = billingPlanBalance(flow,p,25)
    return b.remaining > 0 && !b.stale
  })?.key)
  const initialPart = parts.find(p=>p.key === key)
  const initialBalance = initialPart && billingPlanBalance(flow,initialPart,25)
  const [date, setDate] = useState(payment?.date ?? contractDate(initialPart))
  const [description, setDescription] = useState(payment?.description ?? (initialPart && (partKey || initialPart.addition) ? initialPart.title : ''))
  const [value, setValue] = useState(payment ? inputValue(gross(payment.netOre, payment.vatRate)) :
    initialPart && initialBalance && (partKey || initialPart.addition) ? inputValue(billingUnplannedAmount(initialPart,initialBalance)) : '')
  const [vat, setVat] = useState<BillingRate>(payment?.vatRate ?? 25)
  const part = parts.find(p => p.key === key)
  const base = payment ? { ...flow, plannedPayments: flow.plannedPayments?.filter(p => p.id !== payment.id) } : flow
  const balance = part && billingPlanBalance(base, part, vat)
  const vatRate = balance?.vat ?? vat
  const fixedAmount = dateOnly || !!part?.addition || (!!partKey && !payment)
  const remaining = balance && gross(balance.remaining, vatRate)
  let amount: number | null = null
  try { amount = billingParseAmount(value.replaceAll(/\s/g,'')) } catch { /* Invalid while typing. */ }
  const problem = !part || balance?.stale ? 'Välj en aktuell avtalsdel.' : !value ? '' :
    !amount || amount <= 0 ? 'Ange ett positivt belopp med högst två decimaler.' :
    amount > (remaining ?? 0) ? 'Beloppet överstiger vad som återstår av avtalsdelen.' :
    gross(billingNet(amount, vatRate), vatRate) !== amount ? 'Justera med ett öre för att få exakt belopp med vald moms.' : ''
  const valid = !disabled && !problem && description.trim() && amount
  return <Drawer title={dateOnly ? 'Planerat fakturadatum' : payment || partKey ? 'Ändra delbetalning' : 'Ny delbetalning'} onClose={onClose} footer={<>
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
        <label className="gbf-wide">Avtalsdel<select value={part?.key ?? ''} required disabled={!!partKey || (!!payment && !!initialPart?.addition)} onChange={e => {
          const next = parts.find(p=>p.key === e.target.value)
          if (part?.addition || next?.addition) {
            setDate(contractDate(next)); setDescription(next?.addition ? next.title : '')
            setValue(next?.addition ? inputValue(next.fixedGrossOre!) : '')
          }
          setKey(e.target.value)
        }}>
          {!part && <option value="">Välj avtalsdel</option>}
          {parts.map(p => <option value={p.key} key={p.key}>{p.title}</option>)}
        </select></label>
        {part?.conditions && <p className="gbf-wide gbf-plan-condition">{part.conditions}</p>}
        <label className="gbf-wide">Beskrivning på underlaget<input readOnly={dateOnly} required maxLength={1500} value={description} onChange={e => setDescription(e.target.value)} /></label>
        <label>Planerat fakturadatum<input type="date" value={date} onChange={e => setDate(e.target.value)} /><small>Valfritt</small></label>
        <label>Moms<select value={vatRate} disabled={dateOnly || balance?.fixedVat} onChange={e => setVat(Number(e.target.value) as BillingRate)}>
          {[25,12,6,0].map(rate => <option key={rate} value={rate}>{rate} %</option>)}
        </select></label>
        <label>Belopp inkl. moms (kr)<input readOnly={fixedAmount} required inputMode="decimal" value={value} onChange={e => setValue(e.target.value)} /></label>
        {!fixedAmount && remaining !== undefined && !balance?.stale && <div className="gbf-plan-remainder">Kvar att planera inkl. moms
          <button type="button" className="gizmo-text-button" disabled={remaining <= 0} title="Använd återstående belopp" onClick={() => setValue(inputValue(remaining))}>{money(remaining)}</button></div>}
      </fieldset>
      {problem && <p role="alert" className="gbf-error">{problem}</p>}
    </form>
  </Drawer>
}
