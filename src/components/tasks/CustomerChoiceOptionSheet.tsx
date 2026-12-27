'use client'
import { useProjectSaveProtection } from './ProjectSaveProtection'

import { useRef, useState } from 'react'
import { Download, ExternalLink, HelpCircle, Trash2, Undo2, Upload, Check } from 'lucide-react'
import { supabase } from '@/lib/supabaseClient'
import type { ActionCaseAttachmentView } from '@/lib/action-cases/contracts'
import type { ChoiceOrderState, CustomerChoiceCategory, CustomerChoiceFileRef, CustomerPlannedItem } from '@/lib/action-cases/customerPlanning'
import type { CustomerChoiceCalculation, CustomerChoiceCosting } from '@/lib/action-cases/customerChoiceCosting'
import { CustomerPriceInput as PriceInput } from './CustomerOfferPriceInput'
import ActionCaseItemSheet from './ActionCaseItemSheet'
import { choiceLineEdit, choiceWorksheet, editChoiceWorksheet } from '@/lib/action-cases/choiceWorksheet'
import { choiceRows, choiceCalculatedPrice, type CustomerChoiceCostRow } from '@/lib/action-cases/customerChoiceCosting'
import { money } from '@/lib/action-cases/customerOffers'
import './customer-choice-costs.css'
import CustomerPlanningSaveStatus from './CustomerPlanningSaveStatus'
import CustomerChoicePriceTime from './CustomerChoicePriceTime'
import { choiceOfferForEditing } from '@/lib/action-cases/choiceOffer'
import ChoiceOrderReview from './ChoiceOrderReview'
import { additionPrice } from '@/lib/action-cases/choiceOrder'

const field = 'mt-1 block w-full rounded-md border border-[#D5DCDD] bg-white px-3 py-2 text-base sm:text-sm'
const button = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-md border border-[#D5DCDD] px-3 py-2 text-sm font-semibold disabled:opacity-50'

export default function CustomerChoiceOptionSheet({ caseId, orders, onOrders, onOpenPlan, revision, offerAvailable = false, option, categories, files, references, filesAvailable, costing, costingAvailable, rowCostingAvailable, busy, saving, saveError, onRetry, flush, onChange, onMove, onReferences, onFiles, onCosting, onRemove, onClose }: {
  caseId: string; option: CustomerPlannedItem; categories: CustomerChoiceCategory[]; files: ActionCaseAttachmentView[]
  revision?: number; offerAvailable?: boolean
  onOpenPlan?: (orderId: string) => void
  orders?: ChoiceOrderState[]
  onOrders?: (orderId:string, rows:ChoiceOrderState[]) => void
  references: CustomerChoiceFileRef[]; filesAvailable: boolean; costing?: CustomerChoiceCosting[string]; costingAvailable: boolean
  rowCostingAvailable: boolean
  busy: boolean; saving: boolean; saveError: boolean; onRetry: () => void; flush: () => Promise<boolean>
  onChange: (patch: Partial<CustomerPlannedItem>) => void; onMove: (categoryId: string) => void
  onReferences: (refs: CustomerChoiceFileRef[]) => void; onFiles: (files: ActionCaseAttachmentView[]) => void
  onCosting: (value: CustomerChoiceCalculation) => void; onRemove: () => void; onClose: () => void
}) {
  const uploadInput = useRef<HTMLInputElement>(null), uploadingRef = useRef(false)
  const [uploading, setUploading] = useState(false), [error, setError] = useState('')
  const [exporting, setExporting] = useState(false)
  const [ordering,setOrdering] = useState(false)
  const working = busy || uploading || exporting
  const offer = choiceOfferForEditing(option, costing)
  const pdfs = files.filter((f) => f.contentType === 'application/pdf' && !f.isQuoteDocument)
  const selected = references.filter((r) => r.optionId === option.id)
  const category = categories.find((c) => c.optionIds.includes(option.id))
  const existingOrder = orders?.find(row=>row.optionId === option.id)
  const approved = orders?.find(row=>row.orderId === category?.id && row.status === 'approved')
  const orderLabel = existingOrder?.status === 'locked' ? 'Registrera underskrift'
    : existingOrder?.status === 'draft' ? 'Fortsätt beställning'
    : existingOrder ? 'Visa beställning' : approved ? 'Visa ändringsförslag' : 'Förbered beställning'
  const [removed, setRemoved] = useState<{ row: CustomerChoiceCostRow; index: number } | null>(null)
  useProjectSaveProtection({ label: `Val och tillval · ${option.title}`, pending: uploading, view: 'choices', detail: 'En bilaga laddas upp.' })
  const toggle = (id: string, checked: boolean) => onReferences(checked ? [...references, { optionId: option.id, fileId: id }] : references.filter((r) => r.optionId !== option.id || r.fileId !== id))
  async function downloadPdf() {
    if (working || saving || saveError || revision === undefined) return
    setExporting(true); setError('')
    try {
      const response = await fetch(`/api/action-cases/${caseId}/customer-planning/${option.id}/pdf?revision=${revision}`, { cache: 'no-store', signal: AbortSignal.timeout(120000) })
      if (!response.ok) { const result = await response.json(); throw new Error(result.error || 'PDF:en kunde inte skapas.') }
      if (!response.headers.get('content-type')?.includes('application/pdf')) throw new Error('PDF:en kunde inte skapas.')
      const url = URL.createObjectURL(await response.blob()), link = document.createElement('a')
      link.href = url; link.download = `Val-tillval-${option.id.slice(0, 8)}-v${revision}.pdf`; link.click()
      setTimeout(() => URL.revokeObjectURL(url), 60000)
    } catch (error) { setError(error instanceof Error ? error.message : 'PDF:en kunde inte skapas.') }
    finally { setExporting(false) }
  }
  async function upload(file?: File) {
    if (!file || working || uploadingRef.current) return
    if (file.type !== 'application/pdf' || !file.name.toLowerCase().endsWith('.pdf') || file.size < 100 || file.size > 20_000_000 || file.name.length > 250) { setError('Välj en PDF, högst 20 MB.'); return }
    uploadingRef.current = true; setUploading(true); setError('')
    try {
      const post = async (action: string, payload: Record<string, unknown>) => {
        const response = await fetch('/api/action-cases', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, payload: { ...payload, caseId }, workspaceCaseId: caseId }) })
        const result = await response.json(); if (!response.ok) throw new Error(result.error || 'PDF:en kunde inte laddas upp.'); return result
      }
      const signed = await post('create_signed_upload', { fileName: file.name, contentType: file.type, fileSize: file.size })
      const result = await supabase.storage.from(signed.upload.bucket).uploadToSignedUrl(signed.upload.filePath, signed.upload.token, file, { contentType: signed.upload.contentType })
      if (result.error) { await post('abort_upload', { filePath: signed.upload.filePath }).catch(() => undefined); throw new Error('PDF:en kunde inte laddas upp. Försök igen.') }
      // Do not delete an uploaded original on an uncertain completion response.
      const completed = await post('complete_upload', { filePath: signed.upload.filePath, fileName: file.name, contentType: file.type, fileSize: file.size, itemId: null, participantIds: [] })
      const next: ActionCaseAttachmentView[] = completed.workspace.cases.find((c: { id: string }) => c.id === caseId)?.attachments ?? []
      // complete_upload normalizes project filenames before returning the workspace.
      const storedName = file.name.replace(/[\u0000-\u001f\u007f/\\]+/g, '_').trim().slice(0, 180) || 'bilaga'
      const candidates = next.filter((f) => !files.some((existing) => existing.id === f.id) && f.fileName === storedName && f.fileSizeBytes === file.size && f.contentType === 'application/pdf' && !f.isQuoteDocument)
      const added = candidates.length === 1 ? candidates[0] : undefined
      onFiles(next)
      if (!added) throw new Error('PDF:en laddades upp men kunde inte kopplas automatiskt. Välj den från projektet.')
      toggle(added.id, true)
    } catch (error) { setError(error instanceof Error ? error.message : 'PDF:en kunde inte laddas upp.') }
    finally { uploadingRef.current = false; setUploading(false); if (uploadInput.current) uploadInput.current.value = '' }
  }
  const item = choiceWorksheet(option, costing)
  item.scopeConditionsAvailable = offerAvailable
  const rows = choiceRows(costing, option.id)
  const available = costingAvailable && rowCostingAvailable
  const change = (next: CustomerChoiceCostRow[], advice = item.scopeAdvice) => {
    const value = { ...editChoiceWorksheet(option, costing, next), scopeAdvice: advice }
    onCosting(value)
  }
  let totals: ReturnType<typeof choiceCalculatedPrice> = null, invalid = false
  try { totals = choiceCalculatedPrice(rows) } catch { invalid = true }
  const scopeFiles = <>
      <section className="border-y border-[#D5DCDD] py-4" aria-label="PDF-bilagor"><h3 className="font-semibold">PDF-bilagor</h3>
        {!filesAvailable ? <p role="status" className="mt-2 text-sm text-[#596368]">PDF-bilagor behöver aktiveras av administratören.</p> : <>
          <ul className="mt-2 divide-y divide-[#D5DCDD]">{selected.map((ref) => {
            const file = pdfs.find((f) => f.id === ref.fileId)
            return <li key={ref.fileId} className="flex min-w-0 items-center gap-2 py-2">{file ? <a className="flex min-h-11 min-w-0 flex-1 items-center gap-2 break-words text-sm text-[#206961] underline" target="_blank" rel="noreferrer" href={`/api/action-cases/${caseId}/attachments/${file.id}`}><ExternalLink size={16} className="shrink-0" />{file.fileName}</a> : <span className="min-w-0 flex-1 text-sm text-amber-800">Vald PDF är inte tillgänglig.</span>}<button type="button" className={`${button} h-11 w-11 shrink-0 px-0`} aria-label={`Ta bort PDF ${file?.fileName || 'som saknas'}`} title="Ta bort kopplingen" onClick={() => toggle(ref.fileId, false)}><Trash2 size={16} /></button></li>
          })}</ul>
          <div className="mt-3 flex flex-wrap gap-3"><label className="min-w-0 flex-1 text-sm">Från projektet<select className={field} value="" disabled={references.length >= 30} onChange={(e) => { if (e.target.value) toggle(e.target.value, true) }}><option value="">Välj PDF…</option>{pdfs.filter((f) => !selected.some((r) => r.fileId === f.id)).map((f) => <option value={f.id} key={f.id}>{f.fileName}</option>)}</select></label><button type="button" disabled={references.length >= 30} className={`${button} self-end`} onClick={() => uploadInput.current?.click()}><Upload size={16} /> Ladda upp PDF</button><input ref={uploadInput} className="hidden" type="file" accept="application/pdf,.pdf" aria-label="Ladda upp PDF till alternativet" onChange={(e) => void upload(e.target.files?.[0])} /></div>
        </>}
      </section>
      {categories.length > 1 && <label className="text-sm">Kategori<select disabled={!!existingOrder} className={field} value={category?.id || ''} onChange={(e) => onMove(e.target.value)}>{categories.map((c) => <option value={c.id} key={c.id}>{c.title || 'Ny kategori'}</option>)}</select></label>}
      <button type="button" className={`${button} justify-self-start text-rose-700`} disabled={!!existingOrder} onClick={onRemove}><Trash2 size={16} /> Ta bort alternativ</button>
  </>
  const pricing = <fieldset className="mt-5 grid min-w-0 gap-4 border-t border-slate-200 pt-4" disabled={working}>
    {!available && <p role="status">Kalkylrader behöver aktiveras av administratören.</p>}
    {offerAvailable ? <>
      <h3 className="font-semibold">Pris och tid</h3>
      <details className="mb-4 border-b border-[#D5DCDD] pb-3 text-sm"><summary className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-[#206961]" title="Hjälp om kalkylpris och kundpris"><HelpCircle size={18} />Kalkylpris och kundpris</summary><div className="max-w-3xl space-y-2 pb-2 leading-6 text-[#596368]"><p>Kalkylen är intern och visar kostnader och prispåslag exklusive moms. Kalkylpriset är en beräkning, inte i sig en överenskommelse med beställaren.</p><p>Under Pris och tid anger du kundens prisvillkor. Välj ett eget fast kundpris eller Beräkna från kalkylen. Bara det senare valet kopplar kundens fasta pris till kalkylraderna. Timpriser och ungefärliga priser på löpande räkning är inte fasta totalsummor.</p><p>PDF-underlaget innehåller omfattning, kundens prisvillkor, tidspåverkan och bilageförteckning. Inköpskostnader och interna kalkylpåslag visas inte. Befintliga leverantörsofferter kan innehålla priser; granska bilagorna innan du mejlar dem. Grundavtalet och betalningsplanen ändras inte.</p></div></details>
      <CustomerChoicePriceTime value={offer} onChange={value => onChange({ offer: value })} />
    </> : <>
      {available && <label>Prisgrund<select className={field} value={editChoiceWorksheet(option, costing, rows).priceMode}
        onChange={event => onCosting({ ...editChoiceWorksheet(option, costing, rows), priceMode: event.target.value as CustomerChoiceCalculation['priceMode'] })}>
        <option value="manual">Samlat kundpris</option><option value="calculated">Kalkylrader</option>
      </select></label>}
      {(!available || editChoiceWorksheet(option, costing, rows).priceMode === 'manual') &&
        <PriceInput label="Kundpris inkl. moms (kr)" value={option.budgetOre} onChange={budgetOre => onChange({ budgetOre })} />}
    </>}
  </fieldset>
  if (ordering && category && revision !== undefined) return <ChoiceOrderReview onOrders={onOrders} caseId={caseId} item={option}
    category={category} files={pdfs.filter(f => selected.some(ref => ref.fileId === f.id))}
    revision={revision} onClose={() => setOrdering(false)}
    onOpenPlan={onOpenPlan && (() => { onClose(); onOpenPlan(category.id) })} />
  return <ActionCaseItemSheet item={item} caseId={caseId} attachments={files} busy={working} scopeBlocked={false}
    onClose={onClose} onScopeRetry={onRetry} onScopeFlush={() => { if (saving && !saveError) void flush() }}
    onScopeChange={draft => {
      if (draft.scopeAdvice !== item.scopeAdvice) { change(rows, draft.scopeAdvice); return }
      const editedConditions = draft.scopeConditions !== offer.conditions || draft.scopeExclusions !== offer.exclusions
      onChange({ title: draft.title, scope: draft.scope,
        ...(offerAvailable && editedConditions ? { offer: { ...offer, conditions: draft.scopeConditions ?? '', exclusions: draft.scopeExclusions ?? '' } } : {}) })
    }}
    choice={{
      category: category?.title || 'Alternativ', available, mixed: offer.pricing.mode === 'mixed',
      flush, scopeFiles, pricing,
      notice: error ? <p role="alert" className="mb-4 border-l-4 border-amber-500 bg-amber-50 p-3 text-sm">{error}</p> : null,
      editLine(id, data) {
        const row = choiceLineEdit(data, id)
        change(rows.some(r => r.id === id) ? rows.map(r => r.id === id ? row : r) : [...rows, row])
      },
      completeLine(id, complete) { change(rows.map(row => row.id === id ? { ...row, complete } : row)) },
      removeLine(id) {
        const index = rows.findIndex(row => row.id === id)
        if (index < 0) return
        setRemoved({ row: rows[index], index })
        change(rows.filter(row => row.id !== id))
      },
      afterTable: <>
        {removed && <button type="button" className={`${button} mt-2`} disabled={working || rows.length >= 50} onClick={() => {
          const next = [...rows]; next.splice(removed.index, 0, removed.row); change(next); setRemoved(null)
        }}><Undo2 size={16} />Ångra borttagning</button>}
        {invalid && <p role="alert">Kontrollera kalkylens belopp och mängder.</p>}
        {totals && <dl className="gizmo-choice-price-total" aria-live="polite">
          <div><dt>Moms 25 %</dt><dd>{money(totals.vatOre)}</dd></div>
          <div><dt>Kalkylpris inkl. moms</dt><dd>{money(totals.grossOre)}</dd></div>
        </dl>}
      </>,
      footer: (close, disabled) => <div className="flex flex-wrap items-center justify-between gap-2">
        {uploading ? <p role="status">Laddar upp PDF…</p> : <CustomerPlanningSaveStatus pending={saving || busy} error={saveError} onRetry={onRetry} />}
        <div className="flex flex-wrap gap-2">
          {offerAvailable && category && (existingOrder || !!additionPrice(option)) && <button type="button" className="gizmo-button gizmo-primary"
            disabled={disabled || saving || saveError || revision === undefined} onClick={() => setOrdering(true)}>{orderLabel}</button>}
          <button type="button" className={button} disabled={disabled || saving || saveError || revision === undefined} onClick={() => void downloadPdf()}><Download size={16} />{exporting ? 'Skapar PDF…' : 'PDF-underlag'}</button>
          <button type="button" className={button} disabled={disabled} onClick={close}><Check size={16} />Stäng</button>
        </div>
      </div>,
    }} />
}
