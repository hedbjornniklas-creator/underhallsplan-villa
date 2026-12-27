'use client'
import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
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
  return <section className="gizmo-budget" aria-label="Ekonomiöversikt">
    <header><h3>Projektöversikt <small>exklusive moms</small></h3><button type="button" className="gizmo-text-button" aria-label="Uppdatera budgetutfall" title="Uppdatera ekonomi" disabled={loading} onClick={() => setRefresh(n => n + 1)}><RefreshCw size={17} /></button></header>
    <dl className="gizmo-budget-summary">
      <div><dt>Avtalat fast pris</dt><dd>{value(fixed)}</dd></div>
      <div><dt>Fakturerat totalt</dt><dd>{value(overview?.billed ?? null)}</dd></div>
      <div><dt>Inköp</dt><dd>{actual(model.actualOre)}</dd></div>
      <div><dt>Rapporterad tid</dt><dd>{hours === null ? '—' : timeLabel(hours)}</dd></div>
    </dl>
    {failed.length > 0 && <p role="alert" className="gizmo-budget-error">Kunde inte hämta {failed.join(' och ')}.</p>}
    {error && <p role="alert" className="gizmo-budget-error">{error}</p>}
    {!!overview?.review && <p role="status">{overview.review} underlag behöver stämmas av. Fakturerat visar bekräftade belopp.</p>}
    {!!fixedRows.length && overview && fixed !== null && <div className="go-wrap">
      <table className="go-facts" aria-label="Fasta priser"><thead><tr><th>Avtal och tillägg</th><th>Fast pris</th><th>Fakturerat</th><th>Kvar att fakturera</th></tr></thead>
      <tbody>{fixedRows.map((o,i)=><tr key={i}><th scope="row">{o.title}</th><td>{money(o.amount)}</td><td>{money(o.billed)}</td><td>{money(o.amount-o.billed)}</td></tr>)}</tbody>
      <tfoot><tr><th>Summa fast pris</th><td>{money(fixed)}</td><td>{money(overview.fixedBilled)}</td><td>{money(fixed-overview.fixedBilled)}</td></tr></tfoot></table>
    </div>}
    {!!overview?.purchases.length && <div className="go-wrap">
      <table className="go-facts" aria-label="Vidarefakturerade inköp"><thead><tr><th>Vidarefakturerade inköp</th><th>Rabatt</th><th>Varav arvode</th><th>Fakturerat</th></tr></thead>
      <tbody>{overview.purchases.map((r,i)=><tr key={i}><th scope="row">{r.title}</th><td>{r.complete ? money(r.discount) : '—'}</td><td>{r.complete ? money(r.fee) : '—'}</td><td>{money(r.billed)}</td></tr>)}</tbody>
      <tfoot><tr><th>Summa vidarefakturerat</th><td>{overview.purchases.every(r=>r.complete) ? money(overview.purchases.reduce((s,r)=>s+r.discount,0)) : '—'}</td>
        <td>{overview.purchases.every(r=>r.complete) ? money(overview.purchases.reduce((s,r)=>s+r.fee,0)) : '—'}</td><td>{money(overview.purchases.reduce((s,r)=>s+r.billed,0))}</td></tr></tfoot></table>
    </div>}
    {!!overview?.otherBilled && <p>Övrigt fakturerat: {money(overview.otherBilled)}</p>}
    {(lines.length > 0 || hours !== null) && <div className="go-wrap">
      <table className="go-facts" aria-label="Nedlagd tid"><thead><tr><th>Eget arbete</th><th>Kalkyl</th><th>Reserv</th><th>Rapporterat</th><th>Kvar inkl. reserv</th></tr></thead>
        <tbody><tr><th>Hela projektet</th><td>{lines.length ? timeLabel(budgetHours) : '—'}</td><td>{lines.length ? timeLabel(reserve) : '—'}</td>
          <td>{hours === null ? '—' : timeLabel(hours)}</td><td>{hours !== null && lines.length ? timeLabel(budgetHours+reserve-hours) : '—'}</td></tr></tbody></table>
    </div>}
    <details className="go-details"><summary>Kalkyl per moment</summary>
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
