'use client'

import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'

type Props = {
  supplier: string
  navigation: ReactNode
  onClose: () => void
  onCancel?: () => void
  blocked: boolean
  fields: [string, string | null | undefined][]
  children: ReactNode
  preview: ReactNode
  footer?: ReactNode
}

export function InvoiceReviewHeader({ supplier, navigation, onClose, blocked, titleId = 'sir-heading' }:
  Pick<Props, 'supplier' | 'navigation' | 'onClose' | 'blocked'> & { titleId?: string }) {
  return <header>
    <h2 id={titleId}>{supplier || 'Leverantör saknas'}</h2>
    {navigation}
    <button type="button" aria-label="Stäng faktura" title="Stäng faktura" onClick={onClose} disabled={blocked}><X size={18} /></button>
  </header>
}

export function InvoiceOriginalToggle({ open, onClick, 'aria-controls': controls }: {
  open: boolean; onClick: () => void; 'aria-controls': string
}) {
  const title = open ? 'Dölj original' : 'Visa original'
  const Arrow = open ? ChevronRight : ChevronLeft
  return <button type="button" className="sir-original-toggle" title={title} aria-label={title} aria-controls={controls}
    aria-expanded={open} onClick={onClick}><Arrow size={20} aria-hidden="true" /></button>
}

export function InvoiceReviewFields({ fields }: Pick<Props, 'fields'>) {
  return <>
    <h3>Fakturauppgifter</h3>
    <dl>{fields.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || '–'}</dd></div>)}</dl>
  </>
}

export function InvoiceSplitView({ children, preview }: Pick<Props, 'children' | 'preview'>) {
  const originalId = useId()
  const [originalOpen, setOriginalOpen] = useState(true)
  return <div className="sir-split-view" data-original={originalOpen}>
    {children}
    <InvoiceOriginalToggle open={originalOpen} aria-controls={originalId} onClick={() => setOriginalOpen(value => !value)} />
    <div id={originalId} className="sir-preview-pane" hidden={!originalOpen}>{preview}</div>
  </div>
}

export default function InvoiceReviewFrame({ supplier, navigation, onClose, onCancel,
  blocked, fields, children, preview, footer }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current!
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    element.showModal()
    return () => { element.close(); document.body.style.overflow = overflow }
  }, [])
  return <dialog className="sir-review" ref={dialog} aria-labelledby="sir-heading" onCancel={event => {
    event.preventDefault()
    if (onCancel) onCancel()
    else if (!blocked) onClose()
  }}>
    <InvoiceReviewHeader {...{ supplier, navigation, onClose, blocked }} />
    <InvoiceSplitView preview={preview}>
      <div className="sir-review-body">
        <InvoiceReviewFields fields={fields} />
        {children}
      </div>
    </InvoiceSplitView>
    {footer}
  </dialog>
}
