import type { ComponentPropsWithoutRef, ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'

export function CalculationColumns({ title = 'Åtgärd', detail = 'Behöver hanteras', amount, last }: {
  title?: string; detail?: string; amount: string; last: string
}) {
  return <div className="gizmo-work-columns" aria-hidden="true">
    <span>{title}</span><span>{detail}</span><span>Status</span>
    <span className="gizmo-work-amount">{amount}</span><span className="gizmo-work-amount">{last}</span><span />
  </div>
}

export function CalculationRow({ title, need, status, amountLabel, amount, children, ...button }: ComponentPropsWithoutRef<'button'> & {
  title: string; need: ReactNode; status: string; amountLabel: string; amount: ReactNode
}) {
  return <button type="button" className="gizmo-work-row" aria-haspopup="dialog" {...button}>
    <strong>{title}</strong>
    <span className="gizmo-work-need">{need}</span>
    <span>{status}</span>
    <span className="gizmo-work-amount"><span className="gizmo-work-amount-label">{amountLabel}</span>{amount}</span>
    {children}
    <ChevronRight size={18} aria-hidden="true" />
  </button>
}
