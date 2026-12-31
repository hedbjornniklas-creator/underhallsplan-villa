'use client'

import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import { ArrowRight, Download, Eye, LockKeyhole, Share2, Upload } from 'lucide-react'
import { supabase } from '@/lib/supabaseClient'
import type { ActionCaseAttachmentView } from '@/lib/action-cases/contracts'
import type { ChoiceOrderState, CustomerChoiceCategory, CustomerPlannedItem } from '@/lib/action-cases/customerPlanning'
import { additionCustomerLabel, additionCustomers, additionIssues, additionPrice, editableAdditionTerms, newAdditionTerms, type AdditionRecord, type AdditionTerms } from '@/lib/action-cases/choiceOrder'
import { signedContractResponse, uploadSignedContract, type SignedContractUploadAttempt } from '@/lib/action-cases/contractSignedUpload'
import { billingMoney } from '@/lib/action-cases/billingFlow'
import { useProjectSaveProtection } from './ProjectSaveProtection'
import { CustomerPriceDisplay } from './CustomerPriceDisplay'
import { PaymentPlanEditor, PaymentPlanDocument } from './CustomerPaymentPlan'
import { InvoiceSplitView } from './InvoiceReviewFrame'
import { useRevisionAutosave } from './useCustomerPlanningAutosave'
import SupplierInvoicePdfPreview from './SupplierInvoicePdfPreview'
import './supplier-invoice-register.css'
import './billing-basis-review.css'

type Props = {
  declined?: boolean
  caseId: string; item: CustomerPlannedItem; category: CustomerChoiceCategory
  revision: number; files: ActionCaseAttachmentView[]
  orderRef: Ref<{ flush: () => Promise<boolean> }>; onOpenPlan?: () => void
  onOrders?: (orderId:string, rows:ChoiceOrderState[]) => void
}
type State = { customer: string; history: AdditionRecord[] }
const field = 'block w-full min-w-0 rounded border border-[#becbc9] bg-white px-2 py-2 text-sm'
const button = 'gizmo-button'
const primary = 'gizmo-button gizmo-primary'
const message = (e: unknown) => e instanceof Error ? e.message : 'Kunde inte hämta beställningen.'

export default function ChoiceOrderReview({caseId, declined, onOrders, item, category, revision, files, orderRef, onOpenPlan}: Props) {
  const url = '/api/action-cases/' + caseId + '/choice-orders/' + category.id
  const [data,setData] = useState<State>()
  const [terms,setTerms] = useState<AdditionTerms>(() => newAdditionTerms(item))
  const [editing,setEditing] = useState(false)
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  const [notice,setNotice] = useState('')
  const [confirm,setConfirm] = useState<'withdraw' | 'share'>()
  const [name,setName] = useState(''), [date,setDate] = useState('')
  const [attempt,setAttempt] = useState<SignedContractUploadAttempt>()
  const [preview,setPreview] = useState<File>()
  const [showCopy,setShowCopy] = useState(false)
  const [previewRequest,setPreviewRequest] = useState(0)
  const [reload,setReload] = useState(0)
  const running = useRef(false)
  const current = data?.history[0]
  const approved = data?.history.find(row => row.status === 'approved')
  const locked = current?.status === 'locked'
  const document = locked ? current : approved
  const latest = useRef<AdditionRecord | undefined>(undefined)
  const restoreVersion = useRef<number | null>(null)
  function showOrders(history: AdditionRecord[]) {
    onOrders?.(category.id, history.flatMap(row =>
      row.status === 'approved' || row.status === 'draft' || row.status === 'locked'
        ? [{orderId:category.id,version:row.version,status:row.status,optionId:row.snapshot.optionId}] : []))
  }
  const autosave = useRevisionAutosave<AdditionTerms,AdditionRecord>({
    initialRevision:1,
    async save(snapshot, expected) {
      const row = latest.current
      const result = await signedContractResponse(await fetch(url,{method:'POST',
        signal:AbortSignal.timeout(45000),headers:{'Content-Type':'application/json'},
        body:JSON.stringify({operation:'save',version:row?.version ?? 0,revision:row?.revision ?? 0,
          planningRevision:revision,optionId:item.id,terms:snapshot})}))
      const draft = result.draft as AdditionRecord | undefined
      if (!draft || draft.order_id !== category.id || draft.snapshot.optionId !== item.id ||
          draft.status !== 'draft' || draft.revision !== expected+1) throw new Error('Utkastet kunde inte bekräftas.')
      return draft
    },
    onSaved(draft) {
      latest.current = draft
      const history = [draft,...(data?.history ?? []).filter(r=>r.version !== draft.version)]
      setData({customer:additionCustomerLabel(draft.snapshot),history})
      showOrders(history)
      setNotice('')
      setError('')
    },
    onError(e) { setError(message(e)) },
  })
  const failed = autosave.state?.status === 'error'
  const pending = autosave.isPending() || failed || Boolean(attempt) || busy
  async function flush() {
    if (running.current || restoreVersion.current !== null) return false
    if (attempt && !window.confirm('Lämna utan att registrera den valda underskrivna kopian?')) return false
    if (failed) return window.confirm('Ändringarna är inte sparade. Vill du lämna och förlora de osparade ändringarna?')
    return autosave.flush()
  }
  useImperativeHandle(orderRef, () => ({flush}))
  useProjectSaveProtection({label:'Tilläggsbeställning',pending,view:'choices',detail:'Beställningen har inte sparats.',
    flush:async () => !attempt && !running.current && restoreVersion.current === null && await autosave.flush()})

  useEffect(() => {
    const controller = new AbortController()
    void fetch(url,{ cache:'no-store',signal:controller.signal }).then(async response => {
      const result = await response.json()
      if (!response.ok) throw new Error(result.error)
      if (controller.signal.aborted) return
      const state = result as State
      const first = state.history[0]
      setData(state)
      const signers = first?.status === 'locked'
        ? additionCustomers(first.snapshot).map(row => row.signatoryName || row.name).join(' och ') : ''
      setName(signers.length <= 200 ? signers : '')
      latest.current = first
      showOrders(state.history)
      autosave.reset(first?.status === 'draft' ? first.revision : 1)
      const restored = editableAdditionTerms(first,item.id,files)
      const recovering = !!restored && first.status === 'withdrawn'
      const requested = restoreVersion.current === first?.version
      restoreVersion.current = null
      setEditing(first?.status === 'draft' || (first?.status !== 'locked' &&
        (!state.history.some(row => row.status === 'approved') || (recovering && requested))))
      setTerms(restored ?? newAdditionTerms(item))
      if (recovering && requested) {
        autosave.change(restored)
        void autosave.flush()
      } else if (recovering && !state.history.some(row => row.status === 'approved')) {
        setNotice('Betalningsplan från återkallad version. Ändringar sparas i ett nytt utkast.')
      }
    }).catch(e => { if (!controller.signal.aborted) { restoreVersion.current = null; setError(message(e)) } })
    return () => controller.abort()
  },[url,reload,item.id]) // eslint-disable-line react-hooks/exhaustive-deps

  function update(patch: Partial<AdditionTerms>) {
    const next = {...terms,...patch}
    setTerms(next); autosave.change(next); setPreview(undefined); setNotice('')
    if (!failed) setError('')
  }
  function href(row: AdditionRecord, signed = false, download = false) {
    return url + '?version=' + row.version + '&file=' + (signed ? 'signed' : 'order') + (download ? '&download=1' : '')
  }
  const editingOther = current?.status === 'draft' && current.snapshot.optionId !== item.id
  const issues = additionIssues(item,terms)
  if (data && !data.customer?.trim()) issues.push('Fyll i projektets beställare.')
  if (editingOther) issues.unshift('Ett utkast finns för ' + current.snapshot.title + '. Öppna det alternativet först.')
  const source = editing ? preview : document && href(document,showCopy && document.status === 'approved')
  async function submit(operation: 'lock'|'withdraw'|'preview'|'approve'|'share') {
    if (!data || running.current) return
    running.current = true; setBusy(true); setConfirm(undefined); setError(''); setNotice('')
    try {
      if (!await autosave.flush()) return
      const version = latest.current?.version ?? 0
      if (operation === 'share' && locked) {
        const response = await fetch(href(current))
        if (!response.ok) throw new Error('PDF-filen kunde inte hämtas.')
        const file = new File([await response.blob()],'Tillagg-v'+version+'.pdf',{type:'application/pdf'})
        if (!navigator.canShare?.({files:[file]})) throw new Error('Hämta PDF:en och dela den från din enhet.')
        await navigator.share({ title: current.snapshot.title,files:[file] })
        return
      }
      if (operation === 'approve') {
        if (!attempt || !locked) return
        await uploadSignedContract(url,attempt,supabase.storage,(input,init) => fetch(input,{...init,
          body:JSON.stringify({...JSON.parse(String(init?.body)),version,name,date})}))
      } else {
        const response = await fetch(url,{method:'POST', headers:{'Content-Type':'application/json'},
          body:JSON.stringify({operation,version,revision:latest.current?.revision ?? 0,planningRevision:revision,optionId:item.id,terms})})
        if (operation === 'preview' && response.ok) {
          setPreview(new File([await response.blob()],'Beställning.pdf',{type:'application/pdf'}))
          setPreviewRequest(n=>n+1)
          return
        }
        await signedContractResponse(response)
      }
      if (operation === 'withdraw' && locked && current.snapshot.optionId === item.id) restoreVersion.current = version
      setNotice(({ lock:'Version låst för underskrift.',withdraw:'Version återkallad.',approve:'Beställning godkänd.',share:'',preview:'' })[operation])
      setData(undefined); setAttempt(undefined); setShowCopy(false); setPreview(undefined); setReload(n=>n+1)
    } catch (e) { if (!(e instanceof Error && e.name === 'AbortError')) setError(message(e)) }
    finally { running.current = false; setBusy(false) }
  }
  const controls = confirm ? <>
    <span>{confirm === 'withdraw' ?
      (locked ? 'Återkalla versionen och fortsätta i ett nytt utkast med samma betalningsplan?' : 'Kassera utkastet och betalningsplanen?') :
      'Dela PDF med bilagor för ' + (document ? additionCustomerLabel(document.snapshot) : '') + '? Välj mottagare i nästa steg.'}</span>
    <button className={button} type="button" onClick={()=>setConfirm(undefined)}>Avbryt</button>
    <button className={primary} type="button" onClick={()=>void submit(confirm)}>
      {confirm === 'share' ? 'Välj mottagare' : 'Återkalla'}
    </button>
  </> : <>
    {!data && error && <button className={button} onClick={()=>{setError(''); setReload(n=>n+1)}}>Försök igen</button>}
    {data && editing && !editingOther && <>
      {failed && <button type="button" className={button} onClick={()=>void autosave.retry()}>Försök igen</button>}
      <button type="button" className={button} disabled={busy || failed} onClick={()=>void submit('preview')}><Eye size={16}/>Granska PDF</button>
      <button type="button" className={primary} disabled={declined || busy || failed || !!issues.length} onClick={()=>void submit('lock')}><LockKeyhole size={16}/>Lås för underskrift</button>
    </>}
    {locked && <button type="button" className={primary} disabled={busy || !attempt || !date || !name.trim()}
      onClick={()=>void submit('approve')}><Upload size={16}/>Registrera underskriven kopia</button>}
    {approved && !editing && onOpenPlan && <button type="button" className={primary} disabled={pending} onClick={onOpenPlan}>
      Öppna betalningsplan<ArrowRight size={16}/></button>}
  </>

  return <div className="sir gbf-basis-review gizmo-order">
    <section className="sir-review" aria-label="Tilläggsbeställning">
      <InvoiceSplitView previewRequest={previewRequest} preview={<aside className="sir-original gbf-document" aria-label="Beställning">
        <strong>{editing ? 'Förhandsgranskning · Utkast' : showCopy ? 'Underskriven kopia' : 'Beställning'}</strong>
        {source && <SupplierInvoicePdfPreview source={locked && showCopy && attempt ? attempt.file : source} label="Tilläggsbeställning" maxBytes={20_000_000}/>}
      </aside>}>
      <div className="sir-review-body">
      {!data ? <p role="status">{error || 'Hämtar beställningen…'}</p> :
      <CustomerPriceDisplay><fieldset disabled={busy} className="min-w-0 space-y-4">
        {declined && <p role="status" className="border-l-4 border-amber-500 p-2">Bortvald. Kunden har valt ett annat alternativ. {locked ? 'Kontrollera den låsta versionen innan du går vidare.' : 'Utkastet kan inte låsas för underskrift.'}</p>}
        {approved && (editing || locked) && <p className="text-sm">Vid nytt godkännande behåller oförändrade delar sina planerade fakturadatum. Ändrade delar behöver planeras på nytt.</p>}
        {approved && (editing || locked || approved.snapshot.optionId !== item.id) &&
          <p className="border-l-4 border-amber-500 p-2">Beställt: {approved.snapshot.title} · {billingMoney(approved.snapshot.totalOre)}.
            {approved.snapshot.optionId !== item.id && ' Alternativet du öppnade är inte beställt.'}</p>}
        {approved && !editing && !locked && approved.snapshot.optionId !== item.id &&
          <p>Ändringsförslag: {item.title} · {billingMoney(additionPrice(item) ?? 0)} inkl. moms</p>}
        {editing && !editingOther ? <>
          <h3>{item.title}</h3>
          <p className="text-sm">{data.customer} · Fast pris {billingMoney(additionPrice(item)!)} inkl. moms</p>
          {current?.status === 'draft' && current.snapshot.planningRevision !== revision &&
            <p role="status">Tillvalen har ändrats sedan utkastet sparades. Kontrollera pris, omfattning och bilagor.</p>}
          <details><summary className="cursor-pointer">Omfattning och bilagor ({terms.fileIds.length})</summary>
            <p className="my-2 whitespace-pre-wrap">{item.scope}</p>
            {files.map(file => <label key={file.id} className="flex min-h-11 items-center gap-2 break-all">
              <input type="checkbox" checked={terms.fileIds.includes(file.id)} onChange={event=>update({fileIds:event.target.checked
                ? [...terms.fileIds,file.id] : terms.fileIds.filter(id=>id!==file.id)})}/>{file.fileName}
            </label>)}
          </details>
          <label className="flex items-center gap-3 text-sm">Moms
            <select className="rounded border p-2" value={terms.vat} onChange={e=>update({vat:Number(e.target.value) as AdditionTerms['vat']})}>
              {[25,12,6,0].map(rate=><option key={rate} value={rate}>{rate} %</option>)}
            </select>
          </label>
          <PaymentPlanEditor addition contractForm="custom" priceMode="fixed" baseAmount={additionPrice(item)}
            plan={terms.plan} conditions={terms.conditions} paymentTerms={terms.terms}
            onChange={plan=>{if(plan) update({plan})}} onConditionsChange={conditions=>update({conditions})}
            onTermsChange={value=>update({terms:value})} />
        </> : !editing && document ? <>
          <h3>{document.snapshot.title}</h3>
          <p>{additionCustomerLabel(document.snapshot)} · {billingMoney(document.snapshot.totalOre)} inkl. moms · {locked ? 'Låst för underskrift' : 'Godkänd'}</p>
          <div className="flex flex-wrap gap-2">
            <a className={button} href={href(document,false,true)}><Download size={16}/>Hämta PDF</a>
            {locked && typeof navigator !== 'undefined' && !!navigator.canShare &&
              <button type="button" className={button} onClick={()=>setConfirm('share')}><Share2 size={16}/>Dela PDF</button>}
            {!locked && <button className={button} type="button" onClick={()=>{setShowCopy(v=>!v);setPreviewRequest(n=>n+1)}}>
              {showCopy ? 'Visa beställning' : 'Visa underskriven kopia'}</button>}
          </div>
          {locked ? <section className="space-y-3">
            <h3>Underskriven kopia</h3>
            <label className="block text-sm">Godkänd av *<input className={field} value={name} onChange={e=>setName(e.target.value)} maxLength={200}/></label>
            <label className="block text-sm">Godkänd den *<input type="date" className={field} value={date} onChange={e=>setDate(e.target.value)}/></label>
            <label className="block text-sm">Underskriven PDF, högst 20 MB *
              <input type="file" accept=".pdf,application/pdf" className={field} onChange={e=>{
                const file=e.target.files?.[0]
                setAttempt(file ? {file,revision:current.revision} : undefined)
              }}/>
            </label>
            {attempt && <button className={button} type="button" onClick={()=>{setShowCopy(v=>!v);setPreviewRequest(n=>n+1)}}>
              {showCopy ? 'Visa låst version' : 'Jämför underskriven PDF'}</button>}
          </section> : <p className="text-sm">{document.approved_by} · {document.approved_on}</p>}
          <PaymentPlanDocument plan={document.snapshot.plan} conditions={document.snapshot.conditions} paymentTerms={document.snapshot.terms}/>
          {!locked && !!additionPrice(item) && <button type="button" className={button} onClick={()=>{
            const { plan,vat,terms,conditions,fileIds } = document.snapshot
            setTerms(document.snapshot.optionId === item.id ? {plan,vat,terms,conditions,fileIds:fileIds.filter(id=>files.some(f=>f.id===id))} : newAdditionTerms(item))
            setEditing(true);setShowCopy(false);setNotice('')
          }}>Förbered ändringsförslag</button>}
        </> : null}
        {editing && issues.length>0 && <p className="text-sm text-amber-900" role="status">{issues[0]}</p>}
        {((locked && current.snapshot.optionId === item.id) || current?.status === 'draft' && !editingOther) && <button className={button} type="button" onClick={()=>setConfirm('withdraw')}>
          {locked ? 'Återkalla version' : 'Kassera utkast'}
        </button>}
        {data.history.some(row=>row !== current || row.status === 'withdrawn') && <details><summary className="cursor-pointer">Tidigare versioner</summary>
          {data.history.filter(row=>row !== current || row.status === 'withdrawn').map(row=><p key={row.version} className="my-2 text-sm">Version {row.version} · {row.snapshot.title}{row.status === 'withdrawn' && ' · Återkallad'}
            {row.approved_on && <a className="ml-3 underline" href={href(row,true,true)}>Underskriven {row.approved_on}</a>}
          </p>)}
        </details>}
      </fieldset></CustomerPriceDisplay>}
      </div>
      </InvoiceSplitView>
      <footer className="flex flex-wrap items-center gap-2">
        <span role="status">{busy ? 'Arbetar…' : autosave.isPending() ? 'Sparar…'
          : failed ? 'Inte sparat' : notice || (editing ? current?.status === 'draft' && !editingOther ? 'Utkast · Sparat' : 'Utkast'
            : document ? 'Version ' + document.version : '')}</span>
        {error && <span role="alert" className="text-sm text-red-800">{error}</span>}
        {controls}
      </footer>
    </section>
  </div>
}
