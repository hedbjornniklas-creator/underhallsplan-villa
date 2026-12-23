'use client'

import { useEffect, useRef, useState } from 'react'
import { billingTotals, billingWorklist, type BillingWorkspace } from '@/lib/action-cases/billingFlow'
import { BillingCommandDrawer, readBillingWorkspace, saveBillingCommand, type BillingPayload } from './ProjectBillingFlow'

type Props = {
  caseId: string; invoiceId: string; revision: number; allocationId: string; entryId: string; grossOre: number
  onClose: (refresh: boolean) => void
}

export default function SupplierCustomerPrice({ caseId, invoiceId, revision, allocationId, entryId, grossOre, onClose }: Props) {
  const [snapshot, setSnapshot] = useState<{ data: BillingWorkspace; list: ReturnType<typeof billingWorklist> }>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef<BillingPayload | null>(null)
  const running = useRef(false)
  useEffect(() => {
    let current = true
    void readBillingWorkspace(caseId).then(data => {
      if (!current) return
      if (!data.canManage || data.cancelled || data.flow.economyClosed || data.legacyCount && !data.flow.legacyConfirmed)
        throw new Error('Kundpriset kan inte ändras i det här projektet.')
      const list = billingWorklist(data.flow, data)
      const row = list.items.find(i => i.entry.id === entryId)
      const source = row?.supplier?.source
      if (!row || row.stale || !row.availableOre || row.reservedOre || row.invoicedOre ||
          source?.invoiceId !== invoiceId || source.revision !== revision || source.allocationId !== allocationId ||
          billingTotals([{ netOre: row.availableOre, vatRate: row.entry.vatRate }]).grossOre !== grossOre)
        throw new Error('Kundpriset har ändrats. Öppna fakturan igen för aktuellt pris.')
      setSnapshot({ data, list })
    }).catch(e => { if (current) setError(e.message) })
    return () => { current = false }
  }, [caseId, invoiceId, revision, allocationId, entryId, grossOre])

  async function submit(command: Record<string, unknown>) {
    if (!snapshot || running.current || command.operation !== 'waive_entry') return null
    const { data } = snapshot
    const payload = pending.current ?? { command, requestId: crypto.randomUUID(), revision: data.revision, contextHash: data.contextHash }
    setBusy(true); running.current = true
    try {
      await saveBillingCommand(caseId, data.userId, payload)
      pending.current = null
      onClose(true)
    } catch (e) {
      const failure = e as Error & { status?: number }
      if (!failure.status || failure.status >= 500) pending.current = payload
      else pending.current = null
      setError(failure.message)
    } finally { running.current = false; setBusy(false) }
    return null
  }

  if (!snapshot) return <div className="psi-price-feedback" role={error ? 'alert' : 'status'}>
    {error || 'Hämtar aktuellt kundpris…'}
    <button type="button" className="gizmo-text-button" onClick={() => onClose(!!error)}>Stäng</button>
  </div>
  return <BillingCommandDrawer pane={{ kind: 'waive', id: entryId }} data={snapshot.data} selection={{}}
    list={snapshot.list} busy={busy || !!pending.current} error={error}
    recovery={pending.current && <button type="button" className="gizmo-button" disabled={busy}
      onClick={() => void submit(pending.current!.command)}>Försök igen</button>}
    onClose={() => { if (!running.current) onClose(!!error) }} onSubmit={submit} />
}
