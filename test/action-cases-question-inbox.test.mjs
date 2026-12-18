import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { projectQuestionTask, mergeQuestionInbox, questionSharingLabel, questionReplyLabel, questionInboxUrl, questionInboxWorkspace, standaloneQuestionDraftUrl, standaloneQuestionUrl, questionAppearsInTodo } from '../src/lib/action-cases/questionActivity.ts'
import * as questions from '../src/lib/action-cases/projectQuestions.ts'
import * as navigation from '../src/lib/action-cases/projectNavigation.ts'
import * as questionList from '../src/lib/action-cases/projectQuestionList.ts'

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ctx = { orgId: id(1), userId: id(2) }, caseId = id(3), questionId = id(4), recipient = id(5), taskId = id(6)
const stamp = '2026-11-30T08:00:00Z'

test('only the current standalone workspace drafts and an explicitly eligible legacy draft can be offered for recovery', () => {
  const compiled = ts.transpileModule(readFileSync(new URL('../src/lib/action-cases/standaloneQuestionDrafts.ts', import.meta.url), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const fixtureModule = { exports: {} }
  new Function('require', 'module', 'exports', compiled)(() => questions, fixtureModule, fixtureModule.exports)
  const draft = n => JSON.stringify({ value: { questionId: id(n), body: { title: `Exempel ${n}`, description: '' } }, pending: null, revision: 0 })
  const owner = `gizmo-question:${ctx.userId}:${caseId}:`, legacy = `gizmo-question:undefined:${caseId}:`
  const entries = {
    [`${owner}${id(51)}:details`]: draft(51),
    [`${owner}${id(52)}:details`]: draft(53),
    [`gizmo-question:${recipient}:${caseId}:${id(53)}:details`]: draft(53),
    [`${legacy}new:identity`]: id(54),
    [`${legacy}${id(54)}:details`]: draft(54),
    [`${legacy}${id(55)}:details`]: draft(55),
  }
  const storage = { length: Object.keys(entries).length, key: i => Object.keys(entries)[i], getItem: key => entries[key] ?? null }
  const read = includeLegacy => fixtureModule.exports.readStandaloneQuestionDrafts(storage, ctx.userId, caseId, includeLegacy)
  assert.deepEqual(read(false).map(draft => draft.id), [id(51)])
  assert.deepEqual(read(true).map(draft => draft.id), [id(51), id(54)])
  assert.match(standaloneQuestionDraftUrl(caseId, id(51)), new RegExp(`question=new&draft=${id(51)}$`))
})
function fixture() {
  const rows = {
    action_case_question_participants: [
      { id: id(10), org_id: ctx.orgId, action_case_id: caseId, question_id: questionId, person_kind: 'profile', person_id: ctx.userId, name: 'Manager', active: true, shared: false, link_nonce: 'PRIVATE TOKEN' },
      { id: id(11), org_id: ctx.orgId, action_case_id: caseId, question_id: questionId, person_kind: 'contact', person_id: recipient, name: 'Recipient', active: true, shared: false },
    ],
    action_cases: [{ id: caseId, org_id: ctx.orgId, title: 'Fictional project', manager_profile_id: ctx.userId }],
    action_case_questions: [{ id: questionId, org_id: ctx.orgId, action_case_id: caseId, number: 21, revision: 10, updated_at: stamp, body: { title: 'Quote request', description: 'Retained scope', source: '', meetingDate: '', status: 'investigating', assignee: { kind: 'contact', id: recipient, name: 'Recipient' } } }],
    action_case_question_events: [{ id: id(12), org_id: ctx.orgId, question_id: questionId, operation: 'create', task_id: null, created_at: stamp },
      { id: id(13), org_id: ctx.orgId, question_id: questionId, operation: 'note', message: 'PRIVATE NOTE', created_at: stamp }],
    action_case_question_messages: [], action_case_question_conversations: [{ question_id: questionId, shared_at: null }],
    operational_tasks: [], task_followup_rules: [], task_events: [],
  }
  const calls = []
  const db = { from(table) {
    const filters = [], orders = [], call = { table, filters, fields: '' }; calls.push(call)
    const query = {
      select(fields) { call.fields = fields; return query },
      eq(key, value) { filters.push([key, value]); return query }, in(key, value) { filters.push([key, value]); return query },
      order(key) { orders.push(key); return query },
      async range(from, to) {
        const data = (rows[table] || []).filter(row => filters.every(([key, value]) => Array.isArray(value) ? value.includes(row[key]) : row[key] === value))
          .sort((a, b) => { for (const key of orders) { const cmp = String(a[key]).localeCompare(String(b[key])); if (cmp) return cmp } return 0 })
          .slice(from, to + 1).map(row => Object.fromEntries(call.fields.split(',').map(key =>
            key === 'internal_due_at:request->>internalDueAt' ? ['internal_due_at',row.request?.internalDueAt] : [key, row[key]])))
        return { data, error: null }
      },
    }
    return query
  } }
  const compiled = ts.transpileModule(readFileSync(new URL('../src/lib/action-cases/questionInboxServer.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const fixtureModule = { exports: {} }
  new Function('require', 'module', 'exports', compiled)(name => name === 'server-only' ? {} : { createSupabaseAdminClient: () => db }, fixtureModule, fixtureModule.exports)
  return { rows, calls, load: (ids, reads) => fixtureModule.exports.loadQuestionInbox(ctx, ids, reads), forProject: project => fixtureModule.exports.loadProjectLinkedQuestions(ctx, project) }
}

test('shared replies count for the signed-in reader, never their own replies, notes or another person’s receipts', async () => {
  const f = fixture()
  f.rows.action_case_question_messages = [10,11,11,11].map((author,i) => ({ id:id(20+i),question_id:questionId,
    participant_id:id(author), operation:i===3?'share':'reply', actor_name:'Test', created_at:stamp }))
  f.rows.question_inbox_reads = [{ question_id:questionId,profile_id:id(90),message_id:id(21) },
    { question_id:questionId,profile_id:ctx.userId,message_id:id(22) }]
  const [entry] = await f.load(undefined,true)
  assert.deepEqual(entry.unreadReplyIds,[id(21)])
  assert.equal(projectQuestionTask(entry, [], 'Test').unreadMessageCount,1)
})

test('a large inbox keeps every authorized question in order across concurrent batches', async () => {
  const { rows, calls, load } = fixture()
  const member = rows.action_case_question_participants[0], question = rows.action_case_questions[0]
  rows.action_case_questions = Array.from({ length: 162 }, (_, i) => ({ ...question, id: id(1000 + i), number: i + 1 }))
  rows.action_case_question_participants = rows.action_case_questions.map((row, i) => ({
    ...member, id: id(2000 + i), question_id: row.id, active: i !== 80,
  }))
  const entries = await load()
  assert.deepEqual(entries.map(entry => entry.number), rows.action_case_questions.filter(q => q.number !== 81).map(q => q.number))
  const batches = calls.filter(c => c.table === 'action_case_questions').map(c => c.filters.find(([key]) => key === 'id')[1])
  assert.deepEqual(batches.map(batch => batch.length), [80, 80, 1])
  assert.ok(!batches.flat().includes(id(1080)))
})

test('an assigned but unsent question appears without creating an operational task or claiming receipt', async () => {
  const f = fixture(), before = structuredClone(f.rows), entries = await f.load()
  assert.equal(entries.length, 1)
  const row = projectQuestionTask(entries[0], [], 'Manager')
  assert.equal(row.title, 'F-021: Quote request'); assert.equal(row.assignee.name, 'Recipient')
  assert.equal(questionSharingLabel(row.projectQuestion.activity), 'Ej skickad')
  assert.equal(questionReplyLabel(row.projectQuestion.activity), 'Inget svar registrerat')
  assert.equal(row.status, 'draft'); assert.equal(row.canDelete, false)
  assert.deepEqual(f.rows, before)
  assert.doesNotMatch(JSON.stringify(entries), /PRIVATE NOTE|PRIVATE TOKEN|link_nonce|attachments/)
})

test('Att göra includes its own unassigned private drafts without listing ordinary unassigned project drafts', async () => {
  const entry = (await fixture().load())[0]
  assert.equal(questionAppearsInTodo(entry), true)
  const draft = { ...entry, body: { ...entry.body, assignee: null } }
  assert.equal(questionAppearsInTodo(draft), false)
  const standalone = { ...draft, standalone: true }
  assert.equal(questionAppearsInTodo(standalone), true)
  const row = projectQuestionTask(standalone, [], 'Manager')
  assert.equal(row.status, 'draft')
  assert.equal(row.assignee.name, 'Ej tilldelad')
  assert.equal(questionSharingLabel(row.projectQuestion.activity), 'Ej skickad')
  assert.equal(questionAppearsInTodo({ ...draft, activity: { ...draft.activity, shared: true } }), true)
})

test('only active internal question membership grants overview access, not admin/name/task ownership', async () => {
  const f = fixture()
  f.rows.action_case_question_participants[0].active = false
  assert.deepEqual(await f.load(), [])
  assert.deepEqual(f.calls.map(c => c.table), ['action_case_question_participants'])
  f.rows.action_case_question_participants[0].active = true
  f.rows.action_case_questions[0].org_id = id(99)
  assert.deepEqual(await f.load(), [])
})

test('same authoritative question replaces every linked task once while old link aliases remain available', async () => {
  const entry = (await fixture().load())[0]; entry.taskIds = [taskId, id(7)]
  const old = projectQuestionTask(entry, [], 'Manager'); old.id = taskId; delete old.projectQuestion
  const previous = { ...old, id: id(7) }, independent = { ...old, id: id(8) }
  const row = projectQuestionTask(entry, [old, previous], 'Manager')
  const merged = mergeQuestionInbox([old, previous, independent], [row])
  assert.deepEqual(merged.map(t => t.id), [id(8), questionId])
  assert.equal(row.projectQuestion.taskIds.includes(taskId), true)
  assert.match(questionInboxUrl(caseId, questionId), /view=questions&question=.*&from=todo$/)
  const view = questionInboxWorkspace({ tasks: [old, previous, independent], projectQuestions: [row], currentUser: { id: ctx.userId }, summary: {}, analytics: { unchanged: true } })
  assert.equal(view.summary.totalActive, 2); assert.equal(view.analytics.unchanged, true)
})

test('a project link changes the inbox context but never the original question route or membership', async () => {
  const f = fixture(), project = id(52)
  f.rows.action_cases[0].question_workspace_owner_id = ctx.userId
  f.rows.action_cases[0].title = 'Private workspace'
  f.rows.action_cases.push({ id: project, org_id: ctx.orgId, title: 'Destination project', manager_profile_id: id(90) })
  f.rows.action_case_question_project_links = [{ question_id: questionId, workspace_id: caseId, project_id: project, org_id: ctx.orgId, linked_at: stamp, linked_by_name: 'Manager' }]
  const [entry] = await f.load()
  assert.equal(entry.id, questionId)
  assert.equal(entry.caseId, caseId)
  assert.equal(entry.managerId, ctx.userId)
  assert.equal(entry.standalone, true)
  assert.equal(projectQuestionTask(entry, [], 'Manager').contextLabel, 'Destination project')
  assert.equal(questionInboxUrl(entry.caseId, entry.id, entry.standalone), standaloneQuestionUrl(caseId, questionId))
  assert.match(standaloneQuestionUrl(caseId, questionId, project), new RegExp(`fromProject=${project}$`))
  assert.deepEqual(await f.forProject(project), [entry])
  assert.deepEqual(await f.forProject(caseId), [])
  f.rows.action_case_question_participants[0].active = false
  assert.deepEqual(await f.forProject(project), [])
})

test('outgoing messages, acknowledgements and internal notes are not an incoming answer', async () => {
  const f = fixture()
  f.rows.action_case_question_messages.push({ id: id(20), question_id: questionId, participant_id: id(10), operation: 'reply', actor_name: 'Manager', created_at: stamp })
  f.rows.task_events.push({ id: id(21), org_id: ctx.orgId, task_id: taskId, event_type: 'status_changed', actor_contact_id: recipient, created_at: stamp })
  assert.equal((await f.load())[0].activity.latestReply, null)
  f.rows.action_case_question_messages.push({ id: id(22), question_id: questionId, participant_id: id(11), operation: 'reply', actor_name: 'Recipient', created_at: stamp })
  const activity = (await f.load())[0].activity
  assert.equal(activity.latestReply.actorName, 'Recipient'); assert.equal(activity.latestReply.source, 'dialogue')
})

test('individual answers and former participants remain historical without leaking their private text', async () => {
  const f = fixture()
  f.rows.action_case_question_events.push({ id: id(30), org_id: ctx.orgId, question_id: questionId, task_id: taskId, operation: 'send', created_at: stamp })
  f.rows.operational_tasks.push({ id: taskId, org_id: ctx.orgId, issuer_profile_id: ctx.userId, assignee_contact_id: recipient, due_at: stamp, status: 'in_progress', archived_at: null, updated_at: stamp })
  f.rows.task_events.push({ id: id(31), org_id: ctx.orgId, task_id: taskId, event_type: 'comment', actor_contact_id: recipient, actor_name: 'Former recipient', message: 'PRIVATE TASK TEXT', created_at: stamp })
  f.rows.action_case_questions[0].body.assignee = { kind: 'contact', id: id(40), name: 'New recipient' }
  f.rows.operational_tasks[0].assignee_contact_id = id(40)
  f.rows.task_followup_rules.push({ org_id: ctx.orgId, task_id: taskId, initial_dispatch_pending: true })
  const activity = (await f.load())[0].activity
  assert.equal(activity.latestReply.actorName, 'Former recipient')
  assert.equal(questionSharingLabel(activity), 'Ny ansvarig · ej skickad')
  assert.equal(activity.responsibleShared, false)
  assert.doesNotMatch(JSON.stringify(await f.load()), /PRIVATE TASK TEXT/)
})

test('group sharing never masquerades as sharing with an uninvited responsible person', async () => {
  const f = fixture(); f.rows.action_case_question_conversations[0].shared_at = stamp
  assert.equal(questionSharingLabel((await f.load())[0].activity), 'Delad med deltagare · inte med ansvarig')
  f.rows.action_case_question_participants[1].shared = true
  assert.equal(questionSharingLabel((await f.load())[0].activity), 'Delad med ansvarig')
})

test('internal deadlines survive edits; a new dispatch supersedes them even after completion',async()=>{
  const f=fixture(), events=f.rows.action_case_question_events
  const view=async()=>projectQuestionTask((await f.load([questionId],true))[0],[],'Manager')
  const event={org_id:ctx.orgId,question_id:questionId,operation:'update',created_at:stamp}
  events.push({...event,id:id(30),revision:3,request:{internalDueAt:'2020-12-01T15:00:00Z',text:'PRIVATE NOTE'}})
  events.push({...event,id:id(31),revision:4})
  const original=await view()
  assert.equal(original.dueAt,'2020-12-01T15:00:00Z')
  assert.equal(original.risk,'red')
  assert.equal(original.projectQuestion.activity.shared,false)
  assert.doesNotMatch(JSON.stringify(original),/PRIVATE NOTE/)
  events.push({...event,id:id(32),revision:5,operation:'send',task_id:taskId})
  f.rows.operational_tasks.push({id:taskId,org_id:ctx.orgId,status:'assigned',due_at:stamp,updated_at:stamp})
  assert.equal((await view()).dueAt,stamp)
  f.rows.operational_tasks[0].status='approved'
  assert.equal((await view()).dueAt,stamp)
  events.push({...event,id:id(33),revision:6,request:{internalDueAt:'2032-03-10T15:00:00Z'}})
  assert.equal((await view()).dueAt,'2032-03-10T15:00:00Z')
})

test('overview pages all history, scopes requested IDs and never loads private file or note content', async () => {
  const f = fixture()
  for (let i = 0; i < 805; i++) f.rows.action_case_question_events.push({ id: id(100 + i), org_id: ctx.orgId, question_id: questionId, operation: 'update', created_at: stamp })
  assert.equal((await f.load([questionId])).length, 1)
  assert.equal(f.calls.filter(c => c.table === 'action_case_question_events').length, 3)
  for (const call of f.calls.filter(c => c.table !== 'action_case_question_participants' || c.fields.startsWith('id,'))) {
    assert.doesNotMatch(call.fields, /message|snapshot|file_path|link_nonce/)
    if (call.table !== 'action_case_questions') assert.doesNotMatch(call.fields, /\bbody\b/)
  }
  assert.deepEqual(await f.load([id(99)]), [])
})

test('canonical full-page question retains existing autosave, communication, private-note and history components', () => {
  const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
  const editor = read('src/components/tasks/ProjectQuestions.tsx'), dashboard = read('src/components/tasks/TaskDashboardClient.tsx')
  assert.match(dashboard, /router.push\(questionInboxUrl/)
  assert.match(editor, /<QuestionDialogue/); assert.match(editor, /onNote=/); assert.match(editor, /useQuestionAutosave/)
  assert.match(editor, /question\?\.activity/); assert.match(editor, /questionReplyLabel/)
  assert.match(read('src/components/tasks/project-questions.css'), /\.gizmo-question-panel \{ width:100%/)
  assert.match(read('src/components/tasks/ActionCaseProject.tsx'), /query.get\('question'\)/)
  assert.doesNotMatch(read('src/lib/action-cases/questionInboxServer.ts'), /\.insert\(|\.update\(|\.rpc\(|sendTask|storage\.from/)
})

test('actual project controller handles question links and keeps the optional pilot out of ordinary files', () => {
  const original = globalThis.window
  const run = (fromTodo, fileLibraryPilot) => {
    const states = [], refs = [], effects = [], memos = []; let si, ri, ei, mi, tree, changed
    const same = (a, b) => a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]))
    const react = {
      useState(initial) { const i = si++; if (i >= states.length) states[i] = typeof initial === 'function' ? initial() : initial; return [states[i], value => { states[i] = typeof value === 'function' ? value(states[i]) : value; changed = true }] },
      useRef(value) { return refs[ri++] ??= { current: value } },
      useMemo: fn => fn(),
      useEffect(fn, deps) { const i = ei++; if (!effects[i] || !same(effects[i].deps, deps)) effects[i] = { fn, deps, pending: true } },
      useCallback(fn, deps) { const i = mi++; if (!memos[i] || !same(memos[i].deps, deps)) memos[i] = { fn, deps }; return memos[i].fn },
    }
    let url = new URL(`https://hushub.se/uppdrag/${caseId}?view=questions&question=${questionId}${fromTodo ? '&from=todo' : ''}`)
    const location = { get search() { return url.search }, get pathname() { return url.pathname }, get href() { return url.href }, set href(value) { url = new URL(value, url) } }
    globalThis.window = { location, history: { state: {}, replaceState(_state, _title, value) { url = new URL(value, url) } }, addEventListener() {}, removeEventListener() {} }
    const deps = { react, 'react/jsx-runtime': { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) },
      'next/dynamic': { default: () => 'ProjectFileLibrary' },
      '@/lib/action-cases/projectQuestionList': questionList,
      '@/components/ui/AppToastProvider': { useToast: () => ({}) },
      './ProjectSaveProtection': { useProjectSaveNavigation: () => null, useProjectSaveProtection() {} },
      '@/lib/action-cases/projectNavigation': navigation, '@/lib/action-cases/contractWork': { sharedWorkScopeKey: () => '' },
      '@/lib/action-cases/contractSigning': { activeSigningVersion: () => null }, './ProjectQuestions': { default: 'ProjectQuestions' } }
    const compiled = ts.transpileModule(readFileSync(new URL('../src/components/tasks/ActionCaseProject.tsx', import.meta.url), 'utf8') + '\nexport { ProjectContent };', { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText
    const fixtureModule = { exports: {} }
    new Function('require', 'module', 'exports', compiled)(name => deps[name] || {}, fixtureModule, fixtureModule.exports)
    for (let n = 0; n < 10; n++) {
      si = ri = ei = mi = 0; changed = false
      tree = fixtureModule.exports.ProjectContent({ caseId, initialWorkspace: { cases: [{ id: caseId, title: 'Fictional', items: [], attachments: [], status: 'in_progress' }] }, initialOffer: null, initialView: 'questions', fileLibraryPilot, locate: {} })
      for (const effect of effects) if (effect.pending) { effect.pending = false; effect.fn() }
      if (!changed) break
    }
    const nodes = tree => !tree || typeof tree !== 'object' ? [] : Array.isArray(tree) ? tree.flatMap(nodes) : [tree, ...nodes(tree.props?.children)]
    const tabs = nodes(tree).filter(n => n.props?.role === 'tab').map(n => n.props['data-project-tab'])
    assert.ok(tabs.includes('files'))
    assert.equal(tabs[0], 'overview')
    assert.equal(tabs.at(-1), 'properties')
    const header = nodes(tree).find(n => n.props?.className === 'gizmo-project-header')
    const properties = nodes(tree).find(n => n.props?.className === 'gizmo-project-properties')
    assert.equal(properties.props.hidden, true)
    assert.equal(nodes(header).some(n => n.props?.['aria-label'] === 'Byt projektnamn'), false)
    assert.ok(nodes(properties).some(n => n.props?.['aria-label'] === 'Byt projektnamn'))
    assert.equal(tabs.includes('filePilot'), fileLibraryPilot)
    if (fileLibraryPilot) assert.equal(tabs.indexOf('filePilot'), tabs.indexOf('files') + 1)
    assert.ok(!nodes(tree).some(n => n.type === 'ProjectFileLibrary'))
    const editor = nodes(tree).find(n => n.type === 'ProjectQuestions').props
    assert.equal(editor.openRequest.id, questionId); assert.equal(editor.active, true); assert.equal(editor.returnToTodo, fromTodo)
    editor.onOpened(questionId); assert.equal(new URL(location.href).searchParams.get('question'), questionId)
    editor.onClosed()
    assert.equal(location.pathname, fromTodo ? '/uppdrag' : `/uppdrag/${caseId}`)
    assert.equal(new URL(location.href).searchParams.get('view'), fromTodo ? 'current' : 'questions')
    assert.equal(new URL(location.href).searchParams.has('question'), false)
  }
  try { run(true, false); run(false, true) } finally { globalThis.window = original }
})
