import assert from 'node:assert/strict'
import { before, after, test } from 'node:test'
import type { PGlite } from '@electric-sql/pglite'
// @ts-expect-error Node strip-types requires the TypeScript extension.
import { billingDb, asRole, ACTOR, COLLEAGUE, ORG, OTHER } from './helpers/ob-billing-db.ts'
// @ts-expect-error Node strip-types requires the TypeScript extension.
import { create, sql } from './helpers/ob-organization-runtime-db.ts'

let db: PGlite
let legacyId: string
const migration = sql('2026-12-05_01_ob_inspection_lifecycle.sql')
type State = { status: string; lockedAt: string | null; revision: number; canDeleteDraft: boolean; canArchive: boolean; canRestore: boolean; restoreBlockedReason: string | null }
before(async () => {
  db = await billingDb()
  // Exercise the common guard even when an older parent FK permits cascades.
  await db.exec(`alter table inspections drop constraint inspections_property_id_fkey;
    alter table inspections add constraint inspections_property_id_fkey foreign key(property_id) references properties(id) on delete cascade;`)
  legacyId = (await create(db)).inspectionId
  await db.query("update inspections set status='archived' where id=$1", [legacyId])
  await db.exec('create table ob_building_parts(id uuid primary key default gen_random_uuid(),inspection_id uuid references inspections(id) on delete cascade,note text)')
  await db.exec(migration)
  await db.exec(migration)
})
after(async () => { await db?.close() })

async function state(id: string, org = ORG, actor = ACTOR): Promise<State> {
  return asRole(db, 'service_role', async () => (await db.query<{ value: State }>(
    'select ob_inspection_lifecycle_state($1,$2,$3) value', [org, id, actor])).rows[0].value)
}
async function command(id: string, operation: string, current: State, org = ORG, actor = ACTOR) {
  return asRole(db, 'service_role', async () => (await db.query<{ value: { deleted: boolean; lifecycle: State } }>(
    'select ob_inspection_lifecycle_command($1,$2,$3,$4,$5,$6,$7) value',
    [org, id, actor, operation, current.revision, current.status, current.lockedAt])).rows[0].value)
}
async function ongoing() {
  const created = await create(db)
  await db.query("update inspections set status='ongoing' where id=$1", [created.inspectionId])
  return created
}

test('repeatable migration retains legacy archives without inventing their previous status', async () => {
  const legacy = await state(legacyId)
  assert.equal(legacy.status, 'archived')
  assert.equal(legacy.canRestore, false)
  assert.equal(legacy.restoreBlockedReason, 'PREVIOUS_STATUS_UNKNOWN')
  await assert.rejects(command(legacyId, 'restore', legacy), /OB_LIFECYCLE_RESTORE_BLOCKED/)
})

test('lifecycle and audit stay private; only server RPCs can write', async () => {
  const access = (await db.query(`select
    has_table_privilege('authenticated','ob_inspection_lifecycle','SELECT,INSERT,UPDATE,DELETE') client_table,
    has_table_privilege('service_role','ob_inspection_lifecycle','UPDATE') server_table,
    has_table_privilege('service_role','ob_inspection_lifecycle_events','INSERT') server_audit,
    has_function_privilege('authenticated','ob_inspection_lifecycle_command(uuid,uuid,uuid,text,integer,text,timestamptz)','EXECUTE') client_command,
    has_function_privilege('service_role','ob_inspection_lifecycle_state(uuid,uuid,uuid)','EXECUTE') server_state`)).rows[0]
  assert.deepEqual(access, { client_table: false, server_table: false, server_audit: false, client_command: false, server_state: true })
  await assert.rejects(asRole(db, 'authenticated', () => db.query('select * from ob_inspection_lifecycle_events')), /permission denied/)
})

test('only an unissued unlocked draft is deleted; property, other inspections and audit survive', async () => {
  const created = await create(db)
  const other = await create(db, ORG, ACTOR, created.propertyId)
  const current = await state(created.inspectionId)
  assert.equal(current.canDeleteDraft, true)
  assert.deepEqual(await command(created.inspectionId, 'delete_draft', current), { deleted: true })
  assert.equal((await db.query('select id from inspections where id=$1', [created.inspectionId])).rows.length, 0)
  assert.equal((await db.query('select id from properties where id=$1', [created.propertyId])).rows.length, 1)
  assert.equal((await db.query('select id from inspections where id=$1', [other.inspectionId])).rows.length, 1)
  assert.equal((await db.query('select * from ob_inspection_lifecycle_events where inspection_id=$1', [created.inspectionId])).rows.length, 1)
})

test('direct deletion and direct status changes cannot bypass the common command', async () => {
  const created = await create(db)
  await assert.rejects(asRole(db, 'authenticated', () => db.query('delete from inspections where id=$1', [created.inspectionId])), /OB_LIFECYCLE_DELETE_BLOCKED/)
  await assert.rejects(db.query("update inspections set status='archived' where id=$1", [created.inspectionId]), /OB_LIFECYCLE_COMMAND_REQUIRED/)
  await assert.rejects(command(created.inspectionId, 'archive', await state(created.inspectionId)), /OB_LIFECYCLE_ARCHIVE_BLOCKED/)
  await asRole(db, 'authenticated', () => db.query("update inspections set customer_name='allowed normal edit' where id=$1", [created.inspectionId]))
  await assert.rejects(asRole(db, 'authenticated', () => db.query("update inspections set status='archived' where id=$1", [created.inspectionId])), /OB_LIFECYCLE_COMMAND_REQUIRED/)
  assert.equal((await asRole(db, 'authenticated', () => db.query<{ allowed: boolean }>('select ob_lifecycle_transition_authorized($1,null,null) allowed', [created.inspectionId]))).rows[0].allowed, false)
  await assert.rejects(db.query('delete from properties where id=$1', [created.propertyId]), /OB_LIFECYCLE_DELETE_BLOCKED/)
  assert.equal((await db.query('select id from properties where id=$1', [created.propertyId])).rows.length, 1)
})

test('a report row, even revoked or failed, prevents draft deletion everywhere', async () => {
  const id = (await create(db)).inspectionId
  await db.query("insert into inspection_report_links(inspection_id,org_id,revoked_at,pdf_status,snapshot_payload) values($1,$2,now(),'failed','{\"original\":true}')", [id, ORG])
  const current = await state(id)
  assert.equal(current.canDeleteDraft, false)
  await assert.rejects(command(id, 'delete_draft', current), /OB_LIFECYCLE_DELETE_BLOCKED/)
  assert.equal((await db.query('select * from inspection_report_links where inspection_id=$1', [id])).rows.length, 1)
})

test('linked confirmation and lock history prevent deleting a draft', async () => {
  const linked = (await create(db)).inspectionId
  await db.query("insert into assignments(id,org_id,assignment_type,status,inspection_id,responsible_profile_id,customer_email) values(gen_random_uuid(),$1,'OB','draft',$2,$3,'test@example.invalid')", [ORG, linked, ACTOR])
  assert.equal((await state(linked)).canDeleteDraft, false)
  await assert.rejects(command(linked, 'delete_draft', await state(linked)), /OB_LIFECYCLE_DELETE_BLOCKED/)
  const historical = (await create(db)).inspectionId
  await db.query("insert into inspection_lock_events(inspection_id,org_id,action,reason,performed_by) values($1,$2,'unlock','historical event',$3)", [historical, ORG, ACTOR])
  assert.equal((await state(historical)).canDeleteDraft, false)
})

test('archive and restore preserve exact previous status, lock and published content byte-for-byte', async () => {
  const created = await ongoing()
  const id = created.inspectionId
  const other = (await create(db, ORG, ACTOR, created.propertyId)).inspectionId
  await db.query("update inspections set status='completed',locked_at='2026-12-01T10:00:00Z',locked_by=$2 where id=$1", [id, ACTOR])
  await db.query("insert into inspection_report_links(inspection_id,org_id,snapshot_payload,pdf_status,pdf_base64) values($1,$2,'{\"frozen\":\"same content\"}','ready','original-pdf-bytes')", [id, ORG])
  const inspectionBefore = (await db.query<{ value: Record<string, unknown> }>('select to_jsonb(i) value from inspections i where id=$1', [id])).rows[0].value
  const reportBefore = (await db.query('select to_jsonb(r) value from inspection_report_links r where inspection_id=$1', [id])).rows
  const archived = (await command(id, 'archive', await state(id))).lifecycle
  assert.equal(archived.status, 'archived'); assert.equal(archived.canRestore, true)
  assert.equal(archived.lockedAt, inspectionBefore.locked_at)
  const restored = (await command(id, 'restore', archived)).lifecycle
  assert.equal(restored.status, 'completed'); assert.equal(restored.revision, 2)
  assert.deepEqual((await db.query<{ value: Record<string, unknown> }>('select to_jsonb(i) value from inspections i where id=$1', [id])).rows[0].value, inspectionBefore)
  assert.deepEqual((await db.query('select to_jsonb(r) value from inspection_report_links r where inspection_id=$1', [id])).rows, reportBefore)
  assert.equal((await state(other)).status, 'draft')
  await assert.rejects(db.query("update inspections set customer_name='do not change' where id=$1", [id]), /låst/i)
})

test('ongoing status aliases round-trip without normalization or guessing', async () => {
  for (const original of ['ongoing', 'in_progress', ' Pågående ', 'pågår', 'done', ' Klar ']) {
    const id = (await create(db)).inspectionId
    await db.query('update inspections set status=$2 where id=$1', [id, original])
    const archived = (await command(id, 'archive', await state(id))).lifecycle
    assert.equal((await command(id, 'restore', archived)).lifecycle.status, original)
  }
})

test('ordinary overview and dashboard archive filters hide and restore the same inspection', async () => {
  const id = (await ongoing()).inspectionId
  const label = `Unique archive filter ${id}`
  await db.query('update ob_property_snapshot set address=$2 where inspection_id=$1', [id, label])
  async function overview(showArchived: boolean) {
    return asRole(db, 'authenticated', async () => (await db.query<{ value: { total: number; rows: { inspection: { id: string; status: string } }[] } }>(
      "select ob_overview_page($1,$2,'all','date-desc',false,$3,1,25) value", [ORG, label, showArchived])).rows[0].value)
  }
  assert.equal((await overview(false)).total, 1)
  const archived = (await command(id, 'archive', await state(id))).lifecycle
  assert.equal((await overview(false)).total, 0)
  assert.equal((await overview(true)).rows[0].inspection.status, 'archived')
  await command(id, 'restore', archived)
  assert.equal((await overview(false)).total, 1)
})

test('other inspection modules retain their previous lifecycle rules', async () => {
  const source = await ongoing()
  const eb = (await db.query<{ id: string }>("insert into inspections(property_id,type,inspection_family,status) values($1,'EB','EB','ongoing') returning id", [source.propertyId])).rows[0].id
  await db.query("update inspections set status='archived' where id=$1", [eb])
  await db.query('delete from inspections where id=$1', [eb])
  assert.equal((await db.query('select id from inspections where id=$1', [eb])).rows.length, 0)
})

test('stale status, lock or archive revision cannot target a changed inspection', async () => {
  const id = (await ongoing()).inspectionId
  const current = await state(id)
  await assert.rejects(command(id, 'archive', { ...current, revision: 2147483646 }), /OB_LIFECYCLE_INPUT_INVALID/)
  await db.query("update inspections set status='completed' where id=$1", [id])
  await assert.rejects(command(id, 'archive', current), /OB_LIFECYCLE_CONFLICT/)
  const completed = await state(id)
  await db.query('update inspections set locked_at=now() where id=$1', [id])
  await assert.rejects(command(id, 'archive', completed), /OB_LIFECYCLE_CONFLICT/)
  const archived = (await command(id, 'archive', await state(id))).lifecycle
  await assert.rejects(command(id, 'restore', { ...archived, revision: 0 }), /OB_LIFECYCLE_CONFLICT/)
  assert.equal((await state(id)).status, 'archived')
})

test('archived main and extra building content reject stale writes without unlocking the inspection', async () => {
  const id = (await ongoing()).inspectionId
  await db.query("insert into ob_building_parts(inspection_id,note) values($1,'original garage')", [id])
  const archived = (await command(id, 'archive', await state(id))).lifecycle
  assert.equal(archived.lockedAt, null)
  await assert.rejects(db.query("update inspection_conditions set furnishing_level='changed' where inspection_id=$1", [id]), /OB_LIFECYCLE_ARCHIVED_READ_ONLY/)
  await assert.rejects(db.query("update ob_building_parts set note='changed' where inspection_id=$1", [id]), /OB_LIFECYCLE_ARCHIVED_READ_ONLY/)
  await assert.rejects(db.query('delete from ob_building_parts where inspection_id=$1', [id]), /OB_LIFECYCLE_ARCHIVED_READ_ONLY/)
  await command(id, 'restore', archived)
  assert.equal((await db.query<{ note: string }>('select note from ob_building_parts where inspection_id=$1', [id])).rows[0].note, 'original garage')
  await db.query("update ob_building_parts set note='allowed after restore' where inspection_id=$1", [id])
})

test('owner, binding organization and active module/membership are required', async () => {
  const id = (await ongoing()).inspectionId
  const current = await state(id)
  await assert.rejects(command(id, 'archive', current, OTHER), /OB_LIFECYCLE_FORBIDDEN/)
  await assert.rejects(command(id, 'archive', current, ORG, COLLEAGUE), /OB_LIFECYCLE_FORBIDDEN/)
  await db.query('update org_members set is_active=false where org_id=$1 and profile_id=$2', [ORG, ACTOR])
  await assert.rejects(command(id, 'archive', current), /OB_LIFECYCLE_FORBIDDEN/)
  await db.query('update org_members set is_active=true where org_id=$1 and profile_id=$2', [ORG, ACTOR])
  assert.equal((await state(id)).status, 'ongoing')
})

test('audit failure rolls archive and previous state back in the same transaction', async () => {
  const id = (await ongoing()).inspectionId
  const current = await state(id)
  await db.exec(`create function lifecycle_audit_failure() returns trigger language plpgsql as $$ begin raise exception 'TEST_AUDIT_FAILURE'; end $$;
    create trigger lifecycle_audit_failure before insert on ob_inspection_lifecycle_events for each row execute function lifecycle_audit_failure();`)
  await assert.rejects(command(id, 'archive', current), /TEST_AUDIT_FAILURE/)
  await db.exec('drop trigger lifecycle_audit_failure on ob_inspection_lifecycle_events; drop function lifecycle_audit_failure();')
  assert.deepEqual(await state(id), current)
  assert.equal((await db.query('select * from ob_inspection_lifecycle where inspection_id=$1', [id])).rows.length, 0)
})

test('newer classification-aware lock guard is retained; unknown guard versions abort installation safely', async () => {
  const classification = sql('2026-05-14_01_inspection_family_variant.sql')
  await db.exec(classification.slice(classification.indexOf('create or replace function public.guard_locked_inspections_write()'),
    classification.indexOf('-- EB Slutbesiktning')))
  await db.exec(migration)
  const id = (await ongoing()).inspectionId
  await db.query("update inspections set status='completed',locked_at=now() where id=$1", [id])
  const archived = (await command(id, 'archive', await state(id))).lifecycle
  assert.equal((await command(id, 'restore', archived)).lifecycle.status, 'completed')
  const saved = (await db.query<{ definition: string }>("select pg_get_functiondef('guard_locked_inspections_write()'::regprocedure) definition")).rows[0].definition
  await db.exec('create or replace function public.guard_locked_inspections_write() returns trigger language plpgsql as $$ begin return new; end $$;')
  try {
    await assert.rejects(db.exec(migration), /OB_LIFECYCLE_LOCK_GUARD_REVIEW_REQUIRED/)
    await db.exec('rollback')
  } finally { await db.exec(saved) }
  assert.equal((await state(id)).status, 'completed')
})
