import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import * as messageFiles from '../src/lib/tasks/messageFiles.ts'
const { taskEventFileIds, taskMessageFileIds } = messageFiles

const id = '12345678-9abc-4def-8123-456789abcdef'
test('message files use explicit stable ids and only trusted attachment event types', () => {
  assert.deepEqual(taskEventFileIds('comment',{taskMessageAttachmentIds:[id]}),[id])
  assert.deepEqual(taskEventFileIds('attachment_added',{attachmentId:id}),[id])
  assert.deepEqual(taskEventFileIds('status_changed',{taskMessageAttachmentIds:[id]}),[])
  assert.deepEqual(taskEventFileIds('comment',{attachmentIds:[id]}),[])
  assert.equal(taskMessageFileIds([id,id.toUpperCase()]),null)
  assert.equal(taskMessageFileIds(['not an id']),null)
  assert.deepEqual(taskMessageFileIds(undefined),[])
})

test('recipient reply only links uploads from the same organization, task and contact; retries stay on one comment', async () => {
  const [orgId, taskId, contactId, accessLinkId, requestId] = [1,2,3,4,5].map(n => `12345678-9abc-4def-8123-456789abcde${n}`)
  const file = { id, org_id: orgId, task_id: taskId, uploaded_by_contact_id: contactId, file_path: 'fixture/photo.png' }
  const rows = new Map()
  const client={from(table){
    const filter=[]
    const matches=row=>filter.every(([field,check])=>check(row[field]))
    const q={select(){return q},eq(field,value){filter.push([field,actual=>actual===value]);return q},
      async in(field, values){filter.push([field,actual=>values.includes(actual)]);return {data:[file].filter(matches)}},
      async insert(record){if(rows.has(record.id))return {error:{code:'23505'}};rows.set(record.id,record);return {error:null}},
      async maybeSingle(){return {data:[...rows.values()].filter(matches)[0]??null}}}
    assert.ok(['task_attachments','task_events'].includes(table)); return q
  }}
  const {outputText}=ts.transpileModule(readFileSync(new URL('../src/lib/tasks/messageFilesServer.ts', import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}})
  const mod={exports:{}}, dependencies={'server-only':{},'@/lib/supabase/admin':{createSupabaseAdminClient:()=>client},'./messageFiles':messageFiles}
  new Function('require','exports',outputText)(name=>dependencies[name],mod.exports)
  const reply=mod.exports.insertRecipientFileComment
  const input={orgId,taskId,contactId,accessLinkId,actorName:'Test',message:'Fiktivt svar',fileIds:[id],requestId}
  for(const key of ['orgId','taskId','contactId']) await assert.rejects(reply({...input,[key]:requestId}),/FILES_INVALID/)
  assert.equal(await reply(input),requestId)
  assert.equal(await reply(input),requestId)
  await assert.rejects(reply({...input,message:'Andrat svar'}),/FILES_INVALID/)
  assert.equal(rows.size,1)
  assert.deepEqual(taskEventFileIds('comment',rows.get(requestId).metadata),[id])
})
