'use client'

import { createContext, useContext, useId, useRef, useState, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight, PanelRightOpen } from 'lucide-react'
import type { ActionCaseAttachmentView } from '@/lib/action-cases/contracts'
import { InvoiceOriginalToggle } from './InvoiceReviewFrame'
import SupplierInvoicePdfPreview from './SupplierInvoicePdfPreview'
import './supplier-invoice-register.css'

const PreviewContext = createContext<{ files: ReadonlyMap<string, ActionCaseAttachmentView>; show: (id: string) => void } | null>(null)

export function PreviewPdfButton({ file }: { file: ActionCaseAttachmentView }) {
  const panel = useContext(PreviewContext)
  if (!panel?.files.has(file.id) || file.contentType !== 'application/pdf') return null
  const label = `Visa ${file.fileName} i sidopanel`
  return <button type="button" className="gizmo-pdf-button" title={label} aria-label={label}
    onClick={() => panel.show(file.id)}><PanelRightOpen size={17} /></button>
}

export default function ItemPdfPanel({ caseId, files, ids, allowProjectFiles, children }: {
  caseId?: string; files: ActionCaseAttachmentView[]; ids: string[]; children: ReactNode
  allowProjectFiles: boolean
}) {
  const panelId = useId()
  const pane = useRef<HTMLDivElement>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const attachedIds = new Set(ids)
  const byId = new Map(files.filter(file => file.contentType === 'application/pdf' &&
    (attachedIds.has(file.id) || (allowProjectFiles && !file.isQuoteDocument))).map(file => [file.id, file]))
  const attached = ids.flatMap(id => {
    const file = byId.get(id)
    return file ? [file] : []
  })
  const others = [...byId.values()].filter(file => !attachedIds.has(file.id))
  const active = selected ? byId.get(selected) : undefined
  const available = !!caseId && byId.size > 0
  // Browsing attachments must not silently switch to unrelated project files.
  const isAttached = !!active && attachedIds.has(active.id)
  const pdfs = isAttached ? attached : others
  const index = pdfs.findIndex(file => file.id === selected)
  function options(group: ActionCaseAttachmentView[]) {
    return group.map((file, i) => <option key={file.id} value={file.id}>{i+1} av {group.length} · {file.fileName}</option>)
  }
  function show(id: string) {
    setSelected(id)
    if (window.matchMedia('(max-width: 900px)').matches) {
      requestAnimationFrame(() => pane.current?.scrollIntoView({ block: 'start' }))
    }
  }
  return <div className={available ? 'gizmo-item-documents sir-split-view' : undefined} data-original={!!active}>
    <div className="gizmo-item-fields">
      <PreviewContext.Provider value={available ? { files: byId, show } : null}>{children}</PreviewContext.Provider>
    </div>
    {available && <>
      <InvoiceOriginalToggle open={!!active} label="PDF-bilagor" aria-controls={panelId}
        onClick={() => active ? setSelected(null) : show((attached[0] ?? others[0]).id)} />
      <div className="sir-preview-pane" ref={pane} id={panelId} hidden={!active}>
        {active && <aside className="sir-original" aria-label="Förhandsgranskning av bilagor">
          <div className="gizmo-pdf-navigation">
            {!isAttached && <span className="shrink-0 text-xs font-semibold">Ej bifogad</span>}
            {pdfs.length > 1 && <button type="button" className="gizmo-pdf-button" title="Föregående bilaga" aria-label="Föregående bilaga"
              disabled={index === 0} onClick={() => setSelected(pdfs[index-1].id)}><ChevronLeft size={18}/></button>}
            {byId.size > 1 ? <select aria-label="Välj PDF-bilaga" value={active.id} onChange={event => setSelected(event.target.value)}>
              {attached.length > 0 && <optgroup label="Bifogade">{options(attached)}</optgroup>}
              {others.length > 0 && <optgroup label="Övriga projektfiler">{options(others)}</optgroup>}
            </select> : <strong className="min-w-0">{active.fileName}</strong>}
            {pdfs.length > 1 && <button type="button" className="gizmo-pdf-button" title="Nästa bilaga" aria-label="Nästa bilaga"
              disabled={index === pdfs.length-1} onClick={() => setSelected(pdfs[index+1].id)}><ChevronRight size={18}/></button>}
          </div>
          <SupplierInvoicePdfPreview key={active.id} label={active.fileName} maxBytes={25 * 1024 * 1024}
            source={`/api/action-cases/${caseId}/attachments/${active.id}`} />
        </aside>}
      </div>
    </>}
  </div>
}
