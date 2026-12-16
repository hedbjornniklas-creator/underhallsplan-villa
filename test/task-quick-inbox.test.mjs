import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import * as manual from '../src/lib/tasks/manualCompletion.ts'
import { questionUuid } from '../src/lib/action-cases/projectQuestions.ts'

function load(file, deps) {
  const code = ts.transpileModule(readFileSync(new URL('../src/' + file, import.meta.url), 'utf8'), {
    compilerOptions:{ module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2022 }
  }).outputText
  const result = {}
  new Function('require','exports',code)(path => { assert.ok(path in deps,path); return deps[path] },result)
  return result
}
const { applyInboxRead, completionChoice, quickRecipient } = load('lib/tasks/quickActions.ts', { './manualCompletion':manual })
const issuer = randomUUID(), contact = randomUUID(), id = randomUUID(), orgId = randomUUID()
const task = { id, status:'assigned', version:7, issuerId:issuer, assignee:{ id:contact,kind:'contact',name:'Kim',email:'kim@example.test' },
  canCompleteManually:true, deadlineRequests:[], requirements:[], evidenceRequirements:[], evidenceRequirement:'optional' }
const raw = { currentUser:{ id:issuer },tasks:[task],people:[] }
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
