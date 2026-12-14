import { NextResponse } from 'next/server'
import { fortnoxFailure } from '@/lib/fortnox/http'
import { importFortnoxCompanyInvoiceBatch } from '@/lib/supplier-invoices/fortnoxCompanyImport'
import { getFortnoxCompanySync, setFortnoxCompanySync } from '@/lib/supplier-invoices/fortnoxCompanySync'
import { supplierInvoiceContext, supplierInvoiceError, supplierInvoiceRequestBody } from '@/lib/supplier-invoices/http'

export const dynamic = 'force-dynamic'

const headers = { 'Cache-Control': 'private, no-store' }
const errors: Record<string, [status: number, message: string]> = {
  FORTNOX_IMPORT_REQUEST_INVALID: [400, 'Kontrollera organisationen och perioden.'],
  FORTNOX_COMPANY_IMPORT_PERIOD_INVALID: [400, 'Välj ett giltigt fakturaintervall från 1 december 2026.'],
  FORTNOX_COMPANY_CURSOR_INVALID: [409, 'Hämtningen kan inte fortsätta för vald period. Starta om hämtningen.'],
  FORTNOX_SYNC_STALE: [409, 'Inställningen har ändrats. Ladda om sidan och försök igen.'],
  FORTNOX_SYNC_INVALID: [400, 'Kontrollera inställningen för automatisk hämtning.'],
  FORTNOX_IMPORT_SEARCH_CHANGED: [409, 'Fakturalistan i Fortnox ändrades under hämtningen. Starta om för att få med alla fakturor.'],
  FORTNOX_SUPPLIER_INVOICE_CONSENT_REQUIRED: [409, 'Godkänn Leverantörsfakturor under Organisation → Integrationer och försök igen.'],
}

function responseError(error: unknown) {
  const code = error instanceof Error ? error.message : ''
  if (Object.hasOwn(errors, code)) {
    const [status, message] = errors[code]
    return NextResponse.json({ code, error: message }, { status, headers })
  }
  if (code.startsWith('FORTNOX_') && !['FORTNOX_IMPORT_CONNECTION_STALE', 'FORTNOX_IMPORT_WRITE_FAILED'].includes(code)) {
    const failure = fortnoxFailure(error)
    return NextResponse.json({ code: failure.code, error: failure.message }, { status: failure.status, headers })
  }
  return supplierInvoiceError(error)
}

export async function GET() {
  try {
    const context = await supplierInvoiceContext({ adminOnly: true })
    return NextResponse.json(await getFortnoxCompanySync(context), { headers })
  } catch (error) {
    return responseError(error)
  }
}

export async function PATCH(request: Request) {
  try {
    const body = await supplierInvoiceRequestBody(request)
    const context = await supplierInvoiceContext({ adminOnly: true })
    return NextResponse.json(await setFortnoxCompanySync(context, body), { headers })
  } catch (error) {
    return responseError(error)
  }
}

export async function POST(request: Request) {
  try {
    const body = await supplierInvoiceRequestBody(request)
    const context = await supplierInvoiceContext({ adminOnly: true })
    return NextResponse.json(await importFortnoxCompanyInvoiceBatch(context, body), { headers })
  } catch (error) {
    return responseError(error)
  }
}
