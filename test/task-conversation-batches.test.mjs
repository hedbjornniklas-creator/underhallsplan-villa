import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

test('parallel conversation reads stay bounded and apply each read cursor only to its own task', async () => {
  const taskIds = Array.from({ length: 301 }, (_, i) => String(i).padStart(3, '0'))
  const stamp = '2026-12-01T10:00:00Z'
  let running = 0, peak = 0
  const batches = []
  const admin = { from(table) {
    let ids
    return {
      select() { return this }, order() { return this },
      in(field, values) { assert.equal(field, 'task_id'); ids = values; return this },
      eq(field, value) {
        if (table === 'task_conversation_reads') assert.deepEqual([field, value], ['reader_profile_id', 'me'])
        return this
      },
      async range() {
        if (table === 'task_conversation_reads') {
          return { data: ids.filter(id => id === '100').map(task_id => ({
            task_id, last_read_comment_id: 'event-' + task_id, last_read_comment_created_at: stamp,
          })) }
        }
        assert.equal(table, 'task_events')
        batches.push(ids.length)
        peak = Math.max(peak, ++running)
        await new Promise(resolve => setImmediate(resolve))
        running--
        return { data: ids.map(task_id => ({
          id: 'event-' + task_id, task_id, actor_type: 'contact', message: task_id, created_at: stamp,
        })) }
      },
    }
  } }
  const compiled = ts.transpileModule(readFileSync(new URL('../src/lib/tasks/conversation.ts', import.meta.url), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const fixtureModule = { exports: {} }
  new Function('require', 'module', 'exports', compiled)(() => ({
    createSupabaseAdminClient: () => admin, taskActorDisplayName: () => 'Sender', taskEventFileIds: () => [],
  }), fixtureModule, fixtureModule.exports)
  const snapshots = await fixtureModule.exports.loadTaskConversationSnapshots({
    taskIds: [...taskIds, '000'], viewer: { kind: 'profile', profileId: 'me' },
  })
  assert.equal(peak, 3)
  assert.deepEqual(batches, [100, 100, 100, 1])
  assert.deepEqual([...snapshots.keys()], taskIds)
  for (const [id, snapshot] of snapshots) {
    assert.equal(snapshot.latestMessage.message, id)
    assert.equal(snapshot.unreadMessageCount, id === '100' ? 0 : 1)
  }
})
