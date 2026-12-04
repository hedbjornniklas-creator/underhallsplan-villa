import { NextResponse } from 'next/server'
import { customerOfferContext } from '@/lib/action-cases/customerOffersHttp'
import { projectFileLibrary } from '@/lib/action-cases/projectFileLibraryServer'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
type Route = { params: Promise<{ caseId: string }> }
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })
const messages: Record<string, [number, string]> = {
  UNAUTHORIZED: [401, 'Logga in igen.'], ORG_MEMBERSHIP_REQUIRED: [403, 'Du saknar åtkomst till organisationen.'],
  MODULE_ACCESS_REQUIRED: [403, 'Du saknar åtkomst till Gizmo.'], ORG_SELECTION_INVALID: [403, 'Välj rätt organisation.'],
  FILE_LIBRARY_DISABLED: [404, 'Filpiloten är inte aktiverad.'], FILE_LIBRARY_CONFIG: [503, 'Microsoft-kopplingen behöver konfigureras.'],
  FILE_LIBRARY_FORBIDDEN: [403, 'Filen eller mappen ligger utanför din teståtkomst.'], FILE_LIBRARY_AUTH: [503, 'Microsoft-kopplingens behörighet behöver kontrolleras.'],
  FILE_LIBRARY_INVALID: [400, 'Kontrollera filen, mappen och dina val.'], FILE_LIBRARY_NAME: [400, 'Ange ett giltigt fil- eller mappnamn utan otillåtna tecken.'],
  FILE_LIBRARY_UPLOAD: [400, 'Välj en bild, PDF, Word-, Excel- eller textfil, högst 25 MB.'],
  FILE_LIBRARY_CONFLICT: [409, 'Filen har ändrats eller namnet används redan. Uppdatera listan innan du försöker igen.'],
  FILE_LIBRARY_CONFIRM: [400, 'Bekräfta att filen ska tas bort.'], FILE_LIBRARY_FOLDER_DELETE: [409, 'Mappar kan inte raderas i filpiloten.'],
  FILE_LIBRARY_UNINITIALIZED: [404, 'Projektmappen är inte skapad.'], FILE_LIBRARY_DELETE_DISABLED: [403, 'Radering är avstängd i filpiloten.'],
  FILE_LIBRARY_NOT_FOUND: [404, 'Filen eller mappen finns inte längre på samma plats. Uppdatera listan.'],
  FILE_LIBRARY_BUSY: [503, 'Microsoft är tillfälligt upptaget. Vänta en stund och uppdatera listan innan du försöker igen.'],
  FILE_LIBRARY_CLOSED: [409, 'Projektet är avslutat. Filerna är skrivskyddade.'],
}
function failure(error: unknown) {
  const code = error instanceof Error ? error.message : ''
  const [status, message] = messages[code] ?? [503, 'Åtgärden kunde inte bekräftas. Uppdatera listan innan du försöker igen.']
  return json({ code: messages[code] ? code : 'FILE_LIBRARY_PROVIDER', error: message }, status)
}
async function requestBody(request: Request) {
  if (request.headers.get('origin') !== new URL(request.url).origin) throw new Error('FILE_LIBRARY_FORBIDDEN')
  if (!request.headers.get('content-type')?.startsWith('application/json')) throw new Error('FILE_LIBRARY_INVALID')
  const reader = request.body?.getReader(), parts: Uint8Array[] = []
  if (!reader) throw new Error('FILE_LIBRARY_INVALID')
  let bytes = 0
  for (;;) {
    const chunk = await reader.read()
    if (chunk.done) break
    bytes += chunk.value.byteLength
    if (bytes > 16000) { await reader.cancel(); throw new Error('FILE_LIBRARY_INVALID') }
    parts.push(chunk.value)
  }
  try {
    const body = JSON.parse(Buffer.concat(parts).toString('utf8'))
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error()
    return body as Record<string, unknown>
  } catch { throw new Error('FILE_LIBRARY_INVALID') }
}
export async function GET(request: Request, route: Route) {
  try {
    const context = await customerOfferContext(), { caseId } = await route.params
    const library = await projectFileLibrary(context, caseId), search = new URL(request.url).searchParams
    if (search.has('file')) {
      const { file, stream } = await library.content(search.get('file')!)
      const inline = /^(image\/(jpeg|png|webp)|application\/pdf)$/.test(file.contentType) && !search.has('download')
      return new Response(stream, { headers: {
        'Content-Type': inline ? file.contentType : 'application/octet-stream',
        'Content-Length': String(file.size), 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="file"; filename*=UTF-8''${encodeURIComponent(file.name).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase())}`,
      } })
    }
    return json(await library.list(search.get('folder')))
  } catch (error) { return failure(error) }
}
export async function POST(request: Request, route: Route) {
  try {
    const context = await customerOfferContext(), { caseId } = await route.params, body = await requestBody(request)
    return json(await (await projectFileLibrary(context, caseId)).command(body))
  } catch (error) { return failure(error) }
}
