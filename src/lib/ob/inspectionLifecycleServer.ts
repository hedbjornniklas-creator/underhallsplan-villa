import 'server-only'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { parseInspectionLifecycle, parseInspectionLifecycleCommand, type InspectionLifecycleCommand } from './inspectionLifecycle'

type Scope = { orgId: string; inspectionId: string; userId: string }
const knownErrors = ['OB_LIFECYCLE_FORBIDDEN', 'OB_LIFECYCLE_INPUT_INVALID', 'OB_LIFECYCLE_CONFLICT',
  'OB_LIFECYCLE_DELETE_BLOCKED', 'OB_LIFECYCLE_ARCHIVE_BLOCKED', 'OB_LIFECYCLE_RESTORE_BLOCKED']
const missingSchema = new Set(['42P01', '42703', '42883', 'PGRST202', 'PGRST204', 'PGRST205'])

async function rpc(name: string, input: Record<string, unknown>) {
  try {
    const { data, error } = await createSupabaseAdminClient().rpc(name, input)
    if (error) {
      const code = knownErrors.find(candidate => error.message?.includes(candidate))
      throw new Error(code ?? (missingSchema.has(error.code ?? '') ? 'OB_LIFECYCLE_CONFIGURATION' : 'OB_LIFECYCLE_UNAVAILABLE'))
    }
    return data
  } catch (error) {
    if (error instanceof Error && [...knownErrors, 'OB_LIFECYCLE_CONFIGURATION'].includes(error.message)) throw error
    throw new Error('OB_LIFECYCLE_UNAVAILABLE')
  }
}

const scopeArgs = (scope: Scope) => ({ p_org_id: scope.orgId, p_inspection_id: scope.inspectionId, p_actor: scope.userId })

export async function getInspectionLifecycle(scope: Scope) {
  const lifecycle = parseInspectionLifecycle(await rpc('ob_inspection_lifecycle_state', scopeArgs(scope)))
  if (!lifecycle) throw new Error('OB_LIFECYCLE_UNAVAILABLE')
  return lifecycle
}

export async function commandInspectionLifecycle(scope: Scope, command: InspectionLifecycleCommand) {
  const parsed = parseInspectionLifecycleCommand(command)
  const result = await rpc('ob_inspection_lifecycle_command', { ...scopeArgs(scope), p_operation: parsed.action,
    p_expected_revision: parsed.expectedRevision, p_expected_status: parsed.expectedStatus, p_expected_locked_at: parsed.expectedLockedAt })
  if (parsed.action === 'delete_draft' && result?.deleted === true) return { deleted: true as const }
  const lifecycle = parseInspectionLifecycle(result?.lifecycle)
  if (result?.deleted !== false || !lifecycle) throw new Error('OB_LIFECYCLE_UNAVAILABLE')
  return { deleted: false as const, lifecycle }
}
