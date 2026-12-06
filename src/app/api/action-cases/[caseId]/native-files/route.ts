import { NextResponse } from 'next/server'
import { customerOfferContext, offerRequestBody } from '@/lib/action-cases/customerOffersHttp'
import { nativeFileCommand, nativeFileId, type NativeFilePlacement, type NativeFolder } from '@/lib/action-cases/nativeProjectFiles'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'
type Route = { params: Promise<{ caseId: string }> }
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })
const messages: Record<string, [number, string]> = {
  UNAUTHORIZED: [401, 'Logga in igen.'], ORG_MEMBERSHIP_REQUIRED: [403, 'Du saknar åtkomst till organisationen.'],
  MODULE_ACCESS_REQUIRED: [403, 'Du saknar åtkomst till Gizmo.'], ORG_SELECTION_INVALID: [403, 'Välj rätt organisation.'],
  NATIVE_FILES_FORBIDDEN: [403, 'Du saknar åtkomst till projektet.'],
  NATIVE_FILES_INVALID: [400, 'Kontrollera namnet och dina val.'],
  NATIVE_FILES_NOT_FOUND: [404, 'Filen, mappen eller projektet finns inte längre.'],
  NATIVE_FILES_CLOSED: [409, 'Ett avslutat projekt är skrivskyddat.'],
  NATIVE_FILES_STALE: [409, 'Aktuell revision har ändrats. Uppdatera listan och kontrollera valet.'],
  NATIVE_FILES_FOLDER_NOT_EMPTY: [409, 'Mappen måste vara tom innan den kan tas bort.'],
  NATIVE_FILES_DUPLICATE: [409, 'Det finns redan en mapp med det namnet här.'],
  NATIVE_FILES_SCHEMA: [503, 'Mappar och ritningsrevisioner är inte aktiverade i databasen ännu.'],
}
function failure(cause: unknown) {
  const code = cause instanceof Error ? cause.message : ''
  const [status, error] = messages[code] ?? [500, 'Ändringen kunde inte bekräftas. Uppdatera fillistan och försök igen.']
  return json({ error }, status)
}
function checked(error: { code?: string; message: string } | null) {
  if (!error) return
  if (['42P01', '42883', 'PGRST202', 'PGRST205'].includes(error.code ?? '')) throw new Error('NATIVE_FILES_SCHEMA')
  throw new Error(error.message)
}
async function paged<T>(read: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { code?: string; message: string } | null }>) {
  const rows: T[] = []
  for (let first = 0; ; first += 500) {
    const result = await read(first, first + 499)
    checked(result.error)
    const page = result.data ?? []
    rows.push(...page)
    if (page.length < 500) return rows
  }
}

export async function GET(_request: Request, route: Route) {
  try {
    const ctx = await customerOfferContext(), caseId = nativeFileId((await route.params).caseId), db = createSupabaseAdminClient()
    const project = await db.from('action_cases').select('id').eq('id', caseId).eq('org_id', ctx.orgId).maybeSingle()
    checked(project.error)
    if (!project.data) throw new Error('NATIVE_FILES_NOT_FOUND')
    const [folders, files] = await Promise.all([
      paged<NativeFolder>((from, to) => db.from('action_case_file_folders').select('id,parent_id,name').eq('action_case_id', caseId).order('id').range(from, to)),
      paged<NativeFilePlacement>((from, to) => db.from('action_case_file_organization').select('attachment_id,folder_id,drawing_number,revision,is_current').eq('action_case_id', caseId).order('attachment_id').range(from, to)),
    ])
    return json({ folders, files })
  } catch (error) { return failure(error) }
}

export async function POST(request: Request, route: Route) {
  try {
    if (request.headers.get('origin') !== new URL(request.url).origin) throw new Error('NATIVE_FILES_FORBIDDEN')
    const ctx = await customerOfferContext(), caseId = nativeFileId((await route.params).caseId)
    const body = await offerRequestBody(request).catch(() => { throw new Error('NATIVE_FILES_INVALID') })
    const result = await createSupabaseAdminClient().rpc('write_action_case_file_organization', {
      p_org_id: ctx.orgId, p_case_id: caseId, p_actor_id: ctx.userId, p_command: nativeFileCommand(body),
    })
    checked(result.error)
    return json(result.data)
  } catch (error) { return failure(error) }
}
