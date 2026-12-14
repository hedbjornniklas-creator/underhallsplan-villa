import { FORTNOX_RESPONSE_HEADERS } from '@/lib/fortnox/http'
import { supplierInvoiceOriginalError } from '@/lib/supplier-invoices/fortnoxOriginalsHttp'
import { getSupplierInvoiceOriginal } from '@/lib/supplier-invoices/fortnoxOriginalsServer'
import { supplierInvoiceInboxContext } from '@/lib/supplier-invoices/http'

export const dynamic = 'force-dynamic'

export async function GET(_request: Request, { params }: { params: Promise<{ entryId: string; fileId: string }> }) {
  try {
    const { orgId } = await supplierInvoiceInboxContext({ adminOnly: true })
    const { entryId, fileId } = await params
    const { bytes, contentType, name } = await getSupplierInvoiceOriginal(orgId, entryId, fileId)
    const disposition = contentType === 'application/octet-stream' ? 'attachment' : 'inline'
    const encodedName = encodeURIComponent(name).replace(/['()*]/g, (char) => '%' + char.charCodeAt(0).toString(16).toUpperCase())
    let offset = 0
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        const nextOffset = Math.min(offset + 64 * 1024, bytes.length)
        controller.enqueue(bytes.subarray(offset, nextOffset))
        offset = nextOffset
        if (offset >= bytes.length) controller.close()
      },
    })
    return new Response(body, {
      headers: {
        ...FORTNOX_RESPONSE_HEADERS,
        'Content-Type': contentType,
        'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': `${disposition}; filename="fakturaunderlag"; filename*=UTF-8''${encodedName}`,
      },
    })
  } catch (error) {
    return supplierInvoiceOriginalError(error)
  }
}
