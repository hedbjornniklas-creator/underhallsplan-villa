import { requireTimeAccount, timeProjects } from '@/lib/gizmo-mobile/access'
import { parseWrite } from '@/lib/gizmo-mobile/command'
import { change, type Command, type Ledger } from '@/lib/gizmo-mobile/time'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const headers = {
  'Cache-Control': 'private, no-store, max-age=0',
  'X-Robots-Tag': 'noindex, nofollow',
  Vary: 'Cookie, X-Gizmo-Time-Scope',
}

function failure(status: number, error: string) {
  return Response.json({ error }, { status, headers })
}

function mapFailure(error: unknown) {
  const code = error instanceof Error ? error.message : ''
  switch (code) {
    case 'UNAUTHORIZED': return failure(401, 'Logga in igen för att öppna Min dag.')
    case 'PRODUCT_ACCESS_REQUIRED':
    case 'MODULE_ACCESS_REQUIRED':
    case 'ORG_MEMBERSHIP_REQUIRED':
    case 'GIZMO_TIME_FORBIDDEN': return failure(403, 'Du saknar åtkomst till tidrapportering i det här företaget.')
    case 'GIZMO_TIME_INVALID': return failure(400, 'Kontrollera uppgifterna för tidrapporteringen.')
    case 'GIZMO_TIME_PROJECT': return failure(409, 'Projektet är inte längre tillgängligt. Ladda om sidan.')
    case 'GIZMO_TIME_CONFLICT': return failure(409, 'Tiden har ändrats på en annan enhet eller flik. Ladda om sidan.')
    case 'GIZMO_TIME_LOCKED': return failure(409, 'Dagen är redan inlämnad och låst. Ladda om sidan.')
    case 'GIZMO_TIME_SCHEMA_REQUIRED':
      return failure(503, 'Tidrapporteringen är inte aktiverad i databasen ännu. Databasmigreringen för Gizmo Mobil behövs.')
    default: return failure(503, 'Kunde inte bekräfta tidrapporten hos Gizmo. Ladda om och kontrollera tiden.')
  }
}

// Only ever write the change derived on the server. No ledger, source,
// timestamp, identity or list of authorized projects is accepted from a device.
function delta(command: Command, next: Ledger) {
  switch (command.kind) {
    case 'choose': return { preferred: next.preferred }
    case 'save': return { entry: next.entries.at(-1), timer: next.timer }
    case 'remove': return { id: command.id }
    case 'submit': return { day: command.day }
    case 'reopen': throw new Error('GIZMO_TIME_LOCKED')
    default: return { timer: next.timer }
  }
}

async function handle(request: Request, write: boolean) {
  // Time at receipt, before authentication and database round trips.
  const receivedAt = Date.now()
  const origin = request.headers.get('origin')
  const site = request.headers.get('sec-fetch-site')
  if ((origin && origin !== new URL(request.url).origin) || (site && site !== 'same-origin' && site !== 'none')) {
    return failure(403, 'Öppna tidrapporten i Gizmo Mobil.')
  }
  if (write && request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
    return failure(415, 'Ogiltigt anrop till tidrapporteringen.')
  }
  try {
    const { orgId, profileId, scope } = await requireTimeAccount()
    // A different login in another tab must not redirect a pending write.
    if (request.headers.get('x-gizmo-time-scope') !== scope) {
      return failure(403, 'Användaren eller företaget har ändrats. Ladda om sidan.')
    }
    const input = write ? parseWrite(await request.json().catch(() => null)) : null
    const db = createSupabaseAdminClient()
    async function rpc(name: string, args: Record<string, unknown> = {}) {
      const { data, error } = await db.rpc(name, { p_org_id: orgId, p_profile_id: profileId, ...args })
      if (error) {
        if (['PGRST202', 'PGRST205', '42883', '42P01'].includes(error.code)) throw new Error('GIZMO_TIME_SCHEMA_REQUIRED')
        throw new Error(error.message)
      }
      if (!data || !Number.isInteger(data.revision) || !Array.isArray(data.entries) || !Array.isArray(data.submitted)) {
        throw new Error('GIZMO_TIME_UNAVAILABLE')
      }
      return data as Ledger
    }
    const ledger = await rpc('read_gizmo_mobile_time')
    if (!input) return Response.json({ ledger }, { headers })
    const { revision, command } = input
    if (revision !== ledger.revision) throw new Error('GIZMO_TIME_CONFLICT')
    const projectIds = (await timeProjects(orgId)).map(p => p.id)
    if (command.kind === 'submit' && ledger.entries.some(e => e.day === command.day && !projectIds.includes(e.projectId))) {
      throw new Error('GIZMO_TIME_PROJECT')
    }
    let next: Ledger
    try {
      next = change(ledger, command, projectIds, receivedAt)
    } catch (reason) {
      return failure(422, reason instanceof Error ? reason.message : 'Kontrollera tiderna.')
    }
    const saved = await rpc('write_gizmo_mobile_time', {
      p_revision: revision, p_kind: command.kind, p_delta: delta(command, next),
    })
    return Response.json({ ledger: saved }, { headers })
  } catch (error) {
    return mapFailure(error)
  }
}

export function GET(request: Request) { return handle(request, false) }
export function POST(request: Request) { return handle(request, true) }
