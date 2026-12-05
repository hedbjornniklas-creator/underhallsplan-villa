import { requireObInspectionContext } from '@/lib/ob/organizationBindings'
import { obRequestOrgId, obOrganizationFailure } from '@/lib/ob/organizationHttp'
import { organizationJson, readOrganizationJson } from '@/lib/organizations/administrationHttp'
import { parseInspectionLifecycleCommand } from '@/lib/ob/inspectionLifecycle'
import { getInspectionLifecycle, commandInspectionLifecycle } from '@/lib/ob/inspectionLifecycleServer'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
type Context = { params: Promise<{ id: string }> }

function failure(error: unknown) {
  const organization = obOrganizationFailure(error)
  if (organization) return organization
  const code = error instanceof Error ? error.message : ''
  const errors: Record<string, [number, string]> = {
    OB_LIFECYCLE_FORBIDDEN: [403, 'Du saknar behörighet att hantera besiktningen.'],
    OB_LIFECYCLE_INPUT_INVALID: [400, 'Åtgärden eller versionsuppgifterna är ogiltiga.'],
    OB_LIFECYCLE_CONFLICT: [409, 'Besiktningen har ändrats. Hämta aktuell status och kontrollera åtgärden igen.'],
    OB_LIFECYCLE_DELETE_BLOCKED: [409, 'Endast olåsta utkast utan kopplad uppdragsbekräftelse, rapport- eller låshistorik kan raderas.'],
    OB_LIFECYCLE_ARCHIVE_BLOCKED: [409, 'Endast pågående eller klara besiktningar kan arkiveras.'],
    OB_LIFECYCLE_RESTORE_BLOCKED: [409, 'Besiktningen kan inte återföras automatiskt. Äldre arkiveringar kan sakna sparad tidigare status.'],
    OB_LIFECYCLE_CONFIGURATION: [503, 'Databasstödet för besiktningens arkivåtgärder behöver installeras.'],
  }
  const entry = errors[code]
  return organizationJson({ code: entry ? code : 'OB_LIFECYCLE_UNAVAILABLE',
    error: entry?.[1] ?? 'Besiktningens åtgärder kunde inte hanteras. Försök igen.' }, entry?.[0] ?? 503)
}

export async function GET(request: Request, context: Context) {
  try {
    const { id } = await context.params
    const org = await requireObInspectionContext(id, obRequestOrgId(request, true))
    return organizationJson({ lifecycle: await getInspectionLifecycle({ orgId: org.orgId, userId: org.userId, inspectionId: id }) })
  } catch (error) { return failure(error) }
}

export async function POST(request: Request, context: Context) {
  try {
    const command = parseInspectionLifecycleCommand(await readOrganizationJson(request, { maxBytes: 2048 }))
    const { id } = await context.params
    const org = await requireObInspectionContext(id, obRequestOrgId(request, true))
    return organizationJson(await commandInspectionLifecycle({ orgId: org.orgId, userId: org.userId, inspectionId: id }, command))
  } catch (error) { return failure(error) }
}
