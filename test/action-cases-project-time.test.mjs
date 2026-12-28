import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { timeHundredths, timeCommand, timeTargets, timeOutcome } from '../src/lib/action-cases/projectTime.ts'
import { economyOverview, projectPerformance } from '../src/lib/action-cases/economyOverview.ts'
import { emptyBillingFlow } from '../src/lib/action-cases/billingFlow.ts'

test('time sheet accepts repeated dates, crew hours and Swedish decimals without rounding or mandatory notes', () => {
  const row = { id:randomUUID(), revision:0, remove:false, date:'2026-12-27', target:'', note:'', hours:'30' }
  assert.deepEqual(timeCommand(row),row)
  assert.equal(timeHundredths(row.hours),3*timeHundredths('10'))
  assert.equal(timeHundredths('8,25'),825)
  assert.equal(timeHundredths('0.01'),1)
  for (const patch of [{date:'2026-02-29'},{revision:-1},{target:'item:unknown'},{note:'x'.repeat(1001)},...['','-1','1,234','1e3','0'].map(hours=>({hours}))]) {
    assert.throws(()=>timeCommand({...row,...patch}),/TIME_INVALID/)
  }
})

test('only own hour rows and approved choices count once; reserve stays separate', () => {
  const row = {id:'a',category:'own_labor',quantity:40,unit:'tim',reservePercent:10}
  const option = {status:'approved',orderId:'approved',optionId:'bath'}
  const targets = timeTargets([{id:'b',costLines:[row,{...row,category:'subcontractor'},{...row,unit:'st'}]}],
    {orders:[option,option,{...option,orderId:'draft',status:'draft'}],items:[{id:'bath',title:'Bathroom'}],
      costing:{bath:{version:3,rows:[{...row,quantity:5}]}}})
  assert.deepEqual(targets.flatMap(t=>t.lines).map(l=>[l.hours,l.reserve]),[[40,4],[5,0.5]])
})

test('cost reported hours at the assigned rate, excluding reserve and fee; distinguish absent and conflicting rates', () => {
  const line={id:'a',category:'own_labor',quantity:5,unit:'tim',reservePercent:20,markupPercent:37.5,unitCost:550}
  const targets=timeTargets([{id:'b',costLines:[line,line]},{id:'m',costLines:[line,{...line,unitCost:300}]}],
    {orders:[{status:'approved',orderId:'approved',optionId:'bath'}],items:[{id:'bath',title:'Bathroom'}],
      costing:{bath:{version:3,rows:[{...line,unitCostOre:40000}]}}})
  const main={target:'item:b',hours:'10,25'}
  const result=timeOutcome(targets,[main,main,{target:'order:approved',hours:'2,5'},{target:'item:m',hours:'3'},{target:'',hours:'2'}])
  assert.equal(result.knownCost,1227500)
  assert.equal(result.hours,28)
  assert.equal(result.missing,5)
  assert.equal(result.parts[2].mixed,true)
  assert.equal(result.parts[3].cost,null)
  assert.equal(timeOutcome(targets,[{target:'',hours:'1'}]).knownCost,null)
  assert.equal(timeOutcome(targets,[]).knownCost,0)
  assert.equal(timeOutcome(targets,[{...main,hours:''}]),null)
})

test('actual and goal use separate costs and never count the same fixed instalment twice', () => {
  const overview={base:62680000,baseBilled:15670000,fixed:128680000,billed:33044543,
    orders:[{title:'Bathroom',amount:66000000,cost:48550640,billed:0}],review:0}
  const labor={knownCost:31391250,missing:6.83,hours:577.58}
  const metrics=projectPerformance(overview,62680000,16676938,labor)
  assert.equal(metrics.targetCost,111230640)
  assert.equal(metrics.target.resultOre,17449360)
  assert.equal(metrics.spent,48068188)
  assert.equal(metrics.actual.resultOre,-15023645)
  assert.equal(projectPerformance(overview,null,100,labor).target.resultOre,null)
  assert.equal(projectPerformance(overview,0,null,labor).actual.resultOre,null)
  assert.equal(projectPerformance({...overview,review:1},0,100,labor).actual.resultOre,null)
  assert.equal(projectPerformance(overview,0,100,{...labor,knownCost:null}).actual.resultOre,null)
  assert.equal(projectPerformance({...overview,billed:0},0,100,labor).actual.margin,null)
})
test('fixed orders counted once, confirmed markup net of discount, no duplicate local posting or draft totals', () => {
  const addition={orderId:'order',title:'Bathroom',totalOre:82500000}
  const flow=emptyBillingFlow()
  flow.agreements=[{id:'qa',addition},{id:'q',group:'base',mode:'fixed'}]
  flow.entries=[{id:'a',agreementId:'qa'},{id:'m',costId:'purchase'},{id:'b',agreementId:'q'}]
  flow.costs=[{id:'purchase',supplier:{targetKey:'2.1',targetTitle:'Material'}}]
  flow.bases=[{id:'doc',status:'reserved',lines:[
    {id:'1',entryId:'a',netOre:19800000,vatRate:25},
    {id:'2',entryId:'m',netOre:11500,vatRate:25,details:{price:{feeOre:1500,discountOre:100}}},
    {id:'3',entryId:'b',netOre:8000,vatRate:25},
  ]}]
  flow.fortnoxDrafts=[{basisId:'doc',number:'1'}]
  flow.invoices=[{lines:[{basisId:'doc',lineId:'1',netOre:19800000}]}]
  const check={booked:true,sent:true,state:'sent',amountChanged:false,number:'1'}
  const data={baseFixedGrossOre:78350000,candidates:Array(4).fill({addition,customerVatRate:25}),flow,invoiceStatus:{checks:{doc:check}}}
  const summary=economyOverview(data,true)
  assert.equal(summary.fixed,128680000)
  assert.equal(summary.fixedBilled,19808000)
  assert.equal(summary.orders.length,1)
  assert.equal(summary.billed,19819500)
  assert.deepEqual(summary.purchases,[{title:'Material',billed:11500,fee:1500,discount:100,complete:true}])
  check.sent=false
  assert.equal(economyOverview(data,true).billed,19800000)
  check.sent=true
  check.amountChanged=true
  assert.equal(economyOverview(data,true).review,1)
  assert.equal(economyOverview(data,true).purchases.length,0)
})

test('independent time rows, role checks, scoped targets, retries, conflicts and closed projects', async t => {
  const db=new PGlite()
  t.after(()=>db.close())
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create function auth.role() returns text language sql as $$select 'service_role'::text$$;
    create table public.org_members(org_id uuid,profile_id uuid,is_active boolean);
    create table public.action_cases(id uuid primary key,org_id uuid,manager_profile_id uuid,status text);
    create table public.action_case_items(id uuid,org_id uuid,action_case_id uuid,title text);
    create table public.action_case_choice_orders(org_id uuid,action_case_id uuid,order_id uuid,status text,snapshot jsonb);
  `)
  const sql=await readFile('docs/db/2026-12-27_02_project_time_entries.sql','utf8')
  await db.exec(sql)
  const [org,project,manager,worker,other,item,order,id]=Array.from({length:8},()=>randomUUID())
  await db.query("insert into action_cases values($1,$2,$3,'in_progress')",[project,org,manager])
  await db.query('insert into org_members values($1,$2,true),($1,$3,true),($1,$4,true)',[org,worker,manager,other])
  await db.query("insert into action_case_items values($1,$2,$3,'Wall')",[item,org,project])
  await db.query("insert into action_case_choice_orders values($1,$2,$3,'approved',jsonb_build_object('title','Bath'))",[org,project,order])
  const put=async (patch={})=>{
    const r={org,project,actor:worker,id,rev:0,remove:false,date:'2026-12-27',target:'',note:'',amount:1000,...patch}
    return (await db.query('select write_action_case_time_entry($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) as revision', Object.values(r))).rows[0].revision
  }
  const total=async()=>Number((await db.query('select sum(hundredths) as total from action_case_time_entries where not removed')).rows[0].total)
  assert.equal(await put(),1)
  assert.equal(await put(),1)
  await put({id:randomUUID(),actor:other,target:'item:'+item})
  await put({id:randomUUID(),actor:manager,target:'order:'+order})
  assert.equal(await total(),3000)
  await assert.rejects(put({id:randomUUID(),target:'item:'+randomUUID()}),/TIME_INVALID/)
  await assert.rejects(put({rev:1,actor:other,note:'overwrite'}),/TIME_FORBIDDEN/)
  await assert.rejects(put({org:randomUUID()}),/TIME_FORBIDDEN/)
  await assert.rejects(put({project:randomUUID()}),/TIME_FORBIDDEN/)
  assert.equal(await put({rev:1,amount:825,actor:manager}),2)
  await assert.rejects(put({rev:1,amount:925}),/TIME_STALE/)
  assert.equal(await total(),2825)
  await db.exec(sql)
  assert.equal(await put({rev:2,remove:true}),3)
  assert.equal(await put({rev:2,remove:true}),3)
  await assert.rejects(put(),/TIME_STALE/)
  assert.equal(await total(),2000)
  await db.exec("update action_cases set status='completed'")
  await assert.rejects(put({id:randomUUID()}),/TIME_CLOSED/)
})
