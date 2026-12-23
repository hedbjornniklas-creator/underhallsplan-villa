'use client'

import { useState, type ReactNode } from 'react'
import { Pencil } from 'lucide-react'
import type { ActionCaseView } from '@/lib/action-cases/contracts'
import type { SupplierInvoice } from '@/lib/supplier-invoices/contracts'
import type { FortnoxSupplierInvoiceInboxEntry } from '@/lib/supplier-invoices/fortnoxImportContracts'
import { invoiceSignedAmount } from '@/lib/supplier-invoices/domain'
import InvoiceDistributionTable from './InvoiceDistributionTable'
import InvoiceMomentDistribution, { invoiceProjectShares, type InvoiceProjectContext } from './InvoiceMomentDistribution'
import InvoiceReviewFrame from './InvoiceReviewFrame'
import { RegisteredPreview } from './SupplierInvoiceEditor'

const amounts = new Intl.NumberFormat('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export default function RegisteredInvoiceReview({ invoice, entry, cases, onClose, edit, navigate, onSaved, projectContext }: {
  projectContext?: InvoiceProjectContext
  invoice: SupplierInvoice
  entry?: FortnoxSupplierInvoiceInboxEntry
  cases: readonly ActionCaseView[]
  onClose: () => void
  edit: () => void
  navigate: (disabled: boolean) => ReactNode
  onSaved: (invoice: SupplierInvoice) => void
}) {
  const [blocked, setBlocked] = useState(false)
  const [selected, setSelected] = useState(projectContext?.caseId ?? '')
  const [expanded, setExpanded] = useState(!projectContext)
  const shares = invoiceProjectShares(invoice)
  const projects = shares.filter(p => p.caseId)
  const current = projects.find(p => p.caseId === selected) ?? projects[0]
  const project = cases.find(c => c.id === current?.caseId)
  const name = (id: string | null) => id ? cases.find(c => c.id === id)?.title || 'Projekt' : 'Ej projekt'
  const net = invoiceSignedAmount(invoice, invoice.netAmountOre)
  const vat = invoiceSignedAmount(invoice, invoice.vatAmountOre)
  const total = shares.reduce((sum, p) => sum + p.amountOre, 0)
  const money = (ore: number) => amounts.format(ore / 100) + ' ' + invoice.currency
  const manual = invoice.source === 'manual'
  const rows = invoice.allocations.filter(a => a.caseId === current?.caseId)

  return <InvoiceReviewFrame reference={(manual ? '' : 'Fortnox löpnummer ' + invoice.externalId?.split(':').at(-1) + ' · ') +
      (invoice.documentKind === 'credit' ? 'Kreditfaktura ' : 'Faktura ') + invoice.invoiceNumber}
    supplier={invoice.supplierName} navigation={navigate(blocked)} onClose={onClose} blocked={blocked}
    fields={[
      ['Fakturadatum', invoice.invoiceDate], ['Förfallodatum', invoice.dueDate], ['Organisationsnummer', invoice.supplierOrgNumber],
      ['Exkl. moms', money(net)], ['Moms', money(vat)], ['Totalt inkl. moms', money(net + vat)],
    ]}
    preview={<RegisteredPreview id={invoice.id} attachments={invoice.attachments} files={[]} entry={entry} />}>
    <details className="sir-project-section" open={expanded} onToggle={e => setExpanded(e.currentTarget.open)}>
      <summary>Projektfördelning exkl. moms</summary>
      <div className="sir-actions sir-distribution-heading">
        <span>{name(current?.caseId ?? null)}</span>
        <button type="button" disabled={blocked || projectContext?.locked} onClick={edit}>
          <Pencil size={15} aria-hidden />{manual ? 'Redigera' : 'Bilagor'}
        </button>
      </div>
      <InvoiceDistributionTable net={net} total={total}>
        {shares.map(p => <tr key={p.caseId ?? 'outside'}>
          <td>{name(p.caseId)}</td><td>{amounts.format(p.amountOre / 100)}</td><td />
        </tr>)}
      </InvoiceDistributionTable>
    </details>
    {current?.caseId && <section className="sir-moments" aria-label="Momentfördelning">
      <div className="sir-actions">
        <h3>Momentfördelning exkl. moms</h3>
        {projects.length > 1 && <select aria-label="Projekt för momentfördelning" value={current.caseId}
          disabled={blocked} onChange={event => setSelected(event.target.value)}>
          {projects.map(p => <option key={p.caseId} value={p.caseId!}>{name(p.caseId)}</option>)}
        </select>}
      </div>
      {manual && project && net === total ? <InvoiceMomentDistribution key={current.caseId}
        caseId={current.caseId} share={current.amountOre} invoiceId={invoice.id} onSaved={onSaved}
        basisBlocked={projectContext?.basisBlocked}
        onBasis={current.caseId === projectContext?.caseId ? projectContext.onBasis : undefined}
        onBlocked={value => { setBlocked(value); projectContext?.onDirty(value) }} />
        : <InvoiceDistributionTable moments net={current.amountOre} total={current.amountOre}>
          {rows.map((row, i) => <tr key={row.id ?? i}>
            <td>{project?.items.find(item => item.id === row.itemId)?.title ??
              (row.changeId ? 'Val eller ÄTA' : row.itemId ? 'Tidigare moment' : 'Ej momentfördelat')}</td>
            <td>{amounts.format(invoiceSignedAmount(invoice, row.amountOre) / 100)}</td><td />
          </tr>)}
        </InvoiceDistributionTable>}
    </section>}
  </InvoiceReviewFrame>
}
