import 'server-only'

import { NextResponse } from 'next/server'
import { FORTNOX_RESPONSE_HEADERS, fortnoxFailure } from '@/lib/fortnox/http'
import { supplierInvoiceError } from './http'

export function supplierInvoiceOriginalError(error: unknown) {
  if (error instanceof Error && error.message.startsWith('FORTNOX_') && error.message !== 'FORTNOX_INBOX_NOT_FOUND') {
    const failure = fortnoxFailure(error)
    return NextResponse.json({ code: failure.code, error: failure.message }, { status: failure.status, headers: FORTNOX_RESPONSE_HEADERS })
  }
  return supplierInvoiceError(error)
}
