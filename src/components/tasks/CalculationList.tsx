import type { ComponentPropsWithoutRef, ReactNode } from 'react'
import type { workItemMargin } from '@/lib/action-cases/workSums'
import { ChevronRight } from 'lucide-react'

const sumFormat = new Intl.NumberFormat('sv-SE', { style: 'currency', currency: 'SEK' })
export const sumLabel = (value: number | null) => value === null ? 'Ej beräknat' : sumFormat.format(value / 100)
const marginPercent = new Intl.NumberFormat('sv-SE', { style: 'percent', maximumFractionDigits: 1 })

export function WorkMargin({ value, showPartial = true }: { value: ReturnType<typeof workItemMargin>; showPartial?: boolean }) {
  return <span className="gizmo-work-amount gizmo-work-margin">
    <span className="gizmo-work-margin-label">Marginal exkl. moms</span>
    <span className="gizmo-work-margin-values"><b>{sumLabel(value.resultOre)}</b>
      {value.resultOre !== null && <span>{value.margin === null ? '—' : marginPercent.format(value.margin / 100)}</span>}
    </span>
    {showPartial && value.partial && value.resultOre !== null && <small>Preliminärt</small>}
  </span>
}

export function CalculationColumns({ title = 'Åtgärd', detail = 'Behöver hanteras', amount, last, withMargin = false }: {
  title?: string; detail?: string; amount: string; last: string; withMargin?: boolean
}) {
  return <div className="gizmo-work-columns" aria-hidden="true">
    <span>{title}</span><span>{detail}</span><span>Status</span>
    <span className="gizmo-work-amount">{amount}</span><span className="gizmo-work-amount">{last}</span>
    {withMargin && <span className="gizmo-work-amount">Marginal exkl. moms</span>}<span />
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
