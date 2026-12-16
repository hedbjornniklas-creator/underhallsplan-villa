import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { testBackend } from './helpers/gizmo-mobile-backend.mjs'
import { summarize } from '../src/lib/gizmo-mobile/time.ts'

let fixture
before(async () => { fixture = await testBackend() })
after(async () => { await fixture?.db.close() })
const read = () => fixture.transact(fixture.scope, false)
const write = (revision, command) => fixture.transact(fixture.scope, false, { revision, command, projectIds: ['untrusted'] })

test('rejects a stale session, cross-site writes and demo-only actions, and never falls back to IndexedDB', async () => {
  const request = (body, extra = {}) => fixture.route.POST(new Request('http://localhost/api/gizmo-mobil/tid', {
    method: 'POST', headers: { 'x-gizmo-time-scope': fixture.scope, 'Content-Type': 'application/json', ...extra },
    body: JSON.stringify(body),
  }))
  const attempt = { revision: 0, command: { kind: 'stop' } }
  for (const header of [{ origin: 'https://other.invalid' }, { 'sec-fetch-site': 'cross-site' },
    { 'x-gizmo-time-scope': 'org:' + randomUUID() + ':user:' + fixture.profileId },
    { 'x-gizmo-time-scope': 'org:' + fixture.orgId + ':user:' + randomUUID() }]) {
    const response = await request(attempt, header)
    assert.equal(response.status, 403)
    assert.match(response.headers.get('cache-control'), /no-store/)
  }
  assert.equal((await request({ ...attempt, profileId: randomUUID() })).status, 400)
  await assert.rejects(() => write(0, { kind: 'reopen', day: '2025-01-15' }), /Kontrollera/)
  await assert.rejects(() => write(0, { kind: 'start', work: { projectId: randomUUID(), task: 'Montering' } }), /Välj projekt/)
  fixture.missing = true
  try {
    await assert.rejects(read, /Databasmigreringen/)
  } finally { fixture.missing = false }
  assert.deepEqual(await read(), { timer: null, revision: 0, entries: [], submitted: [] })
})

test('client → authenticated route → PostgreSQL RPCs: one clock, 8 hours, review and correction without submission', async () => {
  const day = '2025-01-15'
  const move = clock => { fixture.now = Date.parse(day + 'T' + clock + '+01:00') }
  const work = { projectId: fixture.projects[0].id, task: 'Montering' }
  const other = { projectId: fixture.projects[1].id, task: 'Snickeri' }
  move('08:15:00')
  const chosen = await write(0, { kind: 'choose', work })
  assert.deepEqual(chosen.preferred, work)
  const start = () => write(1, { kind: 'start', work })
  const results = await Promise.allSettled([start(), start()])
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  assert.match(results.find(r => r.status === 'rejected').reason.message, /annan enhet/)
  const running = await read()
  assert.equal(running.revision, 2)
  assert.equal(running.timer.startedAt, fixture.now)
  const manual = { ...work, day, start: 420, end: 495, pause: 0 }
  move('09:00:00')
  await assert.rejects(() => write(2, { kind: 'save', period: { ...manual, end: 496 } }), /överlappar/)
  const added = await write(2, { kind: 'save', period: manual })
  assert.equal(added.entries[0].source, 'manual')
  const submit = { kind: 'submit', day }
  await assert.rejects(() => write(3, submit), /Kontrollera/)
  move('12:00:00')
  await write(3, { kind: 'stop' })
  assert.equal((await read()).timer.stoppedAt, fixture.now)
  await assert.rejects(() => write(3, { kind: 'stop' }), /annan enhet/)
  const review = { ...work, day, start: 495, end: 720, pause: 30 }
  await write(4, { kind: 'save', fromTimer: true, period: review })
  move('15:30:00')
  const afternoon = { ...other, day, start: 720, end: 930, pause: 10 }
  const draft = await write(5, { kind: 'save', period: afternoon })
  const id = draft.entries[2].id
  const edit = { kind: 'save', editId: id, period: { ...afternoon, pause: 0 } }
  await assert.rejects(() => write(6, { ...edit, period: { ...afternoon, start: 719 } }), /överlappar/)
  const saved = await write(6, edit)
  await assert.rejects(() => write(7, submit), /Kontrollera/)
  assert.deepEqual(await read(), saved)
  assert.deepEqual(saved.submitted, [])
  assert.deepEqual(saved.preferred, work)
  assert.equal(saved.timer, null)
  assert.deepEqual(saved.entries.map(e => e.source), ['manual', 'timer', 'manual'])
  assert.deepEqual([...summarize(saved.entries).projects.values()], [270, 210])
  const corrected = await write(7, { ...edit, period: afternoon })
  assert.equal(corrected.entries[2].pause, 10)
  assert.deepEqual(await read(), corrected)
})
