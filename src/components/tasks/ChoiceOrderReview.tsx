'use client'

import { useEffect, useRef, useState } from 'react'
import { ArrowRight, Download, Eye, LockKeyhole, Save, Share2, Upload } from 'lucide-react'
import { supabase } from '@/lib/supabaseClient'
import type { ActionCaseAttachmentView } from '@/lib/action-cases/contracts'
import type { ChoiceOrderState, CustomerChoiceCategory, CustomerPlannedItem } from '@/lib/action-cases/customerPlanning'
import { additionIssues, additionPrice, newAdditionTerms, type AdditionRecord, type AdditionTerms } from '@/lib/action-cases/choiceOrder'
import { signedContractResponse, uploadSignedContract, type SignedContractUploadAttempt } from '@/lib/action-cases/contractSignedUpload'
import { billingMoney } from '@/lib/action-cases/billingFlow'
import { useProjectSaveProtection } from './ProjectSaveProtection'
import { CustomerPriceDisplay } from './CustomerPriceDisplay'
import { PaymentPlanEditor, PaymentPlanDocument } from './CustomerPaymentPlan'
import InvoiceReviewFrame from './InvoiceReviewFrame'
import SupplierInvoicePdfPreview from './SupplierInvoicePdfPreview'
import './supplier-invoice-register.css'
import './billing-basis-review.css'

type Props = {
  caseId: string; item: CustomerPlannedItem; category: CustomerChoiceCategory
  revision: number; files: ActionCaseAttachmentView[]
  onClose: () => void; onOpenPlan?: () => void
  onOrders?: (orderId:string, rows:ChoiceOrderState[]) => void
}
type State = { customer: string; history: AdditionRecord[] }
const field = 'block w-full min-w-0 rounded border border-[#becbc9] bg-white px-2 py-2 text-sm'
const button = 'gizmo-button'
const primary = 'gizmo-button gizmo-primary'
const message = (e: unknown) => e instanceof Error ? e.message : 'Kunde inte hämta beställningen.'

export default function ChoiceOrderReview({caseId, onOrders, item, category, revision, files, onClose, onOpenPlan}: Props) {
  const url = '/api/action-cases/' + caseId + '/choice-orders/' + category.id
  const [data,setData] = useState<State>()
  const [terms,setTerms] = useState<AdditionTerms>(() => newAdditionTerms(item))
  const [editing,setEditing] = useState(false)
  const [dirty,setDirty] = useState(false)
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  const [notice,setNotice] = useState('')
  const [confirm,setConfirm] = useState<'leave' | 'withdraw' | 'share'>()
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
  const pending = dirty || Boolean(attempt) || busy
  useProjectSaveProtection({label:'Tilläggsbeställning',pending,view:'choices',detail:'Beställningen har inte sparats.'})

  useEffect(() => {
    const controller = new AbortController()
    void fetch(url,{ cache:'no-store',signal:controller.signal }).then(async response => {
      const result = await response.json()
      if (!response.ok) throw new Error(result.error)
      if (controller.signal.aborted) return
      const state = result as State
      const first = state.history[0]
      setData(state); setName(state.customer || '')
      onOrders?.(category.id, state.history.flatMap(row =>
        row.status === 'approved' || row.status === 'draft' || row.status === 'locked'
          ? [{orderId:category.id,version:row.version,status:row.status,optionId:row.snapshot.optionId}] : []))
      setEditing(first?.status === 'draft' || (first?.status !== 'locked' && !state.history.some(row => row.status === 'approved')))
      const draft = first?.status === 'draft' && first.snapshot.optionId === item.id ? first.snapshot : null
      if (draft) setTerms({ plan:draft.plan, conditions:draft.conditions, terms:draft.terms, vat:draft.vat,
        fileIds:draft.fileIds.filter(id=>files.some(f=>f.id===id)) })
      else setTerms(newAdditionTerms(item))
    }).catch(e => { if (!controller.signal.aborted) setError(message(e)) })
    return () => controller.abort()
  },[url,reload,item.id]) // eslint-disable-line react-hooks/exhaustive-deps

  function update(patch: Partial<AdditionTerms>) {
    setTerms(previous=>({...previous,...patch})); setDirty(true); setPreview(undefined); setNotice(''); setError('')
  }
  function close() {
    if (busy) return
    if (pending) setConfirm('leave')
    else onClose()
  }
  function href(row: AdditionRecord, signed = false, download = false) {
    return url + '?version=' + row.version + '&file=' + (signed ? 'signed' : 'order') + (download ? '&download=1' : '')
  }
  const editingOther = current?.status === 'draft' && current.snapshot.optionId !== item.id
  const issues = additionIssues(item,terms)
  if (data && !data.customer?.trim()) issues.push('Fyll i projektets beställare.')
  if (editingOther) issues.unshift('Ett utkast finns för ' + current.snapshot.title + '. Öppna det alternativet först.')
  const source = editing ? preview : document && href(document,showCopy && document.status === 'approved')
  async function submit(operation: 'save'|'lock'|'withdraw'|'preview'|'approve'|'share') {
    if (!data || running.current) return
    running.current = true; setBusy(true); setConfirm(undefined); setError(''); setNotice('')
    try {
      const version = current?.version ?? 0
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
          body:JSON.stringify({operation,version,revision:current?.revision ?? 0,planningRevision:revision,optionId:item.id,terms})})
        if (operation === 'preview' && response.ok) {
          setPreview(new File([await response.blob()],'Beställning.pdf',{type:'application/pdf'}))
          setPreviewRequest(n=>n+1)
          return
        }
        await signedContractResponse(response)
      }
      setNotice(({ save:'Utkast sparat.',lock:'Version låst för underskrift.',withdraw:'Version återkallad.',approve:'Beställning godkänd.',share:'',preview:'' })[operation])
      setData(undefined); setAttempt(undefined); setShowCopy(false); setDirty(false); setPreview(undefined); setReload(n=>n+1)
    } catch (e) { if (!(e instanceof Error && e.name === 'AbortError')) setError(message(e)) }
    finally { running.current = false; setBusy(false) }
  }
  const controls = confirm ? <>
    <span>{confirm === 'leave' ? 'Lämna utan att spara ändringarna?' : confirm === 'withdraw' ?
      'Återkalla den här versionen? Den kan inte godkännas senare.' :
      'Dela PDF med bilagor för ' + document?.snapshot.customer + '? Välj mottagare i nästa steg.'}</span>
    <button className={button} type="button" onClick={()=>setConfirm(undefined)}>Avbryt</button>
    <button className={primary} type="button" onClick={()=>confirm === 'leave' ? onClose() : void submit(confirm)}>
      {confirm === 'leave' ? 'Lämna' : confirm === 'share' ? 'Välj mottagare' : 'Återkalla'}
    </button>
  </> : <>
    {!data && error && <button className={button} onClick={()=>{setError(''); setReload(n=>n+1)}}>Försök igen</button>}
    {data && editing && !editingOther && <>
      <button type="button" className={button} disabled={busy} onClick={()=>void submit('save')}><Save size={16}/>Spara utkast</button>
      <button type="button" className={primary} disabled={busy || !!issues.length} onClick={()=>void submit('lock')}><LockKeyhole size={16}/>Lås för underskrift</button>
    </>}
    {locked && <button type="button" className={primary} disabled={busy || !attempt || !date || !name.trim()}
      onClick={()=>void submit('approve')}><Upload size={16}/>Registrera underskriven kopia</button>}
    {approved && !editing && onOpenPlan && <button type="button" className={primary} disabled={pending} onClick={onOpenPlan}>
      Öppna betalningsplan<ArrowRight size={16}/></button>}
  </>

  return <div className="sir gbf-basis-review">
    <InvoiceReviewFrame supplier={'Tillägg · ' + category.title} blocked={busy} onClose={close}
      previewRequest={previewRequest} navigation={editing && data
        ? <div className="flex"><button type="button" className={button} disabled={busy || editingOther} onClick={()=>void submit('preview')}><Eye size={16}/>Granska PDF</button></div>
        : document && <span>Version {document.version}</span>}
      preview={<aside className="sir-original gbf-document" aria-label="Beställning">
        <strong>{editing ? 'Förhandsgranskning' : showCopy ? 'Underskriven kopia' : 'Beställning'}</strong>
        {source && <SupplierInvoicePdfPreview source={locked && showCopy && attempt ? attempt.file : source} label="Tilläggsbeställning" maxBytes={20_000_000}/>}
      </aside>}
      footer={<footer className="flex flex-wrap items-center gap-2">
        {error && <span role="alert" className="text-sm text-red-800">{error}</span>}
        {busy || notice ? <span role="status">{busy ? 'Arbetar…' : notice}</span> : null}
        {controls}
      </footer>}>
      {!data ? <p role="status">{error || 'Hämtar beställningen…'}</p> :
      <CustomerPriceDisplay><fieldset disabled={busy} className="min-w-0 space-y-4">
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
          <p>{document.snapshot.customer} · {billingMoney(document.snapshot.totalOre)} inkl. moms · {locked ? 'Låst för underskrift' : 'Godkänd'}</p>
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
        {(locked || current?.status === 'draft' && !editingOther) && <button className={button} type="button" onClick={()=>setConfirm('withdraw')}>
          {locked ? 'Återkalla version' : 'Återkalla utkast'}
        </button>}
        {data.history.length>1 && <details><summary className="cursor-pointer">Tidigare versioner</summary>
          {data.history.slice(1).map(row=><p key={row.version} className="my-2 text-sm">Version {row.version} · {row.snapshot.title}
            {row.approved_on && <a className="ml-3 underline" href={href(row,true,true)}>Underskriven {row.approved_on}</a>}
          </p>)}
        </details>}
      </fieldset></CustomerPriceDisplay>}
    </InvoiceReviewFrame>
  </div>
}
