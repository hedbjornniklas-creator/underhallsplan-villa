import { notFound, redirect } from 'next/navigation'
import { requireOrgContext } from '@/lib/assignments/server'
import { requireModuleAccess } from '@/lib/access/server'
import { authLoginUrl } from '@/lib/auth/returnPath'
import { currentAuthReturnPath } from '@/lib/auth/serverRecovery'
import { canOpenStandaloneQuestion, standaloneQuestionReturnProject } from '@/lib/action-cases/standaloneQuestionServer'
import { questionUuid } from '@/lib/action-cases/projectQuestions'
import { standaloneQuestionDraftUrl, standaloneQuestionUrl } from '@/lib/action-cases/questionActivity'
import StandaloneQuestion from '@/components/tasks/StandaloneQuestion'

export const dynamic = 'force-dynamic'

export default async function StandaloneQuestionPage({ params, searchParams }: {
  params: Promise<{ workspaceId: string }>; searchParams: Promise<{ question?: string; fromProject?: string; draft?: string }>
}) {
  const { workspaceId } = await params
  const { question, fromProject, draft } = await searchParams
  if (typeof question !== 'string') notFound()
  const questionId = question === 'new' ? null : question
  const draftId = questionId === null && questionUuid(draft) ? draft : undefined
  const org = await requireOrgContext().catch(async (error: unknown) => {
    if (error instanceof Error && error.message === 'UNAUTHORIZED')
      redirect(authLoginUrl(await currentAuthReturnPath(draftId ? standaloneQuestionDraftUrl(workspaceId, draftId)
        : standaloneQuestionUrl(workspaceId, questionId, questionUuid(fromProject) ? fromProject : undefined))))
    throw error
  })
  await requireModuleAccess({ productKey: 'dashboard', moduleKey: 'tasks', scopeType: 'organization', scopeId: org.orgId })
  const ctx = { orgId: org.orgId, userId: org.userId }
  if (!await canOpenStandaloneQuestion(ctx, workspaceId, questionId)) notFound()
  const returnProject = questionId && questionUuid(fromProject) ? await standaloneQuestionReturnProject(ctx, workspaceId, questionId, fromProject) : undefined
  return <StandaloneQuestion key={`${workspaceId}:${question}:${draftId ?? ''}`} caseId={workspaceId} questionId={questionId} draftId={draftId} returnProject={returnProject} />
}
