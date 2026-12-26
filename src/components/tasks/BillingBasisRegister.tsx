'use client'

import { Fragment, useState, type ReactNode } from 'react'
import { ArrowUpRight, ChevronDown, ChevronRight } from 'lucide-react'
import { BillingFilters, useBillingSort } from './BillingListControls'
import { billingBasisRemaining, billingBasisSuppliers, billingMoney as money, billingPosted, billingSupplierLabel, billingTotals,
  type BillingBasis, type BillingWorkspace, type DraftCheck } from '@/lib/action-cases/billingFlow'

export type DraftStatus = DraftCheck | 'checking' | 'unavailable'
function basisStatus(data: BillingWorkspace, basis: BillingBasis, check?: DraftStatus) {
  if (basis.historical) return 'Historisk registrering'
  if (basis.status === 'cancelled') return 'Makulerat'
  const remaining = basis.lines.some(l => billingBasisRemaining(data.flow, basis.id, l.id))
  const posted = basis.lines.some(l => billingPosted(data.flow, basis.id, l.id))
  const released = data.flow.releases.some(r => r.basisId === basis.id)
  if (!remaining) return released ? posted ? 'Delfakturerat / rest frigjord' : 'Frigjort' : 'Fakturerat'
  const draft = data.flow.fortnoxDrafts?.find(d => d.basisId === basis.id)
  if (draft && check === 'checking') return 'Stämmer av med Fortnox…'
  if (draft && check === 'unavailable') return 'Fortnox · Avstämning ej bekräftad'
  if (draft && check && typeof check !== 'string') {
    const state = { draft: 'Fortnox-utkast', sent: 'Skickad i Fortnox', booked: 'Bokförd i Fortnox', cancelled: 'Makulerad i Fortnox' }[check.state]
    const attachment = { original: 'PDF bifogad', external: 'Bilaga i Fortnox', excluded: 'Bilaga ej vald för utskick', missing: 'Utan bilaga' }[check.attachment]
    return [state, check.amountChanged && 'Annat belopp i Fortnox', attachment].filter(Boolean).join(' · ')
  }
  if (draft) return {
    uploading: 'Förbereder PDF i Fortnox', creating: 'Inväntar bekräftelse från Fortnox',
    year_rejected: 'Räkenskapsår saknades · PDF uppladdad',
    invoice_rejected: 'Utkast avvisat (2002378) · PDF uppladdad',
    attaching: 'Utkast · Kontrollera bilaga',
    ready: 'Fortnox-utkast' + (draft.externalAttachment ? ' · Bilaga i Fortnox' : ' · PDF bifogad'),
  }[draft.stage]
  return posted ? 'Delvis fakturerat' : basis.status === 'exported' ? 'PDF skapad / reserverat' : 'Reserverat'
}

type Props = {
  data: BillingWorkspace
  checks: Record<string, DraftStatus>
  selection?: string | string[]
  filter: string
  onFilter?: (filter: string) => void
  search: string
  actions?: (basis: BillingBasis) => ReactNode
  onOpenSupplier?: (invoiceId: string) => void
}

function confirmation(value?: boolean) {
  return typeof value === 'boolean' ? value ? 'Ja' : 'Nej' : <span title="Ej bekräftat av Fortnox" aria-label="Ej bekräftat">–</span>
}

export default function BillingBasisRegister({ data, checks, selection, filter, onFilter, search, actions, onOpenSupplier }: Props) {
  const { flow } = data
  const [expanded, setExpanded] = useState(filter === 'selected' && typeof selection === 'string' ? selection : undefined)
  const term = search.trim().toLocaleLowerCase('sv-SE')
  const history = filter === 'history'
  const order = useBillingSort<'title' | 'date' | 'net' | 'number' | 'booked' | 'sent' | 'status'>('date')
  const options: [string, string][] = [['all', 'Alla'], ['unnumbered', 'Utan fakturanr'], ['unbooked', 'Ej bokförda'],
    ['booked', 'Bokförda'], ['unsent', 'Ej skickade'], ['sent', 'Skickade']]
  if (selection) options.push(['selected', typeof selection === 'string' ? 'Valt underlag' : 'Inköpets underlag'])
  const bases = flow.bases.filter(b => (b.status === 'cancelled' || b.historical) === history)
  const rows = bases.flatMap(b => {
    const selected = Array.isArray(selection) ? selection.includes(b.id) : b.id === selection
    if (filter === 'selected' && !selected) return []
    const suppliers = billingBasisSuppliers(flow, b)
    const linked = flow.invoices.filter(i => i.lines.some(l => l.basisId === b.id))
    const result = checks[b.id]
    const check = typeof result === 'object' ? result : undefined
    const number = check?.number || flow.fortnoxDrafts?.find(d => d.basisId === b.id)?.number
    const numbers = [...new Set([number, ...linked.map(i => i.kind === 'credit' ? 'Kredit ' + i.number : i.number)].filter(Boolean))]
    if (filter === 'unnumbered' && numbers.length) return []
    if (filter === 'booked' && check?.booked !== true || filter === 'unbooked' && check?.booked !== false) return []
    if (filter === 'sent' && check?.sent !== true || filter === 'unsent' && check?.sent !== false) return []
    const status = basisStatus(data, b, result)
    if (term && ![b.title, b.id.slice(0, 8), b.date, b.recipient, status, ...numbers, ...b.lines.map(l => l.description),
      ...[...suppliers.values()].map(group => billingSupplierLabel(group[0]))].join(' ').toLocaleLowerCase('sv-SE').includes(term)) return []
    const values = { title: b.title, date: b.date, net: billingTotals(b.lines).netOre, number: numbers[0], booked: check?.booked, sent: check?.sent, status }
    return [{ b, suppliers, linked, check, numbers, status, values }]
  }).sort((a, b) => order.compare(a.values[order.field], b.values[order.field]))
  return <>
    {onFilter && <BillingFilters label="Filtrera fakturaunderlag" options={options} value={filter} onChange={onFilter}
      count={rows.length + ' av ' + bases.length} />}
    {!rows.length ? <p className="gbf-empty">{history ? 'Inga äldre eller makulerade underlag i urvalet.' : 'Inga underlag i urvalet.'}</p> :
    <div className="gbf-table gbf-register gbf-bases">
    <table aria-label={history ? 'Äldre och makulerade underlag' : 'Fakturaunderlag'}>
      <thead><tr>
        {order.heading('title', 'Underlag')}{order.heading('date', 'Datum')}{order.heading('net', 'Exkl. moms', true)}
        {order.heading('number', 'Fakturanr')}{order.heading('booked', 'Bokförd')}{order.heading('sent', 'Skickad')}{order.heading('status', 'Status')}
        {actions && <th><span className="sr-only">Åtgärder</span></th>}
      </tr></thead>
      <tbody>{rows.map(({ b, suppliers, linked, check, numbers, status, values }) => {
        const open = expanded === b.id
        const Icon = open ? ChevronDown : ChevronRight
        const toggle = () => setExpanded(open ? undefined : b.id)
        const remaining = b.lines.reduce((sum, line) => sum + billingBasisRemaining(flow, b.id, line.id), 0)
        return <Fragment key={b.id}>
          <tr data-expanded={open}>
            <td><button className="gbf-disclose" type="button" title={b.title} aria-expanded={open} onClick={toggle}>
              <Icon size={16} aria-hidden="true" /><span>{b.title}</span></button>
              <small className="gbf-mobile-date">{b.date}</small></td>
            <td>{b.date}</td>
            <td className="gbf-number">{money(values.net)}</td>
            <td>{numbers.length ? <button className="gbf-invoice-link" type="button" aria-expanded={open}
              aria-label={'Kundfaktura i Fortnox ' + numbers.join(', ')} onClick={toggle}>{numbers.join(', ')}</button> : '–'}</td>
            <td>{confirmation(check?.booked)}</td><td>{confirmation(check?.sent)}</td>
            <td title={status}>{status}{check?.amountChanged && check.netOre != null && <small>Fortnox: {money(check.netOre)} exkl. moms</small>}</td>
            {actions && <td>{actions(b)}</td>}
          </tr>
          {open && <tr className="gbf-basis-details"><td colSpan={actions ? 8 : 7}>
            <dl>
              <div><dt>Fakturakund</dt><dd>{b.recipient.split('\n')[0]}</dd></div>
              <div><dt>Underlag</dt><dd>{b.date} · {b.id.slice(0, 8)}</dd></div>
              {!history && <div><dt>Kvar att registrera i Gizmo exkl. moms</dt><dd>{money(remaining)}</dd></div>}
              <div><dt>Status</dt><dd>{status}</dd></div>
              {check?.netOre != null && <div><dt>Fortnox exkl. moms</dt><dd>{money(check.netOre)}</dd></div>}
            </dl>
            {suppliers.size > 0 && <div className="gbf-trace"><strong>Inköp</strong>
              {[...suppliers].map(([invoiceId, group]) => onOpenSupplier && data.suppliers.some(s => s.invoiceId === invoiceId)
                ? <button key={invoiceId} className="gbf-invoice-link" type="button" onClick={() => onOpenSupplier(invoiceId)}>
                  {billingSupplierLabel(group[0])}<ArrowUpRight size={14} /></button>
                : <span key={invoiceId}>{billingSupplierLabel(group[0])}</span>)}
            </div>}
            {linked.map(i => <div key={i.id}>{i.kind === 'credit' ? 'Kreditfaktura' : 'Kundfaktura'} {i.number} · {i.date} · {money(i.lines
              .filter(l => l.basisId === b.id).reduce((sum, line) => sum + line.netOre, 0))} exkl. moms från underlaget</div>)}
            {b.cancellationReason && <p>Makulerat: {b.cancellationReason}</p>}
          </td></tr>}
        </Fragment>
      })}</tbody>
    </table>
  </div>}
  </>
}
