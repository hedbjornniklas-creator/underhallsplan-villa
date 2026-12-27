import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID as id } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { emptyBillingFlow, applyBillingCommand } from '../src/lib/action-cases/billingFlow.ts'
import { billingSourceContext } from '../src/lib/action-cases/billingFlowSources.ts'

const db = new PGlite(), org = id(), foreign = id(), manager = id(), staff = id(), outsider = id()
const sql = readFileSync(new URL('../docs/db/2026-11-09_02_project_billing_flow.sql', import.meta.url), 'utf8')
const ctx = { candidates: [], suppliers: [], canManage: true, cancelled: false, legacyCount: 0, openQuestions: 0, baseFixedGrossOre: null, issuer: 'Test AB', recipient: 'Testkund' }
const read = async (c, actor = manager, organization = org) => (await db.query('select read_project_billing_flow($1,$2,$3) result', [organization, c, actor])).rows[0].result
async function write(c, command, patch = {}) {
  const current = await read(c), after = applyBillingCommand(current.body || emptyBillingFlow(), command, { ...ctx, ...patch.context }, '2026-11-09T12:00:00.000Z')
  const params = { actor: manager, organization: org, revision: current.revision, requestId: id(), hash: current.contextHash, after, ...patch }
  const result = (await db.query('select write_project_billing_flow($1,$2,$3,$4,$5,$6,$7,$8) result', [params.organization, c, params.actor, params.revision, params.requestId, params.hash, command, params.after])).rows[0].result
  return { result, params, command }
}
async function fixture(status = 'in_progress') {
  const c = id(); await db.query('insert into action_cases values($1,$2,$3,$4,$5,$6)', [c, org, 'Fiktivt projekt', status, manager, 'Testkund']); return c
}
before(async () => {
  await db.exec(`create role anon; create role authenticated; create role service_role; create schema auth;
    create function auth.role() returns text language sql as $$select coalesce(current_setting('request.jwt.claim.role',true),'service_role')$$;
    create table organizations(id uuid primary key); create table profiles(id uuid primary key,full_name text,email text);
    create table org_members(org_id uuid,profile_id uuid,is_active boolean);
    create table action_cases(id uuid primary key,org_id uuid,title text,status text,manager_profile_id uuid,customer_name text);
    create table action_case_questions(id uuid primary key,org_id uuid,action_case_id uuid,body jsonb);
    create table action_case_contract_signing_documents(id uuid primary key,org_id uuid,action_case_id uuid,version integer,snapshot jsonb,released_at timestamptz);
    create table action_case_customer_offers(id uuid primary key,org_id uuid,action_case_id uuid,version integer,snapshot jsonb,status text);
    create table action_case_customer_contract_drafts(org_id uuid,action_case_id uuid,body jsonb);
    create table action_case_customer_planning(org_id uuid,action_case_id uuid,items jsonb);
    create table action_case_customer_prices(org_id uuid,action_case_id uuid,item_id uuid,revision integer,terms jsonb);
    create table action_case_items(id uuid primary key,org_id uuid,action_case_id uuid,title text,sort_order integer);
    create table supplier_invoices(id uuid primary key,org_id uuid,revision integer,body jsonb);
    create table supplier_invoice_attachments(id uuid primary key,org_id uuid,invoice_id uuid);
    create table supplier_invoice_basis_sources(org_id uuid,invoice_id uuid,allocation_id uuid,action_case_id uuid,basis_id uuid,line_id uuid);
    create table action_case_contract_senders(org_id uuid,action_case_id uuid,snapshot jsonb);
    create table action_case_billing(org_id uuid,action_case_id uuid,customer_id uuid);
    create table organization_customers(id uuid primary key,org_id uuid,name text,address text,postal_code text,city text,invoice_same_as_customer boolean,invoice_name text,invoice_address text,invoice_postal_code text,invoice_city text);
    create table action_case_invoice_basis(id uuid primary key,org_id uuid,action_case_id uuid,revision integer,body jsonb);
    create table sentinel(id text primary key,body jsonb);
    insert into sentinel values('contract','{"locked":true,"price":12345}'),('calculation','{"cost":456}'),('customer-price','{"fixed":777}');`)
  await db.query('insert into organizations values($1),($2)', [org, foreign])
  await db.query("insert into profiles values($1,'Projektansvarig','m@example.invalid'),($2,'Medarbetare','s@example.invalid'),($3,'Främmande','x@example.invalid')", [manager, staff, outsider])
  await db.query('insert into org_members values($1,$2,true),($1,$3,true),($4,$5,true)', [org, manager, staff, foreign, outsider])
  const before = (await db.query('select * from sentinel order by id')).rows
  await db.exec(sql); await db.exec(sql)
  assert.deepEqual((await db.query('select * from sentinel order by id')).rows, before)
  assert.equal((await db.query('select count(*)::int n from action_case_billing_flows')).rows[0].n, 0)
})
after(() => db.close())

test('separate onward billing persists zero VAT/fee, reserves once and protects its exact allocation', async () => {
  const c = await fixture(), invoiceId = id(), allocationId = id(), agreementId = id(), costId = id(), entryId = id(), basisId = id()
  const customerBilling = { version: 1, mode: 'separate', description: 'Fiktiv garantikostnad', markupPercent: 0, vatRate: 0, evidence: 'Testbeställning' }
  const body = { supplierName: 'Testgaranti', invoiceNumber: 'TEST-4193', invoiceDate: '2026-11-09', netAmountOre: 1251200, vatAmountOre: 0, documentKind: 'invoice', approvalStatus: 'approved', allocations: [{ id: allocationId, caseId: c, itemId: null, changeId: null, amountOre: 1251200, category: 'other', description: '', customerBilling }] }
  await db.query('insert into supplier_invoices values($1,$2,1,$3)', [invoiceId, org, body])
  const source = billingSourceContext({ caseId: c, manager, status: 'in_progress', invoices: [{ id: invoiceId, revision: 1, hasOriginal: true, body }] }, manager)
  const candidate = source.candidates[0], patch = { context: { candidates: source.candidates, suppliers: source.suppliers } }
  await write(c, { operation: 'register_agreement', id: agreementId, key: candidate.key, fingerprint: candidate.fingerprint, vatRate: 0, evidence: 'Testbeställning', approvedBy: 'Testkund', approvedOn: '2026-11-09' }, patch)
  await write(c, { operation: 'save_cost', id: costId, agreementId, supplierKey: source.suppliers[0].key, kind: 'purchase', description: customerBilling.description, date: '2026-11-09', evidence: '', missingEvidenceReason: '' }, patch)
  await write(c, { operation: 'review_cost', id: costId, confirmed: true }, patch)
  await write(c, { operation: 'create_entry', id: entryId, agreementId, costId, date: '2026-11-09' }, patch)
  await write(c, { operation: 'reserve_basis', id: basisId, title: 'TEST', date: '2026-11-09', note: '', lines: [{ id: id(), entryId, netOre: 1251200 }] }, patch)
  const stored = await read(c)
  assert.equal(stored.body.bases[0].lines[0].vatRate, 0)
  assert.equal(stored.body.bases[0].lines[0].netOre, 1251200)
  await assert.rejects(write(c, { operation: 'reserve_basis', id: id(), title: 'TEST', date: '2026-11-09', note: '', lines: [{ id: id(), entryId, netOre: 1251200 }] }, patch), /BALANCE/)
  await assert.rejects(db.query("update supplier_invoices set body=jsonb_set(body,'{allocations,0,customerBilling,markupPercent}','10') where id=$1", [invoiceId]), /SOURCE_IN_USE/)
})
test('payment planning and explicit handoff preserve the locked contract, including after a return', async () => {
  const c = await fixture(), paymentId = id(), nextId = id()
  const snapshot = { baseAmountOre: 78350000, paymentTerms: 'I efterskott', paymentPlan: { version: 1, installments:
    [53350000, 25000000].map((amountOre, i) => ({ id: id(), amountOre, title: 'Avtalsdel ' + i, condition: 'Månadsvis', plannedDate: '' })) } }
  await db.query('insert into action_case_contract_signing_documents values($1,$2,$3,1,$4,null)', [id(),org,c,snapshot])
  const context = billingSourceContext((await read(c)).source, manager)
  assert.equal(context.paymentPlanVersion, 1)
  const { key,fingerprint } = context.candidates[0]
  await write(c, { operation: 'save_planned_payment', id: paymentId, key, fingerprint, description: 'December',
    date: '2026-12-31', grossOre: 13337500, vatRate: 25 }, { context })
  assert.equal((await read(c)).body.entries.length, 0)
  await write(c, { operation: 'queue_planned_payments', lines: [{ id: paymentId, agreementId: id() }] }, { context })
  const queued = (await read(c)).body
  assert.equal(queued.entries[0].netOre, 10670000)
  assert.equal(queued.plannedPayments.length, 0)
  await write(c, { operation: 'return_planned_payment', id: paymentId, newId: nextId }, { context })
  const current = await read(c)
  assert.equal(current.body.entries[0].superseded, true)
  assert.equal(current.body.plannedPayments[0].id, nextId)
  assert.deepEqual(current.source.frozen.snapshot, snapshot)
  assert.deepEqual(current.body.bases, [])
})
test('read is read-only, no backfill or implicit activation', async () => {
  const c = await fixture(), before = (await db.query('select count(*)::int n from action_case_billing_flows')).rows[0].n, result = await read(c)
  assert.equal(result.body, null); assert.equal(result.revision, 0)
  assert.equal((await db.query('select count(*)::int n from action_case_billing_flows')).rows[0].n, before)
})
test('manager and tenant are checked again inside the RPC', async () => {
  const c = await fixture(), command = { operation: 'confirm_legacy', note: 'Avstämt' }
  for (const actor of [staff, outsider]) await assert.rejects(write(c, command, { actor }), /FORBIDDEN/)
  await assert.rejects(read(c, outsider, foreign), /NOT_FOUND/)
  await db.query('update org_members set is_active=false where profile_id=$1', [manager])
  await assert.rejects(read(c), /FORBIDDEN/)
  await db.query('update org_members set is_active=true where profile_id=$1', [manager])
})
test('CAS, exact retry and changed retry are authoritative', async () => {
  const c = await fixture(), op = { operation: 'confirm_legacy', note: 'Avstämt mot Fortnox' }, saved = await write(c, op)
  const { params: p } = saved
  const retry = await db.query('select write_project_billing_flow($1,$2,$3,$4,$5,$6,$7,$8) result', [org, c, manager, p.revision, p.requestId, p.hash, op, p.after])
  assert.deepEqual(retry.rows[0].result, saved.result)
  await assert.rejects(write(c, op, { revision: 0 }), /STALE/)
  await assert.rejects(write(c, { ...op, note: 'Changed' }, { requestId: p.requestId }), /STALE/)
  await assert.rejects(db.query('delete from action_case_billing_events where id=$1', [p.requestId]), /IMMUTABLE/)
})
test('a source change between load and commit rejects the entire command', async () => {
  const c = await fixture(), loaded = await read(c)
  await db.query("update action_cases set title='Ny titel' where id=$1", [c])
  await assert.rejects(write(c, { operation: 'confirm_legacy', note: 'Avstämt' }, { hash: loaded.contextHash }), /SOURCE_CHANGED/)
  assert.equal((await read(c)).revision, 0)
})
test('legacy documents stay readable but old editors cannot create or rewrite charges after activation', async () => {
  const c = await fixture(), bid = id(), original = { note: 'Gammalt underlag', amount: 1234 }
  await db.query('insert into action_case_invoice_basis values($1,$2,$3,1,$4)', [bid, org, c, original])
  await write(c, { operation: 'confirm_legacy', note: 'Tidigare fakturering kontrollerad' })
  await assert.rejects(db.query('insert into action_case_invoice_basis values($1,$2,$3,1,$4)', [id(), org, c, original]), /USE_FLOW/)
  await assert.rejects(db.query("update action_case_invoice_basis set body='{}' where id=$1", [bid]), /USE_FLOW/)
  assert.deepEqual((await db.query('select body from action_case_invoice_basis where id=$1', [bid])).rows[0].body, original)
})
test('old project completion paths cannot bypass open billing reconciliation', async () => {
  const c = await fixture()
  await write(c, { operation: 'confirm_legacy', note: 'Avstämt' })
  await assert.rejects(db.query("update action_cases set status='completed' where id=$1", [c]), /INCOMPLETE/)
  await write(c, { operation: 'close_economy', confirmed: true })
  await db.query("update action_cases set status='completed' where id=$1", [c])
  assert.equal((await db.query('select status from action_cases where id=$1', [c])).rows[0].status, 'completed')
})
test('unprivileged roles cannot invoke or read the new private ledger', async () => {
  await db.exec('set role authenticated')
  for (const table of ['action_case_billing_flows', 'action_case_billing_events', 'action_case_billing_supplier_claims']) await assert.rejects(db.query(`select * from ${table}`), /permission denied/)
  await assert.rejects(read(id()), /permission denied/)
  await db.exec('reset role')
  await db.exec("select set_config('request.jwt.claim.role','authenticated',false)")
  await assert.rejects(read(id()), /FORBIDDEN/)
  await db.exec("select set_config('request.jwt.claim.role','service_role',false)")
})

test('supplier claims are unique, protect final financial state and tolerate the existing two-step writer', async () => {
  const c = await fixture(), invoiceId = id(), allocationId = id(), changeId = id(), costId = id(), agreementId = id()
  const allocation = { id: allocationId, caseId: c, changeId, itemId: null, amountOre: 100000, category: 'material', description: 'Fiktiv vara' }
  const body = { supplierName: 'Fiktiv leverantör', invoiceNumber: 'TEST-100', invoiceDate: '2026-11-09', netAmountOre: 100000, vatAmountOre: 25000, documentKind: 'invoice', approvalStatus: 'approved', notes: '', sourceText: '', allocations: [allocation] }
  await db.query('insert into supplier_invoices values($1,$2,1,$3)', [invoiceId, org, body])
  const candidate = { key: `change:${changeId}:running`, title: 'Test-ÄTA', group: 'change', mode: 'running', fixedGrossOre: null, hourlyGrossOre: null, markupPercent: 15, budgetGrossOre: null, reference: 'Test', conditions: '', fingerprint: 'test-1' }
  const source = { key: `${invoiceId}:${allocationId}`, invoiceId, allocationId, revision: 1, targetKey: `change:${changeId}`, title: 'Test', date: '2026-11-09', netOre: 100000, reviewed: true, original: true, legacy: false }
  const patch = { context: { candidates: [candidate], suppliers: [source] } }
  await write(c, { operation: 'register_agreement', id: agreementId, key: candidate.key, fingerprint: candidate.fingerprint, vatRate: 25, evidence: 'Testmejl', approvedBy: 'Testkund', approvedOn: '2026-11-09' }, patch)
  await write(c, { operation: 'save_cost', id: costId, agreementId, supplierKey: source.key, kind: 'purchase', description: 'Fiktiv vara', date: '2026-11-09', internalNetOre: 100000, evidence: '', missingEvidenceReason: '' }, patch)
  await assert.rejects(db.query('insert into supplier_invoice_basis_sources values($1,$2,$3,$4,$5,$6)', [org, invoiceId, allocationId, c, id(), id()]), /SOURCE_IN_USE/)
  await write(c, { operation: 'review_cost', id: costId, confirmed: true }, patch)
  const entryId = id(), basisId = id()
  await write(c, { operation: 'create_entry', id: entryId, agreementId, costId, date: '2026-11-09' }, patch)
  await write(c, { operation: 'reserve_basis', id: basisId, title: 'Testunderlag', date: '2026-11-09', note: '', lines: [{ id: id(), entryId, netOre: 115000 }] }, patch)
  assert.equal((await db.query('select protected from action_case_billing_supplier_claims where invoice_id=$1', [invoiceId])).rows[0].protected, true)
  await assert.rejects(db.query("update supplier_invoices set body=jsonb_set(body,'{netAmountOre}','200000') where id=$1", [invoiceId]), /SOURCE_IN_USE/)
  await assert.rejects(db.query('delete from supplier_invoices where id=$1', [invoiceId]), /SOURCE_IN_USE|foreign key/)
  // Emulates write_supplier_invoice_v1 followed by the wrapper's identity restore.
  await db.exec('begin')
  await db.query('update supplier_invoices set body=$2 where id=$1', [invoiceId, { ...body, notes: 'En intern notering', allocations: [{ ...allocation, id: undefined, changeId: undefined }] }])
  await db.query('update supplier_invoices set revision=2,body=$2 where id=$1', [invoiceId, { ...body, notes: 'En intern notering' }])
  await db.exec('commit')
  assert.equal((await db.query('select revision from supplier_invoices where id=$1', [invoiceId])).rows[0].revision, 2)
  await db.query("update supplier_invoices set body=body || '{\"paymentStatus\":\"paid\",\"paidOn\":\"2026-11-09\"}'::jsonb where id=$1", [invoiceId])
  const saved = await read(c), changed = structuredClone(saved.body); changed.bases[0].lines[0].netOre = 1
  await assert.rejects(write(c, { operation: 'confirm_legacy', note: 'Test' }, { ...patch, after: changed }), /IMMUTABLE/)
  changed.bases = structuredClone(saved.body.bases); changed.agreements[0].markupPercent = 99
  await assert.rejects(write(c, { operation: 'confirm_legacy', note: 'Test' }, { ...patch, after: changed }), /IMMUTABLE/)
})

test('only signed additions reach the schedule, share the billing ledger, retain balances and never supersede a used plan', async () => {
  const c = await fixture(), category = id(), option = id(), part = id(), basis = id(), payment = id()
  await db.exec('alter table action_case_customer_planning add column revision integer, add column categories jsonb')
  await db.query('insert into action_case_customer_planning values ($1,$2,$3,1,$4)',
    [org,c,JSON.stringify([{ id: option }]),JSON.stringify([{ id: category, optionIds: [option] }])])
  await db.query('insert into action_case_contract_senders values ($1,$2,$3)',[org,c,{legalName:'Test AB'}])
  const base = (await read(c)).contextHash
  const migration = readFileSync(new URL('../docs/db/2026-12-27_01_choice_orders.sql', import.meta.url),'utf8')
  await db.exec(migration); await db.exec(migration)
  const snapshot = { title:'Badrum', category:'Badrum', project:'Test', customer:'Testkund', optionId:option, totalOre:82500000,
    customerId:null, planningRevision:1, conditions:{ version:1,days:30,standardText:'' },vat:25, terms:'', fileIds:[],
    plan:{ version:1, installments:[{id:part,title:'Del 1',amountOre:24750000,plannedDate:'',condition:'Klar'},
      {id:id(),title:'Del 2',amountOre:57750000,plannedDate:'',condition:'Slutkontroll'}] } }
  const act = (version,revision,op,data,actor=manager) => db.query('select write_choice_order($1,$2,$3,$4,$5,$6,$7,$8)',
    [org,c,actor,category,version,revision,op,data])
  const path = v => org+'/'+c+'/additions/'+category+'/'+v+'/'
  const lock = v => ({snapshot,path:path(v)+'document/'+id()+'.pdf'})
  const approve = v => ({name:'Testkund',date:'2025-01-01',path:path(v)+'signed/'+id()+'.pdf'})
  await assert.rejects(act(0,0,'lock',lock(1),staff),/ORDER_FORBIDDEN/)
  await act(0,0,'save',{snapshot})
  const removeOption = () => db.query("update action_case_customer_planning set categories='[]' where org_id=$1 and action_case_id=$2",[org,c])
  await assert.rejects(removeOption(),/ORDER_ACTIVE/)
  await act(1,2,'lock',lock(1))
  assert.equal((await read(c)).contextHash,base)
  await act(1,3,'withdraw',{})
  await assert.rejects(act(1,3,'approve',approve(1)),/ORDER_STALE/)
  await act(1,4,'lock',lock(2))
  await assert.rejects(act(2,2,'approve',approve(1)),/ORDER_INVALID/)
  await act(2,2,'approve',approve(2))
  await assert.rejects(act(2,2,'approve',approve(2)),/ORDER_STALE/)
  await assert.rejects(removeOption(),/ORDER_ACTIVE/)
  const data = await read(c), context = billingSourceContext(data.source,manager)
  assert.equal(data.source.frozen,null)
  const [first,second] = context.candidates
  assert.equal(first.fixedGrossOre,24750000)
  assert.equal(second.fixedGrossOre,57750000)
  assert.equal(first.addition.version,2)
  const plan = {operation:'save_planned_payment',id:payment,key:first.key,fingerprint:first.fingerprint,
    grossOre:24750000,vatRate:25,date:'2027-01-10',description:'Första delen'}
  await assert.rejects(write(c,{...plan,vatRate:12},{context}),/SOURCE_CHANGED/)
  await write(c,plan,{context})
  await assert.rejects(write(c,{...plan,id:id()},{context}),/PRICE_LIMIT/)
  await write(c,{...plan,id:id(),key:second.key,fingerprint:second.fingerprint,grossOre:second.fixedGrossOre},{context})
  snapshot.plan.installments[1].condition = 'Ny slutkontroll'
  await act(2,3,'lock',lock(3))
  const parts = billingSourceContext({additions:[{orderId:category,version:3,snapshot}]},manager).candidates
  await act(3,2,'approve',{...approve(3),parts:Object.fromEntries(parts.map(p=>[p.key,p.fingerprint]))})
  const replaced = await read(c)
  assert.deepEqual(replaced.body.plannedPayments.map(p=>[p.id,p.date,p.fingerprint]),[[payment,plan.date,parts[0].fingerprint]])
  const revised = billingSourceContext(replaced.source,manager)
  const reserve = {operation:'reserve_basis',id:basis,title:'Badrum',date:plan.date,note:'',
    planned:[{id:payment,agreementId:id()}], lines:[{id:id(),entryId:payment,netOre:19800000}]}
  await write(c,reserve,{context:revised})
  assert.match((await read(c)).body.bases[0].lines[0].description,/Badrum/)
  await assert.rejects(write(c,reserve,{context:revised}),/SOURCE_CHANGED/)
  await act(3,3,'lock',lock(4))
  await assert.rejects(act(4,2,'approve',approve(4)),/ORDER_USED/)
  assert.equal((await read(c)).source.additions[0].version,3)
  await write(c,{operation:'cancel_basis',id:basis,confirmed:true,reason:'Test'},{context:revised})
  await assert.rejects(write(c,{operation:'cancel_basis',id:basis,confirmed:true,reason:'Test'},{context:revised}),/CANCELLED/)
  assert.equal((await read(c)).body.entries.length,1)
})
