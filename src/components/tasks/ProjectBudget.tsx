'use client'
import { useEffect, useState, type ReactNode } from 'react'
import { Calculator, ChevronDown, Clock3, FileOutput, FileSignature, ReceiptText, RefreshCw, type LucideIcon } from 'lucide-react'
import type { ActionCaseItemView } from '@/lib/action-cases/contracts'
import type { CustomerOfferDraft } from '@/lib/action-cases/customerOffers'
import type { ProjectInvoiceWorkspace } from '@/lib/supplier-invoices/contracts'
import { formatInvoiceAmount as money } from '@/lib/supplier-invoices/domain'
import { projectBudget } from '@/lib/action-cases/projectBudget'
import type { CustomerPlanning } from '@/lib/action-cases/customerPlanning'
import type { BillingWorkspace } from '@/lib/action-cases/billingFlow'
import { economyOverview } from '@/lib/action-cases/economyOverview'
import { timeHundredths, timeLabel, type TimeReport, type timeTargets } from '@/lib/action-cases/projectTime'
import './project-budget.css'

function headline(ore: number | null) {
  if (ore === null) return '—'
  if (ore !== 0 && Math.abs(ore) < 50) return money(ore)
  return (ore / 100).toLocaleString('sv-SE', { maximumFractionDigits: 0 }) + ' kr'
}

function OverviewRow({ name, icon: Icon, label, hint, amount, children }: {
  name: 'sales' | 'cost' | 'fixed' | 'time'; icon: LucideIcon; label: string; hint: string; amount: string; children: ReactNode
}) {
  return <details className="go-row" data-row={name}>
    <summary>
      <Icon className="go-icon" size={21} aria-hidden="true" />
      <span className="go-label">{label}</span>
      <span className="go-hint">{hint}</span>
      <strong>{amount}</strong>
      <ChevronDown className="go-arrow" size={18} aria-hidden="true" />
    </summary>
    <dl>{children}</dl>
  </details>
}

function Line({ label, value, note, total = false }: { label: string; value: string; note?: string; total?: boolean }) {
  return <div className={total ? 'go-total' : undefined}>
    <dt>{label}{note && <small>{note}</small>}</dt><dd>{value}</dd>
  </div>
}

type OverviewProps = { caseId: string; items: ActionCaseItemView[]; document: CustomerOfferDraft; locked: boolean; approved?: boolean; active: boolean
  targets?:ReturnType<typeof timeTargets>; planning?:CustomerPlanning | null; timeReport?:TimeReport | null; timeDirty?:boolean }

export default function ProjectBudget({ caseId, items, document, locked, approved = locked, active, targets, planning, timeReport, timeDirty }: OverviewProps) {
  const [ledger, setLedger] = useState<BillingWorkspace | null>(null)
  const [time, setTime] = useState<TimeReport | null>(null)
  const [failed, setFailed] = useState<string[]>([])
  const [refresh, setRefresh] = useState(0)
  useEffect(() => {
    if (!active) return
    const controller = new AbortController()
    setFailed([])
    async function read<T>(path: string, label: string, receive: (result: T) => void) {
      try {
        const res = await fetch('/api/action-cases/' + caseId + '/' + path, { cache: 'no-store', signal: controller.signal })
        if (!res.ok) throw Error()
        const result = await res.json()
        if (!controller.signal.aborted) receive(result)
      } catch {
        if (!controller.signal.aborted) setFailed(values => [...values,label])
      }
    }
    setLedger(null)
    void read<BillingWorkspace>('billing-flow','fakturering',setLedger)
    setTime(timeReport ?? null)
    if (!timeDirty) void read<TimeReport>('time-entries','tid',setTime)
    return () => controller.abort()
  }, [active,caseId,refresh,timeDirty,timeReport])
  const [workspace, setWorkspace] = useState<ProjectInvoiceWorkspace | null>(null), [error, setError] = useState(''), [loading, setLoading] = useState(false)
  useEffect(() => {
    if (!active) return
    const controller = new AbortController(); setLoading(true); setError('')
    void (async () => {
      try {
        const response = await fetch(`/api/action-cases/${caseId}/supplier-invoices`, { cache: 'no-store', signal: controller.signal })
        const body = await response.json()
        if (!response.ok) throw new Error(body.error || 'Kunde inte hämta leverantörsutfallet.')
        if (!controller.signal.aborted) setWorkspace(body)
      } catch (e) { if (!controller.signal.aborted) setError((e as Error).message) }
      finally { if (!controller.signal.aborted) setLoading(false) }
    })()
    return () => controller.abort()
  }, [active, caseId, refresh])
  const model = projectBudget(items, document, locked, workspace?.invoices || [], caseId)
  const value = (n: number | null, partial = false) => n === null ? '—' : <>{money(n)}{partial && <small className="gizmo-budget-partial">Delvis · känt underlag</small>}</>
  const margin = (n: number | null) => n === null ? '—' : `${n.toLocaleString('sv-SE', { maximumFractionDigits: 1 })} %`
  const incomplete = model.pricePartial || model.costPartial
  const actual = (n: number) => workspace && !error ? money(n) : '—'
  const overview = ledger?.available && ledger.flow ? economyOverview(ledger,approved,planning) : null
  const lines = targets?.flatMap(t => t.lines) ?? []
  const budgetHours = lines.reduce((s,l)=>s+l.hours,0)
  const reserve = lines.reduce((s,l)=>s+l.reserve,0)
  const hours = !timeDirty && time && !failed.includes('tid') ? time.rows.reduce((s,r)=>s+(timeHundredths(r.hours) ?? 0),0)/100 : null
  const fixed = overview?.fixed ?? null
  const fixedRows = overview ? [
    ...(overview.base !== null ? [{ title:'Grundavtal',amount:overview.base,billed:overview.baseBilled,cost:null }] : []),
    ...overview.orders.map(o=>({...o,title:'ÄTA · '+o.title})),
  ] : []
  const comparable = !locked || !incomplete
  const purchases = overview?.purchases ?? []
  const purchaseTotal = purchases.reduce((sum, p) => sum + p.billed, 0)
  const feesKnown = purchases.every(p => p.complete)
  const fees = purchases.reduce((sum, p) => sum + p.fee, 0)
  const discounts = purchases.reduce((sum, p) => sum + p.discount, 0)
  const fixedRemaining = fixed !== null && overview ? fixed - overview.fixedBilled : null
  const timeRemaining = lines.length && hours !== null ? Math.round((budgetHours + reserve - hours) * 100) / 100 : null
  const assigned = workspace?.invoices.filter(i => i.approvalStatus !== 'void' && i.allocations.some(a => a.caseId === caseId))
  const costRows = [
    ...model.rows,
    ...model.unassigned.map(r => ({ ...r, title: r.id === 'common' ? 'Ej momentfördelat' : r.id === 'other' ? 'Övrigt'
      : workspace?.targets.find(t => t.id === r.id)?.title || 'Tidigare moment eller ÄTA' })),
  ].filter(r => r.actualOre !== 0)
  const billingHint = failed.includes('fakturering') || ledger?.available === false ? 'Uppgifter saknas' : 'Hämtar belopp…'
  const onlyPurchases = overview && purchases.length > 0 && !overview.fixedBilled && !overview.otherBilled
  const billedHint = !overview ? billingHint : overview.review ? 'Endast bekräftade belopp'
    : onlyPurchases ? 'Enbart vidarefakturerade inköp'
    : !overview.billed ? 'Inget fakturerat netto'
    : overview.fixedBilled && !overview.otherBilled && !purchases.length ? 'Enbart fast pris' : 'Totalt på projektet'
  const fixedHint = !overview ? billingHint : fixed === null ? 'Inget godkänt fast pris'
    : fixedRows.length === 1 ? fixedRows[0].title
    : overview.base !== null && overview.orders.length === 1 ? 'Grundavtal och ' + overview.orders[0].title
    : (overview.base !== null ? 'Grundavtal och ' : '') + overview.orders.length + ' godkända tillägg'
  const timeHint = timeDirty ? 'Osparad tid' : failed.includes('tid') ? 'Uppgifter saknas' : hours === null ? 'Hämtar tid…'
    : timeLabel(hours) + ' rapporterat' + (lines.length ? '' : ' · ingen timbudget')
  const costHint = error ? 'Uppgifter saknas' : !assigned ? 'Hämtar inköp…'
    : assigned.length === 1 ? '1 leverantörsfaktura' : assigned.length + ' leverantörsfakturor'
  return <section className="gizmo-budget" aria-label="Ekonomiöversikt">
    <header>
      <h3>Översikt</h3><span>Exklusive moms</span>
      <button type="button" className="gizmo-text-button" aria-label="Uppdatera budgetutfall" title="Uppdatera ekonomi" disabled={loading} onClick={() => setRefresh(n => n + 1)}><RefreshCw size={17} /></button>
    </header>
    {failed.length > 0 && <p role="alert" className="gizmo-budget-error">Kunde inte hämta {failed.join(' och ')}.</p>}
    {error && <p role="alert" className="gizmo-budget-error">{error}</p>}
    {!!overview?.review && <p role="status">{overview.review} underlag behöver stämmas av. Fakturerat visar bekräftade belopp.</p>}
    <h4>Hittills</h4>
    <OverviewRow name="sales" icon={FileOutput} label="Fakturerat till kund" hint={billedHint} amount={headline(overview?.billed ?? null)}>
      {overview ? <>
        {fixedRows.filter(r => r.billed !== 0).map((r, i) => <Line key={i} label={r.title} value={money(r.billed)} />)}
        {overview.base === null && !!overview.baseBilled && <Line label="Grundavtal" value={money(overview.baseBilled)} />}
        {purchases.map((r,i) => <Line key={i} label={r.title} value={money(r.billed)}
          note={!r.complete ? 'Uppdelning saknas' : purchases.length > 1
            ? [r.fee && 'Varav arvode ' + money(r.fee), r.discount && 'Avdragen rabatt ' + money(r.discount)].filter(Boolean).join(' · ')
            : undefined} />)}
        {!!overview.otherBilled && <Line label="Övrigt fakturerat" value={money(overview.otherBilled)} />}
        {!!purchases.length && !onlyPurchases && <Line label="Varav vidarefakturerade inköp" value={money(purchaseTotal)} />}
        <Line total label="Fakturerat totalt" value={money(overview.billed)} />
        {!!purchases.length && <>
          <Line label="Varav entreprenörsarvode på inköp" value={feesKnown ? money(fees) : '—'} />
          {(!feesKnown || !!discounts) && <Line label="Redan avdragen rabatt på inköp" value={feesKnown ? money(discounts) : '—'} />}
        </>}
      </> : <Line label={billingHint} value="—" />}
    </OverviewRow>
    <OverviewRow name="cost" icon={ReceiptText} label="Inköp" hint={costHint} amount={headline(workspace && !error ? model.actualOre : null)}>
      {workspace && !error ? <>
        {costRows.map(r => <Line key={r.id} label={r.title} value={money(r.actualOre)} />)}
        <Line total label="Inköp efter krediteringar" value={money(model.actualOre)} />
      </> : <Line label={costHint} value="—" />}
    </OverviewRow>
    <h4>Återstår</h4>
    <OverviewRow name="fixed" icon={FileSignature} label="Kvar att fakturera på fast pris" hint={fixedHint} amount={headline(fixedRemaining)}>
      {fixed !== null && overview && fixedRemaining !== null ? <>
        {fixedRows.map((o,i) => <Line key={i} label={o.title} value={money(o.amount-o.billed)}
          note={o.billed ? 'Fakturerat ' + money(o.billed) + ' av ' + money(o.amount) : undefined} />)}
        <Line total label="Kvar av fast pris" value={money(fixedRemaining)} />
        <Line label="Avtalat fast pris" value={money(fixed)} />
        <Line label="Fakturerat på fast pris" value={money(overview.fixedBilled)} />
      </> : <Line label={fixedHint} value="—" />}
    </OverviewRow>
    <OverviewRow name="time" icon={Clock3} label="Kvar av timbudgeten" hint={timeHint} amount={timeRemaining === null ? '—' : timeLabel(timeRemaining)}>
      <Line label="Planerat eget arbete" value={lines.length ? timeLabel(budgetHours) : '—'} />
      <Line label="Reserv" value={lines.length ? timeLabel(reserve) : '—'} />
      <Line label="Rapporterad tid" value={hours === null ? '—' : timeLabel(hours)} />
      <Line total label="Kvar inklusive reserv" value={timeRemaining === null ? '—' : timeLabel(timeRemaining)} />
    </OverviewRow>
    <details className="go-details"><summary><Calculator size={16} aria-hidden="true" />Kalkyl per moment<ChevronDown className="go-arrow" size={16} aria-hidden="true" /></summary>
    {!!overview?.orders.length && <div className="go-wrap"><table className="go-facts" aria-label="Tilläggskalkyl">
      <thead><tr><th>Godkänt tillägg</th><th>Kundpris</th><th>Kalkylkostnad</th><th>Beräknat resultat</th></tr></thead>
      <tbody>{overview.orders.map((o,i)=><tr key={i}><th>{o.title}</th><td>{money(o.amount)}</td><td>{value(o.cost)}</td><td>{value(o.cost === null ? null : o.amount-o.cost)}</td></tr>)}</tbody>
    </table></div>}
    <h3>Grundkalkyl</h3>
    <dl className="gizmo-budget-summary go-estimate"><div><dt>{model.usesCalculationEstimate ? 'Preliminärt kundpris' : 'Beräknat kundpris'}</dt><dd>{value(model.priceOre, model.pricePartial)}</dd></div><div><dt>Beräknad internkostnad</dt><dd>{value(model.costOre, model.costPartial)}</dd></div><div><dt>{model.partial ? 'Preliminärt resultat' : 'Potentiellt resultat'}</dt><dd>{value(comparable ? model.resultOre : null, incomplete)}</dd></div><div><dt>{model.partial ? 'Preliminär marginal' : 'Beräknad marginal'}</dt><dd>{margin(comparable ? model.margin : null)}</dd></div></dl>
    {model.usesCalculationEstimate && <p>Kundpris från projektkalkylen används där avtalspris saknas. Det är en intern uppskattning, inte ett avtalspris.</p>}
    {incomplete && <p role="status">Kända belopp summeras även när underlaget är ofullständigt. Kundpris saknas helt eller delvis för {model.missingPrices} åtgärder; kostnadskalkyl för {model.missingCosts}. Resultat och marginal är preliminära och kan ändras när återstående belopp läggs in.</p>}
    {loading && <p role="status">Hämtar leverantörsutfall…</p>}
    <div className="gizmo-budget-table-wrap"><table><caption className="sr-only">Kundpris, kalkylkostnad och leverantörsutfall per åtgärd, exklusive moms</caption><thead><tr><th>Åtgärd</th><th>Kundpris</th><th>Beräknad internkostnad</th><th>Utfall internkostnad<br /><small>Leverantörsfakturor</small></th><th>Beräknat resultat</th><th>Marginal</th></tr></thead><tbody>
      {model.rows.map(row => <tr key={row.id}><th scope="row">{row.title}</th><td title={row.priceLabel}>{row.aggregate ? 'I klumpsumman' : value(row.priceOre, row.pricePartial)}<small>{row.priceLabel}</small></td><td>{value(row.costOre, row.costPartial)}</td><td>{actual(row.actualOre)}</td><td>{value(row.resultOre, row.pricePartial || row.costPartial)}</td><td>{margin(row.margin)}</td></tr>)}
      {model.commonPrices.length > 0 && <tr><th scope="row">Kundpris på projektnivå</th><td>{value(model.commonPriceOre, model.commonPricePartial)}</td><td colSpan={4}>Fördelas inte automatiskt på åtgärderna.</td></tr>}
      {model.unassigned.map(row => <tr key={row.id}><th scope="row">{row.id === 'common' ? 'Ej momentfördelat' : row.id === 'other' ? 'Övrigt' : workspace?.targets.find(t => t.id === row.id)?.title || 'Tidigare moment eller ÄTA'}</th><td>Bedöms separat</td><td>—</td><td>{money(row.actualOre)}</td><td>—</td><td>—</td></tr>)}
    </tbody><tfoot><tr><th scope="row">{incomplete ? 'Summa kända belopp' : 'Summa projekt'}</th><td>{value(model.priceOre, model.pricePartial)}</td><td>{value(model.costOre, model.costPartial)}</td><td>{actual(model.actualOre)}</td><td>{value(comparable ? model.resultOre : null, incomplete)}</td><td>{margin(comparable ? model.margin : null)}</td></tr></tfoot></table></div>
    <p>Beräknat resultat jämför kundpris med kalkylens interna kostnad inklusive kalkylreserv. Löpande delar kan bygga på kalkylestimat eller planeringsbudget, inte garanterad intäkt. Utfall visar registrerade leverantörsfakturor med krediter, inte eget arbete eller alla återstående kostnader. Utfallet läggs inte ovanpå kalkylen.</p>
    </details>
  </section>
}
