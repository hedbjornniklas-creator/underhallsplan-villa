import { NextResponse } from 'next/server'
import { customerOfferContext, offerRequestBody } from '@/lib/action-cases/customerOffersHttp'
import { getBillingFlow, writeBillingFlow } from '@/lib/action-cases/billingFlowServer'
import { projectBillingSummary } from '@/lib/action-cases/economyOverview'
import { billingFlowError } from '@/lib/action-cases/billingFlowHttp'
import { readInvoiceStatus } from '@/lib/action-cases/invoiceStatus'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'
type Params = { params: Promise<{ caseId: string }> }
export async function GET(_request: Request, { params }: Params) {
  try {
    const ctx = await customerOfferContext()
    const { caseId } = await params
    const data = await getBillingFlow(ctx, caseId)
    if (!ctx.isOrgAdmin || !data.canManage) delete data.fortnoxDraftEnabled
    if (data.fortnoxDraftEnabled) data.invoiceStatus = await readInvoiceStatus(createSupabaseAdminClient(), ctx.orgId, caseId, data.flow)
    if (new URL(_request.url).searchParams.get('view') === 'overview') {
      return NextResponse.json(projectBillingSummary(data), { headers: { 'Cache-Control': 'private, no-store' } })
    }
    delete data.billingCustomerId
    delete data.projectCustomerName
    const drafts = data.flow?.fortnoxDrafts
    if (drafts) return NextResponse.json({ ...data, flow: { ...data.flow, fortnoxDrafts: drafts.map(({ basisId, stage, number, externalAttachment }) =>
      ({ basisId, stage, number, externalAttachment })) } }, { headers: { 'Cache-Control': 'private, no-store' } })
    return NextResponse.json(data, { headers: { 'Cache-Control': 'no-store' } })
  }
  catch (error) { return billingFlowError(error) }
}
export async function POST(request: Request, { params }: Params) {
  try { return NextResponse.json(await writeBillingFlow(await customerOfferContext(), (await params).caseId, await offerRequestBody(request)), { headers: { 'Cache-Control': 'no-store' } }) }
  catch (error) { return billingFlowError(error) }
}
