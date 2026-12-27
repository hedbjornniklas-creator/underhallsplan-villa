import type { InvoiceStatus } from '@/lib/action-cases/billingFlow'

export async function refreshInvoiceStatus(caseId: string, force: boolean): Promise<InvoiceStatus | undefined> {
  const response = await fetch(`/api/action-cases/${caseId}/billing-flow/fortnox-status`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(105000), body: JSON.stringify({ force }),
  })
  if (!response.ok) throw new Error('Fortnox kunde inte uppdateras.')
  return (await response.json()).status
}

export function InvoiceStatusNotice({ pending, failedAt, lastCheck }: Partial<InvoiceStatus>) {
  if (!failedAt && !pending) return null
  return <span role="status" className="text-sm">{failedAt
    ? 'Fortnox kunde inte uppdateras.' + (lastCheck ? ' Senaste kontroll: ' + new Date(lastCheck).toLocaleString('sv-SE', { dateStyle: 'short', timeStyle: 'short' }) + '.' : '')
    : 'Kontrolleras mot Fortnox…'}</span>
}
