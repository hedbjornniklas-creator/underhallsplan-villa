// Real route and migration, isolated in-memory PostgreSQL. Only the identity,
// project directory and Supabase transport are replaced. No .env or network.
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
import ts from 'typescript'
import * as time from '../../src/lib/gizmo-mobile/time.ts'
import * as command from '../../src/lib/gizmo-mobile/command.ts'

const read = path => readFileSync(new URL('../../' + path, import.meta.url), 'utf8')
function load(path, imports, globals = {}) {
  const script = ts.transpileModule(read('src/' + path), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const exports = {}
  new Function('require', 'exports', ...Object.keys(globals), script)(key => {
    if (!Object.hasOwn(imports, key)) throw new Error('Unexpected import: ' + key)
    return imports[key]
  }, exports, ...Object.values(globals))
  return exports
}

export async function testBackend() {
  const db = new PGlite()
  const orgId = randomUUID(), profileId = randomUUID()
  const scope = 'org:' + orgId + ':user:' + profileId
  const projects = ['Villa Eken', 'Brf Linden'].map(title => ({ title, id: randomUUID() }))
  const fixture = { scope, projects, orgId, profileId, db, now: Date.now(), missing: false }
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table org_members (org_id uuid, profile_id uuid, is_active boolean, role text);
    create table action_cases (id uuid primary key, org_id uuid, title text, status text, question_workspace_owner_id uuid);
  `)
  await db.query("insert into org_members values($1,$2,true,'inspector')", [orgId, profileId])
  for (const project of projects) {
    await db.query("insert into action_cases values($1,$2,$3,'in_progress',null)", [project.id, orgId, project.title])
  }
  await db.exec(read('docs/db/2026-12-16_01_gizmo_mobile_time.sql'))
  await db.exec('set role service_role')
  async function rpc(name, args) {
    if (fixture.missing) return { error: { code: 'PGRST202' } }
    const names = ['p_org_id', 'p_profile_id']
    if (name === 'write_gizmo_mobile_time') names.push('p_revision', 'p_kind', 'p_delta')
    else if (name !== 'read_gizmo_mobile_time') throw new Error('Unexpected RPC')
    const params = names.map((param, i) => param + ' => $' + (i + 1)).join(',')
    try {
      const result = await db.query('select public.' + name + '(' + params + ') as ledger',
        names.map(param => param === 'p_delta' ? JSON.stringify(args[param]) : args[param]))
      return { data: result.rows[0].ledger }
    } catch (error) {
      return { error }
    }
  }
  const access = load('lib/gizmo-mobile/access.ts', {
    'server-only': {},
    '@/lib/organizations/administration': {
      requireOrganizationContext: () => ({ organization: { id: orgId }, profileId }),
    },
    '@/lib/access/server': {
      requireProductAccess: () => {},
      requireModuleAccess: () => ({ identity: { profileId } }),
    },
    '@/lib/action-cases/projectSwitcherServer': { getProjectSwitchOptions: () => projects },
  })
  const route = load('app/api/gizmo-mobil/tid/route.ts', {
    '@/lib/gizmo-mobile/access': access,
    '@/lib/gizmo-mobile/time': time,
    '@/lib/gizmo-mobile/command': command,
    '@/lib/supabase/admin': { createSupabaseAdminClient: () => ({ rpc }) },
  }, { Date: { now: () => fixture.now } })
  const fetch = async (path, options) => {
    if (path !== '/api/gizmo-mobil/tid') throw new Error('Unexpected endpoint')
    return route[options.method](new Request('http://localhost' + path, options))
  }
  const { transact } = load('lib/gizmo-mobile/storage.ts', { './time': time }, { fetch })
  return Object.assign(fixture, { route, transact })
}
