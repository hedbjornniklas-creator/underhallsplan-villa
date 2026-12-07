import { NextResponse } from 'next/server'
import {
  supplierInvoiceContext, supplierInvoiceError, supplierInvoiceRequestBody,
} from '@/lib/supplier-invoices/http'
import {
  getGizmoFortnoxProjectLinks, saveGizmoFortnoxProjectLink,
} from '@/lib/supplier-invoices/fortnoxProjectLinks'

export const dynamic = 'force-dynamic'
const response = (data: unknown) => NextResponse.json(data, { headers: { 'Cache-Control': 'private, no-store' } })

export async function GET() {
  try {
    const ctx = await supplierInvoiceContext({ adminOnly: true })
    return response(await getGizmoFortnoxProjectLinks(ctx.orgId))
  } catch (error) {
    return supplierInvoiceError(error)
  }
}

export async function PUT(request: Request) {
  try {
    const ctx = await supplierInvoiceContext({ adminOnly: true })
    const body = await supplierInvoiceRequestBody(request)
    return response(await saveGizmoFortnoxProjectLink(ctx, body))
  } catch (error) {
    return supplierInvoiceError(error)
  }
}
