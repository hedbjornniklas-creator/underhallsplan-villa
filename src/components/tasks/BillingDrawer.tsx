'use client'

import { useEffect, useId, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'

export default function Drawer({ title, children, footer, onClose }: { title: string; children: ReactNode; footer?: ReactNode; onClose: () => void }) {
  const heading = useId(), ref = useRef<HTMLDivElement>(null), closeRef = useRef(onClose)
  useEffect(() => { closeRef.current = onClose }, [onClose])
  useEffect(() => {
    const oldFocus = document.activeElement as HTMLElement | null, root = ref.current
    root?.querySelector<HTMLElement>('input,select,textarea,button')?.focus()
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); closeRef.current() }
      if (e.key !== 'Tab' || !root) return
      const nodes = [...root.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),a[href]')].filter(n => n.getClientRects().length)
      const first = nodes[0], last = nodes.at(-1)
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus() }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus() }
    }
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('keydown', key); oldFocus?.focus() }
  }, [])
  return createPortal(<div className="gbf-overlay uppdrag-scope" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}><div ref={ref} className="gbf-drawer gizmo-workspace" role="dialog" aria-modal="true" aria-labelledby={heading}>
    <header><h2 id={heading}>{title}</h2><button type="button" className="gizmo-text-button" title="Stäng" aria-label="Stäng sidopanel" onClick={onClose}><X size={21} /></button></header>
    <div className="gbf-drawer-body">{children}</div>{footer && <footer>{footer}</footer>}
  </div></div>, document.querySelector('dialog.sir-review[open]') ?? document.body)
}
