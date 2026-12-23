'use client'

import { useEffect, useState } from 'react'
import SupplierInvoicePanel from './SupplierInvoicePanel'
import type { ProjectInvoiceWorkspace, SupplierInvoice } from '@/lib/supplier-invoices/contracts'
import { invoiceSignedAmount } from '@/lib/supplier-invoices/domain'
import { invoiceTargetKind } from '@/lib/supplier-invoices/listView'

export function invoiceProjectShares(invoice: SupplierInvoice) {
  const sums = new Map<string | null, number>()
  for (const row of invoice.allocations) {
    sums.set(row.caseId, (sums.get(row.caseId) ?? 0) + invoiceSignedAmount(invoice, row.amountOre))
  }
  for (const row of invoice.projectExclusions ?? []) {
    sums.set(null, (sums.get(null) ?? 0) + invoiceSignedAmount(invoice, row.amountOre))
  }
  return Array.from(sums, ([caseId, amountOre]) => ({ caseId, amountOre }))
}

export type InvoiceProjectContext = {
  caseId: string
  basisBlocked: boolean
  locked: boolean
  onDirty: (dirty: boolean) => void
  onBasis: (id: string, basisId?: string) => void
}

type Props = {
  caseId: string
  share: number
  invoiceId: string
  entryId?: string
  basisBlocked?: boolean
  onBasis?: (id: string, basisId?: string) => void
  onBlocked: (blocked: boolean) => void
  onSaved: (invoice: SupplierInvoice) => void
}

export default function InvoiceMomentDistribution(props: Props) {
  const { caseId, invoiceId, entryId, share } = props
  const [data, setData] = useState<{ workspace: ProjectInvoiceWorkspace; invoice: SupplierInvoice }>()
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    async function read() {
      const response = await fetch('/api/action-cases/' + caseId + '/supplier-invoices', {
        cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]),
      })
      if (!response.ok) throw new Error()
      const workspace: ProjectInvoiceWorkspace = await response.json()
      const invoice = workspace.invoices.find(i => i.id === invoiceId)
      if (!invoice || (entryId ? invoice.source !== 'fortnox' || workspace.invoiceImports?.[invoiceId]?.id !== entryId
          : invoice.source !== 'manual') ||
          invoiceProjectShares(invoice).find(p => p.caseId === caseId)?.amountOre !== share) {
        throw new Error('INVOICE_MISMATCH')
      }
      if (!controller.signal.aborted) setData({ workspace, invoice })
    }
    void read().catch(e => {
      if (!controller.signal.aborted) setError(e.message === 'INVOICE_MISMATCH'
        ? 'Projektkopplingen kunde inte bekräftas. Läs om fakturaregistret.' : 'Projektets moment kunde inte hämtas.')
    })
    return () => controller.abort()
  }, [caseId, invoiceId, entryId, share, attempt])
  if (error) return <div role="alert" className="sir-actions">{error}
    <button type="button" onClick={() => { setError(''); setAttempt(n => n + 1) }}>Försök igen</button>
  </div>
  if (!data) return <p role="status">Hämtar projektets moment…</p>
  return <SupplierInvoicePanel embedded id={invoiceId} invoice={data.invoice} file={null} caseId={caseId}
    workspace={{ ...data.workspace, targets: data.workspace.targets.map(t => ({ ...t, kind: invoiceTargetKind(t) })) }}
    more={0} basisBlocked={props.basisBlocked ?? false} onBasis={props.onBasis} detaching={false} detachError=""
    onDirty={props.onBlocked} onSaved={(invoice, fresh) => {
      if (fresh) setData({ workspace: fresh, invoice })
      props.onSaved(invoice)
    }} />
}
