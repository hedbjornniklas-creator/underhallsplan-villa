'use client'

import { createContext, useContext, useId, useRef, useState, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight, PanelRightOpen } from 'lucide-react'
import type { ActionCaseAttachmentView } from '@/lib/action-cases/contracts'
import { InvoiceOriginalToggle } from './InvoiceReviewFrame'
import SupplierInvoicePdfPreview from './SupplierInvoicePdfPreview'
import './supplier-invoice-register.css'

const PreviewContext = createContext<{ ids: string[]; show: (id: string) => void } | null>(null)

export function PreviewPdfButton({ file }: { file: ActionCaseAttachmentView }) {
  const panel = useContext(PreviewContext)
  if (!panel?.ids.includes(file.id) || file.contentType !== 'application/pdf') return null
  const label = `Visa ${file.fileName} i sidopanel`
  return <button type="button" className="gizmo-pdf-button" title={label} aria-label={label}
    onClick={() => panel.show(file.id)}><PanelRightOpen size={17} /></button>
}

export default function ItemPdfPanel({ caseId, files, ids, children }: {
  caseId?: string; files: ActionCaseAttachmentView[]; ids: string[]; children: ReactNode
}) {
  const panelId = useId()
  const pane = useRef<HTMLDivElement>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const byId = new Map(files.map(file => [file.id, file]))
  const pdfs = ids.flatMap(id => {
    const file = byId.get(id)
    return file?.contentType === 'application/pdf' ? [file] : []
  })
  const index = pdfs.findIndex(file => file.id === selected)
  const active = pdfs[index]
  const available = !!caseId && pdfs.length > 0
  function show(id: string) {
    setSelected(id)
    if (window.matchMedia('(max-width: 900px)').matches) {
      requestAnimationFrame(() => pane.current?.scrollIntoView({ block: 'start' }))
    }
  }
  return <div className={available ? 'gizmo-item-documents sir-split-view' : undefined} data-original={!!active}>
    <div className="gizmo-item-fields">
      <PreviewContext.Provider value={available ? { ids, show } : null}>{children}</PreviewContext.Provider>
    </div>
    {available && <>
      <InvoiceOriginalToggle open={!!active} label="PDF-bilagor" aria-controls={panelId}
        onClick={() => active ? setSelected(null) : show(pdfs[0].id)} />
      <div className="sir-preview-pane" ref={pane} id={panelId} hidden={!active}>
        {active && <aside className="sir-original" aria-label="Förhandsgranskning av bilagor">
          <div className="gizmo-pdf-navigation">
            {pdfs.length > 1 ? <>
              <button type="button" className="gizmo-pdf-button" title="Föregående bilaga" aria-label="Föregående bilaga"
                disabled={index === 0} onClick={() => setSelected(pdfs[index-1].id)}><ChevronLeft size={18}/></button>
              <select aria-label="Välj PDF-bilaga" value={active.id} onChange={event => setSelected(event.target.value)}>
                {pdfs.map((file, i) => <option key={file.id} value={file.id}>{i+1} av {pdfs.length} · {file.fileName}</option>)}
              </select>
              <button type="button" className="gizmo-pdf-button" title="Nästa bilaga" aria-label="Nästa bilaga"
                disabled={index === pdfs.length-1} onClick={() => setSelected(pdfs[index+1].id)}><ChevronRight size={18}/></button>
            </> : <strong>{active.fileName}</strong>}
          </div>
          <SupplierInvoicePdfPreview key={active.id} label={active.fileName} maxBytes={25 * 1024 * 1024}
            source={`/api/action-cases/${caseId}/attachments/${active.id}`} />
        </aside>}
      </div>
    </>}
  </div>
}
