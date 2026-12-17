import { after, NextResponse } from 'next/server'
import { customerOfferContext, customerOfferError, offerRequestBody } from '@/lib/action-cases/customerOffersHttp'
import { getProjectQuestionList, getProjectQuestions, mutateProjectQuestion } from '@/lib/action-cases/projectQuestionsServer'
import { runTaskFollowupBatch } from '@/lib/tasks/automation'

export const dynamic = 'force-dynamic'
type Route = { params: Promise<{ caseId: string }> }
export async function GET(request: Request, route: Route) {
  try {
    const ctx = await customerOfferContext(), { caseId } = await route.params
    const params = new URL(request.url).searchParams
    const data = params.get('view') === 'list' ? await getProjectQuestionList(ctx, caseId)
      : await getProjectQuestions(ctx, caseId, params.get('questionId') ?? undefined)
    return NextResponse.json(data, { headers: { 'Cache-Control': 'no-store' } })
  }
  catch (error) { return customerOfferError(error) }
}
export async function POST(request: Request, route: Route) {
  try {
    const ctx = await customerOfferContext(), body = await offerRequestBody(request)
    const result = await mutateProjectQuestion(ctx, (await route.params).caseId, body)
    if (body.operation === 'send' || body.operation === 'dispatch_reassignment' || body.operation === 'share_files') after(async () => {
      try { await runTaskFollowupBatch({ limit: 5 }) } catch { console.error('PROJECT_QUESTION_FOLLOWUP_FAILED') }
    })
    return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) { return customerOfferError(error) }
}
