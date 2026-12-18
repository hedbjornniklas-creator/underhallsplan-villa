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

export type InitialQuestionList = Promise<{ caseId: string; list: ProjectQuestionList } | null>

// Only the first read in this mounted project may use the streamed list.
// Refreshes, including a return from an edit, must never replay it.
export function createQuestionListLoader(caseId: string, initial?: InitialQuestionList) {
  let cached: { result: Promise<ProjectQuestionList>; expires: number } | undefined
  async function read(seed?: InitialQuestionList): Promise<ProjectQuestionList> {
    if (seed) {
      try {
        const ready = await seed
        if (ready?.caseId === caseId) return ready.list
      } catch { /* A disconnected stream can still recover via the list endpoint. */ }
    }
    const response = await fetch('/api/action-cases/' + caseId + '/questions?view=list', { cache: 'no-store' })
    const data = await response.json()
    if (!response.ok || !Array.isArray(data.questions) || !Array.isArray(data.assignees) || typeof data.userId !== 'string')
      throw new Error(data.error || 'Frågorna kunde inte hämtas.')
    return data
  }
  return function load(fresh = false) {
    if (!fresh && cached && cached.expires > Date.now()) return cached.result
    const result = read(fresh ? undefined : initial)
    initial = undefined
    cached = { result, expires: Date.now() + 30_000 }
    result.catch(() => { if (cached?.result === result) cached = undefined })
    return result
  }
}
export type QuestionListLoader = ReturnType<typeof createQuestionListLoader>
