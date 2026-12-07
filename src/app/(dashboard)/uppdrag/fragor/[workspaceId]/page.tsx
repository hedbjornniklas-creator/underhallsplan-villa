import { notFound, redirect } from 'next/navigation'
import { requireOrgContext } from '@/lib/assignments/server'
import { requireModuleAccess } from '@/lib/access/server'
import { authLoginUrl } from '@/lib/auth/returnPath'
import { currentAuthReturnPath } from '@/lib/auth/serverRecovery'
import { canOpenStandaloneQuestion } from '@/lib/action-cases/standaloneQuestionServer'
import { standaloneQuestionUrl } from '@/lib/action-cases/questionActivity'
import StandaloneQuestion from '@/components/tasks/StandaloneQuestion'

export const dynamic = 'force-dynamic'

export default async function StandaloneQuestionPage({ params, searchParams }: {
  params: Promise<{ workspaceId: string }>; searchParams: Promise<{ question?: string }>
}) {
  const { workspaceId } = await params
  const { question } = await searchParams
  if (typeof question !== 'string') notFound()
  const org = await requireOrgContext().catch(async (error: unknown) => {
    if (error instanceof Error && error.message === 'UNAUTHORIZED')
      redirect(authLoginUrl(await currentAuthReturnPath(standaloneQuestionUrl(workspaceId, question === 'new' ? null : question))))
    throw error
  })
  await requireModuleAccess({ productKey: 'dashboard', moduleKey: 'tasks', scopeType: 'organization', scopeId: org.orgId })
  const questionId = question === 'new' ? null : question
  if (!await canOpenStandaloneQuestion({ orgId: org.orgId, userId: org.userId }, workspaceId, questionId)) notFound()
  return <StandaloneQuestion key={`${workspaceId}:${question}`} caseId={workspaceId} questionId={questionId} />
}
