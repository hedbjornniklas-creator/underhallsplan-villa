import { NextResponse } from 'next/server'
import { customerOfferContext, customerOfferError, offerRequestBody } from '@/lib/action-cases/customerOffersHttp'
import { linkStandaloneQuestion, standaloneQuestionProjects } from '@/lib/action-cases/standaloneQuestionServer'

export const dynamic = 'force-dynamic'
type Route = { params: Promise<{ caseId: string; questionId: string }> }
const privateHeaders = { 'Cache-Control': 'private, no-store' }

export async function GET(_request: Request, route: Route) {
  try {
    const ctx = await customerOfferContext(), { caseId, questionId } = await route.params
    return NextResponse.json({ projects: await standaloneQuestionProjects(ctx, caseId, questionId) }, { headers: privateHeaders })
  } catch (error) { return customerOfferError(error) }
}

export async function POST(request: Request, route: Route) {
  try {
    const ctx = await customerOfferContext(), { caseId, questionId } = await route.params
    const body = await offerRequestBody(request)
    return NextResponse.json(await linkStandaloneQuestion(ctx, caseId, questionId, body.projectId), { headers: privateHeaders })
  } catch (error) { return customerOfferError(error) }
}
