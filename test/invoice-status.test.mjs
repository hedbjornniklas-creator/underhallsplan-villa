import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { pickChecks, readyInvoices, visibleChecks } from '../src/lib/action-cases/invoiceStatus.ts'
import { confirmedBasisKeys } from '../src/lib/action-cases/billingFlow.ts'

const clock = Date.parse('2026-12-27T13:00:00Z')
const draft = { tenantId: '23', customerNumber: '88', stage: 'ready', basisId: 'b', number: '123', reference: 'GizmoTest' }
const check = { reference: draft.reference, checkedAt: new Date(clock - 1200000).toISOString(),
  number: draft.number, sent: true, booked: true, state: 'sent' }
const cache = { tenant_id: '23', customer_number: '88', checks: { b: check }, cursor_at: check.checkedAt, failed_at: null }
const confirmed = c => Array.from(confirmedBasisKeys('p', visibleChecks([draft], c)))
test('Both signals, same recipient, document, reference and company. Failed reads retain the last confirmation.', () => {
  assert.deepEqual(confirmed(cache), ['p:b'])
  assert.deepEqual(confirmed({ ...cache, failed_at: new Date(clock).toISOString() }), ['p:b'])
  for (const patch of [{ booked: false }, { sent: false }, { state: 'cancelled' }, { number: '777' }, { reference: 'old' }]) {
    assert.deepEqual(confirmed({ ...cache, checks: { b: { ...check, ...patch } } }), [])
  }
  assert.deepEqual(confirmed({ ...cache, tenant_id: '24' }), [])
  assert.deepEqual(confirmed({ ...cache, customer_number: '89' }), [])
  assert.ok(visibleChecks([draft], null).pending)
  assert.deepEqual(readyInvoices({ fortnoxDrafts: [draft, { ...draft, stage: 'creating' }], invoices: [{ lines: [{ basisId: 'b' }] }] }), [])
})
test('500 bases: repeated views need no lookups; inspect changed, missing and stale unpaid first', () => {
  const drafts = Array.from({ length: 500 }, (_, i) => ({ ...draft, number: String(i + 1), basisId: 'b' + i }))
  const data = { ...cache, checks: Object.fromEntries(drafts.map(d => [d.basisId, { ...check, number: d.number }])) }
  for (let i=0; i<10; i++) {
    assert.equal(confirmedBasisKeys('project', visibleChecks(drafts, data)).size, 500)
    assert.equal(pickChecks(drafts, data, new Set(), clock, false).queue.length, 0)
  }
  delete data.checks.b2
  data.checks.b4.sent = false
  const next = pickChecks(drafts, data, new Set(['201']), clock, false)
  assert.deepEqual(next.queue.map(d => d.number), ['3','201','5'])
  assert.equal(next.checks.b200.retry, true)
  assert.equal(pickChecks(drafts, data, new Set(), clock + 86400000, false).queue.length, 500)
  assert.equal(pickChecks(drafts, data, new Set(), clock, true).queue.length, 500)
})
test('Status leases are exclusive; a new company version/customer cannot read previous confirmations', async t => {
  const db = new PGlite()
  t.after(() => db.close())
  const org = crypto.randomUUID(), project = crypto.randomUUID(), user = crypto.randomUUID(), customer = crypto.randomUUID()
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table action_cases(id uuid primary key); create table organizations(id uuid primary key);
    create table action_case_billing_flows(org_id uuid,action_case_id uuid, body jsonb);
    create table action_case_billing(org_id uuid,action_case_id uuid,customer_id uuid);
    create table organization_customers(id uuid,org_id uuid,is_active boolean,fortnox_customer_number text,fortnox_tenant_id text,name text);
    create table fortnox_connections(org_id uuid,tenant_id text,connection_version bigint,status text,granted_scopes text[],last_verified_at timestamptz,connected_by_profile_id uuid);
    create table org_members(org_id uuid,profile_id uuid,is_active boolean,role text);
    insert into organizations values('${org}'); insert into action_cases values('${project}');
    insert into action_case_billing_flows values('${org}','${project}','${JSON.stringify({ fortnoxDrafts: [draft], invoices: [] })}');
    insert into action_case_billing values('${org}','${project}','${customer}');
    insert into organization_customers values('${customer}','${org}',true,'88','23','Test');
    insert into fortnox_connections values('${org}','23',1,'connected','{inbox,invoice}',now(),'${user}');
    insert into org_members values('${org}','${user}',true,'admin');
  `)
  const sql = readFileSync(new URL('../docs/db/2026-12-27_01_fortnox_invoice_status.sql',import.meta.url),'utf8')
  await db.exec(sql)
  await db.exec(sql)
  const claim = async () => (await db.query('select claim_gizmo_invoice_status(null,null,false) job')).rows[0].job
  assert.ok((await claim()).lease_id)
  assert.equal(await claim(),null)
  await db.exec(`update gizmo_invoice_status set lease_id=null,lease_until=null,next_run_at=now()+interval '10 minutes',checks='{"b":true}';`)
  assert.equal(await claim(),null)
  await db.exec('update fortnox_connections set connection_version=2')
  assert.deepEqual((await claim()).checks,{})
  await db.exec("update organization_customers set fortnox_customer_number='99'")
  assert.equal((await db.query('select * from gizmo_invoice_status_targets')).rows.length,0)
  assert.equal((await db.query("select has_table_privilege('authenticated','gizmo_invoice_status','select') ok")).rows[0].ok,false)
})
