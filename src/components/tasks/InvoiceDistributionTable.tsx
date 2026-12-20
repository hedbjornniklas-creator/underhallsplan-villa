import type { ReactNode } from 'react'

const amounts = new Intl.NumberFormat('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export default function InvoiceDistributionTable({ net, total, children, moments = false }: { moments?: boolean; net: number | null; total: number | null; children: ReactNode }) {
  const difference = net === null || total === null ? null : net - total
  return <div className="sir-distribution">
    <table aria-label={moments ? 'Momentfördelning exkl. moms' : 'Projektfördelning exkl. moms'}>
      <colgroup><col /><col /><col /></colgroup>
      <thead><tr><th scope="col">{moments ? 'Moment / val / ÄTA' : 'Projekt'}</th><th scope="col">Belopp (kr)</th><th scope="col"><span className="sr-only">Åtgärder</span></th></tr></thead>
      <tbody>{children}</tbody>
      <tfoot aria-live="polite">
        <tr><th scope="row">Summa</th><td>{total === null ? '–' : amounts.format(total / 100)}</td><td /></tr>
        <tr className="sir-difference" data-remainder={difference !== null && difference !== 0}>
          <th scope="row">Differens</th><td>{difference === null ? '–' : amounts.format(difference / 100)}</td><td />
        </tr>
      </tfoot>
    </table>
  </div>
}
