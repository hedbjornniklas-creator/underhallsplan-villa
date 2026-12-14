import { NextResponse } from 'next/server'
import { fortnoxFailure } from '@/lib/fortnox/http'
import { runFortnoxSupplierInvoiceImport } from '@/lib/supplier-invoices/fortnoxImportServer'
import { supplierInvoiceContext, supplierInvoiceError, supplierInvoiceRequestBody } from '@/lib/supplier-invoices/http'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

const headers = { 'Cache-Control': 'private, no-store' }
const errors: Record<string, [status: number, message: string]> = {
  FORTNOX_IMPORT_REQUEST_INVALID: [400, 'Kontrollera projektnumret och fakturorna du valt.'],
  FORTNOX_PROJECT_UNAVAILABLE: [409, 'Välj ett aktivt projekt med ett sparat Fortnox-projektnummer.'],
  FORTNOX_IMPORT_PERIOD_INVALID: [400, 'För äldre fakturor väljer du högst 366 dagar och senast 30 november 2026.'],
  FORTNOX_IMPORT_SEARCH_CHANGED: [409, 'Fortnox-listan ändrades under hämtningen. Försök igen.'],
  FORTNOX_IMPORT_SEARCH_TRUNCATED: [409, 'Sökningen gav fler än 500 fakturor. Välj en kortare period för projektet.'],
  FORTNOX_IMPORT_PREVIEW_STALE: [409, 'Förhandsgranskningen har ändrats eller gått ut. Hämta på nytt.'],
  FORTNOX_IMPORT_CONNECTION_STALE: [409, 'Fortnox-anslutningen har ändrats. Ladda om sidan och hämta på nytt.'],
  FORTNOX_IMPORT_LEDGER_TOO_LARGE: [503, 'Gizmos fakturaregister är för stort för den här importen.'],
  FORTNOX_IMPORT_WRITE_FAILED: [503, 'Importen kunde inte bekräftas. Förhandsgranska på nytt innan du försöker igen.'],
  FORTNOX_SUPPLIER_INVOICE_CONSENT_REQUIRED: [409, 'Godkänn Leverantörsfakturor för Fortnox under Organisation → Integrationer och försök igen.'],
  FORTNOX_CONNECTION_NOT_FOUND: [409, 'Anslut Fortnox under Organisation → Integrationer och försök igen.'],
  FORTNOX_CONNECTION_NEEDS_REAUTHORIZATION: [409, 'Godkänn Fortnox-anslutningen på nytt under Organisation → Integrationer.'],
}

export async function POST(request: Request) {
  try {
    const body = await supplierInvoiceRequestBody(request)
    const context = await supplierInvoiceContext({ adminOnly: true })
    const result = await runFortnoxSupplierInvoiceImport(context, body)
    return NextResponse.json(result, { headers })
  } catch (error) {
    const code = error instanceof Error ? error.message : ''
    if (Object.hasOwn(errors, code)) {
      const [status, message] = errors[code]
      return NextResponse.json({ code, error: message }, { status, headers })
    }
    if (code.startsWith('FORTNOX_')) {
      const failure = fortnoxFailure(error)
      return NextResponse.json({ code: failure.code, error: failure.message }, { status: failure.status, headers })
    }
    return supplierInvoiceError(error)
  }
}
