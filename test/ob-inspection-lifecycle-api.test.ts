import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import type * as Domain from '../src/lib/ob/inspectionLifecycle'
import type * as Server from '../src/lib/ob/inspectionLifecycleServer'
import type * as Route from '../src/app/api/ob/inspections/[id]/lifecycle/route'

function load<T>(path: string, dependencies: Record<string, unknown> = {}): T {
  const source = readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const compiledModule = { exports: {} }
  new Function('require', 'module', 'exports', code)((key: string) => {
    if (Object.hasOwn(dependencies, key)) return dependencies[key]
    throw new Error(`Unexpected dependency: ${key}`)
  }, compiledModule, compiledModule.exports)
  return compiledModule.exports as T
}
const domain = load<typeof Domain>('src/lib/ob/inspectionLifecycle.ts')
const http = load<typeof import('../src/lib/organizations/administrationHttp')>('src/lib/organizations/administrationHttp.ts')
const orgHttp = load<typeof import('../src/lib/ob/organizationHttp')>('src/lib/ob/organizationHttp.ts', { '@/lib/organizations/administrationHttp': http })
const ORG = '11111111-1111-4111-8111-111111111111'
const ID = '22222222-2222-4222-8222-222222222222'
const lifecycle = { status: 'ongoing', lockedAt: null, revision: 0, canDeleteDraft: false,
  deleteBlockedReason: 'NOT_DRAFT', canArchive: true, canRestore: false, restoreBlockedReason: null }
const command = { action: 'archive' as const, expectedRevision: 0, expectedStatus: 'ongoing', expectedLockedAt: null }

test('contract requires explicit versions/status/lock, rejects spoofed actors and malformed actions', () => {
  assert.deepEqual(domain.parseInspectionLifecycle(lifecycle), lifecycle)
  assert.deepEqual(domain.parseInspectionLifecycleCommand(command), command)
  for (const bad of [null, {}, { ...command, expectedRevision: -1 }, { ...command, action: ['archive'] },
    { ...command, expectedLockedAt: 'yesterday' }, { ...command, expectedStatus: undefined }, { ...command, userId: 'spoof' }]) {
    assert.throws(() => domain.parseInspectionLifecycleCommand(bad), /OB_LIFECYCLE_INPUT_INVALID/)
  }
  assert.equal(domain.parseInspectionLifecycle({ ...lifecycle, canArchive: 'true' }), null)
  assert.equal(domain.inspectionLifecycleAllows(lifecycle, 'delete_draft'), false)
})

function setup() {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = []
  const control = { denied: false, error: null as { code?: string; message?: string } | null, data: lifecycle as unknown }
  const server = load<typeof Server>('src/lib/ob/inspectionLifecycleServer.ts', {
    'server-only': {}, './inspectionLifecycle': domain,
    '@/lib/supabase/admin': { createSupabaseAdminClient: () => ({ rpc: async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args }); return { data: control.data, error: control.error }
    } }) },
  })
  const route = load<typeof Route>('src/app/api/ob/inspections/[id]/lifecycle/route.ts', {
    '@/lib/ob/organizationBindings': { requireObInspectionContext: async (id: string, orgId: string) => {
      if (control.denied) throw Error('OB_ORGANIZATION_FORBIDDEN')
      assert.equal(id, ID); assert.equal(orgId, ORG)
      return { userId: 'trusted-actor', orgId: ORG }
    } },
    '@/lib/ob/organizationHttp': orgHttp, '@/lib/organizations/administrationHttp': http,
    '@/lib/ob/inspectionLifecycle': domain, '@/lib/ob/inspectionLifecycleServer': server,
  })
  return { calls, control, route }
}
const context = { params: Promise.resolve({ id: ID }) }
const url = `https://example.invalid/api/ob/inspections/${ID}/lifecycle?orgId=${ORG}`
const post = (body: unknown = command, origin = 'https://example.invalid') => new Request(url, {
  method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body),
})

test('GET is private and owner scoped; no client-supplied actor or direct table writes', async () => {
  const { calls, route } = setup()
  const response = await route.GET(new Request(url), context)
  assert.equal(response.status, 200)
  assert.match(response.headers.get('cache-control') || '', /private, no-store/)
  assert.deepEqual(await response.json(), { lifecycle })
  assert.deepEqual(calls, [{ name: 'ob_inspection_lifecycle_state', args: { p_org_id: ORG, p_inspection_id: ID, p_actor: 'trusted-actor' } }])
})

test('command carries the reviewed state to the atomic RPC; no report renderer or storage dependency', async () => {
  const { calls, control, route } = setup()
  control.data = { deleted: false, lifecycle: { ...lifecycle, status: 'archived', canArchive: false, canRestore: true, revision: 1 } }
  assert.equal((await route.POST(post(), context)).status, 200)
  assert.deepEqual(calls, [{ name: 'ob_inspection_lifecycle_command', args: {
    p_org_id: ORG, p_inspection_id: ID, p_actor: 'trusted-actor', p_operation: 'archive',
    p_expected_revision: 0, p_expected_status: 'ongoing', p_expected_locked_at: null,
  } }])
})

test('cross-origin, invalid commands, missing/duplicate organization and colleague access never call the RPC', async () => {
  const { calls, control, route } = setup()
  assert.equal((await route.POST(post(command, 'https://evil.invalid'), context)).status, 403)
  assert.equal((await route.POST(post({ ...command, userId: 'spoof' }), context)).status, 400)
  assert.equal((await route.GET(new Request(url.split('?')[0]), context)).status, 400)
  assert.equal((await route.GET(new Request(`${url}&orgId=${ORG}`), context)).status, 400)
  control.denied = true
  assert.equal((await route.GET(new Request(url), context)).status, 403)
  assert.equal((await route.POST(post(), context)).status, 403)
  assert.equal(calls.length, 0)
})

test('migration absence and stale versions fail explicitly; internal database details are not exposed', async () => {
  const { control, route } = setup()
  control.error = { code: 'PGRST202', message: 'private schema details' }
  const missing = await route.GET(new Request(url), context)
  assert.equal(missing.status, 503)
  assert.equal((await missing.json()).code, 'OB_LIFECYCLE_CONFIGURATION')
  control.error = { message: 'OB_LIFECYCLE_CONFLICT' }
  assert.equal((await route.POST(post(), context)).status, 409)
  control.error = { message: 'private secret database detail' }
  const failed = await route.POST(post(), context)
  assert.equal(failed.status, 503)
  assert.ok(!(await failed.text()).includes('private secret'))
})

test('both list views use the same component and the property view no longer deletes directly', () => {
  const overview = readFileSync(new URL('../src/components/ob/ObOverview.tsx', import.meta.url), 'utf8')
  const property = readFileSync(new URL('../src/app/(app)/properties/[id]/ob/page.tsx', import.meta.url), 'utf8')
  assert.match(overview, /item\.canEdit !== false && <ObInspectionLifecycleActions/)
  assert.match(property, /<ObInspectionLifecycleActions/)
  assert.doesNotMatch(property, /\.delete\(\)/)
})
