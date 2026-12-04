export type WorkReadinessField = 'ownLaborReady' | 'materialPriceReady' | 'wasteSolutionReady'

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i

export function workReadinessCommand(payload: Record<string, unknown>) {
  const { itemId, caseId, expectedUpdatedAt, field, value } = payload
  if (typeof itemId !== 'string' || typeof caseId !== 'string' || !uuid.test(itemId) || !uuid.test(caseId)
    || (field !== 'ownLaborReady' && field !== 'materialPriceReady' && field !== 'wasteSolutionReady') || typeof value !== 'boolean') throw new Error('ACTION_CASE_ACTION_INVALID')
  if (typeof expectedUpdatedAt !== 'string' || !Number.isFinite(Date.parse(expectedUpdatedAt))) throw new Error('ACTION_CASE_ITEM_STALE')
  return { caseId, itemId, expectedUpdatedAt, [field]: value, ...(field === 'ownLaborReady' ? { requiresSubcontractor: false } : {}) }
}
