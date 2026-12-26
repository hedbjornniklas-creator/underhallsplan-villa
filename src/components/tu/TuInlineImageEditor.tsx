'use client'

import { useId, useRef, useState } from 'react'
import { ImagePlus, Upload, X, Trash2, ArrowUp, ArrowDown } from 'lucide-react'
import DebouncedTextarea, { type DebouncedTextareaSaveHandle } from '@/components/ob/DebouncedTextarea'
import { useToast } from '@/components/ui/AppToastProvider'
import { tuTextParagraphs, type TuInlineImage } from '@/lib/tu/inlineImages'

type BankImage = { id: string; publicUrl: string; caption: string | null; reportCaption?: string | null }
type Props = {
  text: string
  value: TuInlineImage[]
  images: BankImage[]
  locked: boolean
  uploading: boolean
  draftKey: string
  onChange: (update: (images: TuInlineImage[]) => TuInlineImage[], save: boolean) => Promise<void>
  onUpload: (files: File[]) => Promise<string[]>
  registerSave: (id: string, handle: DebouncedTextareaSaveHandle | null) => void
}

export default function TuInlineImageEditor(props: Props) {
  const { text, value, images, locked, uploading, draftKey, onChange, onUpload, registerSave } = props
  const dialog = useRef<HTMLDialogElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const id = useId()
  const [busy, setBusy] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [selection, setSelection] = useState<string[]>([])
  const [position, setPosition] = useState('end')
  const toast = useToast()
  const disabled = locked || busy || uploading
  const paragraphs = tuTextParagraphs(text)
  const paragraphPosition = (image: TuInlineImage) => Math.min(image.afterParagraph ?? paragraphs.length, paragraphs.length)
  const orderedImages = [...value].sort((a, b) => paragraphPosition(a) - paragraphPosition(b))
  const swap = (first: string, second: string) => (current: TuInlineImage[]) => {
    const next = [...current]
    const a = next.findIndex(image => image.id === first)
    const b = next.findIndex(image => image.id === second)
    if (a >= 0 && b >= 0) [next[a], next[b]] = [next[b], next[a]]
    return next
  }
  const positionOptions = <>
    <option value="0">Före texten</option>
    {paragraphs.map((paragraph, index) => <option key={index} value={index + 1}>Efter stycke {index + 1}: {paragraph.slice(0, 45)}{paragraph.length > 45 ? '…' : ''}</option>)}
    <option value="end">Efter texten</option>
  </>
  const commit = async (update: (images: TuInlineImage[]) => TuInlineImage[]) => {
    try { setBusy(true); await onChange(update, true) }
    catch (error) { toast.error(error, 'Kunde inte spara bilden i utlåtandet.') }
    finally { setBusy(false) }
  }
  const insert = async (ids: string[]) => {
    if (!ids.length || locked) return
    try {
      await onChange(current => [...current, ...ids.map(imageId => ({
        id: crypto.randomUUID(), imageId, afterParagraph: position === 'end' ? null : Number(position), caption: '',
      }))], true)
    } finally {
      // The editor retains failed writes for retry; don't offer to insert them twice.
      dialog.current?.close()
    }
  }
  const upload = async (files: File[]) => {
    if (disabled || !files.length) return
    setBusy(true)
    try {
      const ids = await onUpload(files)
      if (!ids.length) throw new Error('Bilden kunde inte laddas upp. Kontrollera filen och försök igen.')
      await insert(ids)
    } catch (error) { toast.error(error, 'Kunde inte infoga bilden.') }
    finally { setBusy(false); setDragging(false) }
  }
  return <div className="space-y-3" data-tu-inline-editor={draftKey}>
    <button ref={trigger} type="button" disabled={disabled} onClick={() => { setSelection([]); setPosition('end'); dialog.current?.showModal() }}
      className="inline-flex min-h-11 items-center gap-2 rounded-md border border-violet-200 bg-white px-3 text-sm font-semibold text-violet-800 disabled:opacity-50">
      <ImagePlus size={18} aria-hidden />Infoga bild
    </button>
    {orderedImages.map((placement, index) => {
      const image = images.find(item => item.id === placement.imageId)
      const previous = orderedImages[index - 1]
      const next = orderedImages[index + 1]
      const update = (patch: Partial<TuInlineImage>) => (current: TuInlineImage[]) => current.map(item => item.id === placement.id ? { ...item, ...patch } : item)
      const effectivePosition = placement.afterParagraph === null ? 'end' : String(Math.min(placement.afterParagraph, paragraphs.length))
      return <div key={placement.id} className="grid min-w-0 gap-3 border-t border-gray-200 py-3 sm:grid-cols-[140px_minmax(0,1fr)]">
        {image ? <a href={image.publicUrl} target="_blank" rel="noreferrer" title="Öppna bild" className="block">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={image.publicUrl} alt={placement.caption || 'Bild i rapporttexten'} className="h-28 w-full object-contain" />
        </a> : <p role="alert" className="text-sm text-rose-700">Bilden saknas. Ta bort placeringen och välj en bild på nytt.</p>}
        <div className="min-w-0 space-y-2">
          <div className="flex items-end gap-2">
            <label className="min-w-0 flex-1 text-sm">Placering
              <select aria-label={`Placering för bild ${index + 1}`} disabled={disabled} value={effectivePosition} onChange={event => void commit(update({ afterParagraph: event.target.value === 'end' ? null : Number(event.target.value) }))}
                className="mt-1 min-h-11 w-full min-w-0 rounded-md border border-gray-300 bg-white px-2">{positionOptions}</select>
            </label>
            <button type="button" title="Flytta upp inom samma placering" aria-label="Flytta bild upp" disabled={disabled || !previous || paragraphPosition(previous) !== paragraphPosition(placement)} onClick={() => void commit(swap(placement.id, previous.id))} className="inline-flex size-11 shrink-0 items-center justify-center rounded-md border border-gray-200 disabled:opacity-40"><ArrowUp size={17} aria-hidden /></button>
            <button type="button" title="Flytta ned inom samma placering" aria-label="Flytta bild ned" disabled={disabled || !next || paragraphPosition(next) !== paragraphPosition(placement)} onClick={() => void commit(swap(placement.id, next.id))} className="inline-flex size-11 shrink-0 items-center justify-center rounded-md border border-gray-200 disabled:opacity-40"><ArrowDown size={17} aria-hidden /></button>
            <button type="button" title="Ta bort bild ur texten" aria-label="Ta bort bild ur texten" disabled={disabled} onClick={() => void commit(current => current.filter(item => item.id !== placement.id))} className="inline-flex size-11 shrink-0 items-center justify-center rounded-md border border-rose-200 text-rose-700 disabled:opacity-40"><Trash2 size={17} aria-hidden /></button>
          </div>
          <label className="block text-sm">Bildtext
            <DebouncedTextarea value={placement.caption} draftKey={`${draftKey}:${placement.id}`} maxLength={1200} aria-label={`Bildtext för bild ${index + 1}`} disabled={locked} rows={2}
              saveHandleRef={handle => registerSave(placement.id, handle)}
              onValueChange={caption => { void onChange(update({ caption }), false) }}
              onSave={caption => onChange(update({ caption }), true)}
              className="mt-1 w-full resize-y rounded-md border border-gray-300 px-3 py-2 text-sm" />
          </label>
        </div>
      </div>
    })}
    <dialog ref={dialog} aria-labelledby={id} onCancel={event => { if (busy) event.preventDefault() }} onClose={() => {
      if (document.activeElement === document.body || dialog.current?.contains(document.activeElement)) trigger.current?.focus({ preventScroll: true })
    }}
      className="fixed inset-0 m-auto max-h-[92dvh] w-[calc(100%-1rem)] max-w-3xl overflow-auto rounded-lg border border-gray-200 bg-white p-4 shadow-xl backdrop:bg-black/50">
      <header className="mb-4 flex items-center justify-between gap-3"><h2 id={id} className="text-lg font-semibold">Infoga bild i texten</h2><button type="button" disabled={busy} onClick={() => dialog.current?.close()} aria-label="Stäng bildval" title="Stäng bildval" className="inline-flex size-11 items-center justify-center"><X size={20} aria-hidden /></button></header>
      <label className="block text-sm">Placering<select value={position} disabled={disabled} onChange={event => setPosition(event.target.value)} className="my-2 min-h-11 w-full rounded-md border border-gray-300 bg-white px-3">{positionOptions}</select></label>
      <div onDragOver={event => { event.preventDefault(); if (!disabled) setDragging(true) }} onDragLeave={() => setDragging(false)} onDrop={event => { event.preventDefault(); void upload(Array.from(event.dataTransfer.files)) }}
        className={`mb-4 border border-dashed p-4 ${dragging ? 'border-violet-600 bg-violet-50' : 'border-gray-300'}`}>
        <button type="button" disabled={disabled} onClick={() => fileInput.current?.click()} className="inline-flex min-h-11 items-center gap-2 rounded-md border border-gray-300 px-3 text-sm font-semibold disabled:opacity-50"><Upload size={18} aria-hidden />{busy || uploading ? 'Laddar upp…' : 'Ladda upp bild'}</button>
        <input ref={fileInput} type="file" multiple accept="image/*" className="hidden" onChange={event => { const files = Array.from(event.target.files ?? []); event.target.value = ''; void upload(files) }} />
      </div>
      <h3 className="mb-3 text-sm font-semibold">Bilder i utredningen</h3>
      {!images.length ? <p className="py-4 text-sm text-gray-600">Inga bilder uppladdade.</p> : <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {images.map((image, index) => <label key={image.id} className={`relative min-w-0 cursor-pointer rounded-md border p-2 ${selection.includes(image.id) ? 'border-violet-600 bg-violet-50' : 'border-gray-200'}`}>
          <input type="checkbox" aria-label={`Välj bild ${index + 1}`} disabled={disabled} checked={selection.includes(image.id)} onChange={event => setSelection(current => event.target.checked ? [...current, image.id] : current.filter(item => item !== image.id))} className="absolute left-3 top-3 size-5" />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={image.publicUrl} alt={image.caption || `Bild ${index + 1}`} className="h-28 w-full object-contain" />
          <span className="mt-2 block break-words text-sm">{image.reportCaption || image.caption || `Bild ${index + 1}`}</span>
        </label>)}
      </div>}
      <footer className="sticky bottom-0 mt-4 flex justify-end border-t border-gray-200 bg-white py-3"><button type="button" disabled={disabled || !selection.length} onClick={async () => { setBusy(true); try { await insert(selection) } catch (error) { toast.error(error, 'Kunde inte infoga bilden.') } finally { setBusy(false) } }} className="inline-flex min-h-11 items-center gap-2 rounded-md bg-violet-700 px-4 font-semibold text-white disabled:bg-gray-300"><ImagePlus size={18} aria-hidden />Infoga valda bilder{selection.length ? ` (${selection.length})` : ''}</button></footer>
    </dialog>
  </div>
}
