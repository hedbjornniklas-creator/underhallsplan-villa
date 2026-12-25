'use client'
import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import type { ActionCaseItemView } from '@/lib/action-cases/contracts'
import type { CustomerOfferDraft } from '@/lib/action-cases/customerOffers'
import type { ProjectInvoiceWorkspace } from '@/lib/supplier-invoices/contracts'
import { formatInvoiceAmount as money } from '@/lib/supplier-invoices/domain'
import { projectBudget } from '@/lib/action-cases/projectBudget'
import './project-budget.css'

export default function ProjectBudget({ caseId, items, document, locked, active }: { caseId: string; items: ActionCaseItemView[]; document: CustomerOfferDraft; locked: boolean; active: boolean }) {
  const [workspace, setWorkspace] = useState<ProjectInvoiceWorkspace | null>(null), [error, setError] = useState(''), [refresh, setRefresh] = useState(0), [loading, setLoading] = useState(false)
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
  return <section className="gizmo-budget" aria-label="Projektets budget">
    <header><h3>Budget <small>exklusive moms</small></h3><button type="button" className="gizmo-text-button" aria-label="Uppdatera budgetutfall" title="Uppdatera budgetutfall" disabled={loading} onClick={() => setRefresh(n => n + 1)}><RefreshCw size={17} /></button></header>
    <dl className="gizmo-budget-summary"><div><dt>{model.usesCalculationEstimate ? 'Preliminärt kundpris' : 'Beräknat kundpris'}</dt><dd>{value(model.priceOre, model.pricePartial)}</dd></div><div><dt>Beräknad internkostnad</dt><dd>{value(model.costOre, model.costPartial)}</dd></div><div><dt>{model.partial ? 'Preliminärt resultat' : 'Potentiellt resultat'}</dt><dd>{value(model.resultOre, incomplete)}</dd></div><div><dt>{model.partial ? 'Preliminär marginal' : 'Beräknad marginal'}</dt><dd>{margin(model.margin)}</dd></div></dl>
    {model.usesCalculationEstimate && <p>Kundpris från projektkalkylen används där avtalspris saknas. Det är en intern uppskattning, inte ett avtalspris.</p>}
    {incomplete && <p role="status">Kända belopp summeras även när underlaget är ofullständigt. Kundpris saknas helt eller delvis för {model.missingPrices} åtgärder; kostnadskalkyl för {model.missingCosts}. Resultat och marginal är preliminära och kan ändras när återstående belopp läggs in.</p>}
    {loading && <p role="status">Hämtar leverantörsutfall…</p>}{error && <p role="alert" className="gizmo-budget-error">{error} <button type="button" className="gizmo-text-button" onClick={() => setRefresh(n => n + 1)}>Försök igen</button></p>}
    <div className="gizmo-budget-table-wrap"><table><caption className="sr-only">Kundpris, kalkylkostnad och leverantörsutfall per åtgärd, exklusive moms</caption><thead><tr><th>Åtgärd</th><th>Kundpris</th><th>Beräknad internkostnad</th><th>Utfall internkostnad<br /><small>Leverantörsfakturor</small></th><th>Beräknat resultat</th><th>Marginal</th></tr></thead><tbody>
      {model.rows.map(row => <tr key={row.id}><th scope="row">{row.title}</th><td title={row.priceLabel}>{row.aggregate ? 'I klumpsumman' : value(row.priceOre, row.pricePartial)}<small>{row.priceLabel}</small></td><td>{value(row.costOre, row.costPartial)}</td><td>{actual(row.actualOre)}</td><td>{value(row.resultOre, row.pricePartial || row.costPartial)}</td><td>{margin(row.margin)}</td></tr>)}
      {model.commonPrices.length > 0 && <tr><th scope="row">Kundpris på projektnivå</th><td>{value(model.commonPriceOre, model.commonPricePartial)}</td><td colSpan={4}>Fördelas inte automatiskt på åtgärderna.</td></tr>}
      {model.unassigned.map(row => <tr key={row.id}><th scope="row">{row.id === 'common' ? 'Ej momentfördelat' : row.id === 'other' ? 'Övrigt' : workspace?.targets.find(t => t.id === row.id)?.title || 'Tidigare moment eller ÄTA'}</th><td>Bedöms separat</td><td>—</td><td>{money(row.actualOre)}</td><td>—</td><td>—</td></tr>)}
    </tbody><tfoot><tr><th scope="row">{incomplete ? 'Summa kända belopp' : 'Summa projekt'}</th><td>{value(model.priceOre, model.pricePartial)}</td><td>{value(model.costOre, model.costPartial)}</td><td>{actual(model.actualOre)}</td><td>{value(model.resultOre, incomplete)}</td><td>{margin(model.margin)}</td></tr></tfoot></table></div>
    <p>Beräknat resultat jämför kundpris med kalkylens interna kostnad inklusive kalkylreserv. Löpande delar kan bygga på kalkylestimat eller planeringsbudget, inte garanterad intäkt. Utfall visar registrerade leverantörsfakturor med krediter, inte eget arbete eller alla återstående kostnader. Utfallet läggs inte ovanpå kalkylen.</p>
    {(model.unassigned.length > 0 || document.offerAlternatives) && <p role="status">Val, ÄTA och ej momentfördelade kostnader visas separat och ingår inte som beställd intäkt eller extra kalkylkostnad i resultatet ovan. Alternativa offerter summeras inte till ett gemensamt kundpris.</p>}
  </section>
}
