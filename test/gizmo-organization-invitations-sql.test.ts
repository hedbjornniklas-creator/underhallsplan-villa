import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
// @ts-expect-error Node strip-types requires the TypeScript extension.
import { gizmoOrganizationDb } from './helpers/gizmo-organization-db.ts'
// @ts-expect-error Node strip-types requires the TypeScript extension.
import { sql, person, organization, grant, asRole } from './helpers/platform-organization-db.ts'

const OB = 'inspections', TU = 'technical_investigations', GIZMO = 'tasks'
const ALL = [OB, GIZMO, TU]
const migration = sql('2026-12-04_01_gizmo_organization_invitations.sql')
const future = () => new Date(Date.now() + 86400000).toISOString()
const email = (profile: string) => `${profile}@example.test`
const token = () => createHash('sha256').update(randomUUID()).digest('hex')
type State = { role: string; isActive: boolean; modules: string[] }
const state = (modules: string[] = [], role = 'inspector', isActive = true): State => ({ role, isActive, modules })
const version = <T extends object>(values: T) => ({ ...values, moduleSetVersion: 3 })
const create = (db: PGlite, actor: string, admin: string, modules: string[] = ALL, request = randomUUID()) =>
  db.query<{ result: { organizationId: string } }>('select platform_organization_create($1,$2,$3) as result',
    [actor, request, JSON.stringify(version({ name: 'Gizmo organization', organizationNumber: null, adminProfileId: admin, modules }))])
const selectModules = (db: PGlite, actor: string, org: string, expected: string[], modules: string[]) =>
  db.query('select platform_organization_modules_save_v3($1,$2,$3,$4,3)', [actor, org, expected, modules])
const member = (db: PGlite, actor: string, org: string, profile: string, expected: State | null, values: State) =>
  db.query('select platform_organization_member_save($1,$2,$3,$4,$5)',
    [actor, org, profile, expected === null ? null : JSON.stringify(expected), JSON.stringify(version(values))])
const update = (db: PGlite, actor: string, org: string, profile: string, values: State) =>
  db.query('select organization_member_update($1,$2,$3,$4)', [actor, org, profile, JSON.stringify(version(values))])
const inviteValues = (profile: string, modules: string[] = [GIZMO]) => version({ requestId: randomUUID(), email: email(profile),
  fullName: 'Invitation name', role: 'inspector', modules, tokenHash: token(), expiresAt: future() })
const invite = (db: PGlite, actor: string, org: string, values: ReturnType<typeof inviteValues>) =>
  db.query<{ result: { id: string; modules: string[] } }>('select organization_invitation_create($1,$2,$3) as result',
    [actor, org, JSON.stringify(values)])
const accept = (db: PGlite, actor: string, hash: string) => db.query('select organization_invitation_accept($1,$2)', [actor, hash])
const active = async (db: PGlite, profile: string, org: string) => (await db.query<{ key: string }>(
  `select m.key from platform_access_assignments a join platform_modules m on m.id=a.module_id
   where a.profile_id=$1 and a.scope_type='organization' and a.scope_id=$2 and a.is_active
     and (a.expires_at is null or a.expires_at>now()) order by m.key`, [profile, org])).rows.map(row => row.key)

test('real SQL: Gizmo-only organization invitations preserve identity, scope and existing access', async t => {
  const db = await gizmoOrganizationDb()
  try {
    const operator = await person(db), admin = await person(db)
    await grant(db, operator)
    const legacy = await organization(db, admin)
    const legacyTask = await grant(db, admin, { product: 'dashboard', module: GIZMO, role: 'inspector', scope: 'organization', scopeId: legacy, expiresAt: future() })
    await db.query('insert into organization_enabled_modules(org_id,module_key,is_active) values($1,$2,true)', [legacy, TU])
    const tables = ['organizations', 'org_members', 'profiles', 'auth.users', 'profile_org_cards', 'organization_enabled_modules',
      'platform_access_assignments', 'organization_invitations', 'platform_organization_audit', 'platform_organization_create_requests',
      'task_recipient_identities', 'task_recipient_portal_grants']
    const snapshot = () => Promise.all(tables.map(async table => (await db.query(
      `select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb) as rows from ${table} t`)).rows))

    await t.test('missing Gizmo catalog aborts installation before changing existing boundaries', async () => {
      const before = await snapshot()
      await db.exec("update platform_modules set key='gizmo-catalog-unavailable' where key='tasks'")
      await assert.rejects(db.exec(migration), /ORG_GIZMO_INVITATIONS_PREREQUISITES_REQUIRED/u)
      await db.exec('rollback')
      await db.exec("update platform_modules set key='tasks' where key='gizmo-catalog-unavailable'")
      assert.deepEqual(await snapshot(), before)
    })

    await t.test('installation is additive, repeatable and has no implicit activation or personal grants', async () => {
      const before = await snapshot()
      const acceptanceBefore = (await db.query("select prosrc from pg_proc where oid='organization_invitation_accept(uuid,text)'::regprocedure")).rows
      await db.exec(migration)
      assert.deepEqual(await snapshot(), before)
      await db.exec(migration)
      assert.deepEqual(await snapshot(), before)
      assert.deepEqual((await db.query("select prosrc from pg_proc where oid='organization_invitation_accept(uuid,text)'::regprocedure")).rows, acceptanceBefore)
    })

    await t.test('public callers and inherited privileges cannot cross the server boundary', async () => {
      for (const role of ['anon', 'authenticated'] as const) await asRole(db, role, async () => {
        await assert.rejects(create(db, operator, admin), /permission denied/u)
        await assert.rejects(invite(db, admin, legacy, inviteValues(randomUUID())), /permission denied/u)
        await assert.rejects(selectModules(db, operator, legacy, [TU], ALL), /permission denied/u)
      })
      await asRole(db, 'service_role', async () => {
        await assert.rejects(db.query('select organization_apply_member_grants($1,$2,$3,$4,true,$5)',
          [admin, legacy, admin, 'inspector', [GIZMO]]), /permission denied/u)
      })
      await db.exec('grant service_role to authenticated')
      await assert.rejects(db.exec(migration), /ORG_INVITATION_ACL_INVALID/u)
      await db.exec('rollback; revoke service_role from authenticated')
    })

    await t.test('unmanaged Gizmo survives an unrelated TU member edit and entitlement edit', async () => {
      const before = (await db.query('select * from platform_access_assignments where id=$1', [legacyTask])).rows
      await update(db, admin, legacy, admin, state([TU], 'admin'))
      await selectModules(db, operator, legacy, [TU], [TU])
      assert.deepEqual((await db.query('select * from platform_access_assignments where id=$1', [legacyTask])).rows, before)
      assert.equal((await db.query('select 1 from organization_enabled_modules where org_id=$1 and module_key=$2', [legacy, GIZMO])).rows.length, 0)
      await assert.rejects(invite(db, admin, legacy, inviteValues(randomUUID())), /ORG_MODULE_NOT_ENABLED/u)
    })

    let org = ''
    await t.test('new organizations expose explicit three-module markers without auto-granting Gizmo', async () => {
      org = (await create(db, operator, admin)).rows[0].result.organizationId
      assert.deepEqual(await active(db, admin, org), ['admin'])
      assert.deepEqual((await db.query<{ module_key: string; is_active: boolean }>(
        'select module_key,is_active from organization_enabled_modules where org_id=$1 order by module_key', [org])).rows,
      ALL.map(module_key => ({ module_key, is_active: true })))
      assert.deepEqual((await db.query<{ modules: string[] }>('select platform_organization_validate_modules($1) as modules', [[TU, GIZMO, OB]])).rows[0].modules, ALL)
    })

    await t.test('legacy server payloads cannot erase a version-3 selection', async () => {
      const before = await snapshot(), target = randomUUID()
      for (const wrongVersion of [undefined, 2, '3', null]) {
        const patch = wrongVersion === undefined ? {} : { moduleSetVersion: wrongVersion }
        await assert.rejects(db.query('select platform_organization_create($1,$2,$3)', [operator, randomUUID(), JSON.stringify({
          name: 'Stale', organizationNumber: null, adminProfileId: admin, modules: [OB, TU], ...patch,
        })]), /ORG_MODULE_SELECTION_REFRESH_REQUIRED/u)
        await assert.rejects(db.query('select platform_organization_member_save($1,$2,$3,null,$4)',
          [operator, org, admin, JSON.stringify({ ...state([OB, TU]), ...patch })]), /ORG_MODULE_SELECTION_REFRESH_REQUIRED/u)
        await assert.rejects(db.query('select organization_member_update($1,$2,$3,$4)',
          [admin, org, admin, JSON.stringify({ ...state([OB, TU], 'admin'), ...patch })]), /ORG_MODULE_SELECTION_REFRESH_REQUIRED/u)
        const values = inviteValues(target)
        const { moduleSetVersion: ignored, ...withoutVersion } = values
        void ignored
        await assert.rejects(db.query('select organization_invitation_create($1,$2,$3)',
          [admin, org, JSON.stringify({ ...withoutVersion, ...patch })]), /ORG_MODULE_SELECTION_REFRESH_REQUIRED/u)
      }
      await assert.rejects(db.query('select platform_organization_modules_save($1,$2,$3,$4)', [operator, org, ALL, [OB, TU]]), /ORG_MODULE_SELECTION_REFRESH_REQUIRED/u)
      await assert.rejects(db.query('select platform_organization_modules_save_v3($1,$2,$3,$4,2)', [operator, org, ALL, [OB, TU]]), /ORG_MODULE_SELECTION_REFRESH_REQUIRED/u)
      assert.deepEqual(await snapshot(), before)
    })

    let recipient = '', acceptedHash = ''
    await t.test('Gizmo-only acceptance reuses an existing recipient identity without OB, TU or admin', async () => {
      recipient = await person(db)
      const other = await organization(db, recipient)
      await grant(db, recipient, { product: 'dashboard', module: TU, role: 'inspector', scope: 'organization', scopeId: other })
      await db.query('update auth.users set raw_user_meta_data=$2 where id=$1', [recipient, JSON.stringify({ account_type: 'task_recipient' })])
      const identity = randomUUID()
      await db.query('insert into task_recipient_identities values($1,$2,$3)', [identity, recipient, email(recipient)])
      await db.query('insert into task_recipient_portal_grants values($1,$2,$3)', [randomUUID(), identity, randomUUID()])
      const portalBefore = (await db.query('select * from task_recipient_portal_grants')).rows
      const values = inviteValues(recipient)
      acceptedHash = values.tokenHash
      const first = await invite(db, admin, org, values)
      assert.deepEqual(await invite(db, admin, org, values), first)
      await asRole(db, 'service_role', () => accept(db, recipient, values.tokenHash))
      assert.deepEqual(await active(db, recipient, org), [GIZMO])
      assert.deepEqual((await db.query(`select m.key as module_key,r.key as role_key from platform_access_assignments a
        join platform_modules m on m.id=a.module_id join platform_roles r on r.id=a.role_id
        where a.profile_id=$1 and a.scope_type='organization' and a.scope_id=$2 and a.is_active`, [recipient, org])).rows,
      [{ module_key: GIZMO, role_key: 'inspector' }])
      assert.deepEqual((await db.query('select role,is_default from org_members where org_id=$1 and profile_id=$2', [org, recipient])).rows,
        [{ role: 'inspector', is_default: false }])
      assert.deepEqual((await db.query('select role,is_default from org_members where org_id=$1 and profile_id=$2', [other, recipient])).rows,
        [{ role: 'admin', is_default: true }])
      assert.deepEqual(await active(db, recipient, other), [TU])
      assert.equal((await db.query<{ full_name: string }>('select full_name from profiles where id=$1', [recipient])).rows[0].full_name, 'Unchanged personal name')
      assert.equal((await db.query('select * from auth.users where id=$1', [recipient])).rows.length, 1)
      assert.deepEqual((await db.query('select raw_user_meta_data from auth.users where id=$1', [recipient])).rows,
        [{ raw_user_meta_data: { account_type: 'task_recipient' } }])
      assert.deepEqual((await db.query('select * from task_recipient_portal_grants')).rows, portalBefore)
      await assert.rejects(invite(db, recipient, org, inviteValues(randomUUID())), /ORG_ADMIN_REQUIRED/u)
      await assert.rejects(invite(db, admin, org, inviteValues(recipient)), /ORG_MEMBER_EXISTS/u)
    })

    await t.test('Gizmo-only member can be edited without losing the module or promoting their role', async () => {
      await member(db, operator, org, recipient, state([GIZMO]), state([GIZMO]))
      await update(db, admin, org, recipient, state([GIZMO]))
      assert.deepEqual(await active(db, recipient, org), [GIZMO])
      await assert.rejects(member(db, operator, org, recipient, state([]), state([GIZMO])), /ORG_CONFLICT/u)
      await assert.rejects(update(db, admin, org, admin, state([])), /ORG_LAST_ADMIN/u)
    })

    await t.test('disabled Gizmo revokes its scoped grants and mixed invites, with no automatic restoration', async () => {
      const otherAdmin = await person(db), otherOrg = await organization(db, otherAdmin)
      const otherGrant = await grant(db, recipient, { product: 'dashboard', module: GIZMO, role: 'inspector', scope: 'organization', scopeId: otherOrg })
      const globalGrant = await grant(db, recipient, { product: 'dashboard', module: GIZMO, role: 'inspector' })
      const mixed = inviteValues(await person(db), [OB, GIZMO]), obOnly = inviteValues(await person(db), [OB])
      await invite(db, admin, org, mixed)
      await invite(db, admin, org, obOnly)
      await selectModules(db, operator, org, ALL, [OB, TU])
      assert.deepEqual(await active(db, recipient, org), [])
      assert.equal((await db.query<{ status: string }>('select status from organization_invitations where token_hash=$1', [mixed.tokenHash])).rows[0].status, 'revoked')
      assert.equal((await db.query<{ status: string }>('select status from organization_invitations where token_hash=$1', [obOnly.tokenHash])).rows[0].status, 'pending')
      for (const id of [otherGrant, globalGrant]) assert.equal((await db.query<{ is_active: boolean }>('select is_active from platform_access_assignments where id=$1', [id])).rows[0].is_active, true)
      await assert.rejects(invite(db, admin, org, inviteValues(randomUUID())), /ORG_MODULE_NOT_ENABLED/u)
      await assert.rejects(update(db, admin, org, recipient, state([GIZMO])), /ORG_MODULE_NOT_ENABLED/u)
      await selectModules(db, operator, org, [OB, TU], ALL)
      await accept(db, recipient, acceptedHash)
      assert.deepEqual(await active(db, recipient, org), [])
      assert.equal((await db.query<{ status: string }>('select status from organization_invitations where token_hash=$1', [mixed.tokenHash])).rows[0].status, 'revoked')
    })

    await t.test('validation rejects duplicate, unrelated and malformed module sets at RPC and table boundaries', async () => {
      const before = await snapshot()
      for (const modules of [[GIZMO, GIZMO], [OB, TU, GIZMO, GIZMO], [OB, TU, OB], ['admin'], ['construction_inspections'], [null]]) {
        await assert.rejects(invite(db, admin, org, { ...inviteValues(randomUUID()), modules: modules as string[] }), /ORG_MODULE_NOT_ENABLED|ORG_INPUT_INVALID/u)
      }
      assert.deepEqual(await snapshot(), before)
      const values = inviteValues(await person(db), ALL)
      await invite(db, admin, org, values)
      const constrainedBefore = await snapshot()
      for (const modules of [[OB, TU, OB], [GIZMO, GIZMO], ['admin'], [null]]) await assert.rejects(
        db.query('update organization_invitations set modules=$2 where token_hash=$1', [values.tokenHash, modules]), /violates check constraint/u)
      await assert.rejects(db.query("update organization_invitations set modules='[0:0]={tasks}'::text[] where token_hash=$1", [values.tokenHash]), /violates check constraint/u)
      assert.deepEqual(await snapshot(), constrainedBefore)
    })

    await t.test('postflight verifies deployed invariants without changing data', async () => {
      const before = await snapshot()
      const results = await db.exec(sql('2026-12-04_01_gizmo_organization_invitations_postflight.sql'))
      const checks = results.flatMap(result => result.rows).filter(row => Object.hasOwn(row, 'ok'))
      assert.equal(checks.length, 11)
      assert(checks.every(row => row.ok === true), JSON.stringify(checks.filter(row => row.ok !== true)))
      assert.deepEqual(await snapshot(), before)
    })
  } finally { await db.close() }
})
