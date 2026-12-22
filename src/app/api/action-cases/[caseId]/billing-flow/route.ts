import { NextResponse } from 'next/server'
import { customerOfferContext, offerRequestBody } from '@/lib/action-cases/customerOffersHttp'
import { getBillingFlow, writeBillingFlow } from '@/lib/action-cases/billingFlowServer'
import { billingFlowError } from '@/lib/action-cases/billingFlowHttp'

export const dynamic = 'force-dynamic'
type Params = { params: Promise<{ caseId: string }> }
export async function GET(_request: Request, { params }: Params) {
  try {
    const ctx = await customerOfferContext()
    const data = await getBillingFlow(ctx, (await params).caseId)
    if (!ctx.isOrgAdmin || !data.canManage) delete data.fortnoxDraftEnabled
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
