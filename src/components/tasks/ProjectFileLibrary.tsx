'use client'

import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Check, ChevronRight, Download, ExternalLink, FileText, Folder, FolderInput, FolderPlus, Loader2, Pencil, RefreshCw, Search, Trash2, Upload, X } from 'lucide-react'
import ActionCaseImageViewer, { ActionCaseAttachmentImage } from './ActionCaseImageViewer'
import SupplierInvoicePdfPreview from './SupplierInvoicePdfPreview'
import { useProjectSaveProtection } from './ProjectSaveProtection'
import { projectFilePilotView } from '@/lib/action-cases/projectNavigation'
import { libraryName, libraryUpload, PROJECT_FILE_CHUNK_BYTES, PROJECT_FILE_MAX_BYTES, type LibraryCommand, type LibraryEntry, type LibraryListing, type LibrarySetup } from '@/lib/action-cases/projectFileLibrary'
import './project-file-library.css'

type Editor = { kind: 'folder' | 'rename' | 'delete' | 'move'; entry?: LibraryEntry }
const isImage = (entry: LibraryEntry) => /^image\/(jpeg|png|webp)$/.test(entry.contentType)
const sizeText = (size: number) => size < 1024 * 1024 ? `${Math.ceil(size / 1024)} kB` : `${(size / 1024 / 1024).toLocaleString('sv-SE', { maximumFractionDigits: 1 })} MB`

function ProjectPdfDialog({ name, source, onClose }: { name: string; source: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null), close = useRef<HTMLButtonElement>(null), titleId = useId()
  useEffect(() => {
    const element = dialog.current
    if (!element) return
    const previous = document.activeElement as HTMLElement | null
    element.showModal()
    close.current?.focus()
    return () => { element.close(); previous?.focus() }
  }, [])
  return <dialog ref={dialog} className="gfl-dialog gfl-pdf-dialog" aria-labelledby={titleId} onCancel={event => { event.preventDefault(); onClose() }}>
    <header>
      <h3 id={titleId}>{name}</h3>
      <div className="gfl-actions">
        <a href={`${source}&download=1`} title="Ladda ned PDF" aria-label="Ladda ned PDF"><Download size={18} /></a>
        <button ref={close} type="button" title="Stäng PDF" aria-label="Stäng PDF" onClick={onClose}><X size={18} /></button>
      </div>
    </header>
    <SupplierInvoicePdfPreview source={source} label={name} maxBytes={PROJECT_FILE_MAX_BYTES} />
  </dialog>
}

export default function ProjectFileLibrary({ caseId, active = true, onBusyChange }: { caseId: string; active?: boolean; onBusyChange?: (busy: boolean) => void }) {
  const endpoint = `/api/action-cases/${caseId}/file-library`
  const [listing, setListing] = useState<LibraryListing | null>(null), [error, setError] = useState('')
  const [setup, setSetup] = useState<LibrarySetup | null>(null)
  const [loading, setLoading] = useState(false), [busy, setBusy] = useState(false), [progress, setProgress] = useState('')
  const [query, setQuery] = useState(''), [openedId, setOpenedId] = useState('')
  const [pdfPreview, setPdfPreview] = useState<LibraryEntry | null>(null)
  const [editor, setEditor] = useState<Editor | null>(null), [name, setName] = useState(''), [editorError, setEditorError] = useState('')
  const [destination, setDestination] = useState<LibraryListing | null>(null)
  const gate = useRef(false), request = useRef(0), mounted = useRef(true), input = useRef<HTMLInputElement>(null), dialog = useRef<HTMLDialogElement>(null)
  const folderId = listing?.folder.id
  const pendingName = !!editor && ['rename', 'folder'].includes(editor.kind) && name !== (editor.entry?.name ?? '')
  useProjectSaveProtection({ label: 'Projektfiler (pilot)', pending: busy || pendingName, view: projectFilePilotView, detail: busy ? 'En filåtgärd pågår.' : 'Ett fil- eller mappnamn är inte sparat.' })
  useEffect(() => { onBusyChange?.(busy); return () => onBusyChange?.(false) }, [busy, onBusyChange])
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const read = useCallback(async (id?: string) => {
    const response = await fetch(endpoint + (id ? `?folder=${encodeURIComponent(id)}` : ''), { cache: 'no-store', signal: AbortSignal.timeout(45000) })
    const body = await response.json()
    if (!response.ok) throw new Error(body.error || 'Fillistan kunde inte hämtas.')
    return body as LibraryListing | LibrarySetup
  }, [endpoint])
  const load = useCallback(async (id?: string) => {
    const version = ++request.current
    setLoading(true)
    try {
      const next = await read(id)
      if (mounted.current && version === request.current) {
        setListing('setupRequired' in next ? null : next)
        setSetup('setupRequired' in next ? next : null)
        setError(''); setQuery('')
      }
    }
    catch (failure) { if (mounted.current && version === request.current) setError(failure instanceof Error ? failure.message : 'Fillistan kunde inte hämtas.') }
    finally { if (mounted.current && version === request.current) setLoading(false) }
  }, [read])
  useEffect(() => { if (active) void load() }, [active, load])
  useEffect(() => {
    if (!editor || !dialog.current) return
    const element = dialog.current
    const previous = document.activeElement as HTMLElement | null
    element.showModal()
    element.querySelector<HTMLInputElement>('input')?.focus()
    return () => { element.close(); previous?.focus() }
  }, [editor])
  async function send(command: LibraryCommand | { operation: 'initialize' }) {
    const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(command), signal: AbortSignal.timeout(45000) })
    const result = await response.json()
    if (!response.ok) throw new Error(result.error || 'Åtgärden kunde inte bekräftas. Uppdatera listan innan du försöker igen.')
    return result
  }
  async function initialize() {
    if (!setup || setup.readOnly || gate.current) return
    gate.current = true; setBusy(true); setError('')
    try { await send({ operation: 'initialize' }); await load() }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Projektmappen kunde inte skapas.') }
    finally { gate.current = false; setBusy(false) }
  }
  async function chooseDestination(id?: string) {
    setDestination(null); setLoading(true)
    try {
      const next = await read(id)
      if ('setupRequired' in next) throw new Error('Projektmappen saknas.')
      setDestination(next)
    } catch (failure) { setEditorError(failure instanceof Error ? failure.message : 'Mappen kunde inte hämtas.') }
    finally { setLoading(false) }
  }
  function edit(value: Editor) {
    setEditorError(''); setName(value.entry?.name ?? ''); setEditor(value)
    if (value.kind === 'move') void chooseDestination()
  }
  function closeEditor() { if (!gate.current) { setEditor(null); setEditorError('') } }
  async function save() {
    if (!editor || !listing || gate.current) return
    setEditorError('')
    let command: LibraryCommand
    try {
      if (editor.kind === 'folder') command = { operation: 'folder', parentId: listing.folder.id, name: libraryName(name) }
      else if (editor.kind === 'rename') command = { operation: 'rename', id: editor.entry!.id, etag: editor.entry!.etag, name: libraryName(name) }
      else if (editor.kind === 'delete') command = { operation: 'delete', id: editor.entry!.id, etag: editor.entry!.etag, confirmed: true }
      else { if (!destination) return; command = { operation: 'move', id: editor.entry!.id, etag: editor.entry!.etag, parentId: destination.folder.id } }
    } catch { setEditorError('Ange ett giltigt namn utan snedstreck eller andra otillåtna tecken.'); return }
    gate.current = true; setBusy(true)
    try { await send(command); setEditor(null); await load(listing.folder.id) }
    catch (failure) { setEditorError(failure instanceof Error ? failure.message : 'Åtgärden kunde inte bekräftas.') }
    finally { gate.current = false; setBusy(false) }
  }
  async function upload(files: File[]) {
    if (!listing || listing.readOnly || gate.current || !files.length) return
    const parentId = listing.folder.id
    gate.current = true; setBusy(true); setError('')
    try {
      for (let index = 0; index < files.length; index++) {
        const file = files[index], meta = libraryUpload(file.name, file.size, file.type)
        const result = await send({ operation: 'upload', parentId, ...meta })
        for (let offset = 0; offset < file.size; offset += PROJECT_FILE_CHUNK_BYTES) {
          const end = Math.min(file.size, offset + PROJECT_FILE_CHUNK_BYTES)
          setProgress(`${index + 1}/${files.length} · ${file.name} · ${Math.round(offset / file.size * 100)} %`)
          const response = await fetch(result.upload.url, { method: 'PUT', body: file.slice(offset, end),
            headers: { 'Content-Range': `bytes ${offset}-${end - 1}/${file.size}` }, signal: AbortSignal.timeout(120000), credentials: 'omit', redirect: 'error' })
          if (!response.ok || (end < file.size ? response.status !== 202 : ![200, 201].includes(response.status))) throw new Error(`Uppladdningen av ${file.name} kunde inte bekräftas. Uppdatera listan innan du försöker igen.`)
        }
      }
      await load(parentId)
    } catch (failure) { setError(failure instanceof Error && !/^FILE_LIBRARY_/.test(failure.message) ? failure.message : 'Välj en bild, PDF, Word-, Excel- eller textfil, högst 25 MB.'); }
    finally { gate.current = false; setBusy(false); setProgress(''); if (input.current) input.current.value = '' }
  }
  const fileUrl = (id: string) => `${endpoint}?file=${encodeURIComponent(id)}`
  function openEntry(entry: LibraryEntry) {
    if (entry.kind === 'folder') void load(entry.id)
    else if (isImage(entry)) setOpenedId(entry.id)
    else if (entry.contentType === 'application/pdf') setPdfPreview(entry)
    else window.open(fileUrl(entry.id), '_blank', 'noopener,noreferrer')
  }
  const entries = listing?.entries.filter(entry => entry.name.toLocaleLowerCase('sv-SE').includes(query.toLocaleLowerCase('sv-SE'))) ?? []
  const images = entries.filter(isImage).map(file => ({ id: file.id, title: null, fileName: file.name }))
  const moveAllowed = destination && destination.folder.id !== folderId && !destination.breadcrumbs.some(entry => entry.id === editor?.entry?.id)
  return <section className="gizmo-file-library" aria-label="Projektets arbetsfiler" aria-busy={loading || busy}>
    <header className="gfl-toolbar">
      <label className="gfl-search"><Search size={17} aria-hidden="true" /><input aria-label="Sök i aktuell mapp" value={query} onChange={event => setQuery(event.target.value)} placeholder="Sök i mappen" /></label>
      <div className="gfl-tools">
        <button type="button" title="Uppdatera fillistan" aria-label="Uppdatera fillistan" disabled={busy || loading} onClick={() => void load(folderId)}><RefreshCw size={17} className={loading ? 'animate-spin' : ''} /></button>
        <button type="button" title="Ny mapp" disabled={!listing || listing.readOnly || busy || loading} onClick={() => edit({ kind: 'folder' })}><FolderPlus size={17} /><span>Ny mapp</span></button>
        <button type="button" className="gfl-primary" disabled={!listing || listing.readOnly || busy || loading} onClick={() => input.current?.click()}><Upload size={17} />Ladda upp</button>
        <input ref={input} type="file" multiple hidden accept=".pdf,.jpg,.jpeg,.png,.webp,.heic,.heif,.doc,.docx,.xls,.xlsx,.txt" onChange={event => void upload(Array.from(event.target.files ?? []))} />
      </div>
    </header>
    <nav className="gfl-breadcrumbs" aria-label="Mappsökväg">{listing?.breadcrumbs.map((entry, index) => <span key={entry.id}>{index > 0 && <ChevronRight size={14} aria-hidden="true" />}<button type="button" disabled={busy || loading} aria-current={index === listing.breadcrumbs.length - 1 ? 'page' : undefined} onClick={() => void load(entry.id)}>{index === 0 ? 'Projektfiler' : entry.name}</button></span>)}</nav>
    <div className="gfl-status" role="status">{busy ? <><Loader2 size={15} className="animate-spin" />{progress || 'Sparar…'}</> : listing ? <><Check size={15} />{listing.readOnly ? 'Skrivskyddat' : 'Uppdaterad'} · {new Date(listing.checkedAt).toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit' })} · SharePoint</> : loading ? 'Hämtar projektfiler…' : null}</div>
    {error && <p role="alert" className="gfl-error">{error}</p>}
    {setup ? <div className="gfl-empty"><p>Projektmappen är inte skapad.</p>{!setup.readOnly && <button className="gfl-primary mt-3" type="button" disabled={busy || loading} onClick={() => void initialize()}><FolderPlus size={17} />Skapa projektmapp</button>}</div> : <div className="gfl-drop" onDragOver={event => { if (event.dataTransfer.types.includes('Files')) event.preventDefault() }} onDrop={event => { event.preventDefault(); void upload(Array.from(event.dataTransfer.files)) }}>
      <table><thead><tr><th scope="col">Namn</th><th scope="col" className="gfl-modified">Ändrad</th><th scope="col" className="gfl-size">Storlek</th><th scope="col"><span className="sr-only">Åtgärder</span></th></tr></thead>
        <tbody>{entries.map(entry => <tr key={entry.id} data-file-id={entry.id}>
          <td><button type="button" className="gfl-entry" aria-label={entry.name} disabled={busy || loading} onClick={() => openEntry(entry)}>
            {entry.kind === 'folder' ? <Folder size={20} className="gfl-folder-icon" /> : isImage(entry) ? <span className="gfl-thumbnail"><ActionCaseAttachmentImage caseId={caseId} src={fileUrl(entry.id)} file={{ id: entry.id, title: null, fileName: entry.name }} /></span> : <FileText size={20} />}
            <span title={entry.name}>{entry.name}</span>
          </button></td>
          <td className="gfl-modified">{entry.modifiedAt ? new Date(entry.modifiedAt).toLocaleDateString('sv-SE') : '—'}</td>
          <td className="gfl-size">{entry.kind === 'file' ? sizeText(entry.size) : '—'}</td>
          <td><div className="gfl-actions">{entry.kind === 'file' && <a href={fileUrl(entry.id) + '&download=1'} title={`Ladda ned ${entry.name}`} aria-label={`Ladda ned ${entry.name}`}><Download size={16} /></a>}
            <button type="button" disabled={listing?.readOnly || busy || loading} onClick={() => edit({ kind: 'rename', entry })} title={`Byt namn på ${entry.name}`} aria-label={`Byt namn på ${entry.name}`}><Pencil size={16} /></button>
            <button type="button" disabled={listing?.readOnly || busy || loading} onClick={() => edit({ kind: 'move', entry })} title={`Flytta ${entry.name}`} aria-label={`Flytta ${entry.name}`}><FolderInput size={16} /></button>
            {entry.kind === 'file' && listing?.canDelete !== false && <button type="button" disabled={listing?.readOnly || busy || loading} onClick={() => edit({ kind: 'delete', entry })} title={`Ta bort ${entry.name}`} aria-label={`Ta bort ${entry.name}`}><Trash2 size={16} /></button>}
          </div></td>
        </tr>)}</tbody>
      </table>
      {listing && !entries.length && <p className="gfl-empty">{query ? 'Inga filer matchar sökningen.' : 'Mappen är tom.'}</p>}
    </div>}
    {listing && <footer className="gfl-footer"><span>{entries.length} objekt</span><a href={listing.folder.webUrl} target="_blank" rel="noreferrer"><ExternalLink size={15} />Öppna i SharePoint</a></footer>}
    {openedId && <ActionCaseImageViewer caseId={caseId} images={images} openedId={openedId} onOpen={setOpenedId} onClose={() => setOpenedId('')} urlForFile={fileUrl} />}
    {pdfPreview && <ProjectPdfDialog name={pdfPreview.name} source={fileUrl(pdfPreview.id)} onClose={() => setPdfPreview(null)} />}
    {editor && <dialog ref={dialog} className="gfl-dialog" onCancel={event => { event.preventDefault(); closeEditor() }}>
      <form onSubmit={event => { event.preventDefault(); void save() }}>
        <header><h3>{({ folder: 'Ny mapp', rename: 'Byt namn', delete: 'Ta bort fil', move: 'Flytta' })[editor.kind]}</h3><button type="button" disabled={busy} onClick={closeEditor} aria-label="Stäng dialog"><X size={18} /></button></header>
        {editor.kind === 'folder' || editor.kind === 'rename' ? <label>Namn<input autoFocus aria-label="Namn" value={name} onChange={event => setName(event.target.value)} maxLength={180} required /></label> : null}
        {editor.kind === 'delete' && <p>Ta bort <strong>{editor.entry?.name}</strong> från SharePoint och de datorer som synkroniserar filen?</p>}
        {editor.kind === 'move' && <><p className="gfl-dialog-file">{editor.entry?.name}</p><nav className="gfl-breadcrumbs" aria-label="Målmapp">{destination?.breadcrumbs.map((entry, index) => <button key={entry.id} type="button" disabled={busy || loading} onClick={() => void chooseDestination(entry.id)}>{index === 0 ? 'Projektfiler' : entry.name}</button>)}</nav>
          {loading && <p role="status">Hämtar mappar…</p>}
          <div className="gfl-destinations">{destination?.entries.filter(entry => entry.kind === 'folder' && entry.id !== editor.entry?.id).map(entry => <button key={entry.id} type="button" disabled={busy || loading} onClick={() => void chooseDestination(entry.id)}><Folder size={18} />{entry.name}<ChevronRight size={15} /></button>)}</div>
          {destination && !moveAllowed && <p className="gfl-hint">Välj en annan mapp.</p>}</>}
        {editorError && <p role="alert" className="gfl-error">{editorError}</p>}
        <footer><button type="button" disabled={busy} onClick={closeEditor}>Avbryt</button><button type="submit" className="gfl-primary" disabled={busy || loading || (editor.kind === 'move' && !moveAllowed)}>{busy && <Loader2 className="animate-spin" size={16} />}{editor.kind === 'delete' ? 'Ta bort fil' : editor.kind === 'move' ? 'Flytta hit' : 'Spara'}</button></footer>
      </form>
    </dialog>}
  </section>
}
