export type InspectionLifecycleAction = 'delete_draft' | 'archive' | 'restore'
export type InspectionLifecycle = {
  status: string | null
  lockedAt: string | null
  revision: number
  canDeleteDraft: boolean
  deleteBlockedReason: string | null
  canArchive: boolean
  canRestore: boolean
  restoreBlockedReason: string | null
}
export type InspectionLifecycleCommand = {
  action: InspectionLifecycleAction
  expectedRevision: number
  expectedStatus: string | null
  expectedLockedAt: string | null
}

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
const revision = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value < 2147483647
const status = (value: unknown): value is string | null => value === null || typeof value === 'string' && value.length <= 100
const timestamp = (value: unknown): value is string | null =>
  value === null || typeof value === 'string' && value.length <= 50 && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value))

export function parseInspectionLifecycle(value: unknown): InspectionLifecycle | null {
  if (!record(value) || !status(value.status) || !timestamp(value.lockedAt) || !revision(value.revision) ||
    typeof value.canDeleteDraft !== 'boolean' || typeof value.canArchive !== 'boolean' || typeof value.canRestore !== 'boolean' ||
    !status(value.deleteBlockedReason) || !status(value.restoreBlockedReason)) return null
  return {
    status: value.status, lockedAt: value.lockedAt, revision: value.revision,
    canDeleteDraft: value.canDeleteDraft, deleteBlockedReason: value.deleteBlockedReason,
    canArchive: value.canArchive, canRestore: value.canRestore, restoreBlockedReason: value.restoreBlockedReason,
  }
}

export function parseInspectionLifecycleCommand(value: unknown): InspectionLifecycleCommand {
  if (!record(value) || typeof value.action !== 'string' || !['delete_draft', 'archive', 'restore'].includes(value.action) ||
    !revision(value.expectedRevision) || !status(value.expectedStatus) || !timestamp(value.expectedLockedAt) ||
    Object.keys(value).some(key => !['action', 'expectedRevision', 'expectedStatus', 'expectedLockedAt'].includes(key))) {
    throw new Error('OB_LIFECYCLE_INPUT_INVALID')
  }
  return { action: value.action as InspectionLifecycleAction, expectedRevision: value.expectedRevision,
    expectedStatus: value.expectedStatus, expectedLockedAt: value.expectedLockedAt }
}

export function inspectionLifecycleAllows(state: InspectionLifecycle, action: InspectionLifecycleAction) {
  return action === 'archive' ? state.canArchive : action === 'restore' ? state.canRestore : state.canDeleteDraft
}
