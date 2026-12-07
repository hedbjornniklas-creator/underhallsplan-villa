import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { after, before, test } from 'node:test'
import { PGlite } from '@electric-sql/pglite'

const db = new PGlite()
const org = randomUUID(), otherOrg = randomUUID(), admin = randomUUID(), member = randomUUID(), otherAdmin = randomUUID()
const project = randomUUID(), closedProject = randomUUID(), foreignProject = randomUUID()
const sql = name => readFileSync(new URL(`../docs/db/${name}.sql`, import.meta.url), 'utf8')
const migration = sql('2026-12-07_02_fortnox_supplier_invoice_import')

before(async () => {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create function auth.role() returns text language sql as $$
      select coalesce(current_setting('request.jwt.claim.role',true),'service_role')
    $$;
    create table organizations(id uuid primary key);
    create table profiles(id uuid primary key,full_name text,email text);
    create table org_members(org_id uuid,profile_id uuid,role text,is_active boolean,primary key(org_id,profile_id));
    create table action_cases(id uuid primary key,org_id uuid,title text,status text,manager_profile_id uuid,updated_by uuid,unique(id,org_id));
    create table action_case_items(id uuid primary key,org_id uuid,action_case_id uuid,title text,sort_order integer);
    create table action_case_questions(id uuid primary key,org_id uuid,action_case_id uuid,body jsonb);
    create table action_case_customer_planning(org_id uuid,action_case_id uuid,items jsonb);
    create table action_case_customer_prices(org_id uuid,action_case_id uuid,item_id uuid,terms jsonb);
    create table action_case_contract_signing_documents(org_id uuid,action_case_id uuid,version integer,released_at timestamptz,snapshot jsonb);
    create table action_case_customer_offers(org_id uuid,action_case_id uuid,version integer,status text,snapshot jsonb);
    create table fortnox_connections(org_id uuid primary key,tenant_id text,connection_version bigint,status text,granted_scopes text[],last_verified_at timestamptz);
    create schema storage;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    insert into organizations values('${org}'),('${otherOrg}');
    insert into profiles(id) values('${admin}'),('${member}'),('${otherAdmin}');
    insert into org_members values('${org}','${admin}','admin',true),('${org}','${member}','inspector',true),('${otherOrg}','${otherAdmin}','admin',true);
    insert into action_cases(id,org_id,status) values('${project}','${org}','in_progress'),('${closedProject}','${org}','completed'),('${foreignProject}','${otherOrg}','in_progress');
    insert into fortnox_connections values('${org}','45001',3,'connected',array['supplierinvoice'],now()),('${otherOrg}','45002',4,'connected',array['supplierinvoice'],now());
  `)
  const administration = sql('2026-10-01_01_organization_administration')
  const start = administration.indexOf('create or replace function public.organization_assert_admin(')
  const end = administration.indexOf('create or replace function public.organization_validate_values(', start)
  await db.exec(administration.slice(start, end))
  for (const name of [
    '2026-11-05_01_supplier_invoices',
    '2026-11-07_01_project_completion_and_invoice_basis',
    '2026-11-07_02_project_supplier_invoices',
    '2026-11-30_01_supplier_customer_billing',
    '2026-11-30_02_supplier_invoice_choices',
    '2026-11-30_03_supplier_project_exclusions',
    '2026-11-30_04_supplier_row_billing',
  ]) await db.exec(sql(name))
  await db.exec(migration)
  await db.exec(sql('2026-12-07_03_gizmo_fortnox_project_links'))
  await db.exec(migration)
  await db.query(`insert into gizmo_fortnox_project_links(org_id,case_id,project_number,tenant_id)
    values($1,$2,'3111','45001'),($1,$3,'3112','45001'),($4,$5,'3111','45002')`, [org, project, closedProject, otherOrg, foreignProject])
})

after(() => db.close())

function allocation(caseId = project) {
  return { id: randomUUID(), caseId, itemId: null, category: 'other', description: 'Leverantörsfaktura från Fortnox', amountOre: 100_000 }
}

function draft(overrides = {}) {
  return {
    supplierName: 'Fiktiv leverantör AB', supplierOrgNumber: '556123-4567', invoiceNumber: randomUUID(),
    invoiceDate: '2026-05-01', dueDate: '2026-05-31', documentKind: 'invoice', creditReferenceInvoiceId: null,
    currency: 'SEK', netAmountOre: 100_000, vatAmountOre: 25_000, approvalStatus: 'registered',
    paymentStatus: 'unpaid', paidOn: null, notes: '', sourceText: '', allocations: [allocation()], ...overrides,
  }
}

async function importing(given, body, options = {}) {
  const args = [options.org ?? org, options.user ?? admin, options.tenant ?? '45001', options.version ?? 3,
    given, options.projectNumber === undefined ? '3111' : options.projectNumber, body]
  return (await db.query('select import_fortnox_supplier_invoice($1,$2,$3,$4,$5,$6,$7) result', args)).rows[0].result
}

async function ledger() {
  return (await db.query(`select i.*, (select count(*)::int from supplier_invoice_events e where e.invoice_id=i.id) events
    from supplier_invoices i order by id`)).rows
}

test('project link changes require the same tenant, active local admin and expected number', async () => {
  const save = (user, caseId, projectNumber, expected, version) =>
    db.query('select save_gizmo_fortnox_project_link($1,$2,$3,$4,$5,$6)', [org, user, caseId, projectNumber, expected, version])
  await assert.rejects(save(member, project, '0999', '3111', 3), /ORG_ADMIN_REQUIRED/)
  await assert.rejects(save(admin, foreignProject, '0999', null, 3), /FORTNOX_PROJECT_UNAVAILABLE/)
  await assert.rejects(save(admin, project, '0999', '3111', 2), /FORTNOX_IMPORT_CONNECTION_STALE/)
  await assert.rejects(save(admin, project, '0999', null, 3), /FORTNOX_PROJECT_LINK_STALE/)
  await assert.rejects(save(admin, project, '3112', '3111', 3), /FORTNOX_PROJECT_NUMBER_IN_USE/)
  const signature = 'save_gizmo_fortnox_project_link(uuid,uuid,uuid,text,text,bigint)'
  const result = await db.query("select has_function_privilege('authenticated',$1,'EXECUTE') as allowed", [signature])
  assert.equal(result.rows[0].allowed, false)
  await save(admin, project, '0999', '3111', 3)
  try {
    const stored = await db.query('select tenant_id, project_number from gizmo_fortnox_project_links where org_id=$1 and case_id=$2', [org, project])
    assert.deepEqual(stored.rows, [{ tenant_id: '45001', project_number: '0999' }])
    await save(admin, project, '0999', '3111', 3)
  } finally { await save(admin, project, '3111', '0999', 3) }
})

test('import is service-only and rejects a caller with a mismatched JWT role', async () => {
  const signature = 'import_fortnox_supplier_invoice(uuid,uuid,text,bigint,text,text,jsonb)'
  for (const role of ['anon', 'authenticated', 'service_role']) {
    const result = await db.query('select has_function_privilege($1,$2,$3) allowed', [role, signature, 'EXECUTE'])
    assert.equal(result.rows[0].allowed, role === 'service_role')
  }
  await db.exec("set request.jwt.claim.role='authenticated'")
  try { await assert.rejects(importing('1738', draft()), /INVOICE_FORBIDDEN/) }
  finally { await db.exec("set request.jwt.claim.role='service_role'") }
})

test('local user must be an active admin of the exact organization and provider consent current', async () => {
  for (const user of [member, otherAdmin]) await assert.rejects(importing('1738', draft(), { user }), /ORG_ADMIN_REQUIRED/)
  for (const options of [{ tenant: '45002' }, { version: 2 }]) {
    await assert.rejects(importing('1738', draft(), options), /FORTNOX_IMPORT_CONNECTION_STALE/)
  }
  await db.query("update fortnox_connections set granted_scopes=array['invoice'] where org_id=$1", [org])
  try { await assert.rejects(importing('1738', draft()), /FORTNOX_IMPORT_CONNECTION_STALE/) }
  finally { await db.query("update fortnox_connections set granted_scopes=array['supplierinvoice'] where org_id=$1", [org]) }
  assert.deepEqual(await ledger(), [])
})

test('successful import creates one Fortnox-sourced row, one audit event, and preserves it on retry and source changes', async () => {
  const body = draft()
  const created = await importing('1741', body)
  assert.equal(created.status, 'imported')
  assert.equal(created.revision, 1)
  const before = await ledger()
  assert.equal(before[0].id, created.id)
  assert.equal(before[0].org_id, org)
  assert.equal(before[0].source, 'fortnox')
  assert.equal(before[0].external_id, '45001:1741')
  assert.deepEqual(before[0].body, body)
  assert.equal(before[0].events, 1)
  assert.deepEqual(await importing('1741', { ...body, allocations: [allocation()] }), { ...created, status: 'existing' })
  assert.deepEqual(await importing('1741', { ...body, vatAmountOre: 23_000 }), { status: 'review', reason: 'source_changed' })
  await assert.rejects(db.query('select write_supplier_invoice($1,$2,$3,1,$4)', [org, admin, created.id, { ...body, notes: 'Edited' }]), /INVOICE_EXTERNAL_READ_ONLY/)
  assert.deepEqual(await ledger(), before)
})

test('same supplier, number, alternative supplier identity or previous import note sends record for review', async () => {
  const body = draft({ invoiceNumber: 'DUP-1', notes: 'Källa: Fortnox, Fiktivt bolag. Löpnummer 1777.' })
  await db.query('select write_supplier_invoice($1,$2,$3,0,$4)', [org, admin, randomUUID(), body])
  const before = await ledger()
  const cases = [
    ['1778', { ...body, invoiceNumber: 'dup-1' }],
    ['1778', { ...body, supplierName: 'Nytt leverantörsnamn', supplierOrgNumber: '', invoiceNumber: 'dup-1' }],
    ['1777', draft()],
  ]
  for (const [given, candidate] of cases) assert.deepEqual(await importing(given, candidate), { status: 'review', reason: 'possible_duplicate' })
  assert.deepEqual(await ledger(), before)
})

test('unmapped, foreign, or completed projects cannot receive imports', async () => {
  const before = await ledger()
  for (const [projectNumber, caseId] of [[null, project], ['9999', project], ['3111', foreignProject], ['3112', closedProject]]) {
    assert.deepEqual(await importing('1778', draft({ allocations: [allocation(caseId)] }), { projectNumber }),
      { status: 'review', reason: 'project_mapping_changed' })
  }
  assert.deepEqual(await ledger(), before)
})

test('mapping from an earlier connection cannot allocate an invoice in a replacement tenant', async () => {
  const before = await ledger()
  await db.query("update fortnox_connections set tenant_id='45003', connection_version=4 where org_id=$1", [org])
  try {
    assert.deepEqual(await importing('1778', draft(), { tenant: '45003', version: 4 }),
      { status: 'review', reason: 'project_mapping_changed' })
  } finally {
    await db.query("update fortnox_connections set tenant_id='45001', connection_version=3 where org_id=$1", [org])
  }
  assert.deepEqual(await ledger(), before)
})

test('unsupported values and forged local billing instructions fail atomically', async () => {
  const before = await ledger()
  for (const given of ['0', '01738', '2147483648', '1:2', null]) {
    await assert.rejects(importing(given, draft()), /INVOICE_INVALID/)
  }
  for (const patch of [{ documentKind: 'credit' }, { currency: 'EUR' }, { paymentStatus: 'paid' },
    { approvalStatus: 'void' }, { invoiceDate: '2026-02-31' }, { projectExclusions: [] },
    { allocations: [] }, { allocations: [{ ...allocation(), amountOre: 95_000 }] },
    { allocations: [{ ...allocation(), customerBilling: { version: 2, mode: 'fixed' } }] }]) {
    await assert.rejects(importing('1738', draft(patch)), /INVOICE_(ALLOCATION_)?INVALID/)
  }
  assert.deepEqual(await ledger(), before)
})

test('a rejected source update rolls back the validating writer and its creation event', async () => {
  const before = await ledger()
  const beforeEvents = (await db.query('select count(*)::int from supplier_invoice_events')).rows
  await db.exec(`alter table supplier_invoices add constraint test_abort_fortnox_source
    check (external_id<>'45001:1799')`)
  try { await assert.rejects(importing('1799', draft()), /test_abort_fortnox_source/) }
  finally { await db.exec('alter table supplier_invoices drop constraint test_abort_fortnox_source') }
  assert.deepEqual(await ledger(), before)
  assert.deepEqual((await db.query('select count(*)::int from supplier_invoice_events')).rows, beforeEvents)
})
