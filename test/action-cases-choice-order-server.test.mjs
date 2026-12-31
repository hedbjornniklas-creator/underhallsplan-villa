import test from 'node:test'
import assert from 'node:assert/strict'
import * as crypto from 'node:crypto'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import * as contractSenderProfile from '../src/lib/action-cases/contractSenderProfile.ts'
import { PDFDocument } from 'pdf-lib'
import * as choiceOrder from '../src/lib/action-cases/choiceOrder.ts'
import * as customerPlanning from '../src/lib/action-cases/customerPlanning.ts'
import * as billingFlowSources from '../src/lib/action-cases/billingFlowSources.ts'
import { choiceOfferForEditing } from '../src/lib/action-cases/choiceOffer.ts'
import { renderChoiceOfferPdf } from '../src/lib/action-cases/choiceOfferPdf.ts'

function load(file, deps) {
  const code = ts.transpileModule(readFileSync(new URL('../src/lib/action-cases/' + file + '.ts', import.meta.url), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const m = { exports: {} }
  new Function('require', 'module', 'exports', code)(name => {
    if (name === 'server-only') return {}
    if (!(name in deps)) throw Error(name)
    return deps[name]
  }, m, m.exports)
  return m.exports
}

test('the locked PDF includes exactly the selected copy and only that version can receive the signed document', async t => {
  const originalKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  process.env.SUPABASE_SERVICE_ROLE_KEY = crypto.randomUUID()
  t.after(() => {
    if (originalKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY
    else process.env.SUPABASE_SERVICE_ROLE_KEY = originalKey
  })
  const id = crypto.randomUUID
  const ctx = {orgId:id(),userId:id()}, project=id(), category=id(), fileId=id()
  const item = {id:id(),title:'Badrum',scope:'Montering',budgetOre:82500000}
  item.offer = choiceOfferForEditing(item)
  item.offer.time.status = 'none'
  const prefix=ctx.orgId+'/'+project+'/', sourcePath=prefix+fileId+'.pdf'
  const attachment=await PDFDocument.create()
  attachment.addPage([421, 631])
  const file=await attachment.save()
  const files=new Map([[sourcePath,new Blob([file])]])
  const history=[], commands=[]
  const customers = [{ name: 'Anna Exempel' }, { name: 'Bo Exempel' }]
  const contract = { customers: customers.map(c => ({...c, personalNumber:'INTERNAL'})), primaryName:'Anna Exempel' }
  const rows={
    action_cases:{manager_profile_id:ctx.userId,title:'Test',customer_name:'Testkund'},
    action_case_billing:null, organizations:{name:'Fiktivt bolag'},
    action_case_contract_senders:{snapshot:{version:1,organizationId:ctx.orgId,profileId:id(),profileVersion:1,
      legalNameVersion:1,legalName:'Projektbolaget AB',organizationNumber:'1234567890',name:'Äldre visningsnamn',
      address:null,postalCode:null,city:null,email:null,phone:null,website:null,logoPath:null,logoDataUrl:null,reportFooterText:null}},
    action_case_attachments:[{id:fileId,content_type:'application/pdf',file_name:'Ritning.pdf',
      file_path:sourcePath,storage_bucket:'action-case-files',file_size_bytes:file.byteLength}],
  }
  const store={
    async upload(path,bytes,options) {
      assert.equal(options.upsert,false)
      assert.ok(!files.has(path))
      files.set(path,new Blob([bytes]))
      return {}
    },
    async download(path) {return {data:files.get(path)}},
    async createSignedUploadUrl() {return {data:{token:'test'}}},
  }
  const db={
    from(table) {
      const filters = {}
      const q = { select:()=>q,eq:(key,value)=>{ filters[key]=value; return q },is:(key,value)=>{ filters[key]=value; return q },
        maybeSingle:async()=>{
          if(table==='action_case_contract_signing_documents'){
            assert.deepEqual(filters,{org_id:ctx.orgId,action_case_id:project,released_at:null})
            if(rows[table] instanceof Error) return {error:rows[table]}
          }
          return {data:rows[table]}
        },
        order:async()=>({data:history}),in:async()=>({data:rows[table]}) }
      return q
    },
    storage:{from:()=>store},
    async rpc(name,params) {
      assert.equal(name,'write_choice_order')
      commands.push(params)
      return {}
    },
  }
  const shared={'@/lib/supabase/admin':{createSupabaseAdminClient:()=>db},'node:crypto':crypto,
    './customerOffers':{offerId:value=>value,CUSTOMER_OFFER_BUCKET:'test'}}
  const delivery=load('contractSigningDeliveryServer',{...shared,'./customerSharingServer':{},
    '@/lib/assignments/tokens':{},'./customerContractParties':{},'./contractSigningServer':{}})
  const issuer = load('choiceDocumentIssuerServer',{...shared,'./contractSenderProfile':contractSenderProfile})
  assert.equal(await issuer.choiceDocumentIssuer(ctx.orgId,project,'offer'),'Äldre visningsnamn')
  const other=id(), categoryVersion=id(), categories=[{id:category,title:'Tillval',optionIds:[item.id,other]}]
  const selection={categoryId:category,categoryVersion,optionId:item.id}
  const {changeChoiceOrder,readChoiceOrder}=load('choiceOrderServer',{...shared,'./customerPlanning':customerPlanning,'./choiceDocumentIssuerServer':issuer,'pdf-lib':{PDFDocument},
    './billingFlowSources':billingFlowSources,'./choiceOrder':choiceOrder,'./choiceOfferPdf':{renderChoiceOfferPdf},'./contractSigningDeliveryServer':delivery,
    './customerOffersServer':{getCustomerPlanning:async()=>({revision:2,available:true,items:[item],
      categories,sharedChoices:{categories,choices:[selection],versions:{[category]:categoryVersion}},optionFiles:[{optionId:item.id,fileId}]})}})
  const terms=choiceOrder.newAdditionTerms(item)
  terms.plan.installments[0].condition='Efter färdigställande'
  terms.fileIds=[fileId]
  const change=body=>changeChoiceOrder(ctx,project,category,body)
  const read=async()=> (await readChoiceOrder(ctx,project,category,new URLSearchParams())).json()
  const lock={operation:'lock',version:0,revision:0,planningRevision:2,optionId:item.id,terms}
  assert.equal((await read()).customer,'Testkund')
  rows.action_case_contract_signing_documents={primaryName:'Äldre avtal'}
  assert.equal((await read()).customer,'Äldre avtal')
  rows.action_case_contract_signing_documents=new Error('read failure')
  await assert.rejects(change(lock),/ORDER_UNAVAILABLE/)
  rows.action_case_contract_signing_documents=contract
  selection.optionId=other
  await assert.rejects(change({...lock,operation:'save'}),/ORDER_STALE/)
  await assert.rejects(change(lock),/ORDER_STALE/)
  history.push({version:1,revision:1,status:'draft',snapshot:{optionId:item.id,customer:'Testkund'}})
  assert.equal((await read()).customer,'Anna Exempel och Bo Exempel')
  const previousDraft = {...lock,version:1,revision:1}
  await assert.rejects(change(previousDraft),/ORDER_STALE/)
  assert.ok((await change({...previousDraft,operation:'preview'})).ok)
  history.pop()
  selection.optionId=item.id
  await assert.rejects(change({...lock,terms:{...terms,fileIds:[id()]}}),/ORDER_FILES/)
  await assert.rejects(change({...lock,planningRevision:1}),/ORDER_STALE/)
  await assert.rejects(changeChoiceOrder({...ctx,userId:id()},project,category,lock),/ORDER_FORBIDDEN/)
  const preview=await change({...lock,operation:'preview'})
  const previewBytes = await preview.arrayBuffer()
  const draft = await PDFDocument.load(previewBytes)
  assert.equal(draft.getPageCount(),2)
  assert.equal(draft.getAuthor(),'Projektbolaget AB')
  assert.doesNotMatch(draft.getTitle(),/utkast/i)
  assert.equal(files.size,1)
  assert.deepEqual(commands,[])
  const saved=await change({...lock,operation:'save',terms:{...terms,customers:[{name:'Fel namn'}]}})
  assert.deepEqual(saved.draft.snapshot.customers,customers)
  assert.equal(saved.draft.snapshot.customer,'Testkund')
  assert.equal(commands.shift().p_action,'save')
  await change(lock)
  const {snapshot,path}=commands[0].p_data
  const copy=files.get(path)
  const finalBytes=await copy.arrayBuffer()
  const pdf=await PDFDocument.load(finalBytes)
  assert.equal(pdf.getAuthor(),draft.getAuthor())
  assert.equal(pdf.getTitle(),draft.getTitle())
  const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs')
  async function text(buffer) {
    const task=getDocument({data:new Uint8Array(buffer),verbosity:0})
    try {
      const first=await (await task.promise).getPage(1)
      return (await first.getTextContent()).items.map(i=>i.str).join(' ')
    } finally { await task.destroy() }
  }
  const header=await text(previewBytes)
  assert.equal(header.split('Projektbolaget AB').length-1,2)
  assert.match(header,/Entreprenör: Projektbolaget AB/)
  for(const [i,customer] of customers.entries()) {
    assert.equal(header.split('Beställare '+(i+1)+': '+customer.name).length-1,2)
  }
  assert.equal(header.split('Datum, namn och underskrift').length-1,3)
  assert.doesNotMatch(header,/utkast|Fiktivt bolag|Äldre visningsnamn|Testkund|INTERNAL/i)
  assert.equal(await text(finalBytes),header)
  assert.equal(pdf.getPageCount(),2)
  assert.equal(pdf.getPage(1).getWidth(),421)
  assert.equal(snapshot.totalOre,82500000)
  assert.deepEqual(snapshot.customers,customers)
  assert.equal(snapshot.customer,'Testkund')
  history.push({version:1,revision:2,status:'locked',snapshot,document_path:path})
  rows.action_case_contract_signing_documents={customers:[{name:'Ny part'}]}
  assert.equal((await read()).customer,'Anna Exempel och Bo Exempel')
  assert.equal(choiceOrder.additionCustomerLabel({customer:'Äldre låst version'}),'Äldre låst version')
  const request={confirmed:true,version:1,revision:2}
  const {upload}=await change({...request,operation:'prepare',fileName:'Signerat.pdf',fileSizeBytes:copy.size,contentType:'application/pdf'})
  assert.ok(upload.filePath.startsWith(prefix+'additions/'+category+'/1/signed/'))
  files.set(upload.filePath,copy)
  const complete={...request,operation:'complete',ticket:upload.ticket,name:'Testkund',date:'2025-01-02'}
  await assert.rejects(change({...complete,version:2}),/ORDER_STALE/)
  await assert.rejects(changeChoiceOrder(ctx,project,id(),complete),/SIGNED_COPY/)
  await change(complete)
  assert.deepEqual(commands.map(c=>c.p_action),['lock','approve'])
  assert.equal(commands[1].p_data.path,upload.filePath)
  assert.deepEqual(Object.keys(commands[1].p_data.parts), ['addition:'+category+':'+terms.plan.installments[0].id])
})

test('orders without a sender profile use only the legal name of the project organization', async () => {
  const orgId=crypto.randomUUID(), project=crypto.randomUUID()
  const organization={name:'Visningsnamn',legal_name:'Bolaget AB'}
  const db={from(table) {
    const q={select:()=>q,eq:()=>q,maybeSingle:async()=>({data:table==='organizations'?organization:null})}
    return q
  }}
  const {choiceDocumentIssuer}=load('choiceDocumentIssuerServer',{
    '@/lib/supabase/admin':{createSupabaseAdminClient:()=>db},'./contractSenderProfile':contractSenderProfile,
  })
  assert.equal(await choiceDocumentIssuer(orgId,project,'order'),'Bolaget AB')
  organization.legal_name=' '
  await assert.rejects(choiceDocumentIssuer(orgId,project,'order'),/ORDER_LEGAL_NAME/)
  assert.equal(await choiceDocumentIssuer(orgId,project,'offer'),'Visningsnamn')
})
