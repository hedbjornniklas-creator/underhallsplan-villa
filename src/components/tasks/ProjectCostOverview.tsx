'use client'

import { useEffect, useState } from 'react'
import PendingLink from '@/components/ui/PendingLink'
import type { SupplierInvoice } from '@/lib/supplier-invoices/contracts'
import { formatInvoiceAmount, invoiceAllocatedOre, invoiceSignedAmount } from '@/lib/supplier-invoices/domain'
import { invoiceApprovalLabels } from '@/lib/supplier-invoices/listView'
import './project-supplier-invoices.css'

export default function ProjectCostOverview({ caseId }: { caseId: string }) {
  const [invoices, setInvoices] = useState<SupplierInvoice[] | null>(null)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    const request = new AbortController()
    void fetch(`/api/action-cases/${caseId}/supplier-invoices`, {
      cache: 'no-store', signal: AbortSignal.any([request.signal, AbortSignal.timeout(30_000)]),
    }).then(async response => {
      const data = await response.json()
      if (!response.ok || !Array.isArray(data.invoices)) throw new Error('Projektets leverantörsfakturor kunde inte hämtas.')
      if (!request.signal.aborted) setInvoices(data.invoices)
    }).catch(() => {
      if (!request.signal.aborted) setError('Projektets leverantörsfakturor kunde inte hämtas.')
    })
    return () => request.abort()
  }, [caseId, retry])

  const rows = invoices?.flatMap(invoice => {
    if (invoice.approvalStatus === 'void' || !invoice.allocations.some(row => row.caseId === caseId)) return []
    return [{ invoice, cost: invoiceSignedAmount(invoice, invoiceAllocatedOre(invoice, caseId)) }]
  }) ?? []

  return <section className="psi" aria-label="Projektets ekonomi">
    <header className="psi-toolbar gizmo-section-heading"><h2>Ekonomi</h2><PendingLink autoPending href="/uppdrag?view=supplier-invoices" className="gizmo-button">Till leverantörsfakturor</PendingLink></header>
    {error ? <p className="psi-error" role="alert">{error}<button type="button" className="gizmo-text-button" onClick={() => { setError(''); setRetry(value => value + 1) }}>Försök igen</button></p>
      : invoices === null && <p role="status">Hämtar fakturor…</p>}
    {invoices !== null && <>
      <dl className="psi-summary"><div><dt>Fördelad leverantörskostnad exkl. moms</dt><dd>{formatInvoiceAmount(rows.reduce((total, row) => total + row.cost, 0))}</dd></div></dl>
      {rows.length ? <div className="psi-table-wrap" role="region" aria-label="Fördelade leverantörsfakturor" tabIndex={0}><table>
        <thead><tr><th scope="col">Leverantör</th><th scope="col">Fakturanr</th><th scope="col">Fakturadatum</th><th scope="col">Granskning</th><th scope="col" className="psi-money">Projektets andel exkl. moms</th></tr></thead>
        <tbody>{rows.map(({ invoice, cost }) => <tr key={invoice.id} className="!cursor-auto">
          <td>{invoice.supplierName}</td><td>{invoice.documentKind === 'credit' ? 'Kredit ' : ''}{invoice.invoiceNumber}</td><td>{invoice.invoiceDate}</td>
          <td>{invoiceApprovalLabels[invoice.approvalStatus]}</td><td className="psi-money">{formatInvoiceAmount(cost)}</td>
        </tr>)}</tbody>
      </table></div> : <p className="psi-empty">Inga leverantörsfakturor har fördelats till projektet.</p>}
    </>}
  </section>
}
