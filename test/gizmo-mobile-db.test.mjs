import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { after, before, test } from 'node:test'
import { PGlite } from '@electric-sql/pglite'

const db = new PGlite()
const org = randomUUID(), otherOrg = randomUUID()
const oak = randomUUID(), linden = randomUUID(), foreign = randomUUID(), question = randomUUID()
const work = { projectId: oak, task: 'Montering' }
const day = '2025-12-16'
const timer = { ...work, day, start: 495, startedAt: Date.parse(day + 'T08:15:00+01:00') }
const stopped = { ...timer, stoppedAt: Date.parse(day + 'T12:00:00+01:00') }
const empty = { revision: 0, entries: [], submitted: [], timer: null }
const manual = () => ({ ...work, id: randomUUID(), day, source: 'manual', start: 420, end: 495, pause: 0 })

before(async () => {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table org_members(org_id uuid, profile_id uuid, is_active boolean, role text);
    create table action_cases(id uuid primary key, org_id uuid, title text, status text, question_workspace_owner_id uuid);
    insert into action_cases values
      ('${oak}','${org}','Villa Eken','in_progress',null),
      ('${linden}','${org}','Brf Linden','preparing',null),
      ('${foreign}','${otherOrg}','Annat företag','approved',null),
      ('${question}','${org}','Frågor','preparing',gen_random_uuid());`)
  await db.exec(readFileSync(new URL('../docs/db/2026-12-16_01_gizmo_mobile_time.sql', import.meta.url), 'utf8'))
})
after(() => db.close())

async function rpc(name, ...args) {
  const values = args.map((_, i) => '$' + (i + 1)).join(',')
  return db.transaction(async tx => {
    await tx.exec('set local role service_role')
    const result = await tx.query(`select public.${name}_gizmo_mobile_time(${values}) as data`, args)
    return result.rows[0].data
  })
}

async function member(role = 'inspector', active = true) {
  const id = randomUUID()
  await db.query('insert into org_members values($1,$2,$3,$4)', [org, id, active, role])
  return {
    id,
    read: (company = org) => rpc('read', company, id),
    write: (rev, kind, delta) => rpc('write', org, id, rev, kind, JSON.stringify(delta)),
  }
}

test('RPC access is service-only, tables are private, active membership is required even for reads', async () => {
  for (const role of ['anon', 'authenticated', 'service_role']) {
    const permissions = await db.query(`select
      has_function_privilege($1, 'read_gizmo_mobile_time(uuid,uuid)', 'execute') as read,
      has_function_privilege($1, 'write_gizmo_mobile_time(uuid,uuid,integer,text,jsonb)', 'execute') as write`, [role])
    assert.deepEqual(permissions.rows[0], { read: role === 'service_role', write: role === 'service_role' })
    for (const table of ['gizmo_mobile_ledgers','gizmo_mobile_time_entries','gizmo_mobile_time_submissions']) {
      const result = await db.query(`select has_table_privilege($1, $2, 'select, insert, update, delete') as direct`, [role, table])
      assert.equal(result.rows[0].direct, false)
    }
  }
  for (const actor of [await member('admin', false), await member('visitor')]) {
    await assert.rejects(actor.read(), /GIZMO_TIME_FORBIDDEN/)
    await assert.rejects(actor.write(0, 'start', { timer }), /GIZMO_TIME_FORBIDDEN/)
  }
  const actor = await member('admin')
  await assert.rejects(actor.read(otherOrg), /GIZMO_TIME_FORBIDDEN/)
  assert.deepEqual(await actor.read(), empty)
  await actor.write(0, 'choose', { preferred: work })
  await db.query("insert into org_members values($1,$2,true,'admin')", [otherOrg, actor.id])
  assert.deepEqual(await actor.read(otherOrg), empty)
  assert.deepEqual(await (await member()).read(), empty)
  await db.query('update org_members set is_active = false where profile_id = $1', [actor.id])
  await assert.rejects(actor.read(), /GIZMO_TIME_FORBIDDEN/)
  await assert.rejects(actor.write(1, 'start', { timer }), /GIZMO_TIME_FORBIDDEN/)
})

test('one clock survives reloading and stale writes, and manual time may touch but never overlap it', async () => {
  const { read, write } = await member()
  assert.deepEqual(await write(0, 'choose', { preferred: work }), { ...empty, revision: 1, preferred: work })
  const running = await write(1, 'start', { timer })
  assert.deepEqual(running, { ...empty, revision: 2, preferred: work, timer })
  await assert.rejects(write(1, 'start', { timer }), /GIZMO_TIME_CONFLICT/)
  await assert.rejects(write(2, 'start', { timer }), /GIZMO_TIME_INVALID/)
  await assert.rejects(write(2, 'discard', { timer: null }), /GIZMO_TIME_INVALID/)
  await assert.rejects(write(2, 'stop', { timer: { ...stopped, start: 490 } }), /GIZMO_TIME_INVALID/)
  const entry = manual()
  await assert.rejects(write(2, 'save', { entry: { ...entry, end: 496 }, timer }), /GIZMO_TIME_INVALID/)
  await assert.rejects(write(2, 'save', { entry, timer: null }), /GIZMO_TIME_INVALID/)
  assert.deepEqual(await read(), running)
  const saved = await write(2, 'save', { entry, timer })
  assert.deepEqual(saved.entries, [entry])
  assert.deepEqual(saved.timer, timer)
  await assert.rejects(write(3, 'submit', { day }), /GIZMO_TIME_INVALID/)
  const review = await write(3, 'stop', { timer: stopped })
  assert.deepEqual(await read(), review)
  await assert.rejects(write(4, 'submit', { day }), /GIZMO_TIME_INVALID/)
  assert.deepEqual((await write(4, 'resume', { timer })).timer, timer)
  await write(5, 'stop', { timer: stopped })
  assert.equal((await write(6, 'discard', { timer: null })).timer, null)
  assert.deepEqual((await write(7, 'remove', { id: entry.id })).entries, [])
})

test('invalid periods, fabricated timer sources and unauthorized projects are rejected atomically', async () => {
  const { read, write } = await member()
  for (const projectId of [foreign, question, randomUUID()]) {
    await assert.rejects(write(0, 'choose', { preferred: { ...work, projectId } }), /GIZMO_TIME_PROJECT/)
    await assert.rejects(write(0, 'start', { timer: { ...timer, projectId } }), /GIZMO_TIME_PROJECT/)
    await assert.rejects(write(0, 'save', { entry: { ...manual(), projectId }, timer: null }), /GIZMO_TIME_PROJECT/)
  }
  for (const change of [
    { start: -1 }, { start: 495 }, { end: 1441 }, { pause: 75 }, { pause: -1 }, { pause: 1.5 },
    { day: '2025-02-29' }, { day: '2999-12-31' }, { task: 'okänd' }, { source: 'timer' }, { source: null },
  ]) {
    await assert.rejects(write(0, 'save', { entry: { ...manual(), ...change }, timer: null }), /GIZMO_TIME_INVALID/)
  }
  await assert.rejects(write(0, 'submit', { day }), /GIZMO_TIME_INVALID/)
  assert.deepEqual(await read(), empty)
  const entry = { ...manual(), end: 600 }
  await write(0, 'save', { entry, timer: null })
  await assert.rejects(write(1, 'start', { timer }), /GIZMO_TIME_INVALID/)
  await assert.rejects(write(1, 'save', { entry: { ...entry, source: 'timer' }, timer: null }), /GIZMO_TIME_INVALID/)
  await assert.rejects(write(1, 'save', { entry: { ...manual(), projectId: linden }, timer: null }), /GIZMO_TIME_INVALID/)
})

test('reviewing a stopped timer across midnight preserves the remaining day and disallows resuming it', async () => {
  const { write, read } = await member()
  const tomorrow = '2025-12-17'
  const overnight = { ...timer, stoppedAt: Date.parse(tomorrow + 'T01:00:00+01:00') }
  await write(0, 'start', { timer })
  await write(1, 'stop', { timer: overnight })
  const entry = { ...manual(), start: 495, end: 1440, source: 'timer' }
  const rest = { ...overnight, day: tomorrow, start: 0 }
  await assert.rejects(write(2, 'save', { entry, timer: null }), /GIZMO_TIME_INVALID/)
  await write(2, 'save', { entry, timer: rest })
  assert.deepEqual((await read()).timer, rest)
  await assert.rejects(write(3, 'resume', { timer: { ...timer, day: tomorrow, start: 0 } }), /GIZMO_TIME_INVALID/)
  await write(3, 'submit', { day })
  const last = { ...manual(), day: tomorrow, start: 0, end: 60, source: 'timer' }
  const result = await write(4, 'save', { entry: last, timer: null })
  assert.deepEqual(result, { revision: 5, timer: null, entries: [entry, last], submitted: [day] })
})

test('a submitted 8 h day is immutable, including project names and the original source', async () => {
  const { read, write, id } = await member()
  const start = { ...timer, start: 420, startedAt: Date.parse(day + 'T07:00:00+01:00') }
  await write(0, 'start', { timer: start })
  await write(1, 'stop', { timer: { ...start, stoppedAt: stopped.stoppedAt } })
  const first = { ...manual(), end: 720, source: 'timer' }
  await write(2, 'save', { entry: first, timer: null })
  const corrected = { ...first, pause: 30 }
  await write(3, 'save', { entry: corrected, timer: null })
  const second = { ...manual(), projectId: linden, start: 720, end: 930 }
  await write(4, 'save', { entry: second, timer: null })
  for (const status of ['completed','cancelled']) {
    await db.query('update action_cases set status = $1 where id = $2', [status, linden])
    await assert.rejects(write(5, 'submit', { day }), /GIZMO_TIME_PROJECT/)
    await assert.rejects(write(5, 'save', { entry: second, timer: null }), /GIZMO_TIME_PROJECT/)
  }
  await db.query("update action_cases set status = 'approved' where id = $1", [linden])
  const sent = await write(5, 'submit', { day })
  assert.deepEqual(sent, { entries: [corrected, second], revision: 6, submitted: [day], timer: null })
  assert.equal(sent.entries.reduce((n, e) => n + e.end - e.start - e.pause, 0), 480)
  await assert.rejects(write(5, 'submit', { day }), /GIZMO_TIME_CONFLICT/)
  await assert.rejects(write(6, 'submit', { day }), /GIZMO_TIME_LOCKED/)
  await assert.rejects(write(6, 'start', { timer }), /GIZMO_TIME_LOCKED/)
  await assert.rejects(write(6, 'remove', { id: first.id }), /GIZMO_TIME_LOCKED/)
  await assert.rejects(write(6, 'save', { entry: first, timer: null }), /GIZMO_TIME_LOCKED/)
  await assert.rejects(write(6, 'save', { entry: { ...second, day: '2025-12-17' }, timer: null }), /GIZMO_TIME_LOCKED/)
  await assert.rejects(write(6, 'reopen', { day }), /GIZMO_TIME_INVALID/)
  assert.deepEqual(await read(), sent)
  await db.query("update action_cases set title = 'Nytt namn' where id = $1", [linden])
  const { rows } = await db.query('select * from gizmo_mobile_time_submissions where profile_id = $1', [id])
  assert.equal(rows.length, 1)
  assert.ok(rows[0].submitted_at)
  assert.deepEqual(rows[0].snapshot.map(e => e.projectTitle), ['Villa Eken','Brf Linden'])
})
