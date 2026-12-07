'use client'

import { useEffect, useId, useRef } from 'react'
import { Download, X } from 'lucide-react'
import SupplierInvoicePdfPreview from './SupplierInvoicePdfPreview'
import { PROJECT_FILE_MAX_BYTES } from '@/lib/action-cases/projectFileLibrary'
import './project-file-library.css'

export default function GizmoPdfDialog({ name, source, download, onClose }: {
  name: string; source: string | File; download?: string; onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null), close = useRef<HTMLButtonElement>(null), titleId = useId()
  useEffect(() => {
    const element = dialog.current
    if (!element) return
    const previous = document.activeElement as HTMLElement | null
    element.showModal()
    close.current?.focus()
    return () => { element.close(); if (previous?.isConnected) previous.focus() }
  }, [])
  return <dialog ref={dialog} className="gfl-dialog gfl-pdf-dialog" aria-labelledby={titleId}
    onKeyDown={event => event.stopPropagation()}
    onClick={event => event.stopPropagation()}
    onCancel={event => { event.preventDefault(); onClose() }}>
    <header>
      <h3 id={titleId}>{name}</h3>
      <div className="gfl-actions">
        {download && <a href={download} target="_blank" rel="noreferrer" title="Ladda ned PDF" aria-label="Ladda ned PDF"><Download size={18} /></a>}
        <button ref={close} type="button" title="Stäng PDF" aria-label="Stäng PDF" onClick={onClose}><X size={18} /></button>
      </div>
    </header>
    <SupplierInvoicePdfPreview source={source} label={name} maxBytes={PROJECT_FILE_MAX_BYTES} />
  </dialog>
}
