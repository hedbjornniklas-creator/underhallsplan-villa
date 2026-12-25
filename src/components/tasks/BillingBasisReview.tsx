'use client'

import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight, FileText } from 'lucide-react'
import { billingMoney as money, type BillingBasis, type BillingWorkspace } from '@/lib/action-cases/billingFlow'
import type { OriginalOption } from '@/lib/action-cases/billingOriginals'
import type { DraftPreview } from './ProjectBillingFlow'
import InvoiceReviewFrame, { InvoiceOriginalImage } from './InvoiceReviewFrame'
import SupplierInvoicePdfPreview from './SupplierInvoicePdfPreview'
import './supplier-invoice-register.css'
import './billing-basis-review.css'

export type BasisDecision = {
  originals: string[]
  transfer?: { preview: DraftPreview; description: string; projectNumber: string; confirmRecipient: boolean }
}
type Preview = {
  options: OriginalOption[]; eligible: boolean; draft?: DraftPreview; draftError?: string
  pdf: File; netOre: number; vatOre: number; grossOre: number
}
export function initialOriginals(key: string | undefined, options: OriginalOption[]) {
  // Never restore a shared, ambiguous or replaced file from a previous export.
  const eligible = options.flatMap(o => !o.warning && o.files.length === 1 && o.files[0].supported ? [o.files[0].key] : [])
  try {
    const saved: unknown = key && JSON.parse(sessionStorage.getItem(key) ?? 'null')
    if (Array.isArray(saved) && saved.every(k => typeof k === 'string')) {
      const selected = eligible.filter(k => saved.includes(k))
      return { selected, needsReview: selected.length !== saved.length }
    }
  } catch { /* Use the same defaults in both dialogs. */ }
  return { selected: eligible, needsReview: false }
}

type Props = {
  caseId: string; data: BillingWorkspace; count: number; busy: boolean; error: string; recovery: ReactNode
  buildCommand?: (fields: FormData) => Record<string, unknown>
  saved?: { basis: BillingBasis; draft: DraftPreview; selectionKey: string }
  onSubmit: (event: FormEvent<HTMLFormElement>, decision: BasisDecision) => Promise<void>
  onClose: () => void; children?: ReactNode
}

function previewBody(data: BillingWorkspace, build: NonNullable<Props['buildCommand']>, reason: string) {
  // A read-only projection of the final decision. Actual submission reads the real form.
  const fields = new FormData()
  if (reason) fields.set('reason', reason)
  try {
    return JSON.stringify({ revision: data.revision, contextHash: data.contextHash, command: build(fields) })
  } catch { return '' }
}

export default function BillingBasisReview({ caseId, data, count, busy, error, recovery, saved, buildCommand, onSubmit, onClose, children }: Props) {
  const formId = useId()
  const [reason, setReason] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<{ body: string; preview?: Preview; error?: string }>()
  const [chosen, setChosen] = useState<string[]>()
  const [selected, setSelected] = useState('')
  const [previewRequest, setPreviewRequest] = useState(0)
  function showDocument(key: string) {
    setSelected(key)
    setPreviewRequest(n => n + 1)
  }
  const [description, setDescription] = useState<string>()
  const [project, setProject] = useState<string>()
  const [confirmRecipient, setConfirmRecipient] = useState(false)
  const [needsReview, setNeedsReview] = useState(false)
  const selectionKey = saved?.selectionKey
  const retrying = !!saved?.draft.retry
  const body = saved ? JSON.stringify({ revision: data.revision, contextHash: data.contextHash, basisId: saved.basis.id })
    : buildCommand ? previewBody(data, buildCommand, reason) : ''
  useEffect(() => {
    if (!body) return
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`/api/action-cases/${caseId}/billing-flow/preview`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store',
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(45_000)]),
          body: JSON.stringify({ ...JSON.parse(body), includeDraft: !selectionKey }),
        })
        const value = await response.json()
        if (!response.ok) throw new Error(value.error || 'Kunde inte förhandsgranska underlaget.')
        const pdf = new File([Uint8Array.from(atob(value.pdf), c => c.charCodeAt(0))], 'Fakturaunderlag.pdf', { type: 'application/pdf' })
        if (controller.signal.aborted) return
        const preview: Preview = { ...value, pdf }
        const initial = retrying ? { selected: [], needsReview: false } : initialOriginals(selectionKey, preview.options)
        setChosen(current => current ?? initial.selected)
        setNeedsReview(initial.needsReview)
        setResult({ body, preview })
      } catch (e) {
        if (!controller.signal.aborted) setResult({ body, error: (e as Error).message })
      }
    }, 350)
    return () => { controller.abort(); clearTimeout(timer) }
  }, [body, caseId, attempt, selectionKey, retrying])

  const current = result?.body === body ? result : undefined
  const preview = current?.preview
  const problem = !body ? 'Kontrollera beloppen i underlaget.' : current?.error
  const options = retrying ? [] : result?.preview?.options ?? []
  const files = options.flatMap(o => o.files.filter(f => f.supported).map(f => ({ ...f, title: o.title })))
  const active = files.find(f => f.key === selected)
  const index = active ? files.indexOf(active) + 1 : 0
  const originals = files.filter(f => chosen?.includes(f.key)).map(f => f.key)
  const changed = needsReview || !!preview && originals.length !== (chosen?.length ?? 0)
  // Keep the form mounted during a preview refresh, but never submit the old preview.
  const draft = saved?.draft ?? result?.preview?.draft
  const row = description ?? draft?.description ?? ''
  const projectNumber = (draft?.projectLinked ? draft.projectNumber : project ?? draft?.projectNumber ?? '').trim()
  const canTransfer = !!preview && !!draft && !!row.trim() && (!draft.previousRecipient || confirmRecipient) && !changed
  function selectFile(key: string, checked: boolean) {
    setChosen(list => checked ? [...(list || []), key] : list?.filter(k => k !== key))
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const send = (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'draft'
    if ((saved && !send) || busy || !preview || changed || (send && !canTransfer)) return
    void onSubmit(e, { originals, transfer: send && draft ? { preview: draft, confirmRecipient, projectNumber, description: row.trim() } : undefined })
  }
  const viewer = <aside className="sir-original gbf-document" aria-busy={!current && !problem} aria-label="Förhandsvisning">
    <strong>{active ? active.title : 'Fakturaunderlag'}</strong>
    {active ? active.contentType?.startsWith('image/')
      ? <InvoiceOriginalImage key={active.key} source={active.href} name={active.name} />
      : <SupplierInvoicePdfPreview key={active.key} label={active.name} source={active.href} maxBytes={32 * 1024 * 1024} />
      : preview ? <SupplierInvoicePdfPreview source={preview.pdf} label="Fakturaunderlag" />
        : <p role="status">{problem || 'Förbereder underlaget…'}</p>}
  </aside>
  return <div className="sir gbf-basis-review">
    <InvoiceReviewFrame supplier={saved ? saved.basis.title : 'Skapa fakturaunderlag'} blocked={busy} onClose={onClose} preview={viewer} previewRequest={previewRequest}
      navigation={<nav className="sir-pages" aria-label="Dokument">
        <button type="button" aria-label="Föregående dokument" disabled={!index} onClick={() => showDocument(files[index - 2]?.key || '')}><ChevronLeft /></button>
        <span aria-live="polite">{index + 1} av {files.length + 1}</span>
        <button type="button" aria-label="Nästa dokument" disabled={index >= files.length} onClick={() => showDocument(files[index].key)}><ChevronRight /></button>
      </nav>}
      fields={[[ 'Projekt', saved?.basis.projectTitle || data.projectTitle || data.title ], ['Fakturakund', (saved?.basis.recipient ?? data.recipient)?.split('\n')[0]], ['Valda poster', String(count)]]}
      footer={<footer>
        <button type="button" className="gizmo-text-button" disabled={busy} onClick={onClose}>Avbryt</button>
        {!saved && <button className="gizmo-button" form={formId} type="submit" value="save" disabled={busy || changed || !preview}>Spara underlag</button>}
        {draft && <button className="gizmo-button gizmo-primary" form={formId} type="submit" value="draft" disabled={busy || !canTransfer}>{draft.retry && !draft.resume ? 'Koppla PDF igen' : 'Skapa utkast i Fortnox'}</button>}
      </footer>}>
      {error && <p role="alert">{error}</p>}{recovery}
      {problem && <p role="alert">{problem} <button type="button" className="gizmo-text-button" onClick={() => setAttempt(n => n + 1)}>Försök igen</button></p>}
      <form id={formId} onSubmit={submit} onKeyDown={e => {
        if (saved && e.key === 'Enter' && e.target instanceof HTMLInputElement) e.preventDefault()
      }} onChange={event => {
        if (event.target instanceof HTMLInputElement && event.target.name === 'reason') setReason(event.target.value)
      }}>
        <fieldset disabled={busy}>
          <div className="gbf-documents">
            <h3>Dokument</h3>
            <button type="button" aria-pressed={!active} onClick={() => showDocument('')}><FileText size={17} />Fakturaunderlag</button>
            {options.map(o => <div key={o.invoiceId}>
              {o.files.map(f => <div key={f.key} className="gbf-document-row">
                <input type="checkbox" aria-label={'Bifoga ' + o.title + ' · ' + f.name} checked={originals.includes(f.key)}
                  disabled={!f.supported} onChange={ev => selectFile(f.key, ev.target.checked)} />
                <button type="button" aria-pressed={selected === f.key} disabled={!f.supported} onClick={() => showDocument(f.key)}>
                  {o.title}{o.files.length > 1 ? ' · ' + f.name : ''}{!f.supported && ' · Filformatet stöds inte'}
                </button>
              </div>)}
              {!o.files.length && <span>{o.title} · Original saknas</span>}
              {o.warning && <small>{o.warning}</small>}
            </div>)}
          </div>
          {changed && <p role="alert">Alla tidigare bilagor kunde inte förväljas. Kontrollera bilagevalet. <button type="button" onClick={() => { setChosen(originals); setNeedsReview(false) }}>Bekräfta nytt urval</button></p>}
          {result?.preview && <dl className="gbf-summary" aria-busy={!preview}>
            <div><dt>Exkl. moms</dt><dd>{money(result.preview.netOre)}</dd></div>
            <div><dt>Moms</dt><dd>{money(result.preview.vatOre)}</dd></div>
            <div><dt>Inkl. moms</dt><dd>{money(result.preview.grossOre)}</dd></div>
          </dl>}
          {draft && <><h3>Fortnox · {draft.companyName}</h3>
            <div className="gbf-fields">
              <label>Fakturakund<input readOnly value={draft.customerName + ' · ' + draft.customerNumber} /></label>
              {draft.previousRecipient && <label className="gbf-wide gbf-check">
                <input type="checkbox" checked={confirmRecipient} onChange={e => setConfirmRecipient(e.target.checked)} />
                Jag bekräftar att {draft.previousRecipient} är samma kund som {draft.customerName}. Använd {draft.customerName} i utkastet och PDF-kopian.
              </label>}
              {(!draft.retry || draft.resume) && <label>Projektnummer i Fortnox<input maxLength={50} readOnly={draft.projectLinked} value={draft.projectLinked ? draft.projectNumber : project ?? draft.projectNumber} onChange={ev => setProject(ev.target.value)} /></label>}
              <label className="gbf-wide">Fakturarad<input readOnly={draft.retry} maxLength={200} value={row} onChange={ev => setDescription(ev.target.value)} /></label>
            </div>
            {saved && <p>{draft.retry ? 'Den tidigare uppladdade PDF-filen återanvänds.' :
              'Fakturaunderlag ' + (originals.length ? 'med ' + originals.length + (originals.length === 1 ? ' bilaga' : ' bilagor') : 'utan bilagor') + '.'}</p>}
          </>}
          {preview?.draftError && <p role="status">{preview.draftError}</p>}
          <h3>Underlag</h3>
          <div className="gbf-fields">{saved ? <>
            <label>Rubrik<input readOnly value={saved.basis.title} /></label>
            <label>Datum<input readOnly value={saved.basis.date} /></label>
            <label className="gbf-wide">Notering till kundens underlag<textarea readOnly value={saved.basis.note} /></label>
          </> : children}</div>
        </fieldset>
      </form>
    </InvoiceReviewFrame>
  </div>
}
