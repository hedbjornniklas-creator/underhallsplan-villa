import assert from 'node:assert/strict'
import test from 'node:test'
import { parseWrite } from '../src/lib/gizmo-mobile/command.ts'

const id = '49e11230-3859-4c64-8690-73463c0082f2'
const work = { projectId: '61140912-ff17-4ca7-9a9d-be8f82679ceb', task: 'Målning' }
const day = '2024-02-29'
const period = { ...work, day, start: 420, end: 720, pause: 30 }
const save = { kind: 'save', period }
const write = command => ({ revision: 0, command })
const reject = input => assert.throws(() => parseWrite(input), { name: 'Error', message: 'GIZMO_TIME_INVALID' })

test('parses each supported command including an edit, a timer review and midnight boundaries', () => {
  for (const command of [
    { kind: 'start', work }, { kind: 'choose', work }, { kind: 'stop' }, { kind: 'resume' }, { kind: 'discard' },
    save, { ...save, editId: id, fromTimer: false }, { ...save, fromTimer: true },
    { ...save, period: { ...period, start: 0, end: 1440, pause: 0 } },
    { kind: 'remove', id },
  ]) {
    const body = write(command)
    assert.deepEqual(parseWrite(body), body)
  }
  assert.equal(parseWrite({ ...write(save), revision: 42 }).revision, 42)
})

test('requires a revision and a recognized server command, excluding demo-only reopening', () => {
  for (const value of [null, false, 1, [], 'start', {}, { command: save }, { revision: 0 }]) {
    reject(value)
    reject(write(value))
  }
  for (const revision of [-1, 0.1, null, true, '0', NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    reject({ revision, command: save })
  }
  reject(write({ kind: 'reopen', day }))
  reject(write({ kind: 'submit', day }))
  reject(write({ kind: 'approve', id }))
})

test('ownership, source, timestamps and other unexpected fields never pass the wire boundary', () => {
  reject({ ...write(save), userId: id })
  reject({ ...write(save), orgId: id })
  reject(write({ kind: 'stop', stoppedAt: 123 }))
  reject(write({ kind: 'choose', work: { ...work, orgId: id } }))
  reject(write({ kind: 'start', work: { ...work, startedAt: 123 } }))
  reject(write({ kind: 'submit', day, id }))
  reject(write({ ...save, source: 'timer' }))
  for (const extra of [{ source: 'manual' }, { id }, { userId: id }, { fromTimer: true }]) {
    reject(write({ ...save, period: { ...period, ...extra } }))
  }
})

test('project and entry identifiers must be UUIDs and a timer cannot be used to edit another row', () => {
  for (const invalid of [null, '', 'eken', 42, [id], id + 'x', id.replaceAll('-', '')]) {
    reject(write({ kind: 'remove', id: invalid }))
    reject(write({ kind: 'start', work: { ...work, projectId: invalid } }))
    reject(write({ ...save, period: { ...period, projectId: invalid } }))
    reject(write({ ...save, editId: invalid }))
  }
  for (const fromTimer of ['false', 0, 1, null, {}]) reject(write({ ...save, fromTimer }))
  reject(write({ ...save, editId: id, fromTimer: true }))
})

test('rejects malformed or missing work, local calendar dates and minute values', () => {
  for (const value of [undefined, null, [], {}, work]) reject(write({ ...save, period: value }))
  for (const task of [undefined, null, '', '   ', 'x'.repeat(1000), 'a\nb', 1]) {
    reject(write({ kind: 'choose', work: { ...work, task } }))
    reject(write({ ...save, period: { ...period, task } }))
  }
  for (const badDay of [null, 20261216, '2026-2-01', '2026-02-29', '2026-13-01', day + 'T00:00Z']) {
    reject(write({ kind: 'submit', day: badDay }))
    reject(write({ ...save, period: { ...period, day: badDay } }))
  }
  for (const fields of [
    { start: -1 }, { start: 1440 }, { start: 24.5 }, { end: 0 }, { end: 1441 }, { end: null },
    { pause: '30' }, { pause: 1440 }, { pause: -1 }, { pause: Infinity },
  ]) reject(write({ ...save, period: { ...period, ...fields } }))
})
