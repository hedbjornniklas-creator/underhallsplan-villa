'use client'

import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight, Download, Ellipsis, ExternalLink, FileText, Folder, FolderPlus, Image as ImageIcon, ListFilter, RefreshCw, Search, X } from 'lucide-react'
import type { ActionCaseAttachmentView, ActionCaseView } from '@/lib/action-cases/contracts'
import { isImageAttachment } from '@/lib/action-cases/attachmentImages'
import { drawingKey, nativeFolderTrail, type NativeFileCommand, type NativeFileIndex, type NativeFilePlacement, type NativeFolder } from '@/lib/action-cases/nativeProjectFiles'
import { ActionCaseAttachmentImage, actionCaseImageUrl } from './ActionCaseImageViewer'
import SupplierInvoicePdfPreview from './SupplierInvoicePdfPreview'
import './project-file-library.css'
import './native-project-files.css'

type Editor = { kind: 'create' | 'rename' | 'remove-empty' | 'move' | 'drawing'; file?: ActionCaseAttachmentView }
const empty: NativeFileIndex = { folders: [], files: [] }
const order = new Intl.Collator('sv-SE', { numeric: true, sensitivity: 'base' })
const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm' })
const size = new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 1 })
const fileTitle = (file: ActionCaseAttachmentView) => file.title || file.fileName
const isPdf = (file: ActionCaseAttachmentView) => file.contentType === 'application/pdf'
const isPreviewable = (file: ActionCaseAttachmentView) => isPdf(file) || isImageAttachment(file)
const formatSize = (bytes: number) => !Number.isFinite(bytes) || bytes < 0 ? '–' :
  bytes >= 1_000_000 ? `${size.format(bytes / 1_000_000)} MB` : bytes >= 1000 ? `${size.format(bytes / 1000)} kB` : `${size.format(bytes)} B`

export async function writeNativeFile(caseId: string, command: NativeFileCommand): Promise<{ folderId?: string }> {
  const res = await fetch(`/api/action-cases/${caseId}/native-files`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(command) })
  const body = await res.json()
  if (!res.ok) throw new Error(body.error || 'Det gick inte att spara. Försök igen.')
  return body
}

function FileDialog({ title, children, onClose, previewActions, onKeyDown }: {
  title: string; children: ReactNode; onClose: () => void; previewActions?: ReactNode; onKeyDown?: (event: KeyboardEvent<HTMLDialogElement>) => void
}) {
  const ref = useRef<HTMLDialogElement>(null), id = useId()
  useEffect(() => {
    const element = ref.current!, active = document.activeElement as HTMLElement | null
    element.showModal()
    return () => { element.close(); if (active?.isConnected) active.focus() }
  }, [])
  return <dialog ref={ref} className={`gfl-dialog gnf-dialog${previewActions ? ' gfl-pdf-dialog gnf-preview' : ''}`} aria-labelledby={id} onCancel={e => { e.preventDefault(); onClose() }} onKeyDown={onKeyDown}>
    <header><h3 id={id}>{title}</h3>{previewActions}<button className="gnf-close" type="button" title="Stäng" aria-label="Stäng" onClick={onClose}><X size={17} /></button></header>
    {children}
  </dialog>
}

function FilePreview({ files, position, caseId, onSelect, onClose }: {
  files: ActionCaseAttachmentView[]; position: number; caseId: string; onSelect: (id: string) => void; onClose: () => void
}) {
  const file = files[position], prev = files[position - 1], next = files[position + 1]
  const source = actionCaseImageUrl(caseId, file.id), pdf = isPdf(file)
  function onKeyDown(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable=true]')) return
    const neighbor = event.key === 'ArrowLeft' ? prev : event.key === 'ArrowRight' ? next : null
    if (neighbor) { event.preventDefault(); onSelect(neighbor.id) }
  }
  return <FileDialog title={fileTitle(file)} onClose={onClose} onKeyDown={onKeyDown} previewActions={<div className="gnf-preview-actions">
    <nav aria-label="Bläddra mellan filer">
      <button type="button" title="Föregående fil" aria-label="Föregående fil" disabled={!prev} onClick={() => prev && onSelect(prev.id)}><ChevronLeft size={18} /></button>
      <span className="gnf-preview-position" aria-live="polite">Fil {position + 1} / {files.length}</span>
      <button type="button" title="Nästa fil" aria-label="Nästa fil" disabled={!next} onClick={() => next && onSelect(next.id)}><ChevronRight size={18} /></button>
    </nav>
    {!pdf && <a href={source} target="_blank" rel="noreferrer" title="Öppna original" aria-label="Öppna original"><ExternalLink size={17} /></a>}
    <a href={`${source}?download=1`} title="Ladda ned fil" aria-label="Ladda ned fil"><Download size={17} /></a>
  </div>}>
    {pdf ? <SupplierInvoicePdfPreview key={file.id} source={source} label={fileTitle(file)} maxBytes={25 * 1024 * 1024} />
      : <div className="gnf-preview-image"><ActionCaseAttachmentImage key={file.id} caseId={caseId} file={file} eager /></div>}
  </FileDialog>
}

function FileEditor({ editor, folderId, folders, placements, onSave, onClose }: {
  editor: Editor; folderId: string | null; folders: Map<string, NativeFolder>; placements: Map<string, NativeFilePlacement>
  onSave: (command: NativeFileCommand) => Promise<void>; onClose: () => void
}) {
  const entry = editor.file ? placements.get(editor.file.id) : undefined
  const [name, setName] = useState(editor.kind === 'rename' && folderId ? folders.get(folderId)?.name ?? '' : '')
  const [destination, setDestination] = useState(entry?.folder_id ?? '')
  const [drawingNumber, setDrawingNumber] = useState(entry?.drawing_number ?? ''), [revision, setRevision] = useState(entry?.revision ?? '')
  const [isCurrent, setCurrent] = useState(entry?.is_current ?? false)
  const [saving, setSaving] = useState(false), [error, setError] = useState('')
  const current = drawingNumber.trim() ? [...placements.values()].find(record => record.is_current && drawingKey(record.drawing_number ?? '') === drawingKey(drawingNumber)) : undefined
  const close = () => { if (!saving) onClose() }
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (saving) return
    let command: NativeFileCommand
    if (editor.kind === 'create' || editor.kind === 'rename') command = { kind: editor.kind, folderId, name }
    else if (editor.kind === 'remove-empty' && folderId) command = { kind: editor.kind, folderId }
    else if (editor.kind === 'move' && editor.file) command = { kind: editor.kind, folderId: destination || null, attachmentId: editor.file.id }
    else if (editor.kind === 'drawing' && editor.file) command = { kind: editor.kind, drawingNumber, revision: drawingNumber.trim() ? revision : '', isCurrent: Boolean(drawingNumber.trim()) && isCurrent, attachmentId: editor.file.id, expectedCurrentId: current?.attachment_id ?? null }
    else return
    setSaving(true); setError('')
    try { await onSave(command) }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Ändringen kunde inte sparas.'); setSaving(false) }
  }
  const title = { create: 'Ny mapp', rename: 'Byt namn på mapp', 'remove-empty': 'Ta bort tom mapp', move: 'Flytta till mapp', drawing: 'Ritning och revision' }[editor.kind]
  return <FileDialog title={title} onClose={close}>
    <form className="gnf-editor" onSubmit={submit}>
      {editor.file && <p className="gfl-dialog-file">{fileTitle(editor.file)}</p>}
      {(editor.kind === 'create' || editor.kind === 'rename') && <label>Mappnamn<input autoFocus required maxLength={100} value={name} onChange={e => setName(e.target.value)} /></label>}
      {editor.kind === 'move' && <label>Mapp<select autoFocus value={destination} onChange={e => setDestination(e.target.value)}><option value="">Bilder och filer</option>{[...folders.values()].map(folder => ({ id: folder.id, name: nativeFolderTrail(folders, folder.id).map(part => part.name).join(' / ') })).sort((a, b) => order.compare(a.name, b.name)).map(folder => <option key={folder.id} value={folder.id}>{folder.name}</option>)}</select></label>}
      {editor.kind === 'remove-empty' && <p>Ta bort mappen {folders.get(folderId ?? '')?.name}?</p>}
      {editor.kind === 'drawing' && <>
        <label>Ritningsnummer<input autoFocus maxLength={80} value={drawingNumber} onChange={e => { setDrawingNumber(e.target.value); if (drawingKey(e.target.value) !== drawingKey(entry?.drawing_number ?? '')) setCurrent(false) }} /></label>
        <label>Revision<input maxLength={40} disabled={!drawingNumber.trim()} value={revision} onChange={e => setRevision(e.target.value)} /></label>
        <label className="gnf-checkbox"><input type="checkbox" disabled={!drawingNumber.trim()} checked={Boolean(drawingNumber.trim()) && isCurrent} onChange={e => setCurrent(e.target.checked)} />Markera som aktuell</label>
        {isCurrent && current && current.attachment_id !== editor.file?.id && <p role="status">Ersätter nuvarande revision{current.revision ? ` (${current.revision})` : ''}. Den tidigare filen behålls.</p>}
      </>}
      {error && <p className="gfl-error" role="alert">{error}</p>}
      <footer><button type="button" disabled={saving} onClick={close}>Avbryt</button><button type="submit" className="gfl-primary" disabled={saving}>{saving ? 'Sparar…' : editor.kind === 'remove-empty' ? 'Ta bort mapp' : 'Spara'}</button></footer>
    </form>
  </FileDialog>
}

export default function NativeProjectFiles({ project, active, busy, folderId, refreshKey, onFolder, onAccess, onDelete, beforeList }: {
  project: ActionCaseView; active: boolean; busy: boolean; folderId: string | null; refreshKey: number
  onFolder: (folder: string | null) => void; onAccess: (id: string, people: string[]) => void; onDelete: (id: string) => void
  beforeList?: ReactNode
}) {
  const [index, setIndex] = useState<NativeFileIndex>(empty), [loading, setLoading] = useState(true), [loadError, setLoadError] = useState('')
  const [refresh, setRefresh] = useState(0), [query, setQuery] = useState(''), [sort, setSort] = useState('new'), [currentOnly, setCurrentOnly] = useState(false)
  const [editor, setEditor] = useState<Editor | null>(null), [previewId, setPreviewId] = useState<string | null>(null)
  const [drawingFilter, setDrawingFilter] = useState<string | null>(null), [menu, setMenu] = useState<string | null>(null)
  const closed = project.status === 'completed' || project.status === 'cancelled'
  const folders = useMemo(() => new Map(index.folders.map(folder => [folder.id, folder])), [index.folders])
  const placements = useMemo(() => new Map(index.files.map(file => [file.attachment_id, file])), [index.files])
  const trail = nativeFolderTrail(folders, folderId), currentFolder = trail.at(-1), folder = currentFolder?.id ?? null
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const allFolders = !!(terms.length || drawingFilter || currentOnly)
  const subfolders = index.folders.filter(item => (item.parent_id === folder && !allFolders) || (terms.length > 0 && !currentOnly && !drawingFilter && terms.every(term => item.name.toLowerCase().includes(term)))).sort((a, b) => order.compare(a.name, b.name))
  const files = project.attachments.filter(file => {
    const placement = placements.get(file.id), drawing = placement?.drawing_number ?? ''
    if (currentOnly && !placement?.is_current) return false
    if (drawingFilter && drawingKey(drawing) !== drawingKey(drawingFilter)) return false
    if (!allFolders && (placement?.folder_id ?? null) !== folder) return false
    const haystack = [fileTitle(file), file.fileName, drawing, placement?.revision ?? ''].join(' ').toLowerCase()
    return terms.every(term => haystack.includes(term))
  }).sort((a, b) => (sort === 'name' ? 0 : sort === 'old' ? a.createdAt.localeCompare(b.createdAt) : b.createdAt.localeCompare(a.createdAt)) || order.compare(fileTitle(a), fileTitle(b)) || a.id.localeCompare(b.id))
  const previewFiles = files.filter(isPreviewable)
  const previewPosition = previewFiles.findIndex(file => file.id === previewId)
  const url = (id: string) => actionCaseImageUrl(project.id, id)
  const canOrganize = !busy && !closed && !loading && !loadError

  useEffect(() => {
    if (!active) return
    const abort = new AbortController()
    async function read() {
      setLoading(true); setLoadError('')
      try {
        const res = await fetch(`/api/action-cases/${project.id}/native-files`, { signal: abort.signal, cache: 'no-store' })
        const body = await res.json()
        if (!res.ok) throw new Error(body.error || 'Det gick inte att hämta mapparna.')
        if (!abort.signal.aborted) setIndex(body)
      } catch (error) {
        if (!abort.signal.aborted) setLoadError(error instanceof Error ? error.message : 'Det gick inte att hämta mapparna.')
      } finally { if (!abort.signal.aborted) setLoading(false) }
    }
    void read()
    return () => abort.abort()
  }, [active, project.id, refresh, refreshKey])

  const enter = (id: string | null) => { setQuery(''); setCurrentOnly(false); setDrawingFilter(null); setMenu(null); onFolder(id) }
  const save = async (command: NativeFileCommand) => {
    const result = await writeNativeFile(project.id, command)
    setEditor(null); setMenu(null)
    if (result.folderId) enter(result.folderId)
    else if (command.kind === 'remove-empty') enter(currentFolder?.parent_id ?? null)
    setRefresh(n => n + 1)
  }
  if (!active) return null
  return <section className="gizmo-file-library gnf" aria-label="Gizmos filer">
    <div className="gnf-toolbar">
      <div className="gnf-path">
        <nav className="gfl-breadcrumbs" aria-label="Mapp i Bilder och filer">
          <button type="button" onClick={() => enter(null)} aria-current={!folder ? 'location' : undefined}><Folder size={15} aria-hidden="true" />Alla mappar</button>
          {trail.map(part => <span key={part.id}><ChevronRight size={14} aria-hidden="true" /><button type="button" aria-current={part.id === folder ? 'location' : undefined} onClick={() => enter(part.id)}>{part.name}</button></span>)}
        </nav>
        {folder && <details className="gnf-menu"><summary title="Mappåtgärder" aria-label="Mappåtgärder"><Ellipsis size={17} /></summary><div>
          <button type="button" disabled={!canOrganize} onClick={() => setEditor({ kind: 'rename' })}>Byt namn</button>
          <button type="button" disabled={!canOrganize} onClick={() => setEditor({ kind: 'remove-empty' })}>Ta bort tom mapp</button>
        </div></details>}
      </div>
      <label className="gfl-search"><Search size={16} /><input type="search" aria-label="Sök filer i projektet" placeholder="Sök i projektet" value={query} onChange={e => setQuery(e.target.value)} /></label>
      <div className="gfl-tools gnf-tools">
        <select aria-label="Sortera filer" value={sort} onChange={e => setSort(e.target.value)}><option value="new">Nyaste först</option><option value="old">Äldst först</option><option value="name">Namn A–Ö</option></select>
        <button type="button" aria-pressed={currentOnly} aria-label="Aktuella ritningar" title="Aktuella ritningar" onClick={() => setCurrentOnly(value => !value)}><ListFilter size={16} aria-hidden="true" /><span>Aktuella ritningar</span></button>
        <button type="button" title="Uppdatera fillistan" aria-label="Uppdatera fillistan" disabled={loading} onClick={() => setRefresh(n => n + 1)}><RefreshCw size={16} /></button>
        <button type="button" title="Ny mapp" aria-label="Ny mapp" disabled={!canOrganize} onClick={() => setEditor({ kind: 'create' })}><FolderPlus size={16} aria-hidden="true" /><span>Ny mapp</span></button>
      </div>
    </div>
    {beforeList}
    {drawingFilter && <button className="gnf-filter" type="button" onClick={() => setDrawingFilter(null)} title="Ta bort ritningsfilter">{drawingFilter}<X size={14} /></button>}
    {loadError && <p role="status" className="gfl-error">{loadError} Befintliga filer visas fortfarande.</p>}
    {loading && <p role="status" className="gfl-status">Hämtar mappar…</p>}
    <div className="gfl-drop">
      <table aria-label="Projektets mappar och filer"><thead><tr><th scope="col">Namn</th><th scope="col" className="gnf-revision">Revision</th><th scope="col" className="gnf-date">Uppladdad</th><th scope="col" className="gnf-size">Storlek</th><th scope="col" className="gnf-actions"><span className="sr-only">Åtgärder</span></th></tr></thead><tbody>
        {subfolders.map(item => <tr key={item.id}><td><button className="gfl-entry" type="button" onClick={() => enter(item.id)}><Folder size={17} className="gfl-folder-icon" /><span>{item.name}</span></button></td><td className="gnf-revision" /><td className="gnf-date" /><td className="gnf-size" /><td /></tr>)}
        {files.map(file => {
          const meta = placements.get(file.id), drawing = meta?.drawing_number, fileName = fileTitle(file), Glyph = isImageAttachment(file) ? ImageIcon : FileText
          const name = <><Glyph size={17} /><span title={file.fileName}>{fileName}</span></>
          const location = meta?.folder_id ? nativeFolderTrail(folders, meta.folder_id).map(part => part.name).join(' / ') : ''
          return <tr key={file.id}>
            <td><div className="gnf-name">
              {isPreviewable(file) ? <button className="gfl-entry" type="button" onClick={() => setPreviewId(file.id)} aria-label={`Förhandsvisa ${fileName}`}>{name}</button> : <a className="gfl-entry" href={url(file.id) + '?download=1'}>{name}</a>}
              {allFolders && location && <small className="gnf-location" title={location}>{location}</small>}
              {drawing && <small className="gnf-mobile-revision">{drawing} · {meta.revision ?? 'Ingen revision'} · {meta.is_current ? 'Aktuell' : 'Ej aktuell'}</small>}
            </div></td>
            <td className="gnf-revision">{drawing && <div className="gnf-revision-cell"><button type="button" title="Visa ritningens revisioner" onClick={() => { setDrawingFilter(drawing); setQuery(''); setCurrentOnly(false) }}>{drawing}</button><span>{meta.revision ?? '–'}</span><span className={meta.is_current ? 'gnf-current' : 'gnf-quiet'}>{meta.is_current ? 'Aktuell' : 'Ej aktuell'}</span></div>}</td>
            <td className="gnf-date">{Number.isFinite(Date.parse(file.createdAt)) ? date.format(new Date(file.createdAt)) : '–'}</td>
            <td className="gnf-size">{formatSize(file.fileSizeBytes)}</td>
            <td className="gnf-actions"><div className="gfl-actions">
              <a href={url(file.id) + '?download=1'} title={`Ladda ned ${fileName}`} aria-label={`Ladda ned ${fileName}`}><Download size={16} /></a>
              <div className="gnf-menu">
                <button type="button" aria-expanded={menu === file.id} title={`Mer för ${fileName}`} aria-label={`Mer för ${fileName}`} onClick={() => setMenu(menu === file.id ? null : file.id)}><Ellipsis size={18} /></button>
                {menu === file.id && <div onKeyDown={e => { if (e.key === 'Escape') setMenu(null) }}>
                  <button type="button" disabled={!canOrganize} onClick={() => setEditor({ kind: 'move', file })}>Flytta till mapp</button>
                  <button type="button" disabled={!canOrganize} onClick={() => setEditor({ kind: 'drawing', file })}>Ritning och revision</button>
                  <details><summary>Åtkomst ({file.grantedParticipantIds.length})</summary><div className="gnf-access">
                    {project.participants.length ? project.participants.map(person => <label key={person.id}><input disabled={busy || closed} type="checkbox" checked={file.grantedParticipantIds.includes(person.id)} onChange={e => onAccess(file.id, e.target.checked ? [...file.grantedParticipantIds, person.id] : file.grantedParticipantIds.filter(id => id !== person.id))} />{person.role === 'customer' ? 'Beställare' : person.name}</label>) : <span>Ingen extern åtkomst</span>}
                  </div></details>
                  <button type="button" disabled={busy || closed} onClick={() => { if (window.confirm(`Ta bort ${fileName}?`)) { setMenu(null); onDelete(file.id) } }}>Ta bort fil</button>
                </div>}
              </div>
            </div></td>
          </tr>
        })}
      </tbody></table>
      {!files.length && !subfolders.length && !loading && <p className="gfl-empty">{allFolders ? 'Inga träffar.' : 'Inga filer i mappen.'}</p>}
    </div>
    {editor && <FileEditor editor={editor} folderId={folder} folders={folders} placements={placements} onSave={save} onClose={() => setEditor(null)} />}
    {previewPosition >= 0 && <FilePreview caseId={project.id} files={previewFiles} position={previewPosition} onSelect={setPreviewId} onClose={() => setPreviewId(null)} />}
  </section>
}
