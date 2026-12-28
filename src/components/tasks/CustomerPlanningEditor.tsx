'use client'
import { useCustomerPriceDisplay } from './CustomerPriceDisplay'

import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Check, Eye, EyeOff, Loader2, Paperclip, Plus, RefreshCw, Tags, Trash2, Undo2 } from 'lucide-react'
import { useToast } from '@/components/ui/AppToastProvider'
import { categoryOptions, currentCategoryChoice, customerOptionDecision, legacyChoiceCategories, type CustomerChoiceCategory, type CustomerChoiceFileRef, type CustomerPlannedItem, type CustomerPlanning } from '@/lib/action-cases/customerPlanning'
import type { ActionCaseAttachmentView } from '@/lib/action-cases/contracts'

import { choiceCalculatedPrice, choiceRows, type CustomerChoiceCosting } from '@/lib/action-cases/customerChoiceCosting'
import { choiceOfferBudget, choiceOfferForEditing, choicePriceLabel, synchronizeChoiceOffers } from '@/lib/action-cases/choiceOffer'
import { retainNewerDraft } from '@/lib/action-cases/draftSave'
import CustomerChoiceOptionSheet from './CustomerChoiceOptionSheet'
import ProjectEditorRow from './ProjectEditorRow'
import { WorkMargin } from './CalculationList'
import { choiceListAmounts } from '@/lib/action-cases/choiceWorksheet'
import { useCustomerPlanningAutosave, type CustomerPlanningSnapshot } from './useCustomerPlanningAutosave'
import CustomerPlanningSaveStatus from './CustomerPlanningSaveStatus'
import { useProjectSaveProtection } from './ProjectSaveProtection'

const stages = { review:'Kalkyl ej klar', ready:'För godkännande', done:'Klar', declined:'Bortvald' }
type Stage = keyof typeof stages
type SortKey = 'title' | 'category' | 'status' | 'calculation' | 'price' | 'margin'
const field = 'mt-1 block w-full rounded-md border border-[#D5DCDD] bg-white px-3 py-2 text-sm'
const button = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-md border border-[#D5DCDD] px-3 py-2 text-sm font-semibold disabled:opacity-50'
const iconButton = 'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md border border-[#D5DCDD] disabled:opacity-50'

export default function CustomerPlanningEditor({ caseId, initial, files = [], onOpenPlan, onDirty, onSaved }: {
  caseId: string
  onOpenPlan?: (orderId: string) => void
  initial: CustomerPlanning
  files?: ActionCaseAttachmentView[]
  onDirty: (dirty: boolean) => void
  onSaved: (value: CustomerPlanning) => void
}) {
  const { text: vatText, money } = useCustomerPriceDisplay()
  const [saved, setSaved] = useState(initial), [items, setItems] = useState(initial.items)
  const [categories, setCategories] = useState(initial.categories ?? legacyChoiceCategories(initial.items))
  const [costing, setCosting] = useState<CustomerChoiceCosting>(initial.costing ?? {})
  const [optionFiles, setOptionFiles] = useState(initial.optionFiles ?? []), [projectFiles, setProjectFiles] = useState(files)
  const [busy, setBusy] = useState(''), [confirmed, setConfirmed] = useState(false)
  const [managing, setManaging] = useState(false)
  const [optionTitle, setOptionTitle] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [categoryTitle, setCategoryTitle] = useState('')
  const [filter,setFilter] = useState<Stage | 'all'>('all')
  const [sort,setSort] = useState<{key:SortKey; desc:boolean}>()
  const [expanded, setExpanded] = useState<string | null>(null), [expandedOption, setExpandedOption] = useState<string | null>(null)
  const [removed, setRemoved] = useState<{ categories: CustomerChoiceCategory[]; items: CustomerPlannedItem[]; costing: CustomerChoiceCosting; files: CustomerChoiceFileRef[]; index: number } | null>(null)
  const [pendingDelete, setPendingDelete] = useState<string | null>(null)
  const running = useRef(false), immediateSave = useRef(false), toast = useToast()
  const ready = saved.available && saved.categoriesAvailable === true
  const structured = saved.categoriesStored === true
  const fileKey = (refs: CustomerChoiceFileRef[]) => JSON.stringify([...refs].sort((a, b) => `${a.optionId}/${a.fileId}`.localeCompare(`${b.optionId}/${b.fileId}`)))
  const dirty = JSON.stringify(items) !== JSON.stringify(saved.items) || JSON.stringify(categories) !== JSON.stringify(saved.categories ?? legacyChoiceCategories(saved.items)) || JSON.stringify(costing) !== JSON.stringify(saved.costing ?? {}) || fileKey(optionFiles) !== fileKey(saved.optionFiles ?? [])
  const shared = Boolean(saved.sharedChoices) && JSON.stringify(saved.items) === JSON.stringify(saved.sharedChoices?.items) && JSON.stringify(saved.categories) === JSON.stringify(saved.sharedChoices?.categories) && fileKey(saved.optionFiles ?? []) === fileKey(saved.sharedFileRefs ?? [])
  const snapshot = useMemo(() => ({ items, categories, costing, optionFiles }), [items, categories, costing, optionFiles])
  const currentDraft = useRef(snapshot); currentDraft.current = snapshot
  function acknowledge(result: CustomerPlanning, submitted: CustomerPlanningSnapshot) {
    const next = retainNewerDraft(currentDraft.current, submitted, { items: result.items, categories: result.categories ?? legacyChoiceCategories(result.items), costing: result.costing ?? {}, optionFiles: result.optionFiles ?? [] })
    currentDraft.current = next
    setSaved(result); setItems(next.items); setCategories(next.categories); setCosting(next.costing); setOptionFiles(next.optionFiles)
    setConfirmed(false); onSaved(result)
  }
  const autosave = useCustomerPlanningAutosave({ initialRevision: initial.revision,
    save: async (submitted, revision) => {
      const response = await fetch(`/api/action-cases/${caseId}/customer-planning`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(45000),
        body: JSON.stringify({ operation: 'save', revision, items: submitted.items, categories: submitted.categories,
          ...(saved.costingAvailable ? { costing: submitted.costing } : {}), ...(saved.filesAvailable ? { optionFiles: submitted.optionFiles } : {}) })
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Val och tillval kunde inte sparas. Dina ändringar är kvar.')
      return result as CustomerPlanning
    }, onSaved: acknowledge, onError: error => toast.error(error, 'Val och tillval kunde inte sparas. Dina ändringar är kvar.')
  })
  const autosaveRef = useRef(autosave); autosaveRef.current = autosave
  useEffect(() => {
    if (!ready || (!dirty && !autosaveRef.current.isPending() && autosaveRef.current.state?.status !== 'error')) return
    autosaveRef.current.change(snapshot)
    if (immediateSave.current) { immediateSave.current = false; void autosaveRef.current.flush() }
  }, [ready, dirty, snapshot])
  const saving = dirty || autosave.isPending(), saveError = autosave.state?.status === 'error'
  useProjectSaveProtection({ label: 'Val och tillval', pending: saving || saveError, view: 'choices', detail: saveError ? 'Sparningen misslyckades. Återförsök i Val och tillval.' : 'Ändrade alternativ, priser eller bilagor väntar på sparning.', flush: autosave.flush })
  useEffect(() => { onDirty(dirty || autosaveRef.current.isPending() || Boolean(busy)) }, [dirty, autosave.state, busy, onDirty])
  function changeItems(next: CustomerPlannedItem[]) { setItems(next); setConfirmed(false) }
  function changeCategories(next: CustomerChoiceCategory[]) { setCategories(next); setConfirmed(false) }
  function patchCategory(id: string, patch: Partial<CustomerChoiceCategory>) { changeCategories(categories.map((c) => c.id === id ? { ...c, ...patch } : c)) }
  function patchOption(id: string, patch: Partial<CustomerPlannedItem>) {
    const next = items.map((i) => i.id === id ? { ...i, ...patch } : i)
    try { changeItems(synchronizeChoiceOffers(next, costing)) } catch { changeItems(next) }
  }
  const destination = categories.find(c => c.id === categoryId) ?? (categories.length === 1 && categoryId !== 'new' ? categories[0] : undefined)
  const creatingCategory = !categories.length || categoryId === 'new'
  const canAdd = items.length < 200 && Boolean(optionTitle.trim()) && (creatingCategory
    ? categories.length < 200 && Boolean(categoryTitle.trim()) : Boolean(destination))
  function addOption() {
    if (!canAdd || busy || !ready) return
    const id = crypto.randomUUID()
    if (creatingCategory) {
      const newId = crypto.randomUUID()
      changeCategories([...categories, { id: newId, title: categoryTitle.trim(), specification: '', decisionBy: '', optionIds: [id] }])
      setCategoryId(newId)
    } else if (destination) {
      patchCategory(destination.id, { optionIds: [...destination.optionIds, id] })
    } else return
    changeItems([...items, { id, title: optionTitle.trim(), scope: '', status: 'planned', budgetOre: null, decisionBy: '' }])
    setOptionTitle(''); setCategoryTitle(''); setExpandedOption(id)
  }
  function removeOption(id: string) {
    const category = categories.find((c) => c.optionIds.includes(id))
    if (!category) return
    immediateSave.current = true
    setRemoved({ categories: [category], items: items.filter((i) => i.id === id), costing: costing[id] ? { [id]: costing[id] } : {}, files: optionFiles.filter((r) => r.optionId === id), index: categories.indexOf(category) })
    setOptionFiles(optionFiles.filter((r) => r.optionId !== id)); setExpandedOption(null)
    changeItems(items.filter((item) => item.id !== id))
    setCosting(current => Object.fromEntries(Object.entries(current).filter(([key]) => key !== id)))
    changeCategories(categories.map((c) => ({ ...c, optionIds: c.optionIds.filter((optionId) => optionId !== id) })))
  }
  function removeCategory(id: string) {
    const category = categories.find((c) => c.id === id)
    if (!category) return
    immediateSave.current = true
    setRemoved({ categories: [category], items: categoryOptions(category, items), costing: Object.fromEntries(Object.entries(costing).filter(([key]) => category.optionIds.includes(key))), files: optionFiles.filter((r) => category.optionIds.includes(r.optionId)), index: categories.indexOf(category) })
    setOptionFiles(optionFiles.filter((r) => !category.optionIds.includes(r.optionId)))
    changeCategories(categories.filter((c) => c.id !== id))
    changeItems(items.filter((i) => !category.optionIds.includes(i.id)))
    setCosting(current => Object.fromEntries(Object.entries(current).filter(([key]) => !category.optionIds.includes(key))))
    setPendingDelete(null); setExpanded(null)
    if (categoryId === id) setCategoryId('')
    if (categories.length === 1) setManaging(false)
  }
  function moveOption(optionId: string, destination: string) {
    changeCategories(categories.map((category) => ({ ...category, optionIds: category.id === destination ? [...category.optionIds, optionId] : category.optionIds.filter((id) => id !== optionId) })))
  }
  function restoreRemoved() {
    if (!removed) return
    const next = [...categories]
    for (const restored of removed.categories) {
      const existing = next.findIndex((c) => c.id === restored.id)
      if (existing < 0) next.splice(Math.min(removed.index, next.length), 0, restored)
      else {
        const optionIds = [...next[existing].optionIds]
        for (const restoredItem of removed.items.filter((item) => restored.optionIds.includes(item.id))) {
          if (optionIds.includes(restoredItem.id)) continue
          const following = restored.optionIds.slice(restored.optionIds.indexOf(restoredItem.id) + 1).find((id) => optionIds.includes(id))
          optionIds.splice(following ? optionIds.indexOf(following) : optionIds.length, 0, restoredItem.id)
        }
        next[existing] = { ...next[existing], optionIds }
      }
    }
    changeCategories(next)
    changeItems([...items, ...removed.items.filter((restored) => !items.some((i) => i.id === restored.id))])
    setOptionFiles([...optionFiles, ...removed.files.filter((r) => !optionFiles.some((f) => f.optionId === r.optionId && f.fileId === r.fileId))])
    setCosting((current) => ({ ...removed.costing, ...current })); setRemoved(null)
  }
  async function action(operation: 'share' | 'unshare') {
    if (!ready || running.current || saving || saveError) return false
    running.current = true; setBusy(operation)
    try {
      // Explicit sharing also accepts reviewed legacy category proposals, without a hidden write on opening.
      if (operation === 'share' && !structured) {
        autosave.change(currentDraft.current)
        if (!await autosave.flush()) return false
      }
      const submitted = currentDraft.current
      const response = await fetch(`/api/action-cases/${caseId}/customer-planning`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ operation, revision: autosave.getRevision(), items: submitted.items, categories: submitted.categories,
          ...(saved.filesAvailable ? { optionFiles: submitted.optionFiles } : {}), confirmed })
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Kategorierna kunde inte sparas.')
      acknowledge(result, submitted); autosave.reset(result.revision)
      toast.success(operation === 'share' ? 'Kategorierna visas nu för beställaren. Avtalet är oförändrat.' : 'Val och tillval är nu interna.')
      return true
    } catch (error) { toast.error(error, 'Val och tillval kunde inte hanteras.'); return false }
    finally { running.current = false; setBusy('') }
  }
  async function refreshChoices() {
    if (saving || saveError || running.current) return
    running.current = true; setBusy('refresh')
    try {
      const response = await fetch(`/api/action-cases/${caseId}/customer-planning`, { cache: 'no-store' })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Kundvalen kunde inte hämtas.')
      acknowledge(result, currentDraft.current); autosave.reset(result.revision)
    } catch (error) { toast.error(error, 'Kundvalen kunde inte hämtas.') }
    finally { running.current = false; setBusy('') }
  }
  if (!ready) return <section className="mx-auto max-w-5xl"><p role="status" className="border-l-4 border-amber-400 bg-amber-50 p-3 text-sm">Kategorier och kundval behöver aktiveras av administratören.</p><CustomerPlannedItems items={items} /></section>
  const needsCategory = categories.some(c => !c.title.trim() || !c.optionIds.length)
  const incomplete = !categories.length || needsCategory || items.some(i => !i.title.trim() || !i.scope.trim())
  const calculationLabel = vatText('Kalkyl inkl. moms'), priceLabel = vatText('Kundpris inkl. moms')
  const groups = categories.map(category => {
    const choice = currentCategoryChoice(saved.sharedChoices, category.id)
    const chosen = saved.sharedChoices?.items.find(i => i.id === choice?.optionId)
    const previous = saved.sharedChoices?.choices.find(c => c.categoryId === category.id)
    return { category, options: categoryOptions(category, items), chosen, needsChoice: Boolean(previous?.optionId && !chosen) }
  })
  const columns: [SortKey,string][] = [['category','Val'],['title','Alternativ'],['status','Status'],
    ['calculation',calculationLabel],['price',priceLabel],['margin','Marginal exkl. moms']]
  const entries = groups.flatMap(({category,options,chosen})=>options.map(option=>{
    const rows = choiceRows(costing[option.id],option.id)
    let amounts = null
    try { amounts = choiceListAmounts(option,rows) } catch { /* Invalid drafts remain editable. */ }
    const price = option.offer ? choiceOfferBudget(option.offer) : option.budgetOre
    const orders = saved.orders?.filter(r=>r.orderId === category.id && r.optionId === option.id) ?? []
    const approved = orders.some(r=>r.status === 'approved') && !orders.some(r=>r.status !== 'approved')
    const confirmedFree = price === 0 && chosen?.id === option.id && JSON.stringify(chosen) === JSON.stringify(option)
    const decision = customerOptionDecision(saved.sharedChoices, category, option.id)
    const status: Stage = approved || confirmedFree ? 'done'
      : decision === 'declined' && !orders.some(r=>r.status === 'approved') ? 'declined'
      : amounts?.sum && rows.length && rows.every(r=>r.complete) ? 'ready' : 'review'
    return {option,title:option.title || 'Nytt alternativ',category:category.title || 'Namnlös kategori',
      status, decision, price, calculation:amounts?.sum?.grossOre ?? null, margin:amounts?.margin.resultOre ?? null,
      result:amounts?.margin, count:optionFiles.filter(r=>r.optionId === option.id).length}
  }))
  const visible = entries.filter(row=>filter === 'all' || row.status === filter)
  if (sort) visible.sort((a,b)=>{
    const x = a[sort.key], y = b[sort.key]
    if (x == null || y == null) return Number(x == null)-Number(y == null)
    const diff = typeof x === 'number' && typeof y === 'number' ? x-y
      : sort.key === 'status' ? Object.keys(stages).indexOf(a.status)-Object.keys(stages).indexOf(b.status)
      : String(x).localeCompare(String(y),'sv',{numeric:true})
    return sort.desc ? -diff : diff
  })
  return <section className="gizmo-project-work gizmo-choice-categories" aria-label="Val och tillval">
    <div className="gizmo-section-heading">
      <h2>Val och tillval</h2>
      <div className="gizmo-choice-actions flex max-w-full flex-wrap items-center justify-end gap-2">
        <CustomerPlanningSaveStatus pending={saving || Boolean(busy)} error={saveError} refreshing={busy === 'refresh'} onRetry={() => void autosave.retry()} />
        {categories.length > 0 && <button type="button" className={needsCategory ? button : iconButton}
          title="Hantera kategorier" aria-label="Hantera kategorier" aria-expanded={managing} disabled={Boolean(busy)}
          onClick={() => { setManaging(!managing); setPendingDelete(null) }}>
          <Tags size={17} />{needsCategory && 'Ofullständig kategori'}
        </button>}
        <button type="button" className={iconButton} title="Uppdatera kundval" aria-label="Uppdatera kundval"
          disabled={Boolean(busy) || saving || saveError} onClick={() => void refreshChoices()}><RefreshCw size={17} /></button>
      </div>
    </div>
    <fieldset disabled={Boolean(busy)} className="min-w-0">
      {managing && categories.length > 0 && <section aria-label="Kategorier" className="mb-4 divide-y divide-[#D5DCDD] border-y border-[#D5DCDD]">
        {groups.map(({ category, options, chosen, needsChoice }) => {
          const summary = [`${options.length} alternativ`, chosen ? `Kundens val: ${chosen.title}` : needsChoice ? 'Nytt kundval behövs' : 'Inget alternativ valt', category.decisionBy && `Beslut ${category.decisionBy}`].filter(Boolean).join(' · ')
          return <ProjectEditorRow key={category.id} title={category.title || 'Ny kategori'} summary={summary} open={expanded === category.id} onToggle={() => { setExpanded(expanded === category.id ? null : category.id); setPendingDelete(null) }}>
            <div className="mb-5 grid gap-3 sm:grid-cols-[minmax(0,1fr)_220px_auto]">
              <label className="text-sm">Kategori<input aria-label={`Kategori: ${category.title || 'Ny kategori'}`} className={field} value={category.title} maxLength={250} onChange={(e) => patchCategory(category.id, { title: e.target.value })} /></label>
              <label className="text-sm">Önskat beslutsdatum<input aria-label={`Beslutsdatum för ${category.title}`} className={field} type="date" max="9999-12-31" value={category.decisionBy} onChange={(e) => patchCategory(category.id, { decisionBy: e.target.value })} /></label>
              <button type="button" disabled={saved.orders?.some(row => row.orderId === category.id)} className={`${iconButton} sm:mt-6`} aria-label={`Ta bort kategori ${category.title}`} title="Ta bort kategori" onClick={() => setPendingDelete(category.id)}><Trash2 size={17} /></button>
              <label className="text-sm sm:col-span-3">Gemensam specifikation<textarea aria-label={`Specifikation för ${category.title}`} className={field} rows={3} maxLength={12000} value={category.specification} onChange={(e) => patchCategory(category.id, { specification: e.target.value })} /></label>
            </div>
            {pendingDelete === category.id && <div role="alert" className="mb-4 border-l-4 border-amber-500 bg-amber-50 p-3 text-sm"><p>Ta bort kategorin {category.title} och dess {options.length} alternativ ur den interna planeringen?</p><div className="mt-3 flex flex-wrap gap-2"><button type="button" className={button} onClick={() => setPendingDelete(null)}>Avbryt</button><button type="button" className={`${button} bg-white text-rose-700`} onClick={() => removeCategory(category.id)}><Trash2 size={16} /> Ta bort kategori</button></div></div>}
          </ProjectEditorRow>
        })}
      </section>}
      <div className="psi sir gizmo-choice-register">
        <div className="sir-tools"><div role="group" aria-label="Filtrera alternativ">
          {(['all','review','ready','done'] as const).map(key=><button type="button" key={key}
            data-status={key} aria-pressed={filter === key} onClick={()=>setFilter(key)}>
            {key === 'all' ? 'Alla' : stages[key]} ({key === 'all' ? entries.length : entries.filter(e=>e.status === key).length})
          </button>)}
        </div></div>
        <div className="sir-scroll" role="region" aria-label="Projektets tillval" tabIndex={0}>
          <table className="sir-table" aria-label="Alternativ">
            <thead><tr>{columns.map(([key,label])=><th key={key} scope="col" data-choice={key}
              aria-sort={sort?.key !== key ? 'none' : sort.desc ? 'descending' : 'ascending'}>
              <button type="button" onClick={()=>setSort({key,desc:sort?.key === key && !sort.desc})}>{label}
                {sort?.key === key && (sort.desc ? <ArrowDown size={14}/> : <ArrowUp size={14}/>)}</button>
            </th>)}</tr></thead>
            <tbody>{visible.map(row=><tr key={row.option.id} data-status={row.status} onClick={()=>setExpandedOption(row.option.id)}>
              <td title={row.category}>{row.category}</td>
              <td><button type="button" aria-label={'Redigera '+row.title} aria-haspopup="dialog" title={row.title}>
                {row.decision === 'selected' && <Check size={15} className="shrink-0" aria-label="Kundens val" />}
                <span className="truncate">{row.title}</span>
                {row.count > 0 && <small className="ml-2 inline-flex shrink-0 items-center gap-1"><Paperclip size={14}/>{row.count} PDF</small>}
              </button></td>
              <td>{stages[row.status]}</td>
              <td>{row.calculation == null ? '–' : money(row.calculation)}</td>
              <td>{choicePriceLabel(row.option,money)}</td>
              <td><WorkMargin value={row.result ?? { resultOre:null,margin:null,partial:true }}/></td>
            </tr>)}</tbody>
          </table>
        </div>
        {!!items.length && !visible.length && <p className="gizmo-empty">Inga alternativ i urvalet.</p>}
      </div>
      {!items.length && <p className="gizmo-empty">Inga alternativ ännu.</p>}
      {removed && <button type="button" className={`${button} mt-3`} onClick={restoreRemoved}><Undo2 size={17} /> Ångra borttagning</button>}
      <form className="gizmo-add-work gizmo-add-choice" onSubmit={event => { event.preventDefault(); addOption() }}>
        <label>Nytt alternativ<input required name="optionTitle" maxLength={250} placeholder="Beskriv alternativet kort"
          value={optionTitle} onChange={event => setOptionTitle(event.target.value)} /></label>
        {categories.length > 0 && <label>Kategori<select name="categoryId" required value={creatingCategory ? 'new' : destination?.id ?? ''}
          onChange={event => setCategoryId(event.target.value)}>
          {categories.length > 1 && <option value="" disabled>Välj kategori</option>}
          {categories.map(c => <option key={c.id} value={c.id}>{c.title || 'Namnlös kategori'}</option>)}
          {categories.length < 200 && <option value="new">Ny kategori…</option>}
        </select></label>}
        {creatingCategory && <label>Ny kategori<input required name="categoryTitle" maxLength={250} placeholder="Kategorinamn"
          value={categoryTitle} onChange={event => setCategoryTitle(event.target.value)} /></label>}
        <button type="submit" className="gizmo-button" disabled={!canAdd}><Plus size={17} /> Lägg till alternativ</button>
      </form>
    </fieldset>
    <section className="py-4"><h3 className="font-semibold">Kundens vy</h3>
      <p className="mt-2 text-sm text-[#596368]">{saved.sharedItems.length ? `${saved.sharedChoices?.categories.length ?? legacyChoiceCategories(saved.sharedItems).length} kategorier visas för beställaren.` : 'Planeringen är intern.'}{saved.sharedItems.length && !shared ? ' Det finns ändringar som inte visas för beställaren.' : ''}</p>
      {!shared && categories.length > 0 && <label className="mt-4 flex items-start gap-3 text-sm"><input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-[#206961]" checked={confirmed} disabled={!ready || Boolean(busy) || saving || saveError} onChange={(e) => setConfirmed(e.target.checked)} />Jag har granskat kategorier, alternativ, kundpriser och PDF-bilagor för beställaren. Valen är inte beställningar och påverkar inte avtalet.</label>}
      <div className="mt-3 flex flex-wrap gap-3">
        {!shared && categories.length > 0 && <button type="button" className={button} disabled={!ready || Boolean(busy) || saving || saveError || !confirmed || incomplete} onClick={() => void action('share')}>{busy === 'share' ? <Loader2 size={17} className="animate-spin" /> : <Eye size={17} />} Visa för beställaren</button>}
        {saved.sharedItems.length > 0 && <button type="button" className={button} disabled={!ready || Boolean(busy) || saving || saveError} onClick={() => void action('unshare')}>{busy === 'unshare' ? <Loader2 size={17} className="animate-spin" /> : <EyeOff size={17} />} Dölj val och tillval</button>}
      </div>
    </section>
    {items.filter((i) => i.id === expandedOption).map((option) => <CustomerChoiceOptionSheet
      declined={entries.some(row => row.option.id === option.id && row.status === 'declined')}
      orders={saved.orders} onOrders={(orderId, updated) => {
        const orders = [...(saved.orders ?? []).filter(row => row.orderId !== orderId), ...updated]
        setSaved(previous=>({...previous, orders}))
      }} onOpenPlan={onOpenPlan} key={option.id} caseId={caseId} flush={autosave.flush} revision={saved.revision} offerAvailable={saved.offerAvailable === true} option={option} categories={categories} files={projectFiles} references={optionFiles} filesAvailable={saved.filesAvailable === true} costing={costing[option.id]} costingAvailable={saved.costingAvailable === true} rowCostingAvailable={saved.rowCostingAvailable === true} busy={Boolean(busy)} saving={saving} saveError={saveError} onRetry={() => void autosave.retry()}
      onChange={(patch) => patchOption(option.id, patch)} onMove={(id) => moveOption(option.id, id)} onFiles={setProjectFiles}
      onReferences={(refs) => { setOptionFiles(refs); setConfirmed(false) }} onCosting={(value) => {
        setCosting({ ...costing, [option.id]: value }); setConfirmed(false)
        if (option.offer || saved.offerAvailable) {
          const offer = option.offer ?? { ...choiceOfferForEditing(option), priceSource: value.priceMode === 'calculated' ? 'calculation' as const : 'manual' as const }
          let next = { ...option, offer }
          try { next = synchronizeChoiceOffers([next], { ...costing, [option.id]: value })[0] } catch { next = { ...next, budgetOre: offer.priceNeutral ? 0 : null } }
          // Manual customer prices stay independent from internal calculation edits.
          if (offer.priceSource === 'manual') next.budgetOre = choiceOfferBudget(offer)
          changeItems(items.map(item => item.id === option.id ? next : item))
        } else if (value.priceMode === 'calculated') {
          let budgetOre: number | null = null
          try { budgetOre = choiceCalculatedPrice(value.rows)?.grossOre ?? null } catch { /* Keep invalid draft editable; saving validates it. */ }
          patchOption(option.id, { budgetOre })
        }
      }} onRemove={() => removeOption(option.id)} onClose={() => setExpandedOption(null)} />)}
  </section>
}

// Previously shared, flat plans remain read-only until explicitly shared as categories.
export function CustomerPlannedItems({ items }: { items: CustomerPlannedItem[] }) {
  const { text: vatText, money } = useCustomerPriceDisplay()
  const [expanded, setExpanded] = useState<string | null>(null)
  return <section aria-label="Val och tillval" className="gizmo-choice-categories py-6"><h2 className="text-xl">Val och tillval</h2><p className="mt-2 text-sm text-[#596368]">Inte beställda · Påverkar inte avtalet</p>
    {legacyChoiceCategories(items).map((category) => <ProjectEditorRow key={category.id} title={category.title} summary={`${category.optionIds.length} alternativ · Inget val registrerat`} open={expanded === category.id} onToggle={() => setExpanded(expanded === category.id ? null : category.id)}>
      {categoryOptions(category, items).map((item) => <article key={item.id} className="border-b border-[#D5DCDD] py-3"><h4 className="font-semibold">{item.title}</h4><p className="mt-2 whitespace-pre-wrap break-words text-sm leading-6">{item.scope}</p><p className="mt-2 text-sm">{item.budgetOre === null ? 'Pris ej fastställt' : vatText(`Prisunderlag: ${money(item.budgetOre)} inklusive moms`)}</p></article>)}
    </ProjectEditorRow>)}
    {!items.length && <p className="mt-5 text-sm text-[#596368]">Inga val eller tillval har delats ännu.</p>}
  </section>
}
