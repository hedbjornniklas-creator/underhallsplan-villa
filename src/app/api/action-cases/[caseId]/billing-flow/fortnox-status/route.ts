import { NextResponse } from 'next/server'
import { customerOfferContext, offerRequestBody } from '@/lib/action-cases/customerOffersHttp'
import { getBillingFlow } from '@/lib/action-cases/billingFlowServer'
import { billingFlowError } from '@/lib/action-cases/billingFlowHttp'
import { billingFail } from '@/lib/action-cases/billingFlow'
import { syncInvoiceStatus } from '@/lib/action-cases/invoiceStatusSync'
import { assertFortnoxSameOrigin } from '@/lib/fortnox/http'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { readInvoiceStatus } from '@/lib/action-cases/invoiceStatus'

export const maxDuration = 110
export async function POST(request: Request, { params }: { params: Promise<{ caseId: string }> }) {
  try {
    assertFortnoxSameOrigin(request)
    const { caseId } = await params
    const ctx = await customerOfferContext()
    if (!ctx.isOrgAdmin) billingFail('FORBIDDEN')
    const data = await getBillingFlow(ctx, caseId)
    if (!data.canManage || !data.fortnoxDraftEnabled || data.cancelled || data.flow.economyClosed) billingFail('FORBIDDEN')
    const body = await offerRequestBody(request)
    const refreshed = await syncInvoiceStatus(Date.now() + 55000, { caseId, orgId: ctx.orgId, force: body.force === true })
    const status = await readInvoiceStatus(createSupabaseAdminClient(), ctx.orgId, caseId, data.flow)
    return NextResponse.json({ refreshed, status }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    return billingFlowError(error)
  }
}
