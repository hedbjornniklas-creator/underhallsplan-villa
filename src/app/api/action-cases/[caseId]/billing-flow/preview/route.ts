import { NextResponse } from 'next/server'
import { customerOfferContext, offerRequestBody } from '@/lib/action-cases/customerOffersHttp'
import { getBillingFlow } from '@/lib/action-cases/billingFlowServer'
import { billingFlowError } from '@/lib/action-cases/billingFlowHttp'
import { projectBillingPreview } from '@/lib/action-cases/billingPreviewServer'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function POST(request: Request, { params }: { params: Promise<{ caseId: string }> }) {
  try {
    const ctx = await customerOfferContext(), { caseId } = await params
    const payload = await offerRequestBody(request)
    const result = await projectBillingPreview(ctx, caseId, await getBillingFlow(ctx, caseId), payload)
    return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) { return billingFlowError(error) }
}
