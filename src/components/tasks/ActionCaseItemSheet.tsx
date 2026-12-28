'use client'

import { type ReactNode, Fragment, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { BookOpen, Calculator, Check, ChevronDown, ClipboardList, FileSignature, ListChecks, Loader2, LockKeyhole, Mail, MoreHorizontal, Plus, Printer, Save, Settings2, Sparkles, Trash2, X } from 'lucide-react'
import type { ActionCaseCostLineView, ActionCaseCostSuggestion, ActionCaseItemView, ActionCaseView } from '@/lib/action-cases/contracts'
import { actionCaseCostCoverage, calculateActionCaseCostTotals } from '@/lib/action-cases/domain'
import { normalizeCostLine } from '@/lib/action-cases/costing'
import ActionCaseWorkQuotes from './ActionCaseWorkQuotes'
import ItemPdfPanel from './ItemPdfPanel'
import ActionCaseAttachmentPicker from './ActionCaseAttachmentPicker'
import ActionCaseLumpSumEditor from './ActionCaseLumpSumEditor'
import { scopeAttachmentIds } from '@/lib/action-cases/scopeAttachments'
import { ActionCaseWorkParts, ActionCaseWorkSelection, getWorkPartId, UNASSIGNED_WORK } from './ActionCaseWorkParts'
import { coveringQuoteForLine, groupPriceForLine } from './actionCaseGroupPricing'
import { actionScopeDraft, type ActionScopeDraft } from '@/lib/action-cases/scopeDraft'
import type { ScopeSaveState } from './useActionScopeAutosave'
import ActionCaseCostHelp from './ActionCaseCostHelp'
import ActionCasePurchaseList from './ActionCasePurchaseList'
import ActionCaseContractPrice from './ActionCaseContractPrice'
import ActionCaseCustomerPricing from './ActionCaseCustomerPricing'
import type { CustomerPricingEntry } from './useProjectCustomerPricingAutosave'
import type { ProjectCustomerPricing } from '@/lib/action-cases/projectCustomerPricing'
import type { WorkReadinessField } from '@/lib/action-cases/workReadiness'
import { contractWorkFields } from '@/lib/action-cases/contractWork'
import { overlayCalculation, type CalculationEdit } from '@/lib/action-cases/calculationSave'
import type { useActionCalculationAutosave, CalculationEntry } from './useActionCalculationAutosave'
import CalculationSaveStatus from './CalculationSaveStatus'
import WorkInstructions, { type WorkInstructionsHandle } from './WorkInstructions'
import './action-case-costs.css'
import { useProjectSaveProtection } from './ProjectSaveProtection'

type ChoiceSheet = {
  category: string
  available: boolean
  mixed: boolean
  scopeFiles: ReactNode
  scopePdfIds: string[]
  filesAvailable: boolean
  pricing: ReactNode
  footer: ReactNode
  order?: ReactNode
  flushOrder: () => Promise<boolean>
  notice: ReactNode
  afterTable: ReactNode
  flush: () => Promise<boolean>
  editLine: (id: string, data: Record<string, unknown>) => void
  completeLine: (id: string, complete: boolean) => void
  removeLine: (id: string) => void
}
type ProjectCommands = {
  onSave: (payload: Record<string, unknown>) => Promise<boolean>
  onCostAction: (action: string, payload: Record<string, unknown>) => Promise<boolean>
}
type Props = ({ choice: ChoiceSheet; onSave?: never; onCostAction?: never } | (ProjectCommands & { choice?: never })) & {
  item: ActionCaseItemView
  caseId?: string
  projectTitle?: string
  deliveryAddress?: string
  attachments?: ActionCaseView['attachments']
  participants?: ActionCaseView['participants']
  initialCostLineId?: string
  initialTab?: 'scope' | 'cost' | 'instructions'
  onRequest?: (costLineIds: string[]) => void
  onOpenRequest?: (requestId: string) => void
  busy: boolean
  onClose: () => void
  onReadinessChange?: (field: WorkReadinessField, value: boolean) => Promise<boolean>
  scopeSave?: ScopeSaveState
  scopeBlocked: boolean
  calculation?: ReturnType<typeof useActionCalculationAutosave>
  customerPricingEntry?: CustomerPricingEntry
  onCustomerPricingChange?: (terms: ProjectCustomerPricing, immediate?: boolean) => void
  onCustomerPricingRetry?: () => void
  onCustomerPricingReload?: () => void
  onReloadCalculation?: () => Promise<void>
  onScopeChange: (draft: ActionScopeDraft) => void
  onScopeFlush: () => void
  onScopeRetry: () => void
  onDirtyChange?: (dirty: boolean) => void
  onDelete?: () => Promise<boolean>
}
const inputClass = 'mt-1 min-h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 text-sm font-normal text-slate-950 focus:border-violet-500 focus:outline-none focus:ring-2 focus:ring-violet-100'
const secondary = 'inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40'
const primary = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-violet-700 px-4 text-sm font-semibold text-white hover:bg-violet-800 disabled:opacity-40'
const money = new Intl.NumberFormat('sv-SE', { style: 'currency', currency: 'SEK', maximumFractionDigits: 2 })
const amount = (value: number | null) => value === null ? 'Ej komplett' : money.format(value)
const basisLabels = { provided: 'Angiven', calculated: 'Beräknad', estimated: 'Uppskattad', unknown: 'Mängd saknas' }
const categoryLabels = { own_labor: 'Eget arbete', material: 'Material', subcontractor: 'Underentreprenör', waste: 'Avfall', transport: 'Transport', other: 'Övrigt' }
const sourceLabels = { manual: 'Manuellt pris', beijer: 'Beijer', subcontractor: 'UE-offert', price_book: 'Prislista', ai_suggestion: 'AI-förslag', other: 'Annan källa' }
const groups = [
  { key: 'own_labor', title: 'Arbete', categories: ['own_labor', 'subcontractor'], ready: 'ownLaborReady' },
  { key: 'material', title: 'Material', categories: ['material'], ready: 'materialPriceReady' },
  { key: 'other', title: 'Övrigt', categories: ['waste', 'transport', 'other'], ready: 'wasteSolutionReady' },
] as const

function CostLineForm({ choice, initial, category, busy, onSave, onCancel, auto, embedded, onDirty, readOnly = false }: {
  choice?: Pick<ChoiceSheet, 'mixed'>
  initial?: ActionCaseCostLineView; category: string; busy: boolean
  onSave: (payload: Record<string, unknown>) => Promise<boolean>; onCancel: () => void
  auto?: { entry?: CalculationEntry; onChange: (data: Record<string, unknown>) => void; onRetry: () => void }
  embedded?: boolean; onDirty?: (dirty: boolean) => void; readOnly?: boolean
}) {
  const [newId] = useState(() => crypto.randomUUID())
  const [method, setMethod] = useState<'direct' | 'quotes'>('direct')
  const [cost, setCost] = useState(() => ({
    category: initial?.category ?? category, description: initial?.description ?? '',
    quantity: initial?.quantity?.toString() ?? '', unit: initial?.unit ?? (category === 'own_labor' ? 'tim' : 'st'),
    unitCost: initial?.unitCost?.toString() ?? '', markupPercent: initial?.markupPercent?.toString() ?? '20', reservePercent: initial?.reservePercent?.toString() ?? '0',
    ...(choice ? { fixedMarkup: initial?.fixedMarkupOre == null ? '' : String(initial.fixedMarkupOre / 100), chargeType: initial?.chargeType ?? 'fixed' } : {}),
    priceSource: initial?.priceSource ?? 'manual', sourceUrl: initial?.sourceUrl ?? '',
    quantityBasis: initial?.quantityBasis ?? 'provided', notes: initial?.notes ?? '', verified: initial?.verified ?? false,
    ...(auto?.entry?.edit.operation === 'line' ? auto.entry.edit.data as Partial<{ category: string; description: string; quantity: string; unit: string; unitCost: string; markupPercent: string; reservePercent: string; priceSource: string; sourceUrl: string; quantityBasis: string; notes: string; verified: boolean }> : {}),
  }))
  const [baseline] = useState(cost)
  const reportDirty = (next: typeof cost, nextMethod = method) => onDirty?.(!auto && (nextMethod !== 'direct' || Object.keys(next).some(key => next[key as keyof typeof cost] !== baseline[key as keyof typeof cost])))
  const set = (key: string, value: string | boolean) => {
    const next = { ...cost, [key]: value, verified: key === 'verified' ? Boolean(value) : false,
      ...(key === 'quantity' ? { quantityBasis: !value ? 'unknown' : cost.quantityBasis === 'unknown' ? 'provided' : cost.quantityBasis } : {}),
      ...(key === 'unitCost' && cost.priceSource === 'ai_suggestion' && String(value).trim() ? { priceSource: 'manual' } : {}),
    }
    setCost(next); auto?.onChange(next); reportDirty(next)
  }
  let valid = false
  try { normalizeCostLine(cost); valid = true } catch { /* Keep the form open until valid. */ }
  const field = (key: 'description' | 'quantity' | 'unit' | 'unitCost' | 'markupPercent' | 'reservePercent' | 'sourceUrl', label: string, type = 'text') => (
    <label className="min-w-0 text-xs font-semibold text-slate-600">{label}<input name={key} autoFocus={key === 'description' && (!embedded || auto?.entry?.fresh)} className={inputClass} type={type} maxLength={choice && key === 'description' ? 200 : key === 'unit' ? 30 : undefined} step={type === 'number' ? 'any' : undefined} value={cost[key]} onChange={(e) => set(key, e.target.value)} /></label>
  )
  return <form className="space-y-4 border-y border-violet-200 bg-violet-50/30 py-4" onSubmit={(e) => {
    e.preventDefault(); if (readOnly || auto || !valid || busy) return
    void onSave({ ...cost, pricingMethod: method, costLineId: initial?.id ?? (method === 'quotes' ? newId : undefined) }).then((saved) => { if (saved) onCancel() })
  }}>
    {!embedded && <h4 className="font-semibold">{auto?.entry?.fresh || !initial ? 'Ny kalkylrad' : 'Redigera kalkylrad'}</h4>}
    <p className="text-sm text-slate-600">Belopp anges exklusive moms. Kalkylreserv räknas på kostnaden, därefter entreprenörsarvode. Inget av dem är moms.</p>
    <fieldset disabled={busy || readOnly} className="grid min-w-0 gap-3 sm:grid-cols-2">
      {field('description', 'Beskrivning *')}
      <label className="text-xs font-semibold text-slate-600">Kategori<select className={inputClass} value={cost.category} onChange={(e) => { set('category', e.target.value); if (!['own_labor', 'subcontractor'].includes(e.target.value)) setMethod('direct') }}>{Object.entries(categoryLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
      {!initial && ['own_labor', 'subcontractor'].includes(cost.category) ? <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1 sm:col-span-2">{([['direct', 'Timmar / eget pris'], ['quotes', 'Ta in offerter']] as const).map(([key, label]) => <button type="button" key={key} className={`min-h-11 rounded-md text-sm font-semibold ${method === key ? 'bg-white text-violet-800 shadow-sm' : 'text-slate-600'}`} aria-pressed={method === key} onClick={() => { setMethod(key); reportDirty(cost, key) }}>{label}</button>)}</div> : null}
      {method === 'quotes' ? <>{field('reservePercent', 'Kalkylreserv, %', 'number')}{field('markupPercent', 'Entreprenörsarvode, %', 'number')}</> : <>
      <div className="grid min-w-0 grid-cols-2 gap-2">{field('quantity', 'Mängd', 'number')}{field('unit', 'Enhet *')}</div>
      {field('unitCost', 'Kostnad/enhet exkl. moms (kr)', 'number')}
      {field('reservePercent', 'Kalkylreserv, %', 'number')}{field('markupPercent', 'Entreprenörsarvode, %', 'number')}
      {choice && <label className="text-xs font-semibold text-slate-600">Fast påslag exkl. moms (kr, valfritt)<input className={inputClass} name="fixedMarkup" type="number" step="0.01" min="0" value={cost.fixedMarkup} onChange={event => set('fixedMarkup', event.target.value)} /></label>}
      {choice?.mixed && <label className="text-xs font-semibold text-slate-600">Prisform för raden<select className={inputClass} value={cost.chargeType} onChange={event => set('chargeType', event.target.value)}><option value="fixed">Fast del</option><option value="running">Löpande del</option></select></label>}
      <label className="text-xs font-semibold text-slate-600">Mängdunderlag<select className={inputClass} value={cost.quantity ? cost.quantityBasis : 'unknown'} disabled={!cost.quantity} onChange={(e) => set('quantityBasis', e.target.value)}>{Object.entries(basisLabels).filter(([key]) => key !== 'unknown' || !cost.quantity).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
      <label className="text-xs font-semibold text-slate-600">Priskälla<select className={inputClass} value={cost.priceSource} onChange={(e) => set('priceSource', e.target.value)}>{Object.entries(sourceLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
      {field('sourceUrl', 'Källänk', 'url')}
      <label className="text-xs font-semibold text-slate-600 sm:col-span-2">Antaganden och underlag<textarea rows={2} className={`${inputClass} py-2`} value={cost.notes} onChange={(e) => set('notes', e.target.value)} /></label>
      </>}
    </fieldset>
    {!auto && !readOnly && <div className="flex justify-end gap-2"><button type="button" className={secondary} disabled={busy} onClick={onCancel}>Avbryt</button><button type="submit" className={primary} disabled={busy || !valid}>{busy ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />} Spara rad</button></div>}
  </form>
}

function Proposal({ proposal, stale, busy, onApply }: {
  proposal: ActionCaseCostSuggestion; stale: boolean; busy: boolean; onApply: (ids: string[]) => Promise<boolean>
}) {
  const [selected, setSelected] = useState<string[]>([])
  return <section className="mt-4 border-y border-violet-200 py-4">
    <h3 className="font-semibold text-slate-950">AI-förslag att granska</h3>
    <p className="mt-1 text-sm text-slate-500">{proposal.lines.length} föreslagna rader · Priser ej inhämtade</p>
    {stale ? <p role="status" className="mt-3 text-sm text-amber-800">Underlaget har ändrats. Skapa ett nytt förslag.</p> : null}
    {proposal.warnings.map((warning, index) => <p key={index} className="mt-2 text-sm text-amber-800">{warning}</p>)}
    {!proposal.lines.length ? <p className="mt-3 text-sm text-slate-600">Inga ytterligare kalkylrader föreslogs.</p> : <>
      <label className="mt-4 flex items-center gap-2 text-sm font-medium"><input type="checkbox" className="h-4 w-4 accent-violet-600" disabled={busy || stale} checked={selected.length === proposal.lines.length} onChange={(e) => setSelected(e.target.checked ? proposal.lines.map((line) => line.id) : [])} />Välj alla</label>
      <div className="mt-2 divide-y divide-slate-200">{proposal.lines.map((line) => <label key={line.id} className="flex items-start gap-3 py-3 text-sm">
        <input type="checkbox" className="mt-1 h-4 w-4 shrink-0 accent-violet-600" disabled={busy || stale} checked={selected.includes(line.id)} onChange={(e) => setSelected((ids) => e.target.checked ? [...ids, line.id] : ids.filter((id) => id !== line.id))} />
        <span className="min-w-0 break-words"><strong className="block">{line.description}</strong><span className="mt-1 block text-xs text-slate-500">{categoryLabels[line.category]} · {line.quantity ?? '?'} {line.unit} · {basisLabels[line.quantityBasis]}</span>{line.notes ? <span className="mt-1 block text-slate-600">{line.notes}</span> : null}</span>
      </label>)}</div>
      <button type="button" disabled={busy || stale || !selected.length} className={`${primary} mt-3`} onClick={() => void onApply(selected)}>{busy ? <Loader2 className="animate-spin" size={16} /> : <Plus size={16} />} Lägg till valda ({selected.length})</button>
    </>}
  </section>
}

const unavailableAction = async (): Promise<boolean> => { throw new Error('Project command unavailable for a choice') }
export default function ActionCaseItemSheet({ choice, item, caseId, projectTitle, deliveryAddress, attachments = [], participants = [], initialCostLineId, initialTab, onRequest, onOpenRequest, busy, onClose, onSave = unavailableAction, onReadinessChange, scopeSave, scopeBlocked, calculation, customerPricingEntry, onCustomerPricingChange, onCustomerPricingRetry, onCustomerPricingReload, onReloadCalculation, onScopeChange, onScopeFlush, onScopeRetry, onDirtyChange, onDelete, onCostAction = unavailableAction }: Props) {
  const dialog = useRef<HTMLDivElement>(null)
  const backdropPress = useRef(false)
  const tabId = useId()
  const deleteConfirmation = useRef<HTMLElement>(null)
  const rowDelete = useRef<HTMLDivElement>(null)
  const inFlight = useRef(false)
  const [tab, setTab] = useState<'scope' | 'cost' | 'order' | 'instructions'>(initialCostLineId ? 'cost' : initialTab ?? 'scope')
  const instructions = useRef<WorkInstructionsHandle>(null), navigating = useRef(false)
  const [instructionDirty, setInstructionDirty] = useState(false), [instructionWorking, setInstructionWorking] = useState(false)
  const draft = scopeSave?.draft ?? actionScopeDraft(item, scopeAttachmentIds(item, attachments))
  const { title, scope, scopeConditions = '', scopeExclusions = '', scopeAdvice = '', scopeAttachmentIds: selectedFiles } = draft
  const locked = Boolean(item.contractWork?.locked)
  const changeScope = (patch: Partial<ActionScopeDraft>) => { if (!locked) onScopeChange({ ...draft, ...patch }) }
  const [editing, setEditing] = useState<{ category: string; line?: ActionCaseCostLineView } | null>(null)
  const [lineDirty, setLineDirty] = useState(false)
  const [deleting, setDeleting] = useState<string | null>(null)
  const [generating, setGenerating] = useState(false)
  const [pending, setPending] = useState(false)
  const readinessInFlight = useRef(new Set<WorkReadinessField>())
  const [readinessDraft, setReadinessDraft] = useState<Partial<Record<WorkReadinessField, boolean>>>({})
  const [readinessErrors, setReadinessErrors] = useState<WorkReadinessField[]>([])
  const [confirmDelete, setConfirmDelete] = useState(false)
  useEffect(() => {
    if (confirmDelete) { deleteConfirmation.current?.scrollIntoView({ block: 'nearest' }); deleteConfirmation.current?.focus({ preventScroll: true }) }
  }, [confirmDelete])
  const [quoteLineId, setQuoteLineId] = useState<string | null>(initialCostLineId ?? null)
  const [quoteEditing, setQuoteEditing] = useState(false)
  const [selectMode, setSelectMode] = useState(false)
  const [advanced, setAdvanced] = useState<'parts' | 'categories' | 'pricing' | null>(null)
  const tools = useRef<HTMLDetailsElement>(null)
  const [partFilter, setPartFilter] = useState('')
  const [partEditing, setPartEditing] = useState(false)
  const [bulkEditing, setBulkEditing] = useState(false)
  const [lumpDirty, setLumpDirty] = useState(false)
  const [agreedPriceDirty, setAgreedPriceDirty] = useState(false)
  const [selectedLineIds, setSelectedLineIds] = useState<string[]>([])
  const selectedLines = item.costLines.filter((line) => selectedLineIds.includes(line.id))
  const selectedProducts = selectedLines.filter(line => line.category === 'material')
  const [purchaseListOpen, setPurchaseListOpen] = useState(false)
  const parts = [...(item.workParts ?? [])].sort((a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title, 'sv'))
  const activePartFilter = partFilter === UNASSIGNED_WORK || parts.some((part) => part.id === partFilter) ? partFilter : ''
  const filterParts = (id: string) => { setPartFilter(id); setQuoteLineId(null) }
  const selectLines = (lineIds: string[], checked: boolean) => setSelectedLineIds((ids) => checked ? [...new Set([...ids, ...lineIds])] : ids.filter((id) => !lineIds.includes(id)))
  const working = busy || pending || instructionWorking
  const costDirty = (!calculation && lineDirty) || quoteEditing || partEditing || bulkEditing || lumpDirty || agreedPriceDirty
  useProjectSaveProtection({ label: `Kalkyl · ${item.title}`, pending: costDirty, view: choice ? 'choices' : 'work', detail: agreedPriceDirty ? 'Kundprisvillkor är påbörjade men inte använda.' : 'Kalkylformuläret har osparade ändringar.' })
  const mutationBlocked = working || locked
  useEffect(() => { onDirtyChange?.(costDirty || instructionDirty); return () => onDirtyChange?.(false) }, [costDirty, instructionDirty, onDirtyChange])
  const dirty = scopeBlocked
  const totals = item.lumpSum ?? calculateActionCaseCostTotals(item.costLines)
  const coverage = actionCaseCostCoverage(item.costLines)
  const incomplete = !item.lumpSum && item.costLines.length > 0 && totals.customerPrice === null
  const displayedTotals = incomplete ? { internalCost: coverage.knownTotals.internalCost ?? 0, customerPrice: coverage.knownTotals.customerPrice ?? 0 } : totals
  const linePriceLabel = choice ? 'Kalkylpris exkl. moms' : 'Kundpris exkl. moms'
  const stale = Boolean(item.costSuggestion && item.costSuggestion.sourceUpdatedAt !== item.updatedAt)
  const costSaves = Object.values(calculation?.states ?? {}).filter(entry => entry.edit.itemId === item.id && entry.status !== 'saved')
  const costSaveErrors = costSaves.filter(entry => entry.status === 'error')
  const costInvalid = costSaves.some(entry => entry.status === 'invalid')
  const visibleLines = item.costLines.filter((line) => !['own_labor', 'subcontractor'].includes(line.category) || !activePartFilter || (activePartFilter === UNASSIGNED_WORK ? !getWorkPartId(line) : getWorkPartId(line) === activePartFilter))
  const columns = selectMode ? 7 : 6
  const tool = (action: () => void) => { tools.current?.removeAttribute('open'); action() }
  const changeCalculation = (key: string, operation: CalculationEdit['operation'], data: Record<string, unknown>, immediate = false) => {
    if (!locked && !busy) calculation?.change({ key, itemId: item.id, operation, data }, item.updatedAt, immediate)
  }
  const addLine = () => {
    setQuoteLineId(null)
    setLineDirty(false)
    if (!calculation && !choice) { setEditing({ category: 'own_labor' }); return }
    const id = crypto.randomUUID()
    const edit: CalculationEdit = { key: `line:${id}`, itemId: item.id, operation: 'line', data: { id, create: true, category: 'own_labor', description: '', quantity: '', unit: 'tim', unitCost: '', markupPercent: '20', reservePercent: '0', priceSource: 'manual', sourceUrl: '', quantityBasis: 'unknown', notes: '', verified: false } }
    if (choice) choice.editLine(id, edit.data)
    else calculation?.change(edit, item.updatedAt)
    setEditing({ category: 'own_labor', line: overlayCalculation(item, [edit]).costLines.find(line => line.id === id) })
  }
  const lineAuto = (line: ActionCaseCostLineView) => choice ? {
    onChange: (data: Record<string, unknown>) => choice.editLine(line.id, data), onRetry: onScopeRetry,
  } : calculation ? {
    entry: calculation.states[`line:${line.id}`], onRetry: () => calculation.retry(`line:${line.id}`),
    onChange: (data: Record<string, unknown>) => changeCalculation(`line:${line.id}`, 'line', { ...data, id: line.id, create: calculation.states[`line:${line.id}`]?.fresh === true }),
  } : undefined
  const toggleLine = (line: ActionCaseCostLineView, quotePriced: boolean) => {
    const open = editing?.line?.id === line.id || quoteLineId === line.id
    if (working || !locked && (quoteEditing || partEditing || bulkEditing || lumpDirty || agreedPriceDirty || (!open && (costDirty || (!calculation && dirty))))) return
    if (open && lineDirty && !window.confirm('Stäng utan att spara radens ändringar?')) return
    setDeleting(null); setLineDirty(false)
    setEditing(open ? null : { category: line.category, line })
    setQuoteLineId(open || locked || !quotePriced ? null : line.id)
    if (open) document.getElementById(`${tabId}-line-${line.id}-toggle`)?.focus()
  }
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    dialog.current?.focus()
    return () => { document.body.style.overflow = overflow; previous?.focus() }
  }, [])
  const run = async (work: () => Promise<boolean>) => {
    if (busy || locked || inFlight.current) return false
    inFlight.current = true; setPending(true)
    try { return await work() } finally { inFlight.current = false; setPending(false) }
  }
  const changeReadiness = async (field: WorkReadinessField, value: boolean) => {
    if (mutationBlocked || dirty || costDirty || readinessInFlight.current.has(field)) return
    readinessInFlight.current.add(field)
    setReadinessDraft(current => ({ ...current, [field]: value }))
    setReadinessErrors(current => current.filter(failed => failed !== field))
    try {
      const saved = onReadinessChange ? await onReadinessChange(field, value)
        : await onSave({ [field]: value, ...(field === 'ownLaborReady' ? { requiresSubcontractor: false } : {}) })
      if (!saved) setReadinessErrors(current => [...current, field])
    } catch { setReadinessErrors(current => [...current, field]) }
    finally {
      readinessInFlight.current.delete(field)
      setReadinessDraft(current => {
        const next = { ...current }
        delete next[field]
        return next
      })
    }
  }
  const close = async () => {
    if (working || navigating.current) return
    if (costDirty && !window.confirm(agreedPriceDirty ? 'Stäng utan att använda de påbörjade kundprisvillkoren?' : 'Stäng utan att spara kalkyländringarna?')) return
    navigating.current = true; setPending(true)
    try {
      if (tab === 'order' && choice && !await choice.flushOrder()) return
      if (instructions.current && !await instructions.current.flush() && !instructions.current.canRecover?.() && !window.confirm('Instruktionerna är inte sparade. Stäng ändå? Text som inte finns i ett lokalt utkast och filer som inte är uppladdade kan gå förlorade.')) return
      onClose()
    } finally { navigating.current = false; setPending(false) }
  }
  const selectTab = async (next: typeof tab) => {
    if (next === tab || costDirty || working || navigating.current) return
    navigating.current = true; setPending(true)
    try {
      if (tab === 'order' && choice && !await choice.flushOrder()) return
      if (instructions.current && !await instructions.current.flush() && !instructions.current.canRecover?.()) return
      if ((next === 'instructions' || next === 'order') && choice) {
        if (!await choice.flush()) return
      } else onScopeFlush()
      setDeleting(null); setTab(next)
    } finally { navigating.current = false; setPending(false) }
  }
  const generate = () => void run(async () => {
    setGenerating(true)
    try { return await onCostAction('generate_cost_suggestions', {}) } finally { setGenerating(false) }
  })
  if (typeof document === 'undefined') return null
  const scopeStatus = <div role="status" aria-live="polite" aria-atomic="true" data-testid="scope-save-status" className="flex min-w-0 items-center gap-2 text-xs text-slate-600">
    {scopeSave?.status === 'error' ? <><span className="min-w-0 truncate" title={scopeSave.error}>Kunde inte spara</span><button type="button" className="h-8 shrink-0 underline" onClick={onScopeRetry}>Försök igen</button></> : !title.trim() ? <span>Rubrik saknas. Inte sparat.</span> : scopeSave && scopeSave.status !== 'saved' ? <><Loader2 size={14} className="shrink-0 animate-spin" />Sparar omfattning…</> : <><Check size={14} className="shrink-0" />Omfattning sparad</>}
  </div>
  return createPortal(<div className="uppdrag-scope gizmo-dialog-scope fixed inset-0 z-50 flex justify-end bg-black/40" data-testid="action-item-backdrop"
    onPointerDown={(event) => {
      backdropPress.current = !deleting && event.target === event.currentTarget && event.button === 0
      if (deleting && !rowDelete.current?.contains(event.target as Node)) setDeleting(null)
    }}
    onPointerCancel={() => { backdropPress.current = false }}
    onClick={(event) => {
      // Releasing a text selection outside the sheet must not close it.
      const outside = backdropPress.current && event.target === event.currentTarget
      backdropPress.current = false
      if (outside) close()
    }}>
    <div ref={dialog} role="dialog" aria-modal="true" tabIndex={-1} aria-labelledby="action-item-title" className={`h-dvh w-full max-w-none ${choice ? 'gizmo-choice-sheet' : ''} bg-white text-slate-950 shadow-2xl outline-none ${tab === 'cost' ? 'gizmo-cost-sheet' : ''}`} onKeyDown={(event) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        if (deleting) { rowDelete.current?.querySelector('button')?.focus(); setDeleting(null) }
        else void close()
      }
      if (event.key !== 'Tab') return
      const controls = Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href]') ?? []).filter((node) => node.tabIndex >= 0 && node.getClientRects().length)
      const first = controls[0], last = controls.at(-1)
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) { event.preventDefault(); last?.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
    }}>
    <div className="flex h-full flex-col">
      <header className="gizmo-item-header shrink-0 border-b border-slate-200 px-4 pt-3 sm:px-6">
        <div className="min-w-0"><p className="text-xs font-semibold text-violet-700">{choice?.category ?? 'Åtgärd'}</p><h2 id="action-item-title" className="mt-1 break-words text-xl font-semibold">{item.title || 'Nytt alternativ'}</h2></div>
      <div role="tablist" aria-label="Åtgärdens innehåll" className="gizmo-register-tabs gizmo-item-tabs" onKeyDown={(event) => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
        event.preventDefault()
        const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]:not(:disabled)'))
        const index = tabs.indexOf(document.activeElement as HTMLButtonElement)
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + (event.key === 'ArrowLeft' ? -1 : 1) + tabs.length) % tabs.length
        tabs[next]?.focus(); tabs[next]?.click()
      }}>
        {([['scope', 'Omfattning', ClipboardList], ['cost', 'Kalkyl', Calculator], ...(choice?.order ? [['order', 'Beställning', FileSignature] as const] : []), ...(caseId ? [['instructions', 'Instruktioner', BookOpen] as const] : [])] as const).map(([key, label, Icon]) => <button key={key} type="button" role="tab" id={`${tabId}-${key}`} aria-controls={`${tabId}-panel`} aria-selected={tab === key} tabIndex={tab === key ? 0 : -1} disabled={(costDirty || working) && tab !== key} onClick={() => void selectTab(key)} className="gizmo-register-tab"><Icon size={17} aria-hidden="true" />{label}</button>)}
      </div>
        <div className="gizmo-item-header-actions flex shrink-0 gap-2">
          {onDelete && <button type="button" className={`${secondary} h-11 w-11 px-0 text-rose-700`} aria-label="Ta bort åtgärd" title={locked ? 'Momentet ingår i ett låst avtal' : 'Ta bort åtgärd'} disabled={mutationBlocked || costDirty || dirty} onClick={() => setConfirmDelete(true)}><Trash2 size={18} /></button>}
          <button type="button" className={`${secondary} h-11 w-11 px-0`} aria-label={choice ? 'Stäng alternativ' : 'Stäng åtgärd'} title="Stäng" disabled={working} onClick={close}><X size={20} /></button>
        </div>
      </header>
      <div role="tabpanel" id={`${tabId}-panel`} aria-labelledby={`${tabId}-${tab}`} className={tab === 'order' ? 'min-h-0 flex-1 overflow-auto' : 'min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6'}>
        {choice?.notice}
        {item.contractWork && (locked || item.contractWork.price.editable || item.contractWork.customerPricing?.terms) && <div className="mb-4 border-l-2 border-[#3D6763] bg-[#EDF1F0] p-3 text-sm" role="status">
          <strong className="flex items-center gap-2">{locked && <LockKeyhole size={16} />}{locked ? `Ingår i låst avtal · version ${item.contractWork.version}` : 'Kopplad till Avtal'}</strong>
          <p className="mt-1">{locked ? 'Omfattning, avtalat pris och kalkyl är låsta.' : 'Omfattning och avtalat kundpris hålls lika i Kalkyl och Avtal.'}</p>
          {item.contractWork.differences.length > 0 && <p className="mt-2 text-amber-900">Befintlig skillnad mot avtalet: {item.contractWork.differences.map(key => contractWorkFields.find(([field]) => field === key)?.[1] ?? key).join(', ')}. Ingen uppgift har skrivits över.</p>}
        </div>}
        {confirmDelete && onDelete && <section ref={deleteConfirmation} tabIndex={-1} role="alert" aria-label="Bekräfta borttagning" className="mb-5 border-b border-rose-200 pb-5 outline-none">
          <h3 className="font-semibold">Ta bort {item.title}?</h3>
          <p className="mt-2 text-sm leading-6">Åtgärden och dess kalkyl tas bort. Projektets bilder och dokument behålls. Det går inte att ångra.</p>
          {dirty && <p className="mt-2 text-sm">Osparade ändringar i åtgärden kastas.</p>}
          <div className="mt-3 flex flex-wrap gap-2"><button type="button" className={secondary} disabled={working} onClick={() => setConfirmDelete(false)}>Avbryt</button><button type="button" className={`${secondary} text-rose-700`} disabled={working} onClick={() => void run(onDelete)}>{working ? <Loader2 size={16} className="animate-spin" /> : <Trash2 size={16} />}Ta bort permanent</button></div>
        </section>}
        {tab === 'order' ? choice?.order : tab === 'instructions' && caseId ? <WorkInstructions ref={instructions} caseId={caseId} itemId={item.id} choice={Boolean(choice)} projectFiles={attachments} onDirty={setInstructionDirty} onWorking={setInstructionWorking} /> : tab === 'scope' ?
        <ItemPdfPanel key={item.id} caseId={caseId} files={attachments} ids={choice?.scopePdfIds ?? selectedFiles} allowProjectFiles={!choice || choice.filesAvailable}>
        <fieldset disabled={mutationBlocked} className="min-w-0 space-y-5">
          <label className="block text-sm font-semibold">Rubrik *<input className={inputClass} maxLength={choice ? 250 : undefined} value={title} onChange={(e) => changeScope({ title: e.target.value })} /></label>
          <label className="block text-sm font-semibold">Arbetets omfattning<textarea className={`${inputClass} py-3 leading-6`} rows={5} maxLength={choice ? 12000 : undefined} value={scope} onChange={(e) => changeScope({ scope: e.target.value })} /></label>
          {(!choice || item.scopeConditionsAvailable) && <>
          <label className="block text-sm font-semibold">Förutsättningar (valfritt)<textarea className={`${inputClass} py-3 leading-6`} rows={3} maxLength={6000} disabled={!item.scopeConditionsAvailable} value={scopeConditions} onChange={(e) => changeScope({ scopeConditions: e.target.value })} /></label>
          {!item.scopeConditionsAvailable && <p role="status" className="text-sm text-slate-600">Fältet Förutsättningar behöver aktiveras av administratören.</p>}
          <label className="block text-sm font-semibold">Ingår inte (valfritt)<textarea className={`${inputClass} py-3 leading-6`} rows={3} maxLength={6000} disabled={!item.scopeNotesAvailable} value={scopeExclusions} onChange={(e) => changeScope({ scopeExclusions: e.target.value })} /></label>
          <label className="block text-sm font-semibold">Avrådan (valfritt)<textarea className={`${inputClass} py-3 leading-6`} rows={3} maxLength={6000} disabled={!item.scopeNotesAvailable} value={scopeAdvice} onChange={(e) => changeScope({ scopeAdvice: e.target.value })} /></label>
          {!item.scopeNotesAvailable && <p role="status" className="text-sm text-slate-600">Fälten Ingår inte och Avrådan behöver aktiveras av administratören.</p>}
          </>}
          {choice && choice.scopeFiles}
        </fieldset>
          {!choice && <section className="mt-5 border-t border-slate-200 pt-4" aria-label="Åtgärdens underlag">
            <h3 className="font-semibold">Bilder och dokument <span className="ml-2 text-sm font-normal text-slate-500">{selectedFiles.length} valda</span></h3>
            <ActionCaseAttachmentPicker caseId={caseId} files={attachments} selectedIds={selectedFiles} inputName="scopeAttachment" selectionLabel="Använd i åtgärden" disabled={mutationBlocked} onChange={(id, checked) => changeScope({ scopeAttachmentIds: checked ? [...new Set([...selectedFiles, id])] : selectedFiles.filter((value) => value !== id) })} />
            {selectedFiles.some((id) => !attachments.some((file) => file.id === id)) ? <p role="status" className="mt-3 text-sm text-amber-800">En vald fil finns inte längre. <button type="button" disabled={mutationBlocked} className="underline" onClick={() => changeScope({ scopeAttachmentIds: selectedFiles.filter((id) => attachments.some((file) => file.id === id)) })}>Ta bort otillgängliga val</button></p> : null}
          </section>}
        </ItemPdfPanel> : <>
          {!onCustomerPricingChange && item.contractWork && <ActionCaseContractPrice link={item.contractWork} busy={working || dirty || Boolean(editing) || quoteEditing || bulkEditing || partEditing || lumpDirty || calculation?.hasUnsaved === true} onDirty={setAgreedPriceDirty} onSave={price => run(() => onCostAction('update_contract_work_price', { revision: item.contractWork!.revision, price }))} />}
          {item.lumpSum && <div className="gizmo-cost-toolbar"><div><h3>Intern kalkyl</h3><p>Exklusive moms</p></div><ActionCaseCostHelp /></div>}
          {item.lumpSumAvailable && (item.lumpSum || advanced === 'pricing') && <ActionCaseLumpSumEditor key={calculation ? item.id : JSON.stringify(item.lumpSum)} value={item.lumpSum ?? null} busy={mutationBlocked || (!calculation && dirty) || (!calculation && Boolean(editing)) || quoteEditing || bulkEditing || partEditing || !['scope_needed', 'pricing_needed', 'waiting_subcontractor', 'ready_for_quote'].includes(item.status)} onDirty={setLumpDirty}
            auto={calculation ? { entry: calculation.states[`lump:${item.id}`], onRetry: () => calculation.retry(`lump:${item.id}`), onChange: lumpSum => changeCalculation(`lump:${item.id}`, 'lump_sum', { lumpSum }), onModeChange: async lumpSum => {
              if (!await calculation.flushAll()) return false
              setEditing(null); setSelectedLineIds([])
              changeCalculation(`lump:${item.id}`, 'lump_sum', { lumpSum }, true)
              return await calculation.flushAll()
            } } : undefined}
            onSave={(lumpSum) => run(async () => { const saved = await onSave({ lumpSum }); if (saved) { setSelectedLineIds([]); setLumpDirty(false) } return saved })} />}
          {!item.lumpSum && (!choice || choice.available) && <>
          <div className="gizmo-cost-toolbar"><div><h3>Intern kalkyl</h3><p>Exklusive moms</p></div><div className="gizmo-cost-commands">
            <button type="button" className={primary} disabled={mutationBlocked || Boolean(choice && item.costLines.length >= 50) || (!calculation && dirty) || costDirty || Boolean(calculation?.states[`lump:${item.id}`] && calculation.states[`lump:${item.id}`].status !== 'saved')} onClick={addLine}><Plus size={17} />Lägg till rad</button>
            {!choice && <><ActionCaseCostHelp />
            <details ref={tools} className="gizmo-cost-tools"><summary className={`${secondary} h-11 w-11 px-0`} title="Fler verktyg" aria-label="Fler verktyg"><MoreHorizontal size={20} /></summary><div>
              <button type="button" disabled={working || dirty || costDirty} onClick={() => tool(() => { setSelectMode(!selectMode); setSelectedLineIds([]) })}><ListChecks size={17} />{selectMode ? 'Avsluta markering' : 'Markera rader'}</button>
              <button type="button" disabled={mutationBlocked || dirty || costDirty} onClick={() => tool(() => { setAdvanced(advanced === 'parts' ? null : 'parts'); setPartFilter('') })}><Settings2 size={17} />Arbetsdelar</button>
              <button type="button" disabled={mutationBlocked || dirty || costDirty} onClick={() => tool(() => { setAdvanced(advanced === 'categories' ? null : 'categories'); setPartFilter('') })}><Settings2 size={17} />Kostnadsslag</button>
              {item.lumpSumAvailable && <button type="button" disabled={mutationBlocked || dirty || costDirty} onClick={() => tool(() => { setAdvanced(advanced === 'pricing' ? null : 'pricing'); setPartFilter('') })}><Calculator size={17} />Prisunderlag</button>}
              <button type="button" disabled={mutationBlocked || dirty || !scope.trim() || costDirty} onClick={() => tool(generate)}><Sparkles size={17} />{item.costSuggestion ? 'Nytt AI-förslag' : 'Föreslå kalkyl med AI'}</button>
            </div></details></>}
          </div></div>
          {dirty ? <p className="mt-3 text-sm text-slate-600">{calculation ? 'Omfattningen sparas i bakgrunden.' : 'Kalkylen kan ändras när omfattningen har sparats.'}</p> : !scope.trim() ? <p className="mt-3 text-sm text-amber-800">Arbetets omfattning saknas.</p> : null}
          {generating ? <p role="status" aria-live="polite" className="mt-3 flex items-center gap-2 text-sm text-violet-800"><Loader2 size={16} className="shrink-0 animate-spin" />AI bearbetar omfattningen. Befintliga kalkylrader är oförändrade.</p> : null}
          {item.costSuggestion && !generating && !locked ? <Proposal key={item.costSuggestion.id} proposal={item.costSuggestion} stale={stale || dirty} busy={working || costDirty} onApply={(lineIds) => run(() => onCostAction('apply_cost_suggestions', { suggestionId: item.costSuggestion!.id, lineIds }))} /> : null}
          {advanced === 'parts' && <div className="gizmo-cost-advanced"><ActionCaseWorkParts parts={parts} expectedUpdatedAt={item.updatedAt} busy={mutationBlocked || (!calculation && (dirty || Boolean(editing))) || quoteEditing || bulkEditing} calculation={calculation} itemId={item.id} filter={activePartFilter} onFilter={filterParts} onEditing={setPartEditing} onAction={(payload) => run(() => onCostAction('work_part', payload))} /></div>}
          {advanced === 'categories' && <fieldset className="gizmo-cost-advanced gizmo-cost-readiness" disabled={mutationBlocked || dirty || costDirty}>
            <legend>Kostnadsslag</legend>
            <div className="gizmo-cost-readiness-options">{groups.map((group) => item.costLines.some(line => (group.categories as readonly string[]).includes(line.category)) ? <span key={group.key}>{group.title}: finns i kalkylen</span> : <label key={group.key}>
              <input type="checkbox" checked={readinessDraft[group.ready] ?? item[group.ready]} disabled={readinessDraft[group.ready] !== undefined} onChange={event => void changeReadiness(group.ready, event.target.checked)} />{group.title}: ej aktuellt
            </label>)}</div>
            {Object.keys(readinessDraft).length > 0 && <p role="status" className="gizmo-cost-readiness-status">Sparar kostnadsslag…</p>}
            {readinessErrors.length > 0 && <p role="alert" className="gizmo-cost-readiness-status text-rose-700">Kunde inte spara: {groups.filter(group => readinessErrors.includes(group.ready)).map(group => group.title).join(', ')}. Försök igen.</p>}
          </fieldset>}
          {selectMode && !locked && <ActionCaseWorkSelection lines={visibleLines.filter(line => ['own_labor', 'subcontractor'].includes(line.category))} selectedIds={selectedLineIds} parts={parts} expectedUpdatedAt={item.updatedAt} busy={working || dirty || Boolean(editing) || quoteEditing || partEditing} onSelect={(ids) => setSelectedLineIds(current => [...current.filter(id => !visibleLines.some(line => ['own_labor', 'subcontractor'].includes(line.category) && line.id === id)), ...ids])} onEditing={setBulkEditing} onAction={(payload) => run(() => onCostAction('work_part', payload))} />}
          <div className="gizmo-cost-table-wrap"><table className="gizmo-cost-table" aria-label="Kalkylrader" aria-describedby={incomplete ? `${tabId}-cost-warning` : undefined}><colgroup>{selectMode && <col data-column="select" />}<col data-column="done" /><col /><col data-column="quantity" /><col data-column="cost" /><col data-column="markup" /><col data-column="price" /></colgroup>
            <thead><tr>{selectMode && <th className="gizmo-cost-check"><label><input type="checkbox" aria-label="Markera alla synliga kalkylrader" disabled={working || dirty || costDirty || !visibleLines.length} checked={Boolean(visibleLines.length) && visibleLines.every(line => selectedLineIds.includes(line.id))} ref={node => { if (node) node.indeterminate = visibleLines.some(line => selectedLineIds.includes(line.id)) && !visibleLines.every(line => selectedLineIds.includes(line.id)) }} onChange={e => selectLines(visibleLines.map(line => line.id), e.target.checked)} /></label></th>}<th scope="col" className="gizmo-cost-check">Klar</th><th scope="col">Kalkylrad</th><th scope="col" data-number>Mängd / enhet</th><th scope="col" data-number>Kostnad exkl. moms</th><th scope="col" data-number>Entreprenörsarvode</th><th scope="col" data-number>{linePriceLabel}</th></tr></thead>
            <tbody>{!visibleLines.length && <tr><td colSpan={columns} className="gizmo-cost-empty">Inga kalkylrader.</td></tr>}{visibleLines.map((line) => {
                const groupQuote = groupPriceForLine(line, item)
                const coveringQuote = coveringQuoteForLine(line, item)
                const requestId = (groupQuote ?? coveringQuote)?.requestId
                const deleteLocked = Boolean(groupQuote || line.coveredByQuoteId || line.quotes?.some((quote) => quote.deliveryStatus !== 'draft'))
                const rowTotals = calculateActionCaseCostTotals([line])
                const open = editing?.line?.id === line.id || quoteLineId === line.id
                const quotePriced = Boolean(groupQuote || coveringQuote || line.pricingMethod === 'quotes' || line.selectedQuoteId || line.coveredByQuoteId)
                const toggleBlocked = working || !locked && (quoteEditing || partEditing || bulkEditing || lumpDirty || agreedPriceDirty || (!open && (costDirty || (!calculation && dirty))))
                const editorId = `${tabId}-line-${line.id}`
                const quotesId = `${editorId}-quotes`
                const rowEntries = ['line', 'markup', 'complete'].map(key => calculation?.states[`${key}:${line.id}`]).filter((entry): entry is CalculationEntry => Boolean(entry))
                const rowEntry = rowEntries.find(entry => entry.status === 'error' || entry.status === 'invalid') ?? rowEntries.find(entry => entry.status !== 'saved') ?? rowEntries[0]
                const description = line.description || 'Ny kalkylrad'
                const quoteNote = choice?.mixed ? line.chargeType === 'running' ? 'Löpande' : 'Fast pris' : line.coveredByQuoteId ? 'Ingår i vald offert' : groupQuote ? 'Grupppris' : null
                const quantity = line.quantity === null ? (quotePriced ? `— ${line.unit}` : 'Mängd saknas') : `${line.quantity.toLocaleString('sv-SE', { maximumFractionDigits: 10 })} ${line.unit}`
                const cost = line.coveredByQuoteId ? 'Ingår' : rowTotals.internalCost === null && line.unitCost === null ? 'Pris saknas' : amount(rowTotals.internalCost)
                const reserve = !line.coveredByQuoteId && line.reservePercent ? `${line.reservePercent.toLocaleString('sv-SE')} %` : null
                const fee = line.coveredByQuoteId ? 'Ingår' : `${line.markupPercent.toLocaleString('sv-SE')} %` + (line.fixedMarkupOre ? ` + ${amount(line.fixedMarkupOre / 100)}` : '')
                const customerPrice = line.coveredByQuoteId ? 'Ingår' : amount(rowTotals.customerPrice)
                const closeLine = () => { setEditing(null); setQuoteLineId(null); setLineDirty(false); setDeleting(null) }
                const completeLocked = mutationBlocked || dirty || costDirty || Boolean(choice && !line.description.trim()) || (!calculation && Boolean(editing)) || quotePriced || !['scope_needed', 'pricing_needed', 'waiting_subcontractor', 'ready_for_quote'].includes(item.status) || (!line.verified && (line.quantity === null || line.unitCost === null))
                return <Fragment key={line.id}><tr className="gizmo-cost-summary" data-select-mode={selectMode} data-open={open} data-selected={selectedLineIds.includes(line.id)} data-toggle-row={!toggleBlocked || undefined} onClick={event => {
                  if (!toggleBlocked && !(event.target as Element).closest('button,input,select,label,textarea,a')) toggleLine(line, quotePriced)
                }}>
                  {selectMode && <td className="gizmo-cost-check"><label><input type="checkbox" name="costLineSelection" aria-label={`Markera ${line.description}`} checked={selectedLineIds.includes(line.id)} disabled={working || dirty || costDirty} onChange={e => selectLines([line.id], e.target.checked)} /></label></td>}
                  <td className="gizmo-cost-check gizmo-cost-done"><label title={quotePriced ? 'Styrs av valt offertunderlag' : line.quantity === null || line.unitCost === null ? 'Ange mängd och pris' : 'Klar'}><input type="checkbox" aria-label={`Klar: ${line.description}`} checked={line.verified || Boolean(line.coveredByQuoteId)} disabled={completeLocked} onChange={e => {
                    if (choice) { choice.completeLine(line.id, e.target.checked); return }
                    const entry = calculation?.states[`line:${line.id}`]
                    if (calculation) changeCalculation(`line:${line.id}`, entry?.edit.operation === 'line' && entry.status !== 'saved' ? 'line' : 'complete', entry?.edit.operation === 'line' && entry.status !== 'saved' ? { ...entry.edit.data, verified: e.target.checked } : { id: line.id, complete: e.target.checked }, true)
                    else void run(() => onCostAction('set_cost_line_complete', { costLineId: line.id, complete: e.target.checked, expectedUpdatedAt: item.updatedAt }))
                  }} /></label></td>
                  <td className="gizmo-cost-name"><div className="gizmo-cost-name-content">
                    <button type="button" id={`${editorId}-toggle`} className="gizmo-cost-name-toggle" title={description} disabled={toggleBlocked} aria-label={`${locked ? 'Visa' : 'Redigera'} ${description}`} aria-expanded={open} aria-controls={open ? editorId : undefined} onClick={() => toggleLine(line, quotePriced)}>{description}</button>
                    {quoteNote && <small title={quoteNote}>{quoteNote}</small>}
                    {!open && rowEntry && rowEntry.status !== 'saved' && <CalculationSaveStatus compact entry={rowEntry} onRetry={() => calculation?.retry(rowEntry.edit.key)} />}
                  </div></td>
                  <td data-number data-label="Mängd / enhet"><span title={line.quantity === null && line.unit ? `${quantity} (${line.unit})` : quantity}>{quantity}</span></td>
                  <td data-number data-label="Kostnad exkl. moms"><span title={reserve ? `${cost} · Kalkylreserv ${reserve}` : cost}>{cost}{reserve && <small className="gizmo-cost-reserve"> · reserv {reserve}</small>}</span></td>
                  <td data-number data-label="Entreprenörsarvode"><span title={fee}>{fee}</span></td>
                  <td data-number data-label={linePriceLabel}><span title={customerPrice}>{customerPrice}</span></td>
                </tr>{open && <tr className="gizmo-cost-detail"><td colSpan={columns}>
                  <div id={editorId}>
                  <div className="gizmo-cost-row-header">
                    <div className="gizmo-cost-row-info">
                    <button type="button" className="gizmo-cost-row-toggle" disabled={toggleBlocked} aria-expanded={open} aria-controls={editorId} onClick={() => toggleLine(line, quotePriced)}><ChevronDown size={17} />{locked ? 'Visa kalkylrad · läsläge' : 'Redigera kalkylrad'}</button>
                    {choice ? null : quoteEditing ? <span role="status" className="text-xs text-[#596368]">Offert ej sparad</span> : calculation ? <CalculationSaveStatus entry={rowEntry} onRetry={() => calculation.retry(rowEntry?.edit.key ?? `line:${line.id}`)} /> : <span role="status" className="text-xs text-[#596368]">{lineDirty ? 'Inte sparat' : 'Sparat'}</span>}
                    </div>
                    {!deleteLocked && !locked && <div className="gizmo-cost-row-delete-controls" ref={deleting === line.id ? rowDelete : undefined}>
                      <button type="button" className="gizmo-cost-row-delete" title="Ta bort rad" aria-label={`Ta bort rad: ${line.description || 'Ny kalkylrad'}`} aria-expanded={deleting === line.id} disabled={mutationBlocked || dirty || quoteEditing} onClick={() => setDeleting(previous => previous === line.id ? null : line.id)}><Trash2 size={16} /></button>
                      {deleting === line.id && <button type="button" className="gizmo-cost-row-confirm" aria-label={`Radera kalkylrad: ${line.description || 'Ny kalkylrad'}`} disabled={mutationBlocked || dirty || quoteEditing} onClick={() => {
                        if (mutationBlocked || dirty || quoteEditing) return
                        if (choice) { choice.removeLine(line.id); closeLine(); return }
                        if (calculation) { calculation.removeLine(item.id, line.id, item.updatedAt); closeLine(); selectLines([line.id], false); return }
                        void run(() => onCostAction('delete_cost_line', { costLineId: line.id })).then(saved => { if (saved) { closeLine(); selectLines([line.id], false) } })
                      }}>Radera</button>}
                    </div>}
                  </div>
                  {(!quotePriced || locked) && <CostLineForm choice={choice} key={line.id} initial={line} category={line.category} embedded readOnly={locked} onDirty={locked ? undefined : setLineDirty} busy={mutationBlocked || quoteEditing || (!calculation && dirty)} auto={locked ? undefined : lineAuto(line)} onCancel={closeLine} onSave={payload => run(() => onCostAction('update_cost_line', payload))} />}
                  {quotePriced && <p className="py-2 text-sm text-[#596368]">{groupQuote ? 'Ingår i grupppris' : coveringQuote || line.coveredByQuoteId ? 'Ingår i vald offert' : line.selectedQuoteId ? 'Vald leverantörsoffert används i kalkylen' : 'Ingen leverantörsoffert vald'}</p>}
                  {!choice && (['own_labor', 'subcontractor'].includes(line.category) || quotePriced) && <section className="gizmo-cost-row-quotes">
                    <button type="button" className="gizmo-cost-row-toggle" aria-expanded={quoteLineId === line.id} aria-controls={quotesId} disabled={working || quoteEditing || (!calculation && lineDirty)} onClick={() => { setEditing({ category: line.category, line }); setQuoteLineId(quoteLineId === line.id ? null : line.id) }}><ChevronDown size={17} className={quoteLineId === line.id ? '' : '-rotate-90'} />Leverantörsofferter{line.quotes?.length ? ` (${line.quotes.length})` : ''}</button>
                    <div id={quotesId} hidden={quoteLineId !== line.id}>
                      {quoteLineId === line.id && (groupQuote || coveringQuote) ? <button type="button" className={secondary} disabled={working || costDirty || dirty || !requestId || !onOpenRequest} onClick={() => { if (requestId) onOpenRequest?.(requestId) }}><Mail size={16} />Öppna offertförfrågan</button> : quoteLineId === line.id ? <ActionCaseWorkQuotes key={line.id} offersOnly line={line} item={item} caseId={caseId} attachments={attachments} participants={participants} calculation={calculation} busy={mutationBlocked || (!calculation && (dirty || lineDirty)) || partEditing || bulkEditing} onEditing={setQuoteEditing} onRequest={locked ? undefined : onRequest} onOpenRequest={onOpenRequest} onAction={(name, payload) => run(() => onCostAction(name, payload))} /> : null}
                    </div>
                  </section>}
                  {line.sourceUrl && /^https?:\/\//i.test(line.sourceUrl) && <div className="gizmo-cost-detail-actions"><a className={secondary} href={line.sourceUrl} target="_blank" rel="noreferrer">Öppna priskälla</a></div>}
                  </div>
                </td></tr>}</Fragment>
              })}</tbody>
            <tfoot><tr><td colSpan={selectMode ? 4 : 3}>{incomplete ? activePartFilter ? 'Preliminär summa hela åtgärden' : 'Preliminär summa' : activePartFilter ? 'Summa hela åtgärden' : 'Summa'}</td><td data-number data-label="Kostnad exkl. moms"><span>{amount(displayedTotals.internalCost)}</span></td><td className="gizmo-cost-total-spacer" /><td data-number data-label={linePriceLabel}><span>{amount(displayedTotals.customerPrice)}</span></td></tr></tfoot>
          </table></div>
          {incomplete && <p className="gizmo-cost-warning" id={`${tabId}-cost-warning`} role="status"><strong>Ofullständig kalkyl.</strong> {[coverage.missingQuantity ? `${coverage.missingQuantity} ${coverage.missingQuantity === 1 ? 'rad saknar' : 'rader saknar'} mängd` : '', coverage.missingPrice ? `${coverage.missingPrice} ${coverage.missingPrice === 1 ? 'rad saknar' : 'rader saknar'} pris` : ''].filter(Boolean).join(' · ')}. Summan omfattar bara rader med både mängd och pris. {coverage.knownTotals.customerPrice === null ? 'Inga rader kan räknas ut ännu.' : 'Belopp på 0 kr räknas med.'}</p>}
          {editing && !editing.line && <div className="mt-4"><CostLineForm key={`new-${editing.category}`} category={editing.category} busy={mutationBlocked || dirty} onDirty={setLineDirty} onCancel={() => { setEditing(null); setLineDirty(false) }} onSave={payload => run(async () => { const saved = await onCostAction('create_cost_line', payload); if (saved && payload.pricingMethod === 'quotes') setQuoteLineId(String(payload.costLineId)); return saved })} /></div>}
          </>}
          {choice?.afterTable}
          {choice?.pricing}
          {onCustomerPricingChange && <ActionCaseCustomerPricing item={item} entry={customerPricingEntry}
            blocked={working || dirty || costSaves.length > 0 || Boolean(editing) || quoteEditing || Boolean(quoteLineId) || partEditing || bulkEditing || lumpDirty}
            onChange={onCustomerPricingChange} onRetry={() => onCustomerPricingRetry?.()} onReload={() => onCustomerPricingReload?.()} onDraftDirty={setAgreedPriceDirty} />}
        </>}
      </div>
      {tab !== 'order' && <footer className="shrink-0 border-t border-slate-200 bg-white px-4 py-3 pb-[max(12px,env(safe-area-inset-bottom))] sm:px-6">
        {choice ? choice.footer : <>
        {tab === 'scope' && scopeStatus}
        {tab === 'instructions' && <div className="flex justify-end"><button type="button" className={secondary} disabled={working} onClick={() => void close()}><Check size={16} />Stäng åtgärd</button></div>}
        {tab === 'cost' && <>
          {calculation && (costSaveErrors.length > 0 || costInvalid) && <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
            {costSaveErrors.map(entry => <span key={entry.edit.key} className="basis-full text-rose-700"><span role="alert">{entry.error}</span><button type="button" className="ml-2 min-h-8 underline" onClick={() => calculation.retry(entry.edit.key)}>Försök igen</button></span>)}
            {onReloadCalculation && <button type="button" className="min-h-8 underline" disabled={working || calculation.isSaving || dirty} onClick={() => void onReloadCalculation()}>Hämta sparad kalkyl</button>}
          </div>}
          {item.lumpSum && <div className="grid grid-cols-2 gap-3"><div><span className="text-xs text-slate-500">Intern kostnad, exkl. moms</span><strong className="block text-lg">{totals.internalCost === null ? 'Ej angiven' : amount(totals.internalCost)}</strong></div><div><span className="text-xs text-slate-500">Kundpris, exkl. moms</span><strong className="block text-lg">{amount(totals.customerPrice)}</strong></div></div>}
          {selectedLines.length > 30 && onRequest ? <p role="status" className="mt-2 text-xs text-amber-800">{selectedLines.length} valda. Välj högst 30 kalkylrader per offertförfrågan.</p> : null}
          <div className="gizmo-cost-footer-row">
            <div className="gizmo-cost-footer-status">
              {scopeStatus}
              {onCustomerPricingChange && <p role="status">{locked ? 'Kundprisvillkoren är låsta' : customerPricingEntry?.status === 'error' ? 'Kundprisvillkor inte sparade' : customerPricingEntry && customerPricingEntry.status !== 'saved' ? 'Sparar kundprisvillkor…' : customerPricingEntry || item.contractWork?.customerPricing?.terms ? 'Kundprisvillkor sparade' : 'Kundprisvillkor inte angivna'}</p>}
              {calculation && <p role="status" aria-label="Kalkylens sparstatus">{costSaveErrors.length ? 'Kunde inte spara kalkylen' : costInvalid ? 'Ofullständigt utkast · Inte sparat' : costSaves.length ? 'Sparar kalkylen…' : 'Kalkylen sparad'}</p>}
              <p role="status">{item.lumpSum ? item.lumpSum.verified ? 'Klar' : item.lumpSum.customerPrice === null ? 'Pris saknas' : 'Inte klar' : !item.costLines.length ? 'Kalkyl saknas' : [`${item.costLines.filter(line => line.verified || line.coveredByQuoteId).length} av ${item.costLines.length} rader klara`, coverage.missingQuantity ? `${coverage.missingQuantity} saknar mängd` : '', coverage.missingPrice ? `${coverage.missingPrice} saknar pris` : ''].filter(Boolean).join(' · ')}</p>
            </div>
            <div className="gizmo-cost-footer-actions">
            {selectMode && !item.lumpSum && <button type="button" className={secondary} disabled={working || dirty || costDirty || !selectedProducts.length} onClick={() => { if (!working && !dirty && !costDirty && selectedProducts.length) setPurchaseListOpen(true) }}><Printer size={17} />Beställningslista ({selectedProducts.length})</button>}
            {selectedLines.length > 0 && onRequest && !locked ? <>
              <button type="button" className={`${primary} min-w-0 flex-1 py-2`} disabled={working || dirty || costDirty || selectedLines.length > 30} onClick={() => { if (!working && !dirty && !costDirty && selectedLines.length <= 30) onRequest(selectedLines.map((line) => line.id)) }}><Mail size={17} className="shrink-0" /><span>Begär offert för valda ({selectedLines.length})</span></button>
              <button type="button" className={`${secondary} h-11 w-11 px-0`} title="Rensa val" aria-label="Rensa valda kalkylrader" disabled={working || dirty || costDirty} onClick={() => setSelectedLineIds([])}><X size={17} /></button>
            </> : null}
            <button type="button" className={secondary} disabled={working} onClick={close}><Check size={16} /> Stäng åtgärd</button>
            </div>
          </div>
        </>}
        </>}
      </footer>}
    </div>
    {purchaseListOpen && <ActionCasePurchaseList lines={selectedProducts} projectTitle={projectTitle} workTitle={item.title} deliveryAddress={deliveryAddress} onClose={() => setPurchaseListOpen(false)} />}
    </div>
  </div>, document.body)
}
