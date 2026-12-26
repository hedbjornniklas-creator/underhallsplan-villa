import 'server-only'
import { billingPdfDetails, type BillingBasis, type BillingWorkspace } from '@/lib/action-cases/billingFlow'
import { appendInvoiceOriginals, renderInvoiceBasisPdf } from '@/lib/action-cases/invoiceBasisPdf'
import { billingOriginals, selectBillingOriginals } from '@/lib/action-cases/billingOriginals'

export async function renderBillingPdf(ctx: Parameters<typeof billingOriginals>[0], caseId: string,
  data: BillingWorkspace, basis: BillingBasis, keys: string[]) {
  const files = keys.length ? selectBillingOriginals((await billingOriginals(ctx, caseId, data, basis)).files, keys) : []
  const buffer = await renderInvoiceBasisPdf({ id: basis.id, revision: basis.version, updatedAt: basis.exportedAt!, body: { version: 1,
    title: basis.title, date: basis.date, period: '', issuer: basis.issuer, recipient: basis.recipient, note: basis.note,
    lines: basis.lines.map(l => ({ id: l.id, description: l.description, quantity: 1, unit: 'post', unitPriceOre: l.netOre, vatRate: l.vatRate })) } },
    basis.projectTitle, true, billingPdfDetails(data.flow, basis, data.suppliers))
  return files.length ? appendInvoiceOriginals(buffer, files) : buffer
}
