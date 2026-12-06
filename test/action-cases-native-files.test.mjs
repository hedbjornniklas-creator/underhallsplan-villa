import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID as id } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { nativeFileCommand, nativeFolderTrail } from '../src/lib/action-cases/nativeProjectFiles.ts'

const db = new PGlite(), org = id(), foreignOrg = id(), actor = id(), stranger = id()
const migration = readFileSync(new URL('../docs/db/2026-12-06_01_gizmo_native_project_files.sql', import.meta.url), 'utf8')
const writes = async (project, command, user = actor, tenant = org) => (await db.query('select public.write_action_case_file_organization($1,$2,$3,$4) result', [tenant, project, user, command])).rows[0].result
const create = async (project, name, folderId = null) => (await writes(project, { kind: 'create', folderId, name })).folderId
const drawing = (attachmentId, revision, expectedCurrentId = null) => ({ kind: 'drawing', attachmentId, drawingNumber: 'A-40.1', revision, isCurrent: true, expectedCurrentId })
const originalRows = project => db.query('select * from action_case_attachments where action_case_id=$1 order by id', [project]).then(result => result.rows)
async function fixture(tenant = org) {
  const project = id(), a = id(), b = id(), privateFile = id()
  await db.query("insert into action_cases values($1,$2,'in_progress')", [project, tenant])
  await db.query("insert into action_case_attachments values($1,$4,$5,null,'plan-a.pdf'),($2,$4,$5,null,'plan-b.pdf'),($3,$4,$5,$6,'privat-fraga.pdf')", [a, b, privateFile, tenant, project, id()])
  return { project, a, b, privateFile }
}
before(async () => {
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create table org_members(org_id uuid,profile_id uuid,is_active boolean);
    create table action_cases(id uuid primary key,org_id uuid,status text);
    create table action_case_attachments(id uuid primary key,org_id uuid,action_case_id uuid references action_cases on delete cascade,question_id uuid,file_name text);`)
  await db.query('insert into org_members values($1,$2,true),($3,$4,true)', [org, actor, foreignOrg, stranger])
  await db.exec(migration); await db.exec(migration)
})
after(() => db.close())

test('virtual subfolders and moves do not modify attachments or permit accidental folder deletion', async () => {
  const { project, a } = await fixture(), original = await originalRows(project)
  const parent = await create(project, 'Ritningar'), folder = await create(project, 'Plan', parent)
  await assert.rejects(create(project, 'ritningar'), /NATIVE_FILES_DUPLICATE/)
  await assert.rejects(create(project, 'A/B'), /NATIVE_FILES_INVALID/)
  await writes(project, { kind: 'move', attachmentId: a, folderId: folder })
  await writes(project, { kind: 'rename', folderId: folder, name: 'Plan 1' })
  await assert.rejects(writes(project, { kind: 'remove-empty', folderId: folder }), /NATIVE_FILES_FOLDER_NOT_EMPTY/)
  await assert.rejects(writes(project, { kind: 'remove-empty', folderId: parent }), /NATIVE_FILES_FOLDER_NOT_EMPTY/)
  await writes(project, { kind: 'move', attachmentId: a, folderId: null })
  await writes(project, { kind: 'remove-empty', folderId: folder })
  assert.deepEqual(await originalRows(project), original)
  await writes(project, { kind: 'move', attachmentId: a, folderId: parent })
  await db.query('delete from action_cases where id=$1', [project])
  assert.equal((await db.query('select * from action_case_file_folders where action_case_id=$1', [project])).rows.length, 0)
})

test('choosing a current drawing revision is explicit, does not overwrite previous revisions, and rejects stale choices', async () => {
  const { project, a, b } = await fixture(), original = await originalRows(project)
  const folder = await create(project, 'Ritningar')
  await writes(project, { kind: 'move', attachmentId: b, folderId: folder })
  await writes(project, drawing(a, 'A'))
  await assert.rejects(writes(project, drawing(b, 'B')), /NATIVE_FILES_STALE/)
  await writes(project, { ...drawing(b, 'B', a), drawingNumber: 'a-40.1' })
  const read = await db.query('select attachment_id,revision,is_current,folder_id from action_case_file_organization where action_case_id=$1 order by revision', [project])
  assert.deepEqual(read.rows, [{ attachment_id: a, revision: 'A', is_current: false, folder_id: null }, { attachment_id: b, revision: 'B', is_current: true, folder_id: folder }])
  assert.deepEqual(await originalRows(project), original)
})

test('no mutations across projects, organizations, closed projects, restricted question files or unauthorized roles', async () => {
  const { project, a, privateFile } = await fixture(), neighbor = await fixture(), external = await fixture(foreignOrg)
  await assert.rejects(writes(project, drawing(a, 'R'), stranger), /NATIVE_FILES_FORBIDDEN/)
  await assert.rejects(writes(external.project, drawing(external.a, 'R')), /NATIVE_FILES_NOT_FOUND/)
  await assert.rejects(writes(project, drawing(neighbor.a, 'R')), /NATIVE_FILES_NOT_FOUND/)
  await assert.rejects(writes(project, drawing(privateFile, 'R')), /NATIVE_FILES_NOT_FOUND/)
  const foreignFolder = await create(neighbor.project, 'Annat projekt')
  await assert.rejects(writes(project, { kind: 'move', attachmentId: a, folderId: foreignFolder }), /NATIVE_FILES_NOT_FOUND/)
  await db.query("update action_cases set status='completed' where id=$1", [project])
  await assert.rejects(writes(project, drawing(a, 'R')), /NATIVE_FILES_CLOSED/)
  const perms = await db.query(`select has_table_privilege('authenticated', 'action_case_file_folders', 'SELECT') read,
    has_function_privilege('authenticated', 'write_action_case_file_organization(uuid,uuid,uuid,jsonb)', 'EXECUTE') write`)
  assert.deepEqual(perms.rows, [{ read: false, write: false }])
})

test('folder paths are stable and command parsing does not allow implicit switches', () => {
  const root = id(), child = id(), a = id()
  const folders = new Map([[root, { id: root, parent_id: null, name: 'Ritningar' }], [child, { id: child, parent_id: root, name: 'Kök' }]])
  assert.deepEqual(nativeFolderTrail(folders, child).map(item => item.name), ['Ritningar', 'Kök'])
  assert.deepEqual(nativeFileCommand(drawing(a, 'F')), drawing(a, 'F'))
  assert.throws(() => nativeFileCommand({ ...drawing(a, 'F'), isCurrent: 'true' }), /NATIVE_FILES_INVALID/)
  assert.throws(() => nativeFileCommand({ ...drawing(a, 'F'), drawingNumber: '' }), /NATIVE_FILES_INVALID/)
})
