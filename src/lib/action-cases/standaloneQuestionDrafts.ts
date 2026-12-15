import { questionUuid } from './projectQuestions'

export type StandaloneLocalDraft = { id: string; key: string; title: string }

export function readStandaloneQuestionDrafts(
  storage: Pick<Storage, 'getItem' | 'key' | 'length'>, userId: string, caseId: string, includeLegacy = false,
) {
  const prefix = `gizmo-question:${userId}:${caseId}:`
  const suffix = ':details'
  const drafts = new Map<string, StandaloneLocalDraft>()

  function read(key: string, id: string) {
    if (!questionUuid(id) || drafts.has(id)) return
    try {
      const local = JSON.parse(storage.getItem(key) ?? 'null')
      if (local?.revision !== 0 || local.value?.questionId !== id) return
      const { title, description } = local.value?.body ?? {}
      if (typeof title !== 'string' || typeof description !== 'string') return
      if (title.trim() || description.trim() || local.pending) drafts.set(id, { id, key, title: title.trim() })
    } catch { /* An unreadable draft must not prevent starting a new question. */ }
  }

  try {
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index)
      if (key?.startsWith(prefix) && key.endsWith(suffix)) read(key, key.slice(prefix.length, -suffix.length))
    }

    // Older deep links seeded a single draft before the workspace user was loaded.
    // Offer it only after the standalone creation route has verified the owner.
    if (includeLegacy) {
      const legacyPrefix = `gizmo-question:undefined:${caseId}:`
      const legacyId = storage.getItem(`${legacyPrefix}new:identity`)
      if (questionUuid(legacyId)) read(`${legacyPrefix}${legacyId}${suffix}`, legacyId)
    }
  } catch { /* Storage can be disabled or inaccessible. */ }
  return [...drafts.values()]
}
