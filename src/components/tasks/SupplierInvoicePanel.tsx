'use client'
import { useProjectSaveProtection } from './ProjectSaveProtection'
import { Fragment, useEffect, useRef, useState, type ReactNode, type CSSProperties } from 'react'
import { ChevronLeft, ChevronRight, Check, Download, ExternalLink, FileText, PanelRightClose, PanelRightOpen, Pencil, RefreshCw, Trash2, Unlink, Upload } from 'lucide-react'
import { createPortal } from 'react-dom'
import type { ProjectInvoiceWorkspace, SupplierInvoice } from '@/lib/supplier-invoices/contracts'
import { formatInvoiceAmount as money, parseInvoiceAmount, parseSignedInvoiceAmount, invoiceSignedAmount } from '@/lib/supplier-invoices/domain'
import FortnoxSupplierInvoiceOriginals from './FortnoxSupplierInvoiceOriginals'
import { projectInvoiceForm as formOf, signedProjectForm, parseProjectInvoice, projectInvoiceWholeAmount, projectInvoiceRecoveryLabel, type ProjectInvoiceForm as Form, type ProjectInvoiceRow as Row } from '@/lib/supplier-invoices/projectDistribution'
import SupplierCustomerPrice from './SupplierCustomerPrice'
import { useQuestionAutosave } from './useQuestionAutosave'
import { supplierCustomerBillingIssues, type SupplierCustomerBilling } from '@/lib/supplier-invoices/customerBilling'
import { SupplierRowBillingSelect, SupplierRowBillingDetails } from './SupplierAllocationBilling'
import SupplierInvoicePdfPreview from './SupplierInvoicePdfPreview'
import { InvoiceReviewFields, InvoiceReviewHeader } from './InvoiceReviewFrame'
import './project-supplier-invoices.css'

const field = 'psi-field'
const amountText = (ore: number) => String(ore / 100).replace('.', ',')
const categories = { material: 'Material', subcontractor: 'Underentreprenör', waste: 'Avfall', transport: 'Transport', other: 'Övrigt' }
export async function invoiceJson(response: Response) {
  let result
  try { result = await response.json() } catch { throw new Error('Svaret kunde inte läsas. Dina uppgifter finns kvar. Försök igen.') }
  if (!response.ok) throw new Error(result.error || 'Åtgärden kunde inte bekräftas. Försök igen.')
  return result
}
export const fileValid = (file: File) => file.size > 0 && file.size <= 4 * 1024 * 1024 && /\.(pdf|jpe?g|png|webp)$/i.test(file.name)

export function InvoiceOriginalImage({ source, name }: { source: string; name: string }) {
  const [failed, setFailed] = useState(false)
  if (!source) return null
  if (failed) return <p role="alert">Bilden kunde inte visas. Prova att öppna originalet igen.</p>
  // eslint-disable-next-line @next/next/no-img-element -- Local blobs and private attachments require the user's browser session.
  return <img src={source} alt={name} onError={() => setFailed(true)} />
}

export default function SupplierInvoicePanel({ embedded, projectSection, id, invoice, file, caseId, workspace: initialWorkspace, more, basisBlocked, onDirty, onSaved, onClose, onNext, onBasis, navigation, onDetach, detaching, detachError }: {
  embedded?: boolean; projectSection?: ReactNode
  id: string; invoice: SupplierInvoice | null; file: File | null; caseId: string; workspace: ProjectInvoiceWorkspace; more: number; basisBlocked: boolean
  onDirty: (value: boolean) => void; onSaved: (invoice: SupplierInvoice, fresh?: ProjectInvoiceWorkspace) => void; onClose?: () => void; onNext?: () => void
  onBasis?: (id: string, basisId?: string) => void; navigation?: { position: number; total: number; previous?: string; next?: string; open: (id: string) => void }
  onDetach?: () => Promise<void>; detaching: boolean; detachError: string
}) {
  const [refreshed, setRefreshed] = useState<ProjectInvoiceWorkspace>()
  const workspace = refreshed ?? initialWorkspace
  const [adjust, setAdjust] = useState<{ allocationId: string; entryId: string; grossOre: number }>()
  const [priceVersion, setPriceVersion] = useState(0)
  const [priceError, setPriceError] = useState('')
  const [source] = useState(invoice)
  const imported = invoice?.source === 'fortnox'
  const importedFile = imported ? workspace.invoiceImports?.[id] : undefined
  const readOnly = workspace.status === 'completed' || workspace.status === 'cancelled'
    || ((embedded || imported) && (invoice?.approvalStatus === 'void' || invoice?.approvalStatus === 'disputed'))
    || (imported && !importedFile)
  const parsed = (value: Form) => {
    const draft = parseProjectInvoice(value, caseId)
    if (embedded && source) {
      const sum = (rows: SupplierInvoice['allocations']) => rows.filter(a => a.caseId === caseId).reduce((s, a) => s + a.amountOre, 0)
      if (sum(draft.allocations) !== sum(source.allocations)) throw new Error('Projektets andel har ändrats.')
    }
    return draft
  }
  const [form, setForm] = useState<Form>(() => formOf(invoice, caseId)), [files, setFiles] = useState(invoice?.attachments ?? [])
  const [pendingFile, setPendingFile] = useState<File | null>(file), [uploading, setUploading] = useState(false), [uploadError, setUploadError] = useState(''), [error, setError] = useState('')
  const [preview, setPreview] = useState(''), [basisBusy, setBasisBusy] = useState(false)
  const [navigating, setNavigating] = useState(false)
  const [originalOpen, setOriginalOpen] = useState(true), [editShare, setEditShare] = useState(48)
  const [emptyId, setEmptyId] = useState(() => crypto.randomUUID())
  const [billingDetailsId, setBillingDetailsId] = useState<string | null>(null)
  const body = useRef<HTMLDivElement>(null)
  const navigationBusy = useRef(false)
  async function navigate(target: string | undefined) {
    if (!target || !navigation || navigationBusy.current || uploadingRef.current || basisBusy || pendingFile || more || detaching) return
    navigationBusy.current = true; setNavigating(true)
    try {
      if (!await autosave.flush()) { setError('Spara fakturans ändringar innan du byter faktura.'); return }
      clearPendingDraft()
      navigation.open(target)
    } finally { navigationBusy.current = false; setNavigating(false) }
  }
  const panel = useRef<HTMLDivElement>(null), fileInput = useRef<HTMLInputElement>(null), uploadingRef = useRef(false)
  const valid = (value: Form) => { try { parsed(value); return true } catch { return false } }
  const autosave = useQuestionAutosave<Form>({ valid: value => !readOnly && valid(value), staleMessage: 'Fakturan har ändrats i en annan flik. Hämta sparad faktura innan du fortsätter.', save: async attempt => {
    if (readOnly) throw new Error('Fakturan är skrivskyddad.')
    const result = await invoiceJson(await fetch('/api/supplier-invoices', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ operation: 'save', id, expectedRevision: attempt.revision, invoice: parsed(attempt.value) }), signal: AbortSignal.timeout(45_000) }))
    if (result.saved?.id !== id || result.saved?.revision !== attempt.revision + 1) throw new Error('Sparningen kunde inte bekräftas.')
  }, onSaved: (value, revision) => onSaved({ ...parsed(value), id, revision, source: invoice?.source ?? 'manual', externalId: invoice?.externalId ?? null, createdAt: invoice?.createdAt ?? new Date().toISOString(), updatedAt: new Date().toISOString(), attachments: files }) })
  const close = useRef<() => void>(() => {}), aRef = useRef(autosave); aRef.current = autosave
  useEffect(() => {
    if (readOnly) return
    const suffix = `${workspace.userId}:${caseId}:${id}`
    let key = 'supplier-invoice:' + suffix
    // Resume an unfinished draft from the former register editor, without copying it between keys.
    const legacy = 'supplier-moments:' + suffix
    try { if (!localStorage.getItem(key) && localStorage.getItem(legacy)) key = legacy } catch { /* Optional local recovery. */ }
    const restored = aRef.current.seed(key, formOf(source, caseId), source?.revision ?? 0)
    if (restored) setForm(signedProjectForm(restored))
  }, [caseId, id, source, workspace.userId, readOnly])
  // Existing rows acquire stable identifiers only when the invoice is actually edited.
  useEffect(() => { onDirty(autosave.dirty || autosave.busy || uploading || !!pendingFile || basisBusy || !!adjust) }, [adjust, autosave.dirty, autosave.busy, uploading, pendingFile, basisBusy, onDirty])
  useEffect(() => {
    const key = `supplier-invoice:${workspace.userId}:${caseId}:pending`
    try { if (autosave.dirty) localStorage.setItem(key, id); else if (localStorage.getItem(key) === id) localStorage.removeItem(key) } catch { /* The queue reports local persistence failures separately. */ }
  }, [autosave.dirty, caseId, id, workspace.userId])
  useEffect(() => {
    if (embedded) return
    const old = document.body.style.overflow, focus = document.activeElement as HTMLElement | null
    document.body.style.overflow = 'hidden'; panel.current?.querySelector<HTMLElement>('[aria-label="Stäng faktura"]')?.focus()
    const key = (e: KeyboardEvent) => {
      if (document.querySelector('.gbf-overlay')) return
      if (e.key === 'Escape') { e.preventDefault(); close.current() }
      if (e.key !== 'Tab') return
      const nodes = Array.from(panel.current?.querySelectorAll<HTMLElement>('button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),a[href]') ?? []).filter(n => n.offsetParent !== null)
      if (e.shiftKey && document.activeElement === nodes[0]) { e.preventDefault(); nodes.at(-1)?.focus() }
      else if (!e.shiftKey && document.activeElement === nodes.at(-1)) { e.preventDefault(); nodes[0]?.focus() }
    }
    document.addEventListener('keydown', key); return () => { document.body.style.overflow = old; document.removeEventListener('keydown', key); focus?.focus() }
  }, [embedded])
  useProjectSaveProtection({ label: `Betalning och fakturering · Leverantörsfaktura${invoice?.invoiceNumber ? ` ${invoice.invoiceNumber}` : ''}`,
    pending: autosave.dirty || Boolean(pendingFile) || uploading || basisBusy || more > 0, lossRisk: Boolean(pendingFile) || uploading || basisBusy || more > 0 || !autosave.local,
    detail: pendingFile ? `${pendingFile.name} är inte uppladdad.` : more ? `${more} filer återstår i uppladdningskön.` : autosave.error || 'Fakturautkastet finns på den här enheten.', view: 'payments',
    flush: async () => !uploadingRef.current && !basisBusy && !pendingFile && more === 0 && await aRef.current.flush() })
  useEffect(() => { if (!pendingFile) { setPreview(''); return }; const url = URL.createObjectURL(pendingFile); setPreview(url); return () => URL.revokeObjectURL(url) }, [pendingFile])
  const linked = workspace.links.filter(l => l.invoiceId === id), claims = workspace.billingClaims?.filter(c => c.invoiceId === id && c.protected) ?? []
  const protectedIds = new Set([...linked, ...claims].map(l => l.allocationId)), financialLocked = linked.length > 0 || claims.length > 0
  function edit(next: Form) {
    if (readOnly) return
    next = { ...next, identityVersion: 1 }
    if (next.distribution === 'whole') {
      next = { ...next, rows: next.rows.map(r => r.caseId === caseId ? { ...r, amount: projectInvoiceWholeAmount(next, caseId) } : r) }
    }
    setForm(next); autosave.change(next)
  }
  async function leave(next = false) {
    if (uploadingRef.current || basisBusy || detaching || adjust) return
    const saved = await autosave.flush()
    if (saved) clearPendingDraft()
    if ((!saved && !autosave.isLocal() || pendingFile || more && !next) && !window.confirm(pendingFile ? 'Filen är inte uppladdad. Stäng ändå? Filen måste väljas på nytt.' : more && !next ? `${more} filer återstår att registrera. Stäng kön?` : 'Fakturans textändringar är inte sparade och kunde inte lagras lokalt. Stäng ändå?')) return
    if (next) onNext?.(); else onClose?.()
  }
  function clearPendingDraft() {
    const key = `supplier-invoice:${workspace.userId}:${caseId}:pending`
    try { if (localStorage.getItem(key) === id) localStorage.removeItem(key) } catch { /* Server confirmation remains authoritative. */ }
  }
  close.current = () => { void leave() }
  async function reloadSaved() {
    if (autosave.busy || uploading || basisBusy || !window.confirm('Hämta sparad faktura och kasta lokala textändringar?')) return
    setError('')
    try {
      const fresh = await invoiceJson(await fetch(`/api/action-cases/${caseId}/supplier-invoices`, { cache: 'no-store', signal: AbortSignal.timeout(30_000) })) as ProjectInvoiceWorkspace
      const saved = fresh.invoices.find(i => i.id === id) ?? null
      const value = autosave.discard(formOf(saved, caseId), saved?.revision ?? 0)
      if (value) setForm(value)
      setFiles(saved?.attachments ?? [])
      if (saved) { setRefreshed(fresh); onSaved(saved, fresh) }
    } catch (e) { setError((e as Error).message) }
  }
  async function upload() {
    if (!pendingFile || uploadingRef.current) return
    uploadingRef.current = true; setUploading(true); setUploadError('')
    try {
      if (!(await autosave.flush()) || !autosave.revision()) return
      const body = new FormData(); body.set('file', pendingFile)
      await invoiceJson(await fetch(`/api/supplier-invoices/${id}/attachments`, { method: 'POST', body, signal: AbortSignal.timeout(60_000) }))
      const fresh = await invoiceJson(await fetch(`/api/action-cases/${caseId}/supplier-invoices`, { cache: 'no-store' })), saved = fresh.invoices.find((i: SupplierInvoice) => i.id === id)
      if (!saved) throw new Error('Filen laddades upp, men fakturan kunde inte läsas. Uppdatera listan innan du försöker igen.')
      setFiles(saved.attachments); setPendingFile(null); onSaved(saved)
    } catch (e) { setUploadError((e as Error).message) } finally { uploadingRef.current = false; setUploading(false) }
  }
  const uploadRef = useRef(upload); uploadRef.current = upload
  const revision = readOnly ? source?.revision ?? 0 : autosave.revision()
  useEffect(() => { if (pendingFile && revision > 0 && !autosave.dirty && !autosave.busy && !uploadError && !readOnly) void uploadRef.current() }, [pendingFile, revision, autosave.dirty, autosave.busy, uploadError, readOnly])
  const net = parseInvoiceAmount(form.net), vat = parseInvoiceAmount(form.vat)
  const missing = [!form.supplierName.trim() && 'leverantör', !form.invoiceNumber.trim() && 'fakturanummer', !form.invoiceDate && 'datum', net === null && 'belopp exkl. moms', vat === null && 'momsbelopp'].filter(Boolean)
  const excluded = parseSignedInvoiceAmount(form.excluded ?? '0') ?? 0
  const rows = form.rows.filter(r => r.caseId === caseId)
  const projectAmount = rows.reduce((s, r) => s + (parseSignedInvoiceAmount(r.amount) ?? 0), 0)
  const share = parseSignedInvoiceAmount(projectInvoiceWholeAmount(form, caseId))
  const remaining = share === null ? null : share - projectAmount
  const empty: Row = { id: emptyId, caseId, itemId: null, changeId: null, category: 'other', description: '', amount: '' }
  const visibleRows = readOnly || form.rows.length >= 100 || rows.every(r => protectedIds.has(r.id)) ? rows : [...rows, empty]
  function updateRow(row: Row, patch: Partial<Row>) {
    if (protectedIds.has(row.id)) return
    // The trailing row only joins the draft on input. Keep its key so focus stays in the edited cell.
    if (row === empty) {
      if (patch.amount !== undefined && !patch.amount.trim()) return
      setEmptyId(crypto.randomUUID())
      const amount = remaining && rows.every(r => parseSignedInvoiceAmount(r.amount) !== null) ? amountText(remaining) : ''
      edit({ ...form, distribution: 'split', rows: [...form.rows, { ...row, amount, ...patch }] })
    } else {
      edit({ ...form, distribution: patch.amount === undefined ? form.distribution : 'split',
        rows: form.rows.map(r => r.id === row.id ? { ...r, ...patch } : r) })
    }
  }
  const target = (row: Row) => workspace.targets.find(t => t.id === (row.changeId || row.itemId))
  const formValid = valid(form)
  const recoveryLabel = projectInvoiceRecoveryLabel(autosave.error, autosave.dirty, formValid)
  const saved = revision > 0 && !autosave.dirty && !autosave.busy && !autosave.error && !pendingFile && !uploading && !uploadError
  const currentRevision = (refreshed?.invoices.find(i => i.id === id) ?? source)?.revision
  const [readVersion, setReadVersion] = useState(0)
  const needsPricing = currentRevision !== revision || readVersion !== priceVersion
  const reportSaved = useRef(onSaved)
  useEffect(() => { reportSaved.current = onSaved }, [onSaved])
  // Refresh only after a confirmed save. Never show a price from a different invoice revision.
  useEffect(() => {
    if (!saved || !needsPricing) return
    const controller = new AbortController()
    void fetch(`/api/action-cases/${caseId}/supplier-invoices`, {
      cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]),
    }).then(invoiceJson).then((fresh: ProjectInvoiceWorkspace) => {
      if (controller.signal.aborted) return
      const updated = fresh.invoices.find(i => i.id === id)
      if (!updated || updated.revision !== revision || fresh.userId !== initialWorkspace.userId)
        throw new Error('Fakturan har ändrats. Hämta sparad faktura innan du fortsätter.')
      setPriceError(''); setRefreshed(fresh); setReadVersion(priceVersion)
      reportSaved.current(updated, fresh)
    }).catch(e => { if (!controller.signal.aborted) setPriceError(e.message) })
    return () => controller.abort()
  }, [caseId, id, saved, revision, priceVersion, needsPricing, initialWorkspace.userId])
  const assigned = rows.every(r => r.itemId || r.changeId)
  const fixedOnly = rows.length > 0 && rows.every(r => r.customerBilling?.mode === 'fixed' || (!r.customerBilling || r.customerBilling.version === 1 && r.customerBilling.mode === 'agreement') && target(r)?.mode === 'fixed')
  function billingDefault(row: Row) {
    return workspace.billingDefaults?.[row.changeId ? 'change:' + row.changeId : 'base:' + row.itemId]
  }
  function changeTarget(row: Row, value: string) {
    const [kind, id] = value.split(':')
    const next: Pick<Row, 'itemId' | 'changeId' | 'customerBilling'> = { itemId: kind === 'item' ? id : null, changeId: kind === 'change' ? id : null }
    const defaults = billingDefault({ ...row, ...next }), previous = billingDefault(row), choice = row.customerBilling
    const wasPreset = previous && choice?.mode === 'separate' && choice.evidence === previous.evidence &&
      choice.vatRate === previous.vatRate && choice.markupPercent === previous.markupPercent
    if (defaults && (!choice || choice.mode === 'agreement' && choice.version === 1 || wasPreset)) {
      next.customerBilling = { version: 2, mode: 'separate', description: row.description || `${form.supplierName} / ${form.invoiceNumber}`, ...defaults }
      setBillingDetailsId(row.id)
    } else if (wasPreset) {
      next.customerBilling = { version: 2, mode: 'pending' }
      setBillingDetailsId(row.id)
    }
    updateRow(row, next)
  }
  function changeBilling(row: Row, customerBilling: SupplierCustomerBilling) {
    if (customerBilling.mode === 'separate') {
      if (row.customerBilling?.mode !== 'separate') customerBilling = { ...customerBilling, ...billingDefault(row) }
      setBillingDetailsId(row.id)
    }
    updateRow(row, { customerBilling })
  }
  const billingIssues = rows.flatMap(row => supplierCustomerBillingIssues(row.customerBilling))
  const blockers = missing.length ? `Fyll i ${missing.join(', ')}.` : excluded !== 0 && !form.exclusionDescription?.trim() ? 'Beskriv den del som inte avser projektet.' : !formValid ? 'Projektets fördelning och belopp utanför projektet ska tillsammans stämma med fakturans netto.' : billingIssues[0] || uploadError || autosave.error || (uploading ? 'Originalet laddas upp.' : autosave.busy || autosave.dirty ? 'Vänta tills fakturan är sparad.' : pendingFile ? 'Originalet väntar på uppladdning.' : !files.length && !importedFile?.original ? 'Lägg till fakturans original före kunddebitering.' : basisBlocked ? 'Spara pågående ändringar i faktureringen först.' : '')
  const reference = [importedFile && `Löpnr ${importedFile.givenNumber}`, form.invoiceNumber ? `Faktura ${form.invoiceNumber}` : 'Leverantörsfaktura',
    form.approvalStatus === 'void' ? 'Makulerad' : form.approvalStatus === 'disputed' ? 'Bestridd' : '', more && `${more} filer i kö`].filter(Boolean).join(' · ')
  async function reviewBasis(basisId?: string) {
    if (basisBlocked) { setError('Spara eller återställ pågående ändringar i Fakturaunderlag först.'); return }
    setBasisBusy(true); setError('')
    try {
      if (form.identityVersion === 0) {
        const upgraded = { ...form, identityVersion: 1 }
        setForm(upgraded); autosave.change(upgraded)
      }
      if (await autosave.flush()) { clearPendingDraft(); onBasis?.(id, basisId) }
    } catch (e) { setError((e as Error).message) } finally { setBasisBusy(false) }
  }
  const original = preview || (files[0] ? `/api/supplier-invoices/${id}/attachments/${files[0].id}?inline=1` : '')
  const originalPdf = pendingFile ? /\.pdf$/i.test(pendingFile.name) : files[0]?.contentType === 'application/pdf'
  const originalPane = importedFile ? <aside className="psi-original" id={`psi-original-${id}`} aria-label="Fakturans original" hidden={!originalOpen}>
    {originalOpen && <FortnoxSupplierInvoiceOriginals entry={importedFile} />}
  </aside> : <aside className="psi-original" id={`psi-original-${id}`} aria-label="Fakturans original" hidden={!originalOpen}>
      <header><strong>Fakturans original</strong><div>{original && <><a href={files[0] && !pendingFile ? `/api/supplier-invoices/${id}/attachments/${files[0].id}` : original} download={pendingFile?.name} className="gizmo-text-button" title="Ladda ner original" aria-label="Ladda ner original"><Download size={17} /></a><a href={original} target="_blank" rel="noreferrer" className="gizmo-text-button" title="Öppna original" aria-label="Öppna original"><ExternalLink size={17} /></a></>}</div></header>
      {pendingFile || original ? originalPdf ? <SupplierInvoicePdfPreview source={pendingFile || original} /> : <InvoiceOriginalImage key={original} source={original} name="Fakturans original" /> : <div className="psi-no-original"><FileText size={32} /><p>Original saknas</p></div>}
      <input type="file" ref={fileInput} accept=".pdf,.jpg,.jpeg,.png,.webp" hidden onChange={e => { const f = e.target.files?.[0]; if (f && fileValid(f)) { setPendingFile(f); setUploadError('') } else if (f) setUploadError('Välj PDF eller bild, högst 4 MB.'); e.target.value = '' }} />
      <button type="button" className="gizmo-text-button" disabled={readOnly || uploading || files.length >= 20} onClick={() => fileInput.current?.click()}><Upload size={17} />{files.length ? 'Lägg till bilaga' : 'Välj original'}</button>
      {pendingFile && <p role="status">{pendingFile.name} · {uploading ? 'Laddar upp…' : 'Vald fil, inte uppladdad'}{!uploading && <span className="psi-pending-details">{missing.length > 0 ? `Fyll i ${missing.join(', ')}. ` : ''}Originalet laddas upp när fakturauppgifterna och fördelningen är sparade.</span>}</p>}
      {!pendingFile && files.length > 0 && <p className="psi-linked"><Check size={15} /> Original uppladdat</p>}
      {uploadError && <p role="alert" className="psi-error">{uploadError}<button type="button" className="gizmo-text-button" disabled={uploading || autosave.busy} onClick={() => void upload()}>Försök ladda upp igen</button></p>}
      {files.map(f => <a key={f.id} href={`/api/supplier-invoices/${id}/attachments/${f.id}`} target="_blank" rel="noreferrer">{f.fileName}</a>)}
    </aside>
  const editor = <>
    {adjust && <SupplierCustomerPrice {...adjust} caseId={caseId} invoiceId={id} revision={revision}
      onClose={refresh => { setAdjust(undefined); if (refresh) setPriceVersion(n => n + 1) }} />}
    {priceError && <p role="alert" className="psi-error">{priceError}
      <button type="button" className="gizmo-text-button" onClick={() => { setPriceError(''); setPriceVersion(n => n + 1) }}>Hämta kundpris igen</button>
    </p>}
      <fieldset disabled={readOnly || basisBusy || navigating || !!adjust}>
      <legend className={imported || embedded ? 'sr-only' : undefined}>Fakturauppgifter</legend>
      {!embedded && !imported && <fieldset className="psi-fields"><label>Leverantör<input className={field} maxLength={200} disabled={financialLocked} value={form.supplierName} onChange={e => edit({ ...form, supplierName: e.target.value })} /></label><label>Fakturanummer<input className={field} maxLength={100} disabled={financialLocked} value={form.invoiceNumber} onChange={e => edit({ ...form, invoiceNumber: e.target.value })} /></label><label>Fakturadatum<input className={field} type="date" disabled={financialLocked} value={form.invoiceDate} onChange={e => edit({ ...form, invoiceDate: e.target.value })} /></label><label>Belopp exkl. moms<input className={field} inputMode="decimal" disabled={financialLocked} value={form.net} onChange={e => edit({ ...form, net: e.target.value })} /></label><label>Momsbelopp<input className={field} inputMode="decimal" disabled={financialLocked} value={form.vat} onChange={e => edit({ ...form, vat: e.target.value })} /></label><div className="psi-gross"><small>Totalt inkl. moms</small><strong>{net === null || vat === null ? 'Belopp saknas' : money(invoiceSignedAmount(form, net + vat))}</strong></div></fieldset>}
      {!embedded && !imported && <details><summary>Fakturatyp och rättning</summary><label>Typ<select className={field} value={form.documentKind} disabled={financialLocked} onChange={e => edit({ ...form, documentKind: e.target.value as Form['documentKind'], creditReferenceInvoiceId: null })}><option value="invoice">Faktura</option><option value="credit">Kreditfaktura</option></select></label>{form.documentKind === 'credit' && <label>Krediterar faktura<select className={field} disabled={financialLocked} value={form.creditReferenceInvoiceId ?? ''} onChange={e => edit({ ...form, creditReferenceInvoiceId: e.target.value || null })}><option value="">Ingen referens vald</option>{workspace.invoices.filter(i => i.id !== id && i.documentKind === 'invoice' && i.approvalStatus !== 'void').map(i => <option key={i.id} value={i.id}>{i.supplierName} · {i.invoiceNumber}</option>)}</select></label>}<label>Granskning<select className={field} disabled={financialLocked} value={form.approvalStatus} onChange={e => edit({ ...form, approvalStatus: e.target.value as Form['approvalStatus'] })}><option value="registered">Registrerad</option><option value="approved">Granskad</option><option value="disputed">Bestridd</option><option value="void">Makulerad</option></select></label></details>}
      {!embedded && <div className="psi-allocation-heading"><h3>Momentfördelning <small>exkl. moms</small></h3></div>}
      {!embedded && !imported && (workspace.projectExclusionsAvailable || form.projectExclusions?.length) ? <details className="psi-exclusion"><summary>Avser inte detta projekt{excluded !== 0 ? ` · ${money(excluded)}` : ''}</summary><div className="psi-fields"><label>Belopp utanför projektet exkl. moms<input className={field} inputMode="text" disabled={financialLocked || !workspace.projectExclusionsAvailable} value={form.excluded ?? '0'} onChange={e => edit({ ...form, excluded: e.target.value || '0' })} /></label><label>Vad avser beloppet?<input className={field} maxLength={500} disabled={financialLocked || !workspace.projectExclusionsAvailable} value={form.exclusionDescription ?? ''} onChange={e => edit({ ...form, exclusionDescription: e.target.value })} /></label></div></details> : null}
      {excluded !== 0 && <p className="psi-muted">{money(excluded)} ligger utanför projektets kostnader och kunddebitering. Ingen fördelning till ett annat projekt görs.</p>}
      {!assigned && projectAmount !== 0 && <p className="psi-muted">Gemensam kostnad räknas i projektets utfall, men inte på ett särskilt moment eller ÄTA.</p>}
      {form.rows.some(r => r.caseId !== caseId) && <p className="psi-muted">{money(form.rows.filter(r => r.caseId !== caseId).reduce((sum, r) => sum + (parseSignedInvoiceAmount(r.amount) ?? 0), 0))} är fördelat till andra projekt och lämnas oförändrat.</p>}
      <div className="psi-allocation-wrap"><table className="psi-allocation-table" aria-label="Kostnadsfördelning exklusive moms"><colgroup><col className="psi-description-column" /><col className="psi-target-column" /><col className="psi-category-column" /><col className="psi-amount-column" /><col className="psi-billing-column" /><col className="psi-price-column" /><col className="psi-action-column" /></colgroup><thead><tr><th scope="col">Beskrivning</th><th scope="col">Moment / val / ÄTA</th><th scope="col">Kostnadsslag</th><th scope="col">Belopp</th><th scope="col">Kunddebitering</th><th scope="col">Kundpris<br />inkl. moms</th><th scope="col"><span className="sr-only">Åtgärder</span></th></tr></thead><tbody>{visibleRows.map((row, index) => {
        const placeholder = row === empty
        const oldLink = linked.find(l => l.allocationId === row.id)
        const progress = saved && !needsPricing ? workspace.billingProgress?.[id]?.rows[row.id] : undefined
        const grossOre = progress?.customerGrossOre, entryId = progress?.priceEntryId
        const notice = oldLink ? `Ingår i fakturaunderlag · ${money(oldLink.customerNetOre)} exkl. moms` : protectedIds.has(row.id) ? 'Kopplad till granskad fakturering. Rättning hanteras under Fakturering.' : target(row)?.kind === 'choice' ? 'Val/tillval · kostnadsfördelningen godkänner inte kunddebitering.' : undefined
        return <Fragment key={row.id}><tr className="psi-allocation" data-empty={placeholder || undefined}>
          <td className="psi-description-cell"><label><span className="psi-cell-label">Beskrivning</span><input className={field} maxLength={500} disabled={protectedIds.has(row.id)} value={row.description} onChange={e => updateRow(row, { description: e.target.value })} /></label></td>
          <td><label><span className="psi-cell-label">Moment, val eller ÄTA</span><select aria-label={'Moment eller ÄTA rad ' + (index + 1)} className={field} value={row.changeId ? `change:${row.changeId}` : row.itemId ? `item:${row.itemId}` : ''} disabled={protectedIds.has(row.id)} onChange={e => changeTarget(row, e.target.value)}><option value="">{placeholder ? '' : 'Gemensamt / ej momentfördelat'}</option>{row.itemId && !target(row) && <option value={`item:${row.itemId}`}>Tidigare moment</option>}{row.changeId && !target(row) && <option value={`change:${row.changeId}`}>Tidigare val/tillval eller ÄTA</option>}{([['item', 'Moment'], ['choice', 'Val och tillval'], ['change', 'ÄTA-arbeten']] as const).map(([kind, label]) => workspace.targets.some(t => t.kind === kind) && <optgroup key={kind} label={label}>{workspace.targets.filter(t => t.kind === kind).map(t => <option key={t.id} value={`${kind === 'item' ? 'item' : 'change'}:${t.id}`}>{t.title}</option>)}</optgroup>)}</select></label>
          </td>
          <td><label><span className="psi-cell-label">Kostnadsslag</span><select aria-label={'Kostnadsslag rad ' + (index + 1)} className={field} value={placeholder ? '' : row.category} disabled={protectedIds.has(row.id)} onChange={e => updateRow(row, { category: e.target.value as Row['category'] })}>{placeholder && <option value="" disabled />}{Object.entries(categories).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label></td>
          <td><label><span className="psi-cell-label">Belopp exkl. moms</span><input aria-label={'Momentbelopp rad ' + (index + 1)} className="psi-field sir-amount" inputMode="text" value={row.amount}
            disabled={protectedIds.has(row.id)} onChange={e => updateRow(row, { amount: e.target.value })}
            onKeyDown={event => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
              event.preventDefault()
              if (!row.amount.trim() && remaining && rows.every(r => r === row || parseSignedInvoiceAmount(r.amount) !== null)) {
                updateRow(row, { amount: amountText(remaining) })
              } else event.currentTarget.closest('tbody')?.querySelectorAll<HTMLSelectElement>('.psi-allocation td:nth-child(2) select')[index + 1]?.focus()
            }} /></label></td>
          <td className="psi-billing-cell">{!placeholder && <SupplierRowBillingSelect row={row} candidates={workspace.billingCandidates || []} available={!!workspace.rowBillingAvailable} disabled={protectedIds.has(row.id)} expanded={billingDetailsId === row.id} defaultDescription={row.description || `${form.supplierName} / ${form.invoiceNumber}`} onToggle={() => setBillingDetailsId(billingDetailsId === row.id ? null : row.id)} onChange={value => changeBilling(row, value)} />}</td>
          <td className="psi-price-cell">{!placeholder && <>
            <span className="psi-cell-label">Kundpris inkl. moms</span>
            {grossOre === undefined ? <span>–</span> : !entryId || basisBlocked || protectedIds.has(row.id) ?
              <span>{money(grossOre)}</span> : <button type="button" className="gizmo-text-button" title="Justera kundpris"
                aria-label={'Justera kundpris för ' + (row.description || 'rad ' + (index + 1))}
                onClick={() => setAdjust({ allocationId: row.id, entryId, grossOre })}>
                {money(grossOre)}<Pencil size={14} aria-hidden /></button>}
          </>}</td>
          <td>{!placeholder && rows.length > 1 && <button type="button" className="gizmo-text-button" title="Ta bort fördelning" aria-label="Ta bort fördelning" disabled={protectedIds.has(row.id)} onClick={() => edit({ ...form, rows: form.rows.filter(r => r.id !== row.id) })}><Trash2 size={17} /></button>}</td>
        </tr>{billingDetailsId === row.id && <tr className="psi-billing-detail-row"><td colSpan={7}><label className="psi-description-compact">Beskrivning<input className={field} maxLength={500} disabled={protectedIds.has(row.id)} value={row.description} onChange={e => updateRow(row, { description: e.target.value })} /></label><SupplierRowBillingDetails row={row} candidates={workspace.billingCandidates || []} disabled={protectedIds.has(row.id)} notice={notice} onChange={value => changeBilling(row, value)} />{progress && <section className="psi-billing-progress" aria-label={`Sparad kundfakturering för ${row.description || 'kostnadsdelen'}`}><dl><div><dt>Kvar att debitera</dt><dd>{progress.availableOre === null ? 'Ej fastställt' : money(progress.availableOre)}</dd></div><div><dt>I underlag</dt><dd>{money(progress.reservedOre)}</dd></div><div><dt>Fakturerat netto</dt><dd>{money(progress.invoicedOre)}</dd></div></dl><small>Kundbelopp inklusive arvode, exklusive moms. PDF-underlag är inte en registrerad kundfaktura.</small>{progress.bases.map(b => <div key={b.id} className="psi-billing-reference"><button type="button" className="gizmo-text-button" disabled={!onBasis || !saved || basisBlocked || basisBusy} onClick={() => void reviewBasis(oldLink ? undefined : b.id)}><FileText size={14} />{b.title}</button>{b.invoices.map((i, n) => <span key={`${i.number}:${n}`}>{i.kind === 'credit' ? 'Kredit ' : 'Kundfaktura '}{i.number} · {i.date}</span>)}</div>)}</section>}</td></tr>}</Fragment>
      })}</tbody>
        <tfoot>
          <tr><th colSpan={3} scope="row">Summa</th><td colSpan={4}>{money(projectAmount)}</td></tr>
          <tr className="sir-difference" data-remainder={remaining !== null && remaining !== 0}><th colSpan={3} scope="row">Differens</th><td colSpan={4}>{remaining === null ? '–' : money(remaining)}</td></tr>
        </tfoot>
      </table></div>
      {share !== null && (form.rows.some(r => r.caseId !== caseId) || excluded !== 0) && <p className="psi-muted">Projektets andel exkl. moms: {money(share)}</p>}
      {!embedded && <details className="psi-notes"><summary>Intern anteckning{form.notes.trim() ? ' · finns' : ''}</summary><label>Intern anteckning<textarea className={field} rows={2} maxLength={5000} disabled={imported} value={form.notes} onChange={e => edit({ ...form, notes: e.target.value })} /></label></details>}
    </fieldset>
    {error && <p role="alert" className="psi-error">{error}</p>}
    {detachError && <p role="alert" className="psi-error">{detachError}</p>}
    {onDetach && financialLocked && <p className="psi-muted" id={`psi-detach-unavailable-${id}`}>Projektkopplingen kan inte tas bort eftersom fakturan används i kundfaktureringen.</p>}
    {recoveryLabel && <button type="button" className="gizmo-text-button" disabled={autosave.busy || uploading || basisBusy} onClick={() => void reloadSaved()}><RefreshCw size={17} />{recoveryLabel}</button>}
    <section className="psi-result" aria-label="Sammanfattning och nästa steg">
      {projectAmount === 0 && excluded !== 0 ? <p>Fakturan belastar inte detta projekt.</p>
        : rows.every(row => row.customerBilling?.mode === 'none') ? <p>Intern projektkostnad utan kunddebitering.</p>
        : fixedOnly ? <p>Kostnaden ingår i fast pris och ger ingen extra kunddebitering.</p> : null}
      {blockers && <p id={`psi-next-${id}`} className="psi-next-status">{blockers}</p>}
    </section>
  </>
  if (embedded) return <div className="psi-panel psi-embedded gizmo-workspace">
    <div className="psi-edit">{editor}</div>
    <div className="sir-actions">
      <span role="status">{readOnly ? 'Skrivskyddad' : autosave.error || (autosave.busy || autosave.dirty ?
        formValid ? 'Sparar…' : 'Ofullständig fördelning' : assigned ? 'Fördelad' : 'Att fördela')}</span>
      {autosave.error && !readOnly && <button type="button" disabled={autosave.busy} onClick={() => void autosave.retry()}>Försök igen</button>}
      {form.identityVersion === 0 && <button type="button" disabled={readOnly || !formValid || financialLocked} onClick={() => edit({ ...form, identityVersion: 1 })}>Spara fördelning</button>}
    </div>
  </div>
  return createPortal(<div className="psi-overlay uppdrag-scope sir"><div ref={panel} className="psi-panel gizmo-workspace sir-review" role="dialog" aria-modal="true" aria-labelledby={`psi-title-${id}`}>
    <InvoiceReviewHeader reference={reference} supplier={form.supplierName || pendingFile?.name || 'Ny faktura'}
      titleId={`psi-title-${id}`} onClose={() => void leave()} blocked={uploading || basisBusy || navigating || detaching}
      navigation={<section className="psi-invoice-navigation">{navigation && <nav aria-label="Bläddra mellan leverantörsfakturor"><button type="button" className="gizmo-text-button" aria-label="Föregående faktura" title="Föregående faktura" disabled={!navigation.previous || navigating || uploading || basisBusy || !!pendingFile || more > 0} onClick={() => void navigate(navigation.previous)}><ChevronLeft size={20} /></button><span aria-live="polite">{navigation.position} / {navigation.total}</span><button type="button" className="gizmo-text-button" aria-label="Nästa faktura" title="Nästa faktura" disabled={!navigation.next || navigating || uploading || basisBusy || !!pendingFile || more > 0} onClick={() => void navigate(navigation.next)}><ChevronRight size={20} /></button></nav>}<button type="button" className="gizmo-text-button" aria-label={originalOpen ? 'Dölj original' : 'Visa original'} title={originalOpen ? 'Dölj original' : 'Visa original'} aria-expanded={originalOpen} aria-controls={`psi-original-${id}`} onClick={() => setOriginalOpen(value => !value)}>{originalOpen ? <PanelRightClose size={19} /> : <PanelRightOpen size={19} />}<span>Original</span></button></section>} />
    <div ref={body} className={`psi-panel-body${originalOpen ? '' : ' psi-original-hidden'}`} style={{ '--psi-edit-share': `${editShare}%` } as CSSProperties}>
    <div className="psi-edit">
      {imported && <section className="sir-review-body psi-facts"><InvoiceReviewFields fields={[
        ['Fakturadatum', form.invoiceDate], ['Förfallodatum', form.dueDate], ['Fakturanummer', form.invoiceNumber],
        ['Exkl. moms', net === null ? null : money(invoiceSignedAmount(form, net))],
        ['Moms', vat === null ? null : money(invoiceSignedAmount(form, vat))],
        ['Totalt inkl. moms', net === null || vat === null ? null : money(importedFile?.grossOre ?? invoiceSignedAmount(form, net + vat))],
      ]} /></section>}
      {projectSection}
      {editor}
    </div>
    {originalOpen && <div className="psi-splitter" role="separator" aria-label="Bredd på fakturauppgifter" aria-orientation="vertical" aria-valuemin={35} aria-valuemax={65} aria-valuenow={editShare} tabIndex={0} onKeyDown={e => {
      if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) { e.preventDefault(); setEditShare(value => e.key === 'Home' ? 35 : e.key === 'End' ? 65 : Math.max(35, Math.min(65, value + (e.key === 'ArrowLeft' ? -2 : 2)))) }
    }} onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId) }} onPointerMove={e => {
      if (!e.currentTarget.hasPointerCapture(e.pointerId) || !body.current) return
      const rect = body.current.getBoundingClientRect()
      setEditShare(Math.round(Math.max(35, Math.min(65, (e.clientX - rect.left) / rect.width * 100))))
    }} onPointerUp={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId) }} />}
    {originalPane}</div>
    <footer className="psi-panel-footer">
      {form.identityVersion === 0 && <button type="button" className="gizmo-button" disabled={readOnly || !formValid || financialLocked || basisBusy || uploading} onClick={() => edit({ ...form, identityVersion: 1 })}>Spara fördelning</button>}
      <div role="status" aria-live="polite">{uploading ? 'Laddar upp original…' : autosave.busy ? 'Sparar…' : uploadError || autosave.error || (pendingFile && missing.length ? `Inte uppladdad. Saknas: ${missing.join(', ')}.` : autosave.dirty ? valid(form) ? 'Väntar på sparning…' : 'Fyll i leverantör, nummer, datum och giltiga belopp. Inte sparat.' : pendingFile ? 'Filen väntar på uppladdning.' : autosave.revision() ? 'Sparat' : 'Nytt utkast')}{!autosave.local && <strong> Kan inte lagra lokalt. Lämna inte sidan.</strong>}{autosave.error && <button type="button" className="gizmo-text-button" onClick={() => void autosave.retry()}>Försök igen</button>}</div>
      <div>
        {onDetach && <button type="button" className="gizmo-text-button" disabled={financialLocked || detaching || navigating}
          aria-describedby={financialLocked ? `psi-detach-unavailable-${id}` : undefined} onClick={() => void onDetach()}><Unlink size={17} aria-hidden="true" />{detaching ? 'Kopplar loss…' : 'Koppla loss från projektet'}</button>}
        <button type="button" className="gizmo-text-button" disabled={uploading || basisBusy || detaching} onClick={() => void leave()}>Stäng</button>{more > 0 && <button type="button" className="gizmo-button" disabled={uploading || !!pendingFile || !autosave.revision() || basisBusy} onClick={() => void leave(true)}>Nästa fil ({more})</button>}
      </div>
    </footer>
    </div></div>, document.body)
}
