import { NextResponse } from 'next/server'
import { fortnoxFailure } from '@/lib/fortnox/http'
import { getFortnoxSupplierInvoiceInbox, getReviewAmounts, moveFortnoxSupplierInvoice, reviewFortnoxSupplierInvoice } from '@/lib/supplier-invoices/fortnoxInboxServer'
import { supplierInvoiceInboxContext, supplierInvoiceError, supplierInvoiceRequestBody } from '@/lib/supplier-invoices/http'

export const dynamic = 'force-dynamic'

const headers = { 'Cache-Control': 'private, no-store' }

export async function GET(request: Request) {
  try {
    const context = await supplierInvoiceInboxContext()
    const params = new URL(request.url).searchParams
    if (params.has('detail')) return NextResponse.json(await getReviewAmounts(context, params.get('detail')!, Number(params.get('revision'))), { headers })
    const caseId = params.get('caseId')
    return NextResponse.json(await getFortnoxSupplierInvoiceInbox(context, caseId, params.get('view') === 'register', params.get('entryId')), { headers })
  } catch (error) {
    return supplierInvoiceError(error)
  }
}

export async function PATCH(request: Request) {
  try {
    const body = await supplierInvoiceRequestBody(request)
    return NextResponse.json(await moveFortnoxSupplierInvoice(await supplierInvoiceInboxContext(), body), { headers })
  } catch (error) {
    const code = error instanceof Error ? error.message : ''
    if (code === 'FORTNOX_SUPPLIER_INVOICE_NOT_FOUND') {
      return supplierInvoiceError(new Error('FORTNOX_INBOX_SOURCE_MISMATCH'))
    }
    if (code.startsWith('FORTNOX_') && !code.startsWith('FORTNOX_INBOX_') &&
        !['FORTNOX_PROJECT_UNAVAILABLE', 'FORTNOX_IMPORT_CONNECTION_STALE', 'FORTNOX_IMPORT_WRITE_FAILED'].includes(code)) {
      const failure = fortnoxFailure(error)
      return NextResponse.json({ code: failure.code, error: failure.message }, { status: failure.status, headers })
    }
    return supplierInvoiceError(error)
  }
}

export async function POST(request: Request) {
  try {
    const body = await supplierInvoiceRequestBody(request)
    return NextResponse.json(await reviewFortnoxSupplierInvoice(await supplierInvoiceInboxContext(), body), { headers })
  } catch (error) {
    return supplierInvoiceError(error)
  }
}
