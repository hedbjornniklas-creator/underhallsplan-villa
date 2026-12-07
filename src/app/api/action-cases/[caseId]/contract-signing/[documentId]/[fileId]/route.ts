import { customerOfferContext, customerOfferError } from '@/lib/action-cases/customerOffersHttp'
import { signingExportFormat, signingExportStream } from '@/lib/action-cases/contractSigning'
import { downloadContractSigningFile } from '@/lib/action-cases/contractSigningServer'
import { downloadCustomerSigningPdf } from '@/lib/action-cases/contractSigningDeliveryServer'

export const runtime = 'nodejs'
export const maxDuration = 120
type Params = { params: Promise<{ caseId: string; documentId: string; fileId: string }> }
export async function GET(request: Request, { params }: Params) {
  try {
    const ctx = await customerOfferContext(), { caseId, documentId, fileId } = await params
    const format = fileId === 'pdf' ? signingExportFormat(request) : undefined
    const file = fileId === 'customer-pdf' ? await downloadCustomerSigningPdf(ctx, caseId, documentId) : await downloadContractSigningFile(ctx, caseId, documentId, fileId, format)
    return new Response(format ? signingExportStream(file.bytes) : new Uint8Array(file.bytes), { headers: {
      'Content-Type': file.contentType, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': `attachment; filename="${file.fileName.replace(/[^a-zA-Z0-9._-]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(file.fileName).replace(/'/g, '%27')}`,
    } })
  } catch (error) { return customerOfferError(error) }
}
