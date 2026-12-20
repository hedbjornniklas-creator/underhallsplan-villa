'use client'

import { useEffect, useRef, useState } from 'react'
import { ArrowDownToLine, Trash2 } from 'lucide-react'
import type { ProjectInvoiceWorkspace, SupplierInvoice } from '@/lib/supplier-invoices/contracts'
import { formatInvoiceAmount, invoiceSignedAmount, parseSignedInvoiceAmount } from '@/lib/supplier-invoices/domain'
import { parseProjectInvoice, projectInvoiceForm, type ProjectInvoiceForm, type ProjectInvoiceRow } from '@/lib/supplier-invoices/projectDistribution'
import { useQuestionAutosave } from './useQuestionAutosave'
import InvoiceDistributionTable from './InvoiceDistributionTable'

const categories = { material: 'Material', subcontractor: 'Underentreprenör', waste: 'Avfall', transport: 'Transport', other: 'Övrigt' }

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

type Props = {
  caseId: string
  share: number
  invoiceId: string
  entryId?: string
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
  return <MomentRows {...props} {...data} />
}

function MomentRows({ workspace, invoice, caseId, share, onSaved, onBlocked }: Props & {
  workspace: ProjectInvoiceWorkspace; invoice: SupplierInvoice
}) {
  const [form, setForm] = useState(() => projectInvoiceForm(invoice, caseId))
  const [emptyId, setEmptyId] = useState(() => crypto.randomUUID())
  const saved = useRef({ form, revision: invoice.revision })
  const readOnly = ['completed', 'cancelled'].includes(workspace.status) || ['disputed', 'void'].includes(invoice.approvalStatus)
  const locked = new Set([
    ...workspace.links.filter(l => l.invoiceId === invoice.id),
    ...(workspace.billingClaims ?? []).filter(l => l.invoiceId === invoice.id && l.protected),
  ].map(l => l.allocationId))
  const rows = form.rows.filter(r => r.caseId === caseId)
  const validAmounts = rows.every(r => !r.amount.trim() || parseSignedInvoiceAmount(r.amount) !== null)
  const total = rows.reduce((sum, r) => sum + (parseSignedInvoiceAmount(r.amount) ?? 0), 0)
  const remaining = share - total
  const valid = (value: ProjectInvoiceForm) => {
    if (readOnly || !value.rows.some(r => r.caseId === caseId)) return false
    try {
      const draft = parseProjectInvoice(value, caseId)
      return draft.allocations.filter(a => a.caseId === caseId)
        .reduce((sum, a) => sum + invoiceSignedAmount(draft, a.amountOre), 0) === share
    } catch { return false }
  }
  const autosave = useQuestionAutosave<ProjectInvoiceForm>({
    valid, staleMessage: 'Fakturan har ändrats. Återställ det lokala utkastet för att se den sparade fördelningen.',
    save: async ({ value, revision }) => {
      if (!valid(value)) throw new Error('Projektets fördelning kan inte sparas.')
      const response = await fetch('/api/supplier-invoices', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(45000),
        body: JSON.stringify({ operation: 'save', id: invoice.id, expectedRevision: revision, invoice: parseProjectInvoice(value, caseId) }),
      })
      const data = await response.json()
      if (!response.ok || data.saved?.id !== invoice.id || data.saved.revision !== revision + 1)
        throw new Error(data.error || 'Kunde inte bekräfta sparningen. Läs om fakturan.')
    },
    onSaved: (value, revision) => {
      saved.current = { form: value, revision }
      onSaved({ ...invoice, ...parseProjectInvoice(value, caseId), revision })
    },
  })
  const seed = useRef(autosave.seed)
  useEffect(() => {
    if (readOnly) return
    const initial = saved.current
    const draft = seed.current('supplier-moments:' + workspace.userId + ':' + caseId + ':' + invoice.id, initial.form, initial.revision)
    if (draft) setForm(draft)
  }, [caseId, invoice.id, workspace.userId, readOnly])
  const blocked = autosave.dirty || autosave.busy
  useEffect(() => { onBlocked(blocked) }, [blocked, onBlocked])

  function edit(next: ProjectInvoiceRow[]) {
    const value = { ...form, identityVersion: 1, distribution: 'split' as const, rows: next }
    setForm(value)
    autosave.change(value)
  }
  // Keep the trailing row out of totals, validation and drafts. Retain its key on first edit so focus stays put.
  const empty: ProjectInvoiceRow = { id: emptyId, caseId, itemId: null, changeId: null, category: 'other', description: '', amount: '' }
  const visibleRows = readOnly || form.rows.length >= 100 ? rows : [...rows, empty]

  return <>
    <InvoiceDistributionTable moments net={share} total={validAmounts ? total : null}>
      {visibleRows.map((row, i) => {
        const placeholder = row === empty
        const protectedRow = locked.has(row.id) || row.customerBilling?.mode === 'separate' ||
          (row.customerBilling?.mode === 'agreement' && row.customerBilling.version === 2)
        const disabled = readOnly || protectedRow
        const update = (patch: Partial<ProjectInvoiceRow>) => {
          if (placeholder) {
            if (patch.amount !== undefined && !patch.amount.trim()) return
            setEmptyId(crypto.randomUUID())
            edit([...form.rows, { ...row, ...patch }])
          } else {
            edit(form.rows.map(r => r.id === row.id ? { ...r, ...patch } : r))
          }
        }
        const target = row.itemId || row.changeId
        const fill = !row.amount.trim() && remaining !== 0 && rows.every(r => r === row || parseSignedInvoiceAmount(r.amount) !== null)
        const fillBalance = () => update({ amount: (remaining / 100).toFixed(2).replace('.', ',') })
        return <tr className="sir-part" key={row.id} title={protectedRow ? 'Raden är kopplad till kunddebitering.' : row.description}>
          <td><div className="sir-moment-fields">
            <select aria-label={'Moment eller ÄTA rad ' + (i + 1)} disabled={disabled} value={target ?? ''} onChange={event => {
              const selected = workspace.targets.find(t => t.id === event.target.value)
              update({ itemId: selected?.kind === 'item' ? selected.id : null, changeId: selected && selected.kind !== 'item' ? selected.id : null })
            }}>
              <option value="">{placeholder ? '' : 'Ej momentfördelat'}</option>
              {target && !workspace.targets.some(t => t.id === target) && <option value={target} disabled>Tidigare moment eller ÄTA</option>}
              {([['item', 'Moment'], ['choice', 'Val och tillval'], ['change', 'ÄTA-arbeten']] as const).map(([kind, label]) =>
                workspace.targets.some(t => t.kind === kind) && <optgroup key={kind} label={label}>
                  {workspace.targets.filter(t => t.kind === kind).map(t => <option key={t.id} value={t.id}>{t.title}</option>)}
                </optgroup>)}
            </select>
            <select aria-label={'Kostnadsslag rad ' + (i + 1)} disabled={disabled} value={placeholder ? '' : row.category}
              onChange={event => update({ category: event.target.value as ProjectInvoiceRow['category'] })}>
              {placeholder && <option value="" disabled />}
              {Object.entries(categories).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
            </select>
          </div></td>
          <td><input aria-label={'Momentbelopp rad ' + (i + 1)} className="sir-amount" value={row.amount} disabled={disabled} placeholder={placeholder ? '' : '0,00'}
            onChange={event => update({ amount: event.target.value })} onKeyDown={e => {
              if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
              e.preventDefault()
              if (fill) fillBalance()
              else e.currentTarget.closest('tr')?.nextElementSibling?.querySelector('select')?.focus()
            }} />
            {fill && !disabled && <button className="sir-fill" type="button" onClick={fillBalance}
              title={'Fyll i resterande ' + formatInvoiceAmount(remaining)} aria-label={'Fyll i resterande momentbelopp rad ' + (i + 1)}>
              <ArrowDownToLine size={15} />
            </button>}</td>
          <td>{!placeholder && !disabled && rows.length > 1 && <button type="button" title="Ta bort momentrad" aria-label={'Ta bort momentrad ' + (i + 1)}
            onClick={() => edit(form.rows.filter(r => r.id !== row.id))}><Trash2 size={15} /></button>}</td>
        </tr>
      })}
    </InvoiceDistributionTable>
    <div className="sir-actions">
      {autosave.error ? <span role="alert">{autosave.error}</span> : <span role="status">{readOnly ? 'Skrivskyddad'
        : blocked ? autosave.busy || valid(form) ? 'Sparar…' : 'Ofullständig fördelning'
        : rows.some(r => !r.itemId && !r.changeId) ? 'Att fördela' : 'Fördelad'}</span>}
      {blocked && !autosave.busy && <button type="button" onClick={() => {
        const { form, revision } = saved.current
        autosave.discard(form, revision)
        setForm(form)
      }}>Återställ ändringar</button>}
    </div>
  </>
}
