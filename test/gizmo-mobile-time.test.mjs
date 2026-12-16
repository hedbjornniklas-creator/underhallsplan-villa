import assert from 'node:assert/strict'
import test from 'node:test'
import {
  addDays, change, dayEntries, demoProjects, duration, initialLedger, localDay,
  minute, minutes, preferredWork, summarize, tasks, time, timerCovers,
} from '../src/lib/gizmo-mobile/time.ts'

// Swedish winter dates, independent of the machine's UTC offset.
const day = '2026-12-16'
const at = (clock, date = day) => new Date(date + 'T' + clock + '+01:00').getTime()
test('calendar and minutes use Swedish time on a UTC server, winter and summer', () => {
  for (const iso of ['2026-12-15T23:10:00Z', '2026-06-15T22:10:00Z']) {
    assert.equal(localDay(Date.parse(iso)), iso.slice(0, 8) + '16')
    assert.equal(minute(Date.parse(iso)), 10)
  }
})
const ids = demoProjects.map(project => project.id)
const work = { projectId: 'eken', task: 'Montering' }
const period = { ...work, day, start: 420, end: 495, pause: 0 }
const start = { kind: 'start', work }
const submit = { kind: 'submit', day }
const save = (fields = {}) => ({ kind: 'save', period: { ...period, ...fields } })
const empty = () => initialLedger(false, at('08:15'))
const apply = (ledger, command, now = at('16:00')) => change(ledger, command, ids, now)

test('choosing a project and task survives the next day without starting a timer', () => {
  const choice = { projectId: 'linden', task: 'Snickeri' }
  const selected = apply(empty(), { kind: 'choose', work: choice })
  const tomorrow = addDays(day, 1)
  const reopened = JSON.parse(JSON.stringify(selected))
  assert.deepEqual(reopened.preferred, choice)
  assert.deepEqual(preferredWork(reopened, ids), choice)
  assert.equal(reopened.timer, null)
  assert.deepEqual(dayEntries(reopened, tomorrow), [])
  const running = apply(reopened, { kind: 'start', work: preferredWork(reopened, ids) }, at('07:00', tomorrow))
  assert.equal(running.timer.day, tomorrow)
  assert.equal(running.timer.projectId, choice.projectId)
  assert.equal(running.timer.task, choice.task)
  assert.throws(() => apply(running, { kind: 'choose', work }, at('07:01', tomorrow)))
})

test('missing or unavailable preferences fall back to the first authorized project and task', () => {
  const available = ['linden', 'eken']
  const fallback = { projectId: available[0], task: tasks[0] }
  assert.deepEqual(preferredWork(empty(), available), fallback)
  const choice = { projectId: 'eken', task: 'Rivning' }
  const selected = apply(empty(), { kind: 'choose', work: choice })
  assert.deepEqual(preferredWork(selected, ['linden']), fallback)
  assert.deepEqual(preferredWork(selected, available), choice)
  for (const invalid of [{ ...choice, projectId: 'external' }, { ...choice, task: 'unknown' }]) {
    assert.throws(() => apply(selected, { kind: 'choose', work: invalid }))
    assert.deepEqual(preferredWork({ ...selected, preferred: invalid }, available), fallback)
  }
})

test('starting, backfilling, stopping, saving and editing never overwrite the explicit choice', () => {
  const choice = { projectId: 'linden', task: 'Snickeri' }
  const selected = apply(empty(), { kind: 'choose', work: choice })
  const active = apply(selected, start, at('08:15'))
  const added = apply(active, save({ projectId: ids[2], task: 'Rivning' }), at('09:00'))
  const stopped = apply(added, { kind: 'stop' }, at('12:00'))
  const saved = apply(stopped, { ...save({ start: 495, end: 720 }), fromTimer: true })
  const edited = apply(saved, { ...save({ task: 'Målning' }), editId: added.entries[0].id })
  for (const ledger of [active, added, stopped, saved, edited]) {
    assert.deepEqual(preferredWork(ledger, ids), choice)
  }
})

test('only the demo starts with a previous day of 4 h 30 min + 3 h 30 min', () => {
  assert.deepEqual(empty().entries, [])
  const demo = initialLedger(true, at('00:01'))
  assert.equal(demo.example, '2026-12-15')
  assert.deepEqual(dayEntries(demo, day), [])
  const rows = dayEntries(demo, demo.example)
  assert.deepEqual(rows.map(e => [time(e.start), time(e.end), e.pause, duration(minutes(e))]), [
    ['07:00', '12:00', 30, '4 h 30 min'],
    ['12:00', '15:30', 0, '3 h 30 min'],
  ])
  const { projects, total } = summarize(rows)
  assert.deepEqual([...projects], [['eken', 270], ['linden', 210]])
  assert.equal(duration(total), '8 h')
})

test('08:15 timer survives a reload and allows 07:00–08:15 on a different project', () => {
  const startedAt = at('08:15:32')
  const running = JSON.parse(JSON.stringify(apply(empty(), start, startedAt)))
  assert.equal(running.timer.startedAt, startedAt)
  assert.equal(running.timer.start, 495)
  assert.throws(() => apply(running, start))
  assert.throws(() => apply(running, save({ projectId: 'linden', end: 496 })), /överlappar/)
  assert.throws(() => apply(running, { ...save(), fromTimer: true }))
  const added = apply(running, save({ projectId: 'linden' }), at('08:16'))
  assert.deepEqual(added.timer, running.timer)
  assert.equal(added.entries[0].source, 'manual')
  assert.equal(duration(minutes(added.entries[0])), '1 h 15 min')
  assert.throws(() => apply(added, submit))
  const stopped = apply(added, { kind: 'stop' }, at('12:00'))
  assert.equal(stopped.timer.stoppedAt, at('12:00'))
  assert.equal(stopped.entries.length, 1)
  assert.throws(() => apply(stopped, submit))
  assert.throws(() => apply(stopped, start))
  const review = { ...save({ start: 495, end: 720, pause: 30 }), fromTimer: true }
  assert.throws(() => apply(stopped, { ...review, period: { ...review.period, start: 490 } }), /överlappar/)
  const saved = apply(stopped, review)
  assert.equal(saved.timer, null)
  assert.equal(saved.entries[1].source, 'timer')
  assert.equal(summarize(saved.entries).total, 270)
  assert.throws(() => apply(saved, review))
})

test('resuming a stopped clock keeps its origin and discarding creates no entries', () => {
  const active = apply(empty(), start, at('08:15'))
  const stopped = apply(active, { kind: 'stop' })
  const resumed = apply(stopped, { kind: 'resume' })
  assert.equal(resumed.timer.startedAt, active.timer.startedAt)
  assert.equal(resumed.timer.stoppedAt, undefined)
  const discarded = apply(stopped, { kind: 'discard' })
  assert.equal(discarded.timer, null)
  assert.deepEqual(discarded.entries, [])
})

test('edits retain identity and origin, adjacent periods sum once, pauses do not allow overlaps', () => {
  const later = apply(empty(), save({ start: 495, end: 720, pause: 30 }))
  const both = apply(later, save())
  const [first, second] = dayEntries(both, day)
  assert.equal(first.start, 420)
  assert.equal(second.start, 495)
  const edit = { ...save({ start: 405 }), editId: first.id }
  assert.throws(() => apply(both, { ...edit, period: { ...period, end: 496 } }))
  assert.throws(() => apply(both, save({ start: 510, end: 540, projectId: 'linden' })))
  const updated = apply(both, edit)
  assert.equal(updated.entries.length, 2)
  assert.deepEqual(dayEntries(updated, day)[0], { ...first, start: 405 })
  assert.deepEqual([...summarize(updated.entries).projects], [['eken', 285]])
  const removed = apply(updated, { kind: 'remove', id: first.id })
  assert.deepEqual(removed.entries, [second])
  assert.throws(() => apply(removed, edit))
})

test('validation rejects nonexistent dates, future or reversed times, and invalid breaks', () => {
  for (const fields of [
    { day: '2026-02-29' }, { day: '2026-04-31' }, { day: '2026-12-17' }, { day: '16/12' },
    { start: -1 }, { start: 420.5 }, { end: 420 }, { end: 419 }, { end: 961 },
    { end: 1441, day: '2026-12-15' }, { end: NaN }, { pause: -1 }, { pause: 0.5 },
    { pause: 75 }, { pause: 90 }, { pause: NaN },
  ]) {
    assert.throws(() => apply(empty(), save(fields)), JSON.stringify(fields))
  }
})

test('start, manual registration and edits require an available project and task', () => {
  const stored = apply(empty(), save())
  for (const invalid of [{ projectId: 'external' }, { task: '' }]) {
    assert.throws(() => apply(empty(), { kind: 'start', work: { ...work, ...invalid } }))
    assert.throws(() => apply(empty(), save(invalid)))
    assert.throws(() => apply(stored, { ...save(invalid), editId: stored.entries[0].id }))
  }
})

test('test submission locks the day until explicitly reopened', () => {
  assert.throws(() => apply(empty(), submit))
  const draft = apply(empty(), save())
  const sent = apply(draft, submit)
  assert.deepEqual(sent.submitted, [day])
  const id = draft.entries[0].id
  for (const command of [submit, start, save({ start: 495, end: 600 }), { ...save(), editId: id }, { kind: 'remove', id }]) {
    assert.throws(() => apply(sent, command))
  }
  assert.doesNotThrow(() => apply(sent, save({ day: '2026-12-15' })))
  const reopened = apply(sent, { kind: 'reopen', day })
  assert.deepEqual(reopened.submitted, [])
  assert.doesNotThrow(() => apply(reopened, start))
})

test('local dates roll over at midnight and a running clock protects both days', () => {
  assert.equal(localDay(at('00:00')), day)
  assert.equal(addDays('2026-01-01', -1), '2025-12-31')
  assert.equal(addDays('2024-02-28', 1), '2024-02-29')
  const yesterday = addDays(day, -1)
  const active = apply(empty(), start, at('23:30', yesterday))
  assert.equal(timerCovers(active.timer, yesterday), true)
  assert.equal(timerCovers(active.timer, day), true)
  assert.throws(() => apply(active, save()), /överlappar/)
  assert.doesNotThrow(() => apply(active, save({ day: yesterday })))
})

test('overnight review preserves the remaining minutes, with no phantom row at exactly midnight', () => {
  const yesterday = addDays(day, -1)
  const active = apply(empty(), start, at('23:30', yesterday))
  const first = { ...save({ day: yesterday, start: 1410, end: 1440 }), fromTimer: true }
  const midnight = apply(active, { kind: 'stop' }, at('00:00'))
  assert.equal(apply(midnight, first).timer, null)

  const stopped = apply(active, { kind: 'stop' }, at('01:15'))
  const pending = JSON.parse(JSON.stringify(apply(stopped, first)))
  assert.equal(pending.timer.day, day)
  assert.equal(pending.timer.start, 0)
  assert.equal(pending.timer.stoppedAt, at('01:15'))
  assert.throws(() => apply(pending, first))
  assert.throws(() => apply(pending, { kind: 'resume' }))
  const done = apply(pending, { ...save({ start: 0, end: 75 }), fromTimer: true })
  assert.equal(done.timer, null)
  assert.equal(summarize(dayEntries(done, yesterday)).total, 30)
  assert.equal(summarize(dayEntries(done, day)).total, 75)
})
