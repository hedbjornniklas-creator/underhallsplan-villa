'use client'

import { useEffect, useState, type ComponentProps } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { ActionCaseView } from '@/lib/action-cases/contracts'
import { FORTNOX_SUPPLIER_INVOICE_INBOX_ENDPOINT as endpoint, type FortnoxProjectPart, type FortnoxSupplierInvoiceInboxWorkspace as Inbox } from '@/lib/supplier-invoices/fortnoxImportContracts'
import FortnoxSupplierInvoiceReview from './FortnoxSupplierInvoiceReview'
import { LoadFortnoxOriginal } from './FortnoxSupplierInvoiceOriginals'
import { LoadInvoicePdf } from './SupplierInvoicePdfPreview'
import RegisteredInvoiceReview from './RegisteredInvoiceReview'
import SupplierInvoicePanel, { invoiceJson } from './SupplierInvoicePanel'
import SupplierInvoiceEditor from './SupplierInvoiceEditor'
import { invoiceProjectShares } from './InvoiceMomentDistribution'
import InvoiceDistributionTable from './InvoiceDistributionTable'
import { invoiceSignedAmount } from '@/lib/supplier-invoices/domain'

type Props = ComponentProps<typeof SupplierInvoicePanel> & {
  canManageRegister?: boolean; onClose: () => void; onBasis: (id: string, basisId?: string) => void
}

export default function ProjectInvoiceReview(props: Props) {
  const { id, invoice, workspace } = props
  const entry = invoice?.source === 'fortnox' && workspace.invoiceImports?.[id]
  const form = <ProjectInvoiceForm {...props} />
  if (entry && entry.original) return <LoadFortnoxOriginal key={entry.id} entry={entry}>{form}</LoadFortnoxOriginal>
  const pdf = invoice?.source === 'manual' && invoice.attachments.find(file => file.contentType === 'application/pdf')
  if (pdf) return <LoadInvoicePdf key={pdf.id} source={`/api/supplier-invoices/${id}/attachments/${pdf.id}?inline=1`}>{form}</LoadInvoicePdf>
  return form
}

function ProjectInvoiceForm(props: Props) {
  const { workspace, caseId, navigation, onClose, invoice, id, canManageRegister } = props
  const imported = invoice?.source === 'fortnox' && workspace.invoiceImports?.[id]
  const [cases, setCases] = useState<ActionCaseView[]>()
  const [register, setRegister] = useState<Inbox>()
  const [parts, setParts] = useState<FortnoxProjectPart[]>()
  const [current, setCurrent] = useState(invoice)
  const [edit, setEdit] = useState(false)
  const [failed, setFailed] = useState(false)
  const editable = workspace.status !== 'completed' && workspace.status !== 'cancelled'
  // Project access does not imply company-wide import rights. The register checks both independently.
  const entryId = imported && editable && canManageRegister ? imported.id : null
  useEffect(() => {
    if (!invoice || invoice.source === 'fortnox' && !entryId) return
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30000)])
    const read = (url: string) => fetch(url, { signal, cache: 'no-store' }).then(invoiceJson)
    void Promise.all([read('/api/action-cases?view=register'), entryId ? read(endpoint + '?view=register&entryId=' + encodeURIComponent(entryId)) : undefined])
      .then(([projects, inbox]) => {
        if (controller.signal.aborted) return
        if (!Array.isArray(projects.workspace?.cases) || entryId && !Array.isArray(inbox?.entries)) throw new Error()
        setCases(projects.workspace.cases)
        setRegister(inbox)
      }).catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => controller.abort()
  }, [invoice, entryId])
  const manual = invoice?.source === 'manual' && !props.more && !props.file
  if ((manual || imported && editable && canManageRegister !== false) && !cases && !failed) return <p role="status">Hämtar projektfördelning…</p>
  const projectContext = {
    caseId, onDirty: props.onDirty, onBasis: props.onBasis, basisBlocked: props.basisBlocked,
    locked: !editable || props.basisBlocked || workspace.links.some(l => l.invoiceId === id)
      || !!workspace.billingClaims?.some(c => c.invoiceId === id && c.protected),
  }
  const navigate = (disabled: boolean) => navigation && <nav className="sir-pages" aria-label="Bläddra mellan fakturor">
    <button type="button" aria-label="Föregående faktura" disabled={disabled || !navigation.previous}
      onClick={() => navigation.previous && navigation.open(navigation.previous)}><ChevronLeft size={17} /></button>
    {navigation.position} av {navigation.total}
    <button type="button" aria-label="Nästa faktura" disabled={disabled || !navigation.next}
      onClick={() => navigation.next && navigation.open(navigation.next)}><ChevronRight size={17} /></button>
  </nav>
  const onSaved = (saved: NonNullable<typeof invoice>) => { setCurrent(saved); setParts(undefined); props.onSaved(saved) }
  const entry = imported && register?.entries.find(e => e.id === imported.id && e.invoiceId === id)
  if (entry && register?.canManage && current && cases?.some(c => c.id === caseId) && entry.canMove !== false &&
      !entry.cancelled && !entry.needsAttention && !entry.detailIssue) {
    return <FortnoxSupplierInvoiceReview workspace={register} cases={cases} entry={entry} invoice={current} sessionParts={parts}
      projectContext={projectContext}
      onClose={onClose} onConflict={message => { window.alert(message); onClose() }}
      onMomentSaved={onSaved}
      onChange={(updated, shares) => {
        setRegister({ ...register, entries: [updated] })
        setParts(shares)
      }}
      navigate={navigate} />
  }
  if (edit && current && cases) return <SupplierInvoiceEditor initial={current} invoices={workspace.invoices} cases={cases}
    defaultCaseId={caseId} onClose={() => setEdit(false)} onSaved={onClose} />
  const shares = current && invoiceProjectShares(current)
  const total = shares?.reduce((sum, p) => sum + p.amountOre, 0)
  if (manual && current && cases?.some(c => c.id === caseId) && shares?.some(p => p.caseId === caseId) &&
      total === invoiceSignedAmount(current, current.netAmountOre)) {
    return <RegisteredInvoiceReview invoice={current} cases={cases} projectContext={projectContext}
      edit={() => setEdit(true)} onSaved={onSaved} onClose={onClose} navigate={navigate} />
  }
  return <SupplierInvoicePanel {...props} invoice={current} onSaved={(saved, fresh) => { setCurrent(saved); props.onSaved(saved, fresh) }}
    projectSection={current && shares && <section className="sir-project-section">
      <h3>Projektfördelning exkl. moms</h3>
      <InvoiceDistributionTable net={invoiceSignedAmount(current, current.netAmountOre)} total={total ?? null}>
        {shares.map(p => <tr key={p.caseId ?? 'outside'}>
          <td>{!p.caseId ? 'Ej projekt' : cases?.find(c => c.id === p.caseId)?.title || (p.caseId === caseId ? 'Detta projekt' : 'Annat projekt')}</td>
          <td>{(p.amountOre / 100).toLocaleString('sv-SE', { minimumFractionDigits: 2 })}</td><td />
        </tr>)}
      </InvoiceDistributionTable>
    </section>} />
}
