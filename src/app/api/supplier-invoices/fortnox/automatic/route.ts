import { NextResponse } from 'next/server'
import { fortnoxFailure } from '@/lib/fortnox/http'
import { supplierInvoiceContext, supplierInvoiceError, supplierInvoiceRequestBody } from '@/lib/supplier-invoices/http'
import {
  fortnoxAutomaticErrorText, getFortnoxAutomaticWorkspace,
  previewFortnoxAutomaticProject, setFortnoxAutomaticProject,
} from '@/lib/supplier-invoices/fortnoxAutomaticServer'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

const headers = { 'Cache-Control': 'private, no-store' }

function failure(error: unknown) {
  const code = error instanceof Error ? error.message : ''
  const message = fortnoxAutomaticErrorText(code)
  if (message) {
    const status = code === 'FORTNOX_SYNC_INVALID' ? 400 :
      ['FORTNOX_SYNC_TIME_LIMIT', 'FORTNOX_SYNC_WRITE_FAILED', 'FORTNOX_TEMPORARILY_UNAVAILABLE'].includes(code) ? 503 : 409
    return NextResponse.json({ code, error: message }, { status, headers })
  }
  if (code.startsWith('FORTNOX_') && code !== 'FORTNOX_PROJECT_UNAVAILABLE' && code !== 'FORTNOX_PROJECT_LINK_STALE') {
    const result = fortnoxFailure(error)
    return NextResponse.json({ code: result.code, error: result.message }, { status: result.status, headers })
  }
  return supplierInvoiceError(error)
}

export async function GET() {
  try {
    const ctx = await supplierInvoiceContext({ adminOnly: true })
    return NextResponse.json(await getFortnoxAutomaticWorkspace(ctx.orgId), { headers })
  } catch (error) {
    return failure(error)
  }
}

export async function PATCH(request: Request) {
  try {
    const ctx = await supplierInvoiceContext({ adminOnly: true })
    const body = await supplierInvoiceRequestBody(request)
    return NextResponse.json(await setFortnoxAutomaticProject(ctx, body), { headers })
  } catch (error) {
    return failure(error)
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await supplierInvoiceContext({ adminOnly: true })
    const body = await supplierInvoiceRequestBody(request)
    return NextResponse.json(await previewFortnoxAutomaticProject(ctx, body), { headers })
  } catch (error) {
    return failure(error)
  }
}
