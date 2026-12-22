import { NextResponse } from 'next/server'
import { customerOfferContext, offerRequestBody } from '@/lib/action-cases/customerOffersHttp'
import { projectFortnoxDraft } from '@/lib/action-cases/fortnoxDraftServer'
import { billingFlowError } from '@/lib/action-cases/billingFlowHttp'
import { assertFortnoxSameOrigin } from '@/lib/fortnox/http'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 120

export async function POST(request: Request, { params }: { params: Promise<{ caseId: string; basisId: string }> }) {
  try {
    assertFortnoxSameOrigin(request)
    const { caseId, basisId } = await params
    const result = await projectFortnoxDraft(await customerOfferContext(), caseId, basisId, await offerRequestBody(request))
    return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    return billingFlowError(error instanceof Error && error.message.startsWith('BILLING_') ? error : new Error('BILLING_DRAFT_FAILED'))
  }
}
