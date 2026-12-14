import { NextResponse } from 'next/server'
import { FORTNOX_RESPONSE_HEADERS } from '@/lib/fortnox/http'
import { supplierInvoiceOriginalError } from '@/lib/supplier-invoices/fortnoxOriginalsHttp'
import { listSupplierInvoiceOriginals } from '@/lib/supplier-invoices/fortnoxOriginalsServer'
import { supplierInvoiceInboxContext } from '@/lib/supplier-invoices/http'

export const dynamic = 'force-dynamic'

export async function GET(_request: Request, { params }: { params: Promise<{ entryId: string }> }) {
  try {
    const { orgId } = await supplierInvoiceInboxContext({ adminOnly: true })
    const { entryId } = await params
    return NextResponse.json(await listSupplierInvoiceOriginals(orgId, entryId), { headers: FORTNOX_RESPONSE_HEADERS })
  } catch (error) {
    return supplierInvoiceOriginalError(error)
  }
}
