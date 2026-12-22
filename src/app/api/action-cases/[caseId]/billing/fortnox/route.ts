import { NextResponse } from 'next/server'
import { customerOfferContext, customerOfferError, offerRequestBody } from '@/lib/action-cases/customerOffersHttp'
import { projectFortnoxCustomer } from '@/lib/action-cases/projectBillingFortnoxServer'
import { customerFailure } from '@/lib/customers/http'
import { assertFortnoxSameOrigin, FORTNOX_RESPONSE_HEADERS as headers, fortnoxFailure } from '@/lib/fortnox/http'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function POST(request: Request, { params }: { params: Promise<{ caseId: string }> }) {
  try {
    assertFortnoxSameOrigin(request)
    const result = await projectFortnoxCustomer(await customerOfferContext(), (await params).caseId, await offerRequestBody(request))
    return NextResponse.json(result, { headers })
  } catch (error) {
    const code = error instanceof Error ? error.message : ''
    if (code.startsWith('FORTNOX_')) {
      const failure = fortnoxFailure(error)
      return NextResponse.json({ error: failure.message }, { status: failure.status, headers })
    }
    if (/^CUSTOMER_(?!OFFER_|REGISTRY_)/.test(code)) {
      const failure = customerFailure(error)
      return NextResponse.json({ error: failure.message }, { status: failure.status, headers })
    }
    return customerOfferError(error)
  }
}
