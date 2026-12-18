import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { emptyQuestion, questionMutation, questionUuid, questionParticipantSelection, questionParticipantDifference } from '../src/lib/action-cases/projectQuestions.ts'
import * as questionModel from '../src/lib/action-cases/projectQuestions.ts'
import * as messageFiles from '../src/lib/tasks/messageFiles.ts'
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`
const ctx={orgId:id(1),userId:id(2),isOrgAdmin:false},caseId=id(3)

test('date edits require both revisions and a valid zoned timestamp, and strip unrelated changes',()=>{
  const input={questionId:id(4),requestId:id(5),taskId:id(6),revision:2,taskVersion:7,operation:'reschedule',dueAt:'2030-01-23T16:00:00+01:00',assignee:{id:id(8)},actorId:id(99),fileIds:[id(7)]}
  const clean=questionModel.questionDueDateMutation(input)
  assert.equal(clean.dueAt,'2030-01-23T15:00:00.000Z');assert.equal(clean.assignee,undefined);assert.equal(clean.actorId,undefined);assert.equal(clean.fileIds,undefined)
  for(const patch of [{revision:0},{taskVersion:0},{taskId:'bad'},{operation:'send'},{dueAt:null},{dueAt:'2030-02-30T15:00:00Z'},{dueAt:'2030-01-23T15:00:00'},{dueAt:'infinity'}]) assert.throws(()=>questionModel.questionDueDateMutation({...input,...patch}))
})
test('assignment input binds both versions and exact identities, strips spoofed names and requires a separate confirmed dispatch', () => {
  const change = { questionId:id(4), requestId:id(5), taskId:id(6), revision:2, taskVersion:7, operation:'reassign', confirmed:true, assignee:{kind:'contact',id:id(8),name:'spoof',email:'wrong@example.invalid'}, actorId:id(99), fileIds:[] }
  const clean=questionModel.questionAssignmentMutation(change)
  assert.deepEqual(clean.assignee,{kind:'contact',id:id(8)}); assert.equal(clean.actorId,undefined)
  for (const patch of [{revision:0},{taskVersion:0},{confirmed:false},{taskId:'bad'},{operation:'send'},{fileIds:[id(8)]}]) assert.throws(()=>questionModel.questionAssignmentMutation({...change,...patch}))
  const send={...change,operation:'dispatch_reassignment',fileIds:[id(8)]}
  assert.equal(questionModel.questionAssignmentMutation(send).assignee,undefined)
  assert.deepEqual(questionModel.questionAssignmentMutation(send).fileIds,[id(8)])
  for (const fileIds of [[id(8),id(8)],Array.from({length:21},(_,n)=>id(n+100)),['bad']]) assert.throws(()=>questionModel.questionAssignmentMutation({...send,fileIds}),/FILES/)
})
function load(path,deps) {
  deps = { './sharePointPilotConfig': { sharePointPilotAvailable: () => false, sharePointProjectsAvailable: () => false }, ...deps }
  deps = { './questionInboxServer': { loadQuestionInbox: async () => [], loadProjectLinkedQuestions: async () => [] }, '@/lib/tasks/messageFiles': messageFiles, '@/lib/tasks/conversation': { taskEventAuthorSide: (event, viewer) => event.actor_type === 'system' ? 'system' : event.actor_profile_id === viewer.profileId ? 'self' : 'other' }, ...deps }
  const code=ts.transpileModule(readFileSync(new URL(path,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
  const m={exports:{}};new Function('require','module','exports',code)(key=>{assert.ok(key in deps,key);return key === './projectQuestions' ? { ...questionModel, ...deps[key] } : deps[key]},m,m.exports);return m.exports
}
test('dispatch requirements distinguish missing fields, recipient email and invalid follow-up order', () => {
  const { questionSendRequirements } = questionModel
  const empty = { assignee: null, dueAt: null, followupAt: null, confirmed: false }
  assert.deepEqual(questionSendRequirements(empty).map(item => item.field), ['assignee', 'due', 'confirmation'])
  const complete = { assignee: { id: id(8), kind: 'contact', name: 'Test', email: 'test@example.invalid' }, dueAt: '2026-11-09T15:00:00Z', followupAt: '2026-11-06T08:00:00Z', confirmed: true }
  assert.deepEqual(questionSendRequirements(complete), [])
  assert.deepEqual(questionSendRequirements({ ...complete, followupAt: null }), [])
  assert.equal(questionSendRequirements({ ...complete, hasFollowup: true, followupAt: null })[0].field, 'followup')
  assert.match(questionSendRequirements({ ...complete, assignee: { ...complete.assignee, email: '' } })[0].message, /e-post/)
  assert.deepEqual(questionSendRequirements({ ...complete, assignee: { ...complete.assignee, kind: 'profile', email: null } }), [])
  assert.equal(questionSendRequirements({ ...complete, followupAt: '2026-11-10T08:00:00Z' })[0].field, 'followup')
})
test('participant history never invents a first baseline or changes the saved selection', () => {
  const person = { kind: 'contact', id: id(8) }, key = `contact:${person.id}`
  const names = new Map([[key, 'Testperson']]), request = [person, person]
  const selected = questionParticipantSelection(request, names)
  assert.deepEqual(selected, [{ key, name: 'Testperson' }])
  assert.equal(request.length, 2)
  assert.deepEqual(questionParticipantDifference(null, selected), { added: null, removed: null })
  assert.deepEqual(questionParticipantDifference(selected, []), { added: [], removed: selected })
  assert.equal(questionParticipantSelection([{ ...person, kind: 'unknown' }], names), null)
  assert.equal(questionParticipantSelection(null, names), null)
})
test('questions route requires session/module and same-origin body before mutation; only sends enqueue followup',async()=>{
  for(const deny of ['UNAUTHORIZED','MODULE_ACCESS_REQUIRED',null]) {
    const calls=[],followups=[]
    const next={NextResponse:{json:(body,init={})=>({body,...init})},after:fn=>followups.push(fn)}
    const http=load('../src/lib/action-cases/customerOffersHttp.ts',{'next/server':next,'@/lib/assignments/server':{async requireOrgContext(){if(deny==='UNAUTHORIZED')throw Error(deny);return ctx}},'@/lib/access/server':{async requireModuleAccess(){if(deny==='MODULE_ACCESS_REQUIRED')throw Error(deny)}}})
    const route=load('../src/app/api/action-cases/[caseId]/questions/route.ts',{'next/server':next,'@/lib/action-cases/customerOffersHttp':http,'@/lib/action-cases/projectQuestionsServer':{async mutateProjectQuestion(...args){calls.push(args);return {questionId:id(4)}},async getProjectQuestions(...args){calls.push(args);return {questions:[]}}},'@/lib/tasks/automation':{async runTaskFollowupBatch(){}}})
    const req=(operation,origin='https://hushub.se')=>new Request(`https://hushub.se/api/action-cases/${caseId}/questions`,{method:'POST',headers:{origin},body:JSON.stringify({operation})})
    const r=await route.POST(req('create'),{params:Promise.resolve({caseId})})
    if(deny){assert.equal(r.status,deny==='UNAUTHORIZED'?401:403);assert.equal(calls.length,0)}
    else {
      assert.equal(r.headers['Cache-Control'],'no-store');assert.deepEqual(calls[0].slice(0,2),[ctx,caseId]);assert.equal(followups.length,0)
      await route.POST(req('send'),{params:Promise.resolve({caseId})});assert.equal(followups.length,1)
      await route.POST(req('reassign'),{params:Promise.resolve({caseId})});assert.equal(followups.length,1)
      await route.POST(req('dispatch_reassignment'),{params:Promise.resolve({caseId})});assert.equal(followups.length,2)
      await route.POST(req('share_files'),{params:Promise.resolve({caseId})});assert.equal(followups.length,3)
      const bad=await route.POST(req('create','https://foreign.invalid'),{params:Promise.resolve({caseId})});assert.equal(bad.status,410);assert.equal(calls.length,5)
    }
  }
})
test('internal date writer uses the scoped atomic RPC and server actor, without dispatching or trusting extra fields',async()=>{
  const calls=[]
  const db={from(table){assert.equal(table,'action_cases');const filters=[];calls.push({table,filters});const q={select(){return q},eq(...v){filters.push(v);return q},async maybeSingle(){return {data:{id:caseId}}}};return q},async rpc(name,args){calls.push({name,args});return {data:id(4)}}}
  const server=load('../src/lib/action-cases/projectQuestionsServer.ts',{'server-only':{},'@/lib/supabase/admin':{createSupabaseAdminClient:()=>db},'@/lib/tasks/server':{},'@/lib/tasks/attachments':{},'./projectQuestions':{}})
  const input={questionId:id(4),requestId:id(5),taskId:id(6),revision:2,taskVersion:7,operation:'reschedule',dueAt:'2030-01-23T16:00:00+01:00',actorId:id(99),assignee:{id:id(8)}}
  assert.deepEqual(await server.mutateProjectQuestion(ctx,caseId,input),{questionId:id(4)})
  assert.deepEqual(calls[0].filters,[['org_id',ctx.orgId],['id',caseId]])
  assert.equal(calls[1].name,'write_project_question_due_date');assert.equal(calls[1].args.p_actor_id,ctx.userId)
  assert.deepEqual(calls[1].args.p_request,questionModel.questionDueDateMutation(input))
  await assert.rejects(server.mutateProjectQuestion(ctx,caseId,{...input,dueAt:null}),/DATES/)
  assert.equal(calls.length,2)
})

test('writer uses only scoped project reads and the atomic question RPC; assignees must be in the authorized task directory',async()=>{
  const calls=[]
  const db={from(table){assert.equal(table,'action_cases');const c={table,filters:[]};calls.push(c);const q={select(){return q},eq(...v){c.filters.push(v);return q},async maybeSingle(){return {data:{id:caseId}}}};return q},async rpc(name,args){if(name==='project_question_customers'){assert.deepEqual(args,{p_org_id:ctx.orgId,p_case_id:caseId});return {data:[]}}calls.push({name,args});return {data:id(4)}}}
  const server=load('../src/lib/action-cases/projectQuestionsServer.ts',{'server-only':{},'@/lib/supabase/admin':{createSupabaseAdminClient:()=>db},'@/lib/tasks/server':{async getTaskPeople(){return [{id:ctx.userId,kind:'profile',name:'Test',isActive:true}]}},'@/lib/tasks/attachments':{createTaskAttachmentSignedUrl(){throw Error('unexpected')}},'./projectQuestions':{questionMutation,questionUuid}})
  const body={questionId:id(4),requestId:id(5),revision:0,operation:'create',body:{...emptyQuestion(),title:'VVB',description:'Kan den monteras här?',assignee:{id:ctx.userId,kind:'profile',name:'spoof'}},fileIds:[]}
  await server.mutateProjectQuestion(ctx,caseId,body)
  assert.deepEqual(calls[0].filters,[['org_id',ctx.orgId],['id',caseId]])
  assert.equal(calls[1].name,'mutate_project_question');assert.equal(calls[1].args.p_actor_id,ctx.userId);assert.equal(calls[1].args.p_request.body.assignee.name,'')
  await assert.rejects(server.mutateProjectQuestion(ctx,caseId,{...body,body:{...body.body,assignee:{id:id(9),kind:'profile',name:'Test'}}}),/ASSIGNEE/)
  assert.equal(calls.filter(c=>c.name).length,1)
  await assert.rejects(server.mutateProjectQuestion(ctx,caseId,{...body,operation:'send',confirmed:true}),/DATES/)
})
test('task file access requires the exact project/task relationship before signing, not an arbitrary task UUID',async()=>{
  const calls=[],signed=[]
  const db={from(table){const c={table,filters:[]};calls.push(c);const q={select(){return q},eq(...v){c.filters.push(v);return q},async maybeSingle(){return {data:table==='action_cases'?{id:caseId}:null}}};return q}}
  const server=load('../src/lib/action-cases/projectQuestionsServer.ts',{'server-only':{},'@/lib/supabase/admin':{createSupabaseAdminClient:()=>db},'@/lib/tasks/server':{},'@/lib/tasks/attachments':{async createTaskAttachmentSignedUrl(v){signed.push(v)}},'./projectQuestions':{questionMutation,questionUuid}})
  await assert.rejects(server.projectQuestionTaskFile(ctx,caseId,id(5),id(6)),/NOT_FOUND/)
  assert.deepEqual(calls[1].filters,[['org_id',ctx.orgId],['action_case_id',caseId],['task_id',id(5)],['operation','send']])
  assert.equal(signed.length,0)
})

function questionReader(rows, reads, inbox = {}) {
  const db = { rpc: async () => ({ data: [] }), from(table) {
    const filters = []
    const q = { select() { return q }, eq(key, value) { filters.push([key, value]); return q }, in(key, value) { filters.push([key, value]); return q }, or() { return q }, order() { return q },
      async maybeSingle() { assert.equal(table, 'action_cases'); return { data: { id: caseId, manager_profile_id: ctx.userId } } },
      async range(a, b) {
        reads.push({ table, filters, from: a })
        return { data: (rows[table] || []).filter(row => filters.every(([key, value]) => row[key] === undefined || (Array.isArray(value) ? value.includes(row[key]) : row[key] === value))).slice(a, b + 1) } } }
    return q
  } }
  return load('../src/lib/action-cases/projectQuestionsServer.ts', { 'server-only': {}, '@/lib/supabase/admin': { createSupabaseAdminClient: () => db }, '@/lib/tasks/server': { getTaskPeople: async () => [] }, '@/lib/tasks/attachments': {}, './projectQuestions': questionModel,
    './questionInboxServer': { loadQuestionInbox: async () => [], loadProjectLinkedQuestions: async () => [], ...inbox } })
}

test('the register shares a scoped read but never returns history, messages, files or contact data', async () => {
  const reads = []
  const entry = { id: id(10), number: 2, caseId, body: { ...emptyQuestion(), title: 'Test', description: 'Sökbar',
    assignee: { kind: 'profile', id: id(7), name: 'Person', email: 'private' }, internal: 'private' },
    activeTaskId: id(9), taskIds: [id(9)], activity: { shared: true, dueAt: '2026-12-17' },
    files: ['private'], events: ['private'], messages: ['private'] }
  const server = questionReader({}, reads, {
    loadQuestionInbox: async (...args) => {
      assert.deepEqual(args, [ctx, undefined, false, caseId])
      return [entry, { ...entry, id: id(11), caseId: id(88) }]
    },
    loadProjectLinkedQuestions: async () => [{ ...entry, id: id(12), caseId: id(89) }],
  })
  const list = await server.getProjectQuestionList(ctx, caseId)
  assert.deepEqual(reads, [])
  assert.deepEqual(list.questions.map(q => q.id), [entry.id])
  assert.equal(list.questions[0].body.description, 'Sökbar')
  assert.equal(list.questions[0].activeDueAt, entry.activity.dueAt)
  assert.equal(list.linkedQuestions[0].caseId, id(89))
  assert.doesNotMatch(JSON.stringify(list), /private|taskIds|events|messages|files|email/i)
})

test('opening one question scopes all detail reads to active membership; new or inaccessible reads fetch no history', async () => {
  const reads = [], body = { ...emptyQuestion(), title: 'Test' }
  const questions = [1,2,3].map(n => ({ id: id(10+n), number: n, body, revision: 1 }))
  const server = questionReader({
    action_case_questions: questions,
    action_case_question_participants: questions.map(q => ({ question_id: q.id, person_id: ctx.userId, active: q.number !== 3 })),
    action_case_question_events: questions.map(q => ({ question_id: q.id, operation: 'create', body, revision: 1 })),
    action_case_attachments: questions.map(q => ({ id: id(20+q.number), question_id: q.id, file_name: q.number + '.pdf' })),
  }, reads)
  const details = await server.getProjectQuestions(ctx, caseId, id(12))
  assert.deepEqual(details.questions.map(q => q.id), [id(12)])
  assert.deepEqual(details.privateFiles.map(f => f.id), [id(22)])
  for (const table of ['action_case_question_events','action_case_question_messages']) {
    const call = reads.find(read => read.table === table)
    assert.deepEqual(Object.fromEntries(call.filters).question_id, [id(12)])
  }
  reads.length = 0
  for (const target of [id(13), 'new']) {
    const workspace = await server.getProjectQuestions(ctx, caseId, target)
    assert.deepEqual(workspace.questions, [])
    assert.deepEqual(workspace.privateFiles, [])
  }
  assert.ok(reads.every(r => r.table === 'action_case_question_participants'))
  await assert.rejects(server.getProjectQuestions(ctx, caseId, ''), /INVALID/)
})

test('an immediate click joins the streamed read; refresh wins even when the stream arrives last', async t => {
  const { createQuestionListLoader } = await import('../src/lib/action-cases/projectQuestionList.ts')
  const pending = Promise.withResolvers(), requests = []
  const first = { userId: ctx.userId, questions: [{ number: 1 }], assignees: [] }
  const updated = { ...first, questions: [{ number: 2 }] }
  t.mock.method(globalThis, 'fetch', async url => { requests.push(url); return Response.json(updated) })
  const loadList = createQuestionListLoader(caseId, pending.promise)
  const overview = loadList()
  assert.equal(loadList(), overview)
  assert.deepEqual(requests, [])
  assert.deepEqual(await loadList(true), updated)
  pending.resolve({ caseId, list: first })
  assert.deepEqual(await overview, first)
  assert.deepEqual(await loadList(), updated)
  assert.equal(requests.length, 1)
  const immediate = createQuestionListLoader(caseId, pending.promise)
  assert.deepEqual(await immediate(), first)
  assert.deepEqual(await immediate(), first)
  assert.equal(requests.length, 1)
  for (const seed of [null, { caseId: id(90), list: first }]) {
    const fallback = createQuestionListLoader(caseId, Promise.resolve(seed))
    assert.deepEqual(await fallback(), updated)
  }
  const interrupted = createQuestionListLoader(caseId, Promise.reject(Error('connection interrupted')))
  assert.deepEqual(await interrupted(), updated)
  assert.deepEqual(requests, Array(4).fill('/api/action-cases/'+caseId+'/questions?view=list'))
})

test('overview and questions reuse only successful register reads within a project, with explicit refresh', async t => {
  const { createQuestionListLoader } = await import('../src/lib/action-cases/projectQuestionList.ts')
  const calls = []
  t.mock.method(globalThis, 'fetch', async url => {
    calls.push(url)
    return Response.json({ userId: ctx.userId, questions: [], assignees: [] }, { status: calls.length === 2 ? 503 : 200 })
  })
  const loadList = createQuestionListLoader(caseId)
  const first = loadList()
  assert.equal(loadList(), first)
  await first
  assert.equal(loadList(), first)
  await assert.rejects(loadList(true))
  await loadList()
  await createQuestionListLoader(id(23))()
  assert.deepEqual(calls, [caseId,caseId,caseId,id(23)].map(project => '/api/action-cases/'+project+'/questions?view=list'))
})

test('project list batches linked tasks, pages long histories and keeps files and pending dispatch on their own task', async () => {
  const reads = [], body = { ...emptyQuestion(), title: 'Test' }
  const questions = Array.from({ length: 81 }, (_, i) => ({ id: id(100+i), number: i+1, revision: 1, body }))
  const tasks = questions.map((_, i) => ({ id: id(200+i), status: 'assigned', issuer_profile_id: ctx.userId, assignee_contact_id: id(8) }))
  const rows = {
    action_case_questions: questions,
    action_case_question_participants: questions.map(q => ({ question_id: q.id, person_id: ctx.userId, active: true })),
    action_case_question_events: questions.map((q,i) => ({ question_id: q.id, operation: 'send', task_id: tasks[i].id, body })),
    operational_tasks: tasks,
    task_followup_rules: [{ task_id: tasks[1].id, initial_dispatch_pending: true }],
    task_attachments: tasks.map((t,i) => ({ id: id(300+i), task_id: t.id, file_name: i+'.pdf' })),
    task_events: Array.from({length:501}, (_, i) => ({ id: id(500+i), task_id: tasks[i%2].id, event_type: 'comment', message: String(i) })),
  }
  const server = questionReader(rows, reads)
  const result = await server.getProjectQuestions(ctx, caseId)
  assert.equal(result.questions.length, 81)
  for (const [i,q] of result.questions.entries()) {
    assert.equal(q.tasks.length, 1)
    const [task] = q.tasks
    assert.equal(task.id, tasks[i].id)
    assert.equal(task.awaitingDispatch, i === 1)
    assert.deepEqual(task.files.map(file => file.name), [i+'.pdf'])
    assert.deepEqual(task.events.map(e => e.text), rows.task_events.filter(e => e.task_id === task.id).map(e => e.message))
  }
  for (const table of ['operational_tasks','task_followup_rules','task_events','task_attachments']) {
    const calls = reads.filter(r => r.table === table)
    assert.deepEqual(calls.map(c => c.from), table === 'task_events' ? [0,500,0] : [0,0])
    for (const {filters} of calls) {
      assert.ok(filters.some(([k,v]) => k === 'org_id' && v === ctx.orgId))
      assert.ok(filters.some(([k,v]) => k === (table === 'operational_tasks' ? 'id' : 'task_id') && v.length <= 80))
    }
  }
})

test('one linked task keeps its events once across reassignments and exposes a read cursor only to its own parties', async () => {
  const taskId = id(6), questionId = id(4), reads = []
  const body = { ...emptyQuestion(), title: 'Question', description: 'Body' }
  const task = { id: taskId, status: 'in_progress', issuer_profile_id: ctx.userId, assignee_contact_id: id(8), archived_at: null }
  const rows = {
    action_case_question_participants: [{ id: id(10), question_id: questionId, org_id: ctx.orgId, action_case_id: caseId, person_kind: 'profile', person_id: ctx.userId, name: 'Manager', active: true }],
    action_case_questions: [{ id: questionId, number: 1, revision: 2, body, org_id: ctx.orgId, action_case_id: caseId, updated_at: '2026-11-30T10:00:00Z' }],
    action_case_question_events: ['send', 'reassign'].map((operation, i) => ({ id: id(20 + i), question_id: questionId, task_id: taskId, operation, org_id: ctx.orgId, action_case_id: caseId, body, created_at: '2026-11-30T10:00:00Z' })),
    operational_tasks: [task],
    task_events: [{ task_id: taskId, id: id(30), event_type: 'comment', actor_type: 'contact', actor_contact_id: id(7), actor_name: 'Previous recipient', message: 'Old answer', created_at: '2026-11-30T10:00:00Z', metadata: { taskMessageAttachmentIds: [id(31), id(99)] } }],
    task_attachments: [{ task_id: taskId, id: id(31), file_name: 'Fiktiv bild.png', file_path: 'fixture/photo.png', storage_bucket: 'task-evidence' }],
  }
  const server = questionReader(rows, reads)
  const q = (await server.getProjectQuestions(ctx, caseId)).questions[0]
  assert.equal(q.tasks.length, 1); assert.equal(q.tasks[0].events.length, 1)
  assert.deepEqual(q.tasks[0].events[0].fileIds,[id(31)])
  assert.equal(q.tasks[0].canCancel,true)
  assert.equal(q.tasks[0].readThroughEventId, id(30)); assert.equal(reads.filter(r => r.table === 'operational_tasks').length, 1)
  task.issuer_profile_id = id(99)
  const nonOwner = (await server.getProjectQuestions(ctx, caseId)).questions[0].tasks[0]
  assert.equal(nonOwner.readThroughEventId, null)
  assert.equal(nonOwner.events[0].fileIds, undefined)
  assert.deepEqual(nonOwner.files,[])
  assert.equal(nonOwner.canCancel,false)
})

test('creation dates come from the immutable create event, never the latest update or meeting date', async () => {
  const created = '2026-10-17T08:00:00Z', updated = '2026-10-19T10:00:00Z'
  const questions = [4, 5].map(n => ({ id: id(n), number: n, revision: 2, updated_at: updated, body: { ...emptyQuestion(), meetingDate: '2026-10-01' } }))
  const events = [
    { id: id(40), question_id: id(4), revision: 2, operation: 'update', created_at: updated, task_id: null },
    { id: id(41), question_id: id(4), revision: 1, operation: 'create', created_at: created, task_id: null }
  ]
  const calls = []
  const db = { async rpc() { return { data: [] } }, from(table) {
    const call = { table, filters: [] }; calls.push(call)
    const q = { select() { return q }, eq(...args) { call.filters.push(args); return q }, in(...args) { call.filters.push(args); return q }, or(...args) { call.filters.push(args); return q }, order() { return q },
      async maybeSingle() { return { data: { id: caseId, manager_profile_id: ctx.userId } } },
      async range(from, to) { return { data: (table === 'action_case_questions' ? questions : table === 'action_case_attachments' || table === 'action_case_question_messages' ? [] : table === 'action_case_question_participants' ? questions.map(row => ({ id: id(100 + row.number), question_id: row.id, person_kind: 'profile', person_id: ctx.userId, name: 'Test', active: true })) : events).slice(from, to + 1) } } }
    return q
  } }
  const server = load('../src/lib/action-cases/projectQuestionsServer.ts', { 'server-only': {}, '@/lib/supabase/admin': { createSupabaseAdminClient: () => db }, '@/lib/tasks/server': { async getTaskPeople() { return [] } }, '@/lib/tasks/attachments': {}, './projectQuestions': { questionMutation, questionUuid } })
  const result = await server.getProjectQuestions(ctx, caseId)
  assert.equal(result.questions[0].createdAt, created)
  assert.equal(result.questions[0].updatedAt, updated)
  assert.equal(result.questions[1].createdAt, null)
  for (const call of calls) assert.ok(call.table === 'action_case_question_messages' ? call.filters.some(([key, value]) => key === 'question_id' && value.every(q => questions.some(row => row.id === q))) : call.filters.some(([key, value]) => key === 'org_id' && value === ctx.orgId))
})

test('history reads immutable participant selections and dispatch evidence only for questions the actor participates in', async () => {
  const questionId = id(4), foreign = id(5)
  const manager = { kind: 'profile', id: ctx.userId }, jn = { kind: 'contact', id: id(6) }, nh = { kind: 'contact', id: id(7) }
  const request = participants => ({ participants, privateToken: 'NEVER EXPOSE' })
  const rows = {
    action_case_question_participants: [manager, jn, nh].map((p, i) => ({ id: id(20 + i), org_id: ctx.orgId, action_case_id: caseId, question_id: questionId, person_kind: p.kind, person_id: p.id, name: ['Manager', 'jn', 'nh'][i], active: i !== 2, shared: true })),
    action_case_questions: [questionId, foreign].map(q => ({ id: q, number: 1, revision: 1, org_id: ctx.orgId, action_case_id: caseId, body: { ...emptyQuestion(), title: 'Test', description: 'Body' }, updated_at: '2026-11-05T10:00:00Z' })),
    action_case_question_events: [], action_case_attachments: [],
    action_case_question_messages: [
      { id: id(30), question_id: questionId, operation: 'participants', actor_name: 'Manager', created_at: '2026-11-05T10:01:00Z', request: request([manager, jn]) },
      { id: id(31), question_id: questionId, operation: 'participants', actor_name: 'Manager', created_at: '2026-11-05T10:02:00Z', request: request([manager, jn, nh]) },
      { id: id(32), question_id: questionId, operation: 'share', actor_name: 'Manager', created_at: '2026-11-05T10:03:00Z', snapshot: { title: 'Shared title', description: 'Shared body' }, files: [{ attachment_id: id(60), file_name: 'Original.pdf' }] },
      { id: id(33), question_id: questionId, operation: 'participants', actor_name: 'Manager', created_at: '2026-11-05T10:04:00Z', request: request([manager, jn]) },
      { id: id(34), question_id: foreign, operation: 'participants', actor_name: 'PRIVATE', created_at: '2026-11-05T10:04:00Z', request: request([manager]) }
    ],
    action_case_question_deliveries: [{ id: id(40), message_id: id(32), recipient_name: 'nh', status: 'sent', sent_at: '2026-11-05T10:03:10Z', provider_message_id: 'PRIVATE' }]
  }
  const calls = []
  const db = { async rpc() { return { data: [] } }, from(table) {
    const filters = [], call = { table, filters }; calls.push(call)
    const query = { select() { return query }, eq(key, value) { filters.push([key, value]); return query }, in(key, value) { filters.push([key, value]); return query }, or() { return query }, order() { return query },
      async maybeSingle() { return { data: { id: caseId, manager_profile_id: ctx.userId } } },
      async range(from, to) { return { data: (rows[table] || []).filter(row => filters.every(([key, value]) => Array.isArray(value) ? value.includes(row[key]) : row[key] === value)).slice(from, to + 1) } }
    }
    return query
  } }
  const server = load('../src/lib/action-cases/projectQuestionsServer.ts', { 'server-only': {}, '@/lib/supabase/admin': { createSupabaseAdminClient: () => db }, '@/lib/tasks/server': { async getTaskPeople() { return [] } }, '@/lib/tasks/attachments': {}, './projectQuestions': questionModel })
  const result = await server.getProjectQuestions(ctx, caseId)
  assert.equal(result.questions.length, 1)
  const q = result.questions[0], history = q.dialogueHistory
  assert.equal(q.participants.some(p => p.name === 'nh'), false)
  assert.equal(history.length, 4)
  assert.equal(history[0].added, null)
  assert.deepEqual(history[1].added.map(p => p.name), ['nh'])
  assert.deepEqual(history[3].removed.map(p => p.name), ['nh'])
  assert.deepEqual(history[2].snapshot, { title: 'Shared title', description: 'Shared body' })
  assert.equal(history[2].files[0].name, 'Original.pdf')
  assert.equal(history[2].deliveries[0].status, 'sent')
  assert.doesNotMatch(JSON.stringify(result), /NEVER EXPOSE|PRIVATE|link_nonce|request/)
  for (const call of calls.filter(c => c.table === 'action_case_question_messages')) assert.ok(call.filters.some(([key, value]) => key === 'question_id' && value.length === 1 && value[0] === questionId))
  // No membership means no reads of question history, messages or deliveries.
  rows.action_case_question_participants.forEach(p => { p.active = false }); calls.length = 0
  assert.equal((await server.getProjectQuestions(ctx, caseId)).questions.length, 0)
  assert.equal(calls.some(c => ['action_case_question_messages', 'action_case_question_deliveries', 'action_case_question_events'].includes(c.table)), false)
})

test('customer directory is read-only and missing migration preserves existing contacts without hiding other failures', async () => {
  let failure = null
  const customer = { id: id(8), name: 'Beställare', email: 'customer@example.invalid', phone: 'unused' }
  const db = { async rpc(name, args) {
    assert.equal(name, 'project_question_customers')
    assert.deepEqual(args, { p_org_id: ctx.orgId, p_case_id: caseId })
    return failure ? { error: failure } : { data: [customer] }
  } }
  const server = load('../src/lib/action-cases/projectQuestionsServer.ts', { 'server-only': {}, '@/lib/supabase/admin': { createSupabaseAdminClient: () => db }, '@/lib/tasks/server': { async getTaskPeople() { return [{ id: id(9), kind: 'contact', name: 'Befintlig kontakt', isActive: true }, { id: id(10), kind: 'contact', name: 'Avstängd', isActive: false }] } }, '@/lib/tasks/attachments': {}, './projectQuestions': { questionMutation, questionUuid } })
  const result = await server.questionAssignees(ctx, caseId)
  assert.equal(result.customersAvailable, true)
  assert.deepEqual(result.assignees[0], { id: customer.id, name: customer.name, email: customer.email, kind: 'customer' })
  assert.equal(result.assignees.length, 2)
  failure = { code: 'PGRST202' }
  const legacy = await server.questionAssignees(ctx, caseId)
  assert.equal(legacy.customersAvailable, false); assert.equal(legacy.assignees.length, 1)
  failure = { code: '42501' }
  await assert.rejects(server.questionAssignees(ctx, caseId), /FAILED/)
})
test('abort and complete retries cannot delete registered originals, including originals pinned by question history',async()=>{
  for(const state of ['registered','read-error','pending']) {
    const removed=[],calls=[]
    const db={from(table){calls.push(table);const q={select(){return q},eq(){return q},async maybeSingle(){return {data:{id:caseId}}},async limit(){return state==='read-error'?{error:{message:'unavailable'}}:{data:state==='registered'?[{id:id(6),file_name:'Ritning.pdf',content_type:'application/pdf',file_size_bytes:120}]:[]}}};return q},storage:{from(){return {async remove(paths){removed.push(paths);return {error:null}}}}}}
    const deps=Object.fromEntries(['server-only','@/lib/assignments/tokens','./scopeAttachments','./projectScheduleServer','./lumpSum','./domain','./costing','./quotes','./quoteRequests','./quotePackages','./rfqDelivery','./quotesServer','./customerOffersServer','./customerSharing','./customerSharingServer','./calculationSave','./customerOffers'].map(name=>[name,{}]))
    const server=load('../src/lib/action-cases/server.ts',{...deps,'./contractWorkServer':{},'node:crypto':{},'@/lib/supabase/admin':{createSupabaseAdminClient:()=>db}})
    const filePath=`${ctx.orgId}/${caseId}/original.pdf`
    if(state==='pending')await server.abortActionCaseUpload(ctx,{caseId,filePath})
    else await assert.rejects(server.abortActionCaseUpload(ctx,{caseId,filePath}),state==='registered'?/FILE_IN_USE/:/DELETE_FAILED/)
    if(state==='registered') {
      await server.completeActionCaseUpload(ctx,{caseId,filePath,fileName:'Ritning.pdf',contentType:'application/pdf',fileSize:120})
      await assert.rejects(server.completeActionCaseUpload(ctx,{caseId,filePath,fileName:'Other.pdf',contentType:'application/pdf',fileSize:120}),/FILE_IN_USE/)
    }
    assert.equal(removed.length,state==='pending'?1:0)
    assert.ok(calls.every(table=>['action_cases','action_case_attachments'].includes(table)))
  }
})
