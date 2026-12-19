'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { FileText, Link2, X } from 'lucide-react'
import type { ActionCaseView } from '@/lib/action-cases/contracts'
import { projectLabel } from '@/lib/action-cases/projectNavigation'
import {
  FORTNOX_SUPPLIER_INVOICE_INBOX_ENDPOINT as endpoint,
  type FortnoxSupplierInvoiceInboxEntry as Entry,
  type FortnoxSupplierInvoiceInboxWorkspace as Inbox,
} from '@/lib/supplier-invoices/fortnoxImportContracts'
import FortnoxSupplierInvoiceOriginals from './FortnoxSupplierInvoiceOriginals'

const amounts = new Intl.NumberFormat('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export default function FortnoxSupplierInvoiceReview({ cases, workspace, entry, onChange, onClose, onConflict, navigate, openRegistered }: {
  cases: readonly ActionCaseView[]
  workspace: Inbox
  entry: Entry
  onChange: (entry: Entry) => void
  onClose: () => void
  onConflict: (message: string) => void
  navigate: (disabled: boolean) => ReactNode
  openRegistered?: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [original, setOriginal] = useState(false)
  const [caseId, setCaseId] = useState('')
  const active = cases.filter(p => p.status !== 'completed' && p.status !== 'cancelled')
  const canManage = workspace.canManage && entry.canMove !== false && entry.status === 'review'
  const canAssign = canManage && (!entry.companyIntake || Boolean(entry.reviewedAt))
  const money = (value: number | null | undefined) => value == null ? '–' : amounts.format(value / 100) + ' ' + entry.currency
  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])

  async function save(change: { reviewed: boolean } | { caseId: string }) {
    const assign = 'caseId' in change
    if (busy || !canManage || (assign && (!canAssign || !active.some(p => p.id === change.caseId)))) return
    setBusy(true)
    setError('')
    try {
      const response = await fetch(endpoint, {
        method: assign ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ organizationId: workspace.organizationId, id: entry.id, expectedRevision: entry.revision, ...change }),
      })
      const data = await response.json().catch(() => null)
      if (response.status === 409) {
        onConflict(data?.error || 'Fakturan har ändrats. Öppna den igen.')
        return
      }
      if (!response.ok || data?.entry?.id !== entry.id || (assign && data.entry.status !== 'project')) {
        throw new Error(data?.error || 'Ändringen kunde inte bekräftas. Läs om listan och försök igen.')
      }
      setCaseId('')
      onChange({ ...entry, ...data.entry })
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Ändringen kunde inte sparas.')
    } finally { setBusy(false) }
  }

  return <dialog className="sir-review" ref={dialog} aria-labelledby="sir-heading" onCancel={event => {
    event.preventDefault()
    if (!busy) onClose()
  }}>
    <header>
      <div><p>Löpnr {entry.givenNumber} · {entry.invoiceNumber}</p><h2 id="sir-heading">{entry.supplierName || 'Leverantör saknas'}</h2></div>
      {navigate(busy)}
      <button type="button" aria-label="Stäng faktura" onClick={onClose} disabled={busy}><X size={18} /></button>
    </header>
    <div className="sir-review-body">
      <dl>
        {[['Fakturadatum', entry.invoiceDate], ['Förfallodatum', entry.dueDate], ['Totalt inkl. moms', money(entry.amountOre)],
          ['Moms', money(entry.vatAmountOre)], ['Saldo', money(entry.balanceOre)], ['Fortnox-projekt', entry.projectNumber]].map(([label, value]) =>
          <div key={label}><dt>{label}</dt><dd>{value || '–'}</dd></div>)}
      </dl>
      {entry.cancelled ? <p role="alert">Fakturan är makulerad i Fortnox.</p>
        : entry.reason && <p>{entry.reason}</p>}
      {entry.canMove === false && <p>Fakturan tillhör inte den aktiva Fortnox-anslutningen.</p>}
      {entry.status === 'project' && <p>Kopplad till {cases.find(p => p.id === entry.projectCaseId)?.title || 'projekt'}. Kontrollera fakturauppgifterna under Ekonomi.</p>}
      {entry.status === 'review' && <p role="status">{entry.reviewedAt
        ? 'Granskad utan projektkoppling. Ingen projektkostnad är registrerad här.'
        : 'Att granska'}</p>}
      <div className="sir-actions">
        {canManage && <button type="button" className="sir-primary" disabled={busy} onClick={() => void save({ reviewed: !entry.reviewedAt })}>
          {entry.reviewedAt ? 'Återöppna' : 'Markera granskad'}</button>}
        {!original && <button type="button" onClick={() => setOriginal(true)}><FileText size={15} /> Visa original</button>}
        {openRegistered && <button type="button" disabled={busy} onClick={openRegistered}>Öppna registrerad faktura</button>}
      </div>
      {canManage && !canAssign && <p>Efter granskning kan du koppla fakturan till ett projekt eller lämna den som Ej projekt.</p>}
      {canAssign && (active.length ? <form className="sir-actions" onSubmit={event => { event.preventDefault(); void save({ caseId }) }}>
        <select required disabled={busy} aria-label="Välj projekt" value={caseId} onChange={event => setCaseId(event.target.value)}>
          <option value="">Välj projekt</option>
          {active.map(project => <option key={project.id} value={project.id}>{projectLabel(project)}</option>)}
        </select>
        <button type="submit" className="sir-primary" disabled={busy || !caseId}><Link2 size={15} /> Koppla till projekt</button>
      </form> : <p>Det finns inga aktiva projekt att välja.</p>)}
      {busy && <p role="status">Sparar…</p>}
      {error && <p role="alert">{error}</p>}
      {original && <FortnoxSupplierInvoiceOriginals entry={entry} onClose={() => setOriginal(false)} />}
    </div>
  </dialog>
}
