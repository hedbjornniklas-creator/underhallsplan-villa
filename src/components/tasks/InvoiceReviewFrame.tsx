'use client'

import { useEffect, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'

type Props = {
  reference: string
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

export function InvoiceReviewHeader({ reference, supplier, navigation, onClose, blocked, titleId = 'sir-heading' }:
  Pick<Props, 'reference' | 'supplier' | 'navigation' | 'onClose' | 'blocked'> & { titleId?: string }) {
  return <header>
    <div><p>{reference}</p><h2 id={titleId}>{supplier || 'Leverantör saknas'}</h2></div>
    {navigation}
    <button type="button" aria-label="Stäng faktura" title="Stäng faktura" onClick={onClose} disabled={blocked}><X size={18} /></button>
  </header>
}

export function InvoiceReviewFields({ fields }: Pick<Props, 'fields'>) {
  return <>
    <h3>Fakturauppgifter</h3>
    <dl>{fields.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || '–'}</dd></div>)}</dl>
  </>
}

export default function InvoiceReviewFrame({ reference, supplier, navigation, onClose, onCancel,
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
    <InvoiceReviewHeader {...{ reference, supplier, navigation, onClose, blocked }} />
    <div className="sir-split-view">
      <div className="sir-review-body">
        <InvoiceReviewFields fields={fields} />
        {children}
      </div>
      {preview}
    </div>
    {footer}
  </dialog>
}
