import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import * as manual from '../src/lib/tasks/manualCompletion.ts'
import * as dateTime from '../src/lib/tasks/dateTime.ts'
import { questionUuid } from '../src/lib/action-cases/projectQuestions.ts'

function load(file, deps) {
  const code = ts.transpileModule(readFileSync(new URL('../src/' + file, import.meta.url), 'utf8'), {
    compilerOptions:{ module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2022 }
  }).outputText
  const result = {}
  new Function('require','exports',code)(path => { assert.ok(path in deps,path); return deps[path] },result)
  return result
}
const { applyConfirmedCompletions, applyInboxRead, completionChoice, quickRecipient, conversationLines, visibleReceipts } = load('lib/tasks/quickActions.ts', { './manualCompletion':manual })
const issuer = randomUUID(), contact = randomUUID(), id = randomUUID(), orgId = randomUUID()
const task = { id, status:'assigned', version:7, issuerId:issuer, assignee:{ id:contact,kind:'contact',name:'Kim',email:'kim@example.test' },
  canCompleteManually:true, deadlineRequests:[], requirements:[], evidenceRequirements:[], evidenceRequirement:'optional' }
const raw = { currentUser:{ id:issuer },tasks:[task],people:[] }
test('quick deadline uses existing rights, an active assignment and no unresolved date request', () => {
  const { quickDueTarget } = load('lib/tasks/quickDueDate.ts', { './dateTime':dateTime, './quickActions':{} })
  const editable = { ...task, canEditDetails:true }
  assert.equal(quickDueTarget(editable,raw),editable)
  for (const change of [{ detailsManaged:true }, { status:'approved' }, { recurrenceInterval:'weekly' },
    { deadlineRequests:[{status:'pending'}] }, { canEditDetails:false }]) {
    assert.equal(quickDueTarget({...editable,...change},raw),null)
  }
  const question = { activeTaskId:id, body:{status:'open'}, managerId:issuer }
  const target = change => quickDueTarget({ ...task, id:'question', projectQuestion:{...question,...change} },raw)
  assert.equal(target({}),task)
  assert.equal(target({activeTaskId:null}).id,'question')
  assert.equal(target({managerId:null,activeTaskId:null}).id,'question')
  assert.equal(target({managerId:null}),null)
  assert.equal(target({managerId:null,activeTaskId:null,projectClosed:true}),null)
  assert.equal(target({managerId:contact,activeTaskId:null}),null)
  for (const change of [{managerId:contact},{activeTaskId:randomUUID()},{body:{status:'closed'}},{projectClosed:true}]) {
    assert.equal(target(change),null)
  }
})
test('an unsent question uses its own revision, including when a previous assignment is finished',async () => {
  const q = { id:randomUUID(),caseId:randomUUID(),managerId:issuer,revision:6,activeTaskId:null,body:{status:'open'},activity:{shared:false} }
  const row = { ...task,id:q.id,projectQuestion:q,version:6,status:'draft',dueAt:null }
  const sent = []
  const postInbox = async (data,url) => {
    sent.push({data,url})
    return {questionId:q.id,revision:7,updatedAt:'2026-12-17T10:00:00Z'}
  }
  const { saveQuickDueDate } = load('lib/tasks/quickDueDate.ts', { './dateTime':dateTime,'./quickActions':{postInbox} })
  const merge = await saveQuickDueDate(row,raw,'2030-07-14')
  const changed = merge({...raw,projectQuestions:[row]})
  assert.equal(changed.tasks,raw.tasks)
  assert.equal(changed.projectQuestions[0].projectQuestion.revision,7)
  assert.equal(changed.projectQuestions[0].projectQuestion.activity.internalDueAt,'2030-07-14T14:00:00.000Z')
  assert.equal(changed.projectQuestions[0].dueAt,'2030-07-14T14:00:00.000Z')
  assert.equal(sent[0].url,'/api/action-cases/'+q.caseId+'/questions')
  assert.equal(sent[0].data.operation,'set_internal_due')
  assert.equal(sent[0].data.taskId,undefined)
  const newer = { ...row,projectQuestion:{...q,revision:8,activeTaskId:id} }
  assert.equal(merge({...raw,projectQuestions:[newer]}).projectQuestions[0],newer)
  await assert.rejects(saveQuickDueDate({...row,projectQuestion:{...q,managerId:contact}},raw,'2030-07-15'))
  assert.equal(sent.length,1)
})
test('quick deadline keeps the earlier follow-up and never replaces other rows or newer revisions',async () => {
  const row = { ...task, canEditDetails:true, title:'Test', dueTimeZone:'Europe/Stockholm',
    dueAt:'2026-12-10T15:00:00Z', nextFollowupAt:'2026-12-04T08:00:00Z' }
  const calls = []
  const postInbox = async (data,url) => {
    calls.push({data,url})
    return { workspace:{ ...raw, tasks:[{...row,version:8,dueAt:data.payload.dueAt}] } }
  }
  const { saveQuickDueDate } = load('lib/tasks/quickDueDate.ts', { './dateTime':dateTime,'./quickActions':{postInbox} })
  const apply = await saveQuickDueDate(row,raw,'2027-06-11')
  assert.equal(calls[0].url,'/api/tasks')
  assert.equal(calls[0].data.payload.nextFollowupAt,row.nextFollowupAt)
  assert.equal(calls[0].data.payload.confirmRecipientChange,false)
  assert.equal(calls[0].data.payload.assigneeRef,'contact:'+contact)
  const other = { ...task,id:randomUUID(),status:'approved' }
  const latest = { ...row,version:9 }
  const changed = apply({ ...raw,tasks:[row,other] })
  assert.equal(changed.tasks[0].dueAt,'2027-06-11T14:00:00.000Z')
  assert.equal(changed.tasks[1],other)
  assert.equal(apply({ ...raw,tasks:[latest] }).tasks[0],latest)
  await assert.rejects(saveQuickDueDate({ ...row, dueAt:'2026-12-10T01:30:00Z' },raw,'2027-03-28'),/Klockslaget/)
  assert.equal(calls.length,1)
})
test('only a current assignee or issuer may be the quick reply target, never a previous assignee', () => {
  const q = { ...task, id:randomUUID(), projectQuestion:{ activeTaskId:id, revision:2, caseId:randomUUID() } }
  assert.equal(quickRecipient(q,raw).recipient.id,contact)
  assert.equal(quickRecipient(q,{...raw,currentUser:{id:randomUUID()}}),null)
  assert.equal(quickRecipient(q,{...raw,tasks:[{...task,initialDispatchPending:true}]}),null)
  assert.equal(quickRecipient({...q,projectQuestion:{activeTaskId:null}},raw),null)
  const pick = completionChoice(q,raw)
  assert.equal(pick.item.taskVersion,7);assert.equal(pick.item.revision,2);assert.equal(pick.notify,'Kim')
  assert.equal(completionChoice({...task,assignee:{kind:'profile',id:issuer}},raw).notify,null)
  for(const block of [{openChildCount:1},{initialDispatchPending:true},{deadlineRequests:[{status:'pending'}]},
    {evidenceRequirement:'document',attachments:[]},{recurrenceInterval:'monthly'},{canCompleteManually:false}]) {
    assert.ok(completionChoice(q,{...raw,tasks:[{...task,...block}]}).reason)
  }
})
test('confirmed batches close only acknowledged versions and retain history and unread counts',()=>{
  const question = {id:'q',unreadMessageCount:2,projectQuestion:{activeTaskId:id,revision:3,body:{title:'Test',status:'open'}}}
  const before = { tasks:[{...task,events:[{id:'one'}]}], projectQuestions:[question] }
  const choice = { id:'q',caseId:'project',revision:3,taskId:id,taskVersion:7 }
  const saved = applyConfirmedCompletions(before,[choice])
  assert.equal(saved.tasks[0].status,'approved')
  assert.equal(saved.tasks[0].events,before.tasks[0].events)
  assert.equal(saved.projectQuestions[0].unreadMessageCount,2)
  assert.deepEqual(saved.projectQuestions[0].projectQuestion.body,{title:'Test',status:'closed'})
  assert.equal(question.projectQuestion.body.status,'open')
  assert.deepEqual(applyConfirmedCompletions(before,[{...choice,taskVersion:6,revision:2}]),before)
})
test('late read of one dialogue does not consume new shared or private messages', () => {
  const data = {tasks:[{id,unreadMessageCount:2,latestIncomingMessageEventId:'new'}],
    projectQuestions:[{ id:'q',unreadMessageCount:4,projectQuestion:{taskIds:[id],unreadReplyIds:['old','new']} }]}
  const partial = applyInboxRead(data,'q',['old'],new Map([[id,'old']]))
  assert.equal(partial.projectQuestions[0].unreadMessageCount,3)
  assert.equal(partial.tasks[0].unreadMessageCount,2)
  const all = applyInboxRead(partial,'q',['new'],new Map([[id,'new']]))
  assert.equal(all.projectQuestions[0].unreadMessageCount,0)
  assert.equal(all.tasks[0].unreadMessageCount,0)
})
test('preview selects the newest unread across channels without consuming hidden messages', () => {
  const q = {projectQuestion:{unreadReplyIds:['old','shared']}}
  const events = ['first','last','own'].map((key,i)=>({id:key,createdAt:'2026-12-0'+(i+1),message:key,type:'comment'}))
  const sources = [{id,events,latestIncomingMessageEventId:'last',unreadMessageCount:2,latestMessage:events[2]}]
  const messages = ['old','shared'].map((key,i)=>({id:key,operation:'reply',createdAt:'2026-12-0'+(i+1),participantId:'other',fileCount:2}))
  const detail = {dialogue:{viewerId:'me',messages:[messages[1]]}}
  const shared = conversationLines(q,sources,'Me',detail)
  assert.deepEqual(shared.map(m=>m.id),['shared'])
  assert.equal(shared[0].files,2)
  assert.deepEqual(visibleReceipts(q,sources,detail,new Set(['shared'])),{replies:['shared'],cursors:new Map()})
  events[1].createdAt='2026-12-02T09:00'
  assert.deepEqual(conversationLines(q,sources,'Me',detail).map(m=>m.id),['last'])
  assert.equal(visibleReceipts(q,sources,detail,new Set(['last'])).cursors.size,0)
  const full = {full:true,dialogue:{viewerId:'me',messages}}
  const visible = new Set(conversationLines(q,sources,'Me',full).map(m=>m.id))
  assert.equal(visible.size,5)
  assert.deepEqual(visibleReceipts(q,sources,full,visible),{replies:['old','shared'],cursors:new Map([[id,'last']])})
  sources[0].unreadMessageCount=1
  assert.equal(visibleReceipts(q,sources,detail,new Set(['last'])).cursors.get(id),'last')
})
test('quick question query is authorized, scoped and limited to one reply without history or deliveries', async()=>{
  const calls=[], caseId=randomUUID(), unread=randomUUID()
  let allowed=false
  const db={rpc:async()=>({data:allowed}),from(table){
    const call={table,scope:{},order:[]}
    calls.push(call)
    return {
      select(columns){call.columns=columns;return this},eq(k,v){call.scope[k]=v;return this},
      order(key,opts){call.order.push([key,opts?.ascending]);return this},limit(n){call.limit=n;return this},
      range(){return {data:[{person_kind:'profile',person_id:issuer,id:'me'}]}},
      maybeSingle(){return {data:{id:unread,version:3,status:'open',files:[{count:2}]}}},
    }
  }}
  const mod=load('lib/action-cases/questionDialogueServer.ts',{
    'server-only':{},'@/lib/supabase/admin':{createSupabaseAdminClient:()=>db},
    '@/lib/tasks/automation':{},'@/lib/tasks/server':{},'@/lib/tasks/emailTemplates':{},
    './questionDialogue':{},'./questionDialogueLinks':{},'./questionActivity':{},'./projectQuestions':{questionUuid},
  })
  const get=()=>mod.getQuickQuestionDialogue({orgId,userId:issuer},caseId,id,unread)
  await assert.rejects(get,/PROJECT_QUESTION_NOT_FOUND/)
  assert.equal(calls.length,0)
  allowed=true
  const result=await get()
  assert.equal(result.messages.length,1)
  assert.equal(result.messages[0].fileCount,2)
  assert.equal(calls.length,4)
  const query=calls.find(c=>c.table==='action_case_question_messages')
  assert.equal(query.limit,1)
  assert.deepEqual(query.scope,{question_id:id,operation:'reply',id:unread})
  assert.deepEqual(query.order,[['created_at',false],['id',false]])
  assert.doesNotMatch(query.columns,/snapshot|file_name/)
})
function server(userId) {
  const calls = []
  const db = { from(table) {
    const call={table,scope:{}}
    calls.push(call)
    return {
      select(){return this},eq(k,v){call.scope[k]=v;return this},is(){return this},
      maybeSingle(){return {data:{issuer_profile_id:issuer,status:'assigned'}}},
      insert(row){call.insert=row;return {error:null}},
      order(){return this},limit(){return {data:[]}},
    }
  } }
  const route=load('app/api/tasks/quick/route.ts',{
    'next/server':{ NextResponse:Response, after:()=>assert.fail('unexpected external notification') },
    '@/lib/action-cases/customerOffersHttp':{customerOfferContext:async()=>({orgId,userId}),offerRequestBody:req=>req.json(),customerOfferError:e=>{throw e}},
    '@/lib/action-cases/projectQuestions':{questionUuid},'@/lib/action-cases/questionDialogueServer':{},
    '@/lib/supabase/admin':{createSupabaseAdminClient:()=>db},'@/lib/tasks/conversation':{},'@/lib/tasks/automation':{},
  })
  const origin='https://gizmo.example.test',url=origin+'/api/tasks/quick?id='+id
  return { calls, get:()=>route.GET(new Request(url)),
    post:(payload, source=origin)=>route.POST(new Request(url,{method:'POST',headers:{origin:source},body:JSON.stringify(payload)})) }
}
test('notes are scoped to their author and organization, bypassing task events and dispatch', async()=>{
  const s=server(issuer), note={action:'note',requestId:randomUUID(),id,message:'Internal only',recipientId:contact}
  assert.equal((await s.post(note,'https://other.invalid')).status,403)
  assert.equal((await server(randomUUID()).post(note)).status,403)
  assert.equal((await s.post(note)).status,200)
  assert.equal((await s.get()).status,200)
  const notes=s.calls.filter(c=>c.table==='task_inbox_notes')
  assert.equal(notes.length,2)
  assert.equal(notes[0].insert.author_id,issuer)
  assert.deepEqual(notes[1].scope,{org_id:orgId,author_id:issuer,task_id:id})
  assert.equal(s.calls.some(c=>c.table==='task_events'),false)
  const pick={id,taskVersion:7}
  assert.equal((await s.post({action:'complete',items:[pick,pick]})).status,400)
})
