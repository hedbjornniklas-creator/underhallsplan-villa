import { NextResponse } from 'next/server'
import { customerOfferContext, customerOfferError, offerRequestBody } from '@/lib/action-cases/customerOffersHttp'
import { ensureStandaloneQuestionWorkspace } from '@/lib/action-cases/standaloneQuestionServer'

export async function POST(request: Request) {
  try {
    const ctx = await customerOfferContext()
    await offerRequestBody(request)
    const caseId = await ensureStandaloneQuestionWorkspace(ctx)
    return NextResponse.json({ caseId }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) { return customerOfferError(error) }
}
