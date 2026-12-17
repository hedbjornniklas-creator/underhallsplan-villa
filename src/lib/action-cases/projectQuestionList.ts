import type { QuestionActivity } from './questionActivity'
import type { ProjectQuestion, QuestionAssignee, QuestionWorkspace } from './projectQuestions'

export type QuestionListRow = Pick<ProjectQuestion, 'id' | 'number' | 'createdAt' | 'updatedAt'> & {
  body: Pick<ProjectQuestion['body'], 'title' | 'description' | 'status'> & { assignee: Pick<QuestionAssignee, 'kind' | 'id' | 'name'> | null }
  activity: QuestionActivity
  activeDueAt: string | null
  lastChange: { operation: string; createdAt: string; actorName: string } | null
}
export type ProjectQuestionList = Pick<QuestionWorkspace, 'userId' | 'managerId' | 'canManageParticipants'> & {
  questions: QuestionListRow[]
  linkedQuestions?: Array<QuestionListRow & { caseId: string }>
  assignees: Pick<QuestionAssignee, 'kind' | 'id' | 'name'>[]
}

// One mounted project only. Share the overview's in-flight read with the
// register, never a question detail, a failed read or a cross-project cache.
export function createQuestionListLoader(caseId: string) {
  let cached: { result: Promise<ProjectQuestionList>; expires: number } | undefined
  return function load(fresh = false) {
    if (!fresh && cached && cached.expires > Date.now()) return cached.result
    const result = fetch('/api/action-cases/' + caseId + '/questions?view=list', { cache: 'no-store' }).then(async response => {
      const data = await response.json()
      if (!response.ok || !Array.isArray(data.questions) || !Array.isArray(data.assignees) || typeof data.userId !== 'string')
        throw new Error(data.error || 'Frågorna kunde inte hämtas.')
      return data as ProjectQuestionList
    })
    cached = { result, expires: Date.now() + 30_000 }
    result.catch(() => { if (cached?.result === result) cached = undefined })
    return result
  }
}
export type QuestionListLoader = ReturnType<typeof createQuestionListLoader>
