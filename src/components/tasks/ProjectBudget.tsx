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
        if (!response.ok) throw new Error(body.error || 'Kunde inte hämta projektets kostnader.')
        if (!controller.signal.aborted) setWorkspace(body)
      } catch (e) { if (!controller.signal.aborted) setError((e as Error).message) }
      finally { if (!controller.signal.aborted) setLoading(false) }
    })()
    return () => controller.abort()
  }, [active, caseId, refresh])
  const model = projectBudget(items, document, locked, workspace?.invoices || [], caseId)
  const value = (n: number | null, partial = false) => n === null ? '—' : <>{money(n)}{partial && <small className="gizmo-budget-partial">Delvis · känt underlag</small>}</>
  return <section className="gizmo-budget" aria-label="Projektets budget">
    <header><h3>Budget <small>exklusive moms</small></h3><button type="button" className="gizmo-text-button" aria-label="Uppdatera budgetutfall" title="Uppdatera budgetutfall" disabled={loading} onClick={() => setRefresh(n => n + 1)}><RefreshCw size={17} /></button></header>
    <dl className="gizmo-budget-summary"><div><dt>Beräknat kundpris</dt><dd>{value(model.priceOre, model.pricePartial)}</dd></div><div><dt>Beräknad internkostnad</dt><dd>{value(model.costOre, model.costPartial)}</dd></div><div><dt>{model.partial ? 'Preliminärt resultat' : 'Potentiellt resultat'}</dt><dd>{workspace && !error ? value(model.resultOre, model.partial) : 'Inväntar kostnadsunderlag'}</dd></div><div><dt>{model.partial ? 'Preliminär marginal' : 'Beräknad marginal'}</dt><dd>{model.margin === null || !workspace || error ? '—' : `${model.margin.toLocaleString('sv-SE', { maximumFractionDigits: 1 })} %`}</dd></div></dl>
    {model.partial && <p role="status">Kända belopp summeras även när underlaget är ofullständigt. {model.missingPrices} åtgärder saknar hela eller delar av kundpriset och {model.missingCosts} saknar hela eller delar av kostnadskalkylen. Resultat och marginal är preliminära och kan ändras när återstående belopp läggs in.</p>}
    {loading && <p role="status">Hämtar leverantörsutfall…</p>}{error && <p role="alert" className="gizmo-budget-error">{error} <button type="button" className="gizmo-text-button" onClick={() => setRefresh(n => n + 1)}>Försök igen</button></p>}
    <div className="gizmo-budget-table-wrap"><table><caption className="sr-only">Kundpris, kalkylkostnad och leverantörsutfall per åtgärd, exklusive moms</caption><thead><tr><th>Åtgärd</th><th>Kundpris</th><th>Beräknad internkostnad</th><th>Utfall internkostnad<br /><small>Leverantörsfakturor</small></th><th>Beräknat resultat</th><th>Marginal</th></tr></thead><tbody>
      {model.rows.map(row => <tr key={row.id}><th scope="row">{row.title}</th><td title={row.priceLabel}>{row.aggregate ? 'I klumpsumman' : value(row.priceOre, row.pricePartial)}<small>{row.priceLabel}</small></td><td>{value(row.costOre, row.costPartial)}</td><td>{workspace && !error ? money(row.actualOre) : '—'}</td><td>{value(row.resultOre, row.pricePartial || row.costPartial)}</td><td>{row.margin === null ? '—' : `${row.margin.toLocaleString('sv-SE', { maximumFractionDigits: 1 })} %`}</td></tr>)}
      {model.commonPrices.length > 0 && <tr><th scope="row">Kundpris på projektnivå</th><td>{value(model.commonPriceOre, model.commonPricePartial)}</td><td colSpan={4}>Fördelas inte automatiskt på åtgärderna.</td></tr>}
      {model.unassigned.map(row => <tr key={row.id}><th scope="row">{row.id === 'common' ? 'Gemensamt / ej momentfördelat' : workspace?.targets.find(t => t.id === row.id)?.title || 'Tidigare moment eller ÄTA'}</th><td>Bedöms separat</td><td>—</td><td>{money(row.actualOre)}</td><td>—</td><td>—</td></tr>)}
    </tbody><tfoot><tr><th scope="row">{model.partial ? 'Summa kända belopp' : 'Summa projekt'}</th><td>{value(model.priceOre, model.pricePartial)}</td><td>{value(model.costOre, model.costPartial)}</td><td>{workspace && !error ? money(model.actualOre) : '—'}</td><td>{workspace && !error ? value(model.resultOre, model.partial) : '—'}</td><td>{model.margin === null || !workspace || error ? '—' : `${model.margin.toLocaleString('sv-SE', { maximumFractionDigits: 1 })} %`}</td></tr></tfoot></table></div>
    <p>Beräknat resultat jämför kundpris med kalkylens interna kostnad inklusive kalkylreserv. Löpande delar kan bygga på kalkylestimat eller planeringsbudget, inte garanterad intäkt. Utfall visar registrerade leverantörsfakturor med krediter, inte eget arbete eller alla återstående kostnader. Utfallet läggs inte ovanpå kalkylen.</p>
    {(model.unassigned.length > 0 || document.offerAlternatives) && <p role="status">Val, ÄTA och ej momentfördelade kostnader visas separat och ingår inte som beställd intäkt eller extra kalkylkostnad i resultatet ovan. Alternativa offerter summeras inte till ett gemensamt kundpris.</p>}
  </section>
}
