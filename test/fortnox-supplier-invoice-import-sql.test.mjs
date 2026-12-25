import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { after, before, test } from 'node:test'
import { PGlite } from '@electric-sql/pglite'

const db = new PGlite()
const org = randomUUID(), otherOrg = randomUUID(), admin = randomUUID(), member = randomUUID(), otherAdmin = randomUUID()
const project = randomUUID(), closedProject = randomUUID(), foreignProject = randomUUID()
const alternateProject = randomUUID()
const sql = name => readFileSync(new URL(`../docs/db/${name}.sql`, import.meta.url), 'utf8')
const migration = sql('2026-12-07_02_fortnox_supplier_invoice_import')
const routingMigration = sql('2026-12-07_04_fortnox_supplier_invoice_routing')
const syncMigration = sql('2026-12-07_05_gizmo_fortnox_supplier_invoice_sync')
const companyQueueMigration = sql('2026-12-14_01_fortnox_supplier_invoice_company_queue')
const companyReviewMigration = sql('2026-12-14_02_fortnox_supplier_invoice_review')
const companySyncMigration = sql('2026-12-14_04_fortnox_supplier_invoice_company_sync')
const bookedCutoverMigration = sql('2026-12-14_05_fortnox_booked_invoice_cutover')
const newCountMigration = sql('2026-12-19_01_fortnox_company_invoice_new_count')
const countReadMigration = sql('2026-12-19_02_fortnox_company_invoice_counter_read')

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
    '2026-11-09_02_project_billing_flow',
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

function snapshot(body, projectNumber = '3111') {
  const { supplierName, invoiceNumber, invoiceDate, currency, netAmountOre, vatAmountOre } = body
  return { supplierName, invoiceNumber, invoiceDate, currency, projectNumber, totalAmountOre: netAmountOre + vatAmountOre }
}

function route(given, body, options = {}) {
  const args = [options.org ?? org, options.user ?? admin, options.tenant ?? '45001', options.version ?? 3, given,
    options.projectNumber === undefined ? '3111' : options.projectNumber,
    options.snapshot ?? snapshot(body), options.reason ?? null,
    options.caseId === undefined ? project : options.caseId,
    options.metadata ? null : body]
  return db.query('select route_fortnox_supplier_invoice($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) result', args)
    .then(({ rows }) => rows[0].result)
}

function move(entry, caseId, options = {}) {
  const args = [options.org ?? org, options.user ?? admin, options.tenant ?? '45001', options.version ?? 3, entry.id,
    options.revision ?? entry.revision, caseId, options.body ?? null, options.reason ?? null]
  return db.query('select move_fortnox_supplier_invoice($1,$2,$3,$4,$5,$6,$7,$8,$9) result', args)
    .then(({ rows }) => rows[0].result)
}

test('routing migration is repeatable and backfills existing canonical imports without changing the ledger', async () => {
  await db.query("insert into action_cases(id,org_id,status) values($1,$2,'in_progress')", [alternateProject, org])
  const before = await ledger()
  await db.exec(routingMigration)
  await db.exec(routingMigration)
  const { rows } = await db.query('select * from fortnox_supplier_invoice_inbox where org_id=$1', [org])
  const existing = before.filter(row => row.org_id === org && row.source === 'fortnox' && row.external_id.startsWith('45001:'))
  assert.ok(existing.length > 0)
  assert.equal(rows.length, existing.length)
  assert.ok(rows.every(row => row.status === 'project' && row.project_case_id === project &&
    existing.some(invoice => invoice.id === row.supplier_invoice_id && invoice.revision === row.supplier_invoice_revision)))
  assert.deepEqual(await ledger(), before)
})

test('authorized exact matches route directly; unmatched and unsupported rows persist without duplicate ledger entries', async () => {
  const body = draft()
  const entry = await route('2101', body, { snapshot: { ...snapshot(body), rawPayload: { secret: 'unused' } } })
  assert.equal(entry.outcome, 'created')
  assert.equal(entry.status, 'project')
  assert.equal(entry.project_case_id, project)
  assert.equal(entry.supplier_invoice_revision, 1)
  assert.deepEqual(entry.snapshot, snapshot(body))
  assert.deepEqual(await route('2101', body), { ...entry, outcome: 'already_imported' })

  const unsupported = draft({ currency: 'EUR' })
  const staged = await route('2102', unsupported, { metadata: true, reason: 'unsupported_currency' })
  assert.equal(staged.outcome, 'project_metadata')
  assert.equal(staged.status, 'project')
  assert.equal(staged.supplier_invoice_id, null)
  assert.equal(staged.reason, 'unsupported_currency')
  const unmatched = draft()
  const waiting = await route('2103', unmatched, {
    metadata: true, caseId: null, projectNumber: '9999', snapshot: snapshot(unmatched, '9999'),
  })
  assert.equal(waiting.outcome, 'needs_review')
  assert.equal(waiting.status, 'review')
  assert.equal(waiting.reason, 'unmapped_project')
  assert.equal(waiting.supplier_invoice_id, null)
  const staleGuess = await route('2104', unsupported, { metadata: true, caseId: alternateProject })
  assert.equal(staleGuess.status, 'review')
  assert.equal(staleGuess.reason, 'project_mapping_changed')

  const created = await route('2105', unmatched, { metadata: true, caseId: null, reason: 'missing_project', projectNumber: null })
  const resolved = await route('2105', unmatched)
  assert.equal(resolved.id, created.id)
  assert.equal(resolved.revision, created.revision + 1)
  assert.equal(resolved.outcome, 'created')
  assert.equal(resolved.project_case_id, project)

  const probableDuplicate = await route('2106', body, { metadata: true, reason: 'balance' })
  assert.equal(probableDuplicate.status, 'review')
  assert.equal(probableDuplicate.reason, 'possible_duplicate')
  assert.equal(probableDuplicate.supplier_invoice_id, null)
})

test('detach preserves cost facts, attachments and identity, survives refetch, and records the explicit reattachment', async () => {
  const body = draft()
  const entry = await route('2110', body)
  const attachmentId = randomUUID()
  await db.query('select add_supplier_invoice_attachment($1,$2,$3,$4,$5,$6,$7,$8)', [
    org, admin, entry.supplier_invoice_id, attachmentId, 'faktura.pdf', 'application/pdf', 1234,
    `${org}/${entry.supplier_invoice_id}/${attachmentId}`,
  ])
  const detached = await move(entry, null)
  assert.equal(detached.status, 'review')
  assert.equal(detached.reason, 'detached')
  assert.equal(detached.project_case_id, null)
  assert.equal(detached.supplier_invoice_id, entry.supplier_invoice_id)
  assert.equal(detached.supplier_invoice_revision, 2)
  assert.equal(detached.manually_routed, true)
  assert.deepEqual(await route('2110', body), { ...detached, outcome: 'needs_review' })
  const detachedInvoice = (await ledger()).find(invoice => invoice.id === entry.supplier_invoice_id)
  assert.deepEqual(detachedInvoice.body, { ...body, allocations: [] })
  assert.equal(detachedInvoice.external_id, '45001:2110')
  const attachments = await db.query('select id from supplier_invoice_attachments where invoice_id=$1', [entry.supplier_invoice_id])
  assert.deepEqual(attachments.rows, [{ id: attachmentId }])
  await assert.rejects(move(entry, project), /FORTNOX_INBOX_STALE/)

  const reassigned = await move(detached, alternateProject)
  assert.equal(reassigned.status, 'project')
  assert.equal(reassigned.project_case_id, alternateProject)
  assert.equal(reassigned.supplier_invoice_id, entry.supplier_invoice_id)
  assert.deepEqual(await route('2110', body), { ...reassigned, outcome: 'already_imported' })
  const invoice = (await ledger()).find(row => row.id === entry.supplier_invoice_id)
  assert.equal(invoice.body.allocations[0].caseId, alternateProject)
  assert.equal(invoice.body.allocations[0].amountOre, body.netAmountOre)
  assert.equal(invoice.events, 4)
  const events = await db.query('select revision,previous_project_case_id,project_case_id,previous_allocations from fortnox_supplier_invoice_routing_events where inbox_id=$1 order by revision', [entry.id])
  assert.deepEqual(events.rows, [
    { revision: 2, previous_project_case_id: project, project_case_id: null, previous_allocations: body.allocations },
    { revision: 3, previous_project_case_id: null, project_case_id: alternateProject, previous_allocations: [] },
  ])
})

test('manual project assignment can create the invoice, while stale, duplicate or unsafe records stay under review', async () => {
  const body = draft()
  const options = { metadata: true, caseId: null, projectNumber: null, snapshot: snapshot(body, null) }
  const pending = await route('2120', body, options)
  await assert.rejects(move(pending, closedProject, { body }), /FORTNOX_PROJECT_UNAVAILABLE/)
  await assert.rejects(move(pending, foreignProject, { body }), /FORTNOX_PROJECT_UNAVAILABLE/)
  await assert.rejects(move(pending, project, { body: { ...body, netAmountOre: 100 } }), /FORTNOX_INBOX_SOURCE_MISMATCH/)
  const assigned = await move(pending, alternateProject, { body })
  assert.equal(assigned.project_case_id, alternateProject)
  assert.ok(assigned.supplier_invoice_id)
  const ledgerInvoice = (await ledger()).find(invoice => invoice.id === assigned.supplier_invoice_id)
  assert.equal(ledgerInvoice.body.allocations[0].caseId, alternateProject)
  assert.equal(ledgerInvoice.body.allocations[0].amountOre, body.netAmountOre)
  assert.equal(ledgerInvoice.external_id, '45001:2120')
  const duplicate = await route('2121', body, options)
  await assert.rejects(move(duplicate, alternateProject, { body }), /FORTNOX_INBOX_POSSIBLE_DUPLICATE/)
  const suspected = await route('2122', body, { ...options, reason: 'possible_duplicate' })
  await assert.rejects(move(suspected, alternateProject, { reason: 'details_unavailable' }), /FORTNOX_INBOX_POSSIBLE_DUPLICATE/)
})

test('routing changes require the active tenant, exact organization admin and unused billing source', async () => {
  const body = draft()
  const entry = await route('2130', body)
  await assert.rejects(route('2131', body, { user: member }), /ORG_ADMIN_REQUIRED/)
  await assert.rejects(move(entry, null, { user: member }), /ORG_ADMIN_REQUIRED/)
  await assert.rejects(move(entry, null, { tenant: '45002' }), /FORTNOX_IMPORT_CONNECTION_STALE/)
  await assert.rejects(move(entry, null, { version: 2 }), /FORTNOX_IMPORT_CONNECTION_STALE/)
  await assert.rejects(move(entry, null, { org: otherOrg, user: otherAdmin, tenant: '45002', version: 4 }), /FORTNOX_INBOX_NOT_FOUND/)
  const basis = randomUUID()
  await db.query("insert into action_case_invoice_basis(id,org_id,action_case_id,revision,body) values($1,$2,$3,1,'{}')", [basis, org, project])
  await db.query(`insert into supplier_invoice_basis_sources(org_id,invoice_id,allocation_id,action_case_id,basis_id,line_id,customer_net_ore,agreement,snapshot,created_by)
    values($1,$2,$3,$4,$5,$6,100000,'running','{}',$7)`, [org, entry.supplier_invoice_id, body.allocations[0].id, project, basis, randomUUID(), admin])
  await assert.rejects(move(entry, null), /INVOICE_SOURCE_IN_USE/)
  await db.query('delete from supplier_invoice_basis_sources where invoice_id=$1', [entry.supplier_invoice_id])
  await db.query(`insert into action_case_billing_supplier_claims(org_id,invoice_id,allocation_id,action_case_id,cost_id,snapshot)
    values($1,$2,$3,$4,$5,'{}')`, [org, entry.supplier_invoice_id, body.allocations[0].id, project, randomUUID()])
  await assert.rejects(move(entry, null), /INVOICE_SOURCE_IN_USE/)
  assert.deepEqual(await route('2130', body), { ...entry, outcome: 'already_imported' })
  const privileges = await db.query(`select
    has_table_privilege('authenticated','public.fortnox_supplier_invoice_inbox','SELECT') as client_read,
    has_table_privilege('service_role','public.fortnox_supplier_invoice_inbox','UPDATE') as direct_write,
    has_function_privilege('authenticated','public.move_fortnox_supplier_invoice(uuid,uuid,text,bigint,uuid,integer,uuid,jsonb,text)','EXECUTE') as client_move`)
  assert.deepEqual(privileges.rows, [{ client_read: false, direct_write: false, client_move: false }])
})

const syncSettings = 'select * from gizmo_fortnox_project_invoice_sync where org_id=$1 and case_id=$2'

async function setSync(enabled, expectedRevision, options = {}) {
  const { targetOrg = org, actor = admin, caseId = project, number = '3111', version = 3 } = options
  const result = await db.query('select set_gizmo_fortnox_project_invoice_sync($1,$2,$3,$4,$5,$6,$7) setting',
    [targetOrg, actor, caseId, number, version, expectedRevision, enabled])
  return result.rows[0].setting
}

async function dueSync(caseId = project, tenantOrg = org) {
  await db.query("update gizmo_fortnox_project_invoice_sync set next_run_at=clock_timestamp()-interval '10 minutes' where org_id=$1 and case_id=$2", [tenantOrg, caseId])
}

async function claimSync(limit = 1) {
  return (await db.query('select * from claim_gizmo_fortnox_project_invoice_sync($1)', [limit])).rows
}

async function routeSync(claim, number, body, data = snapshot(body), reason = null) {
  return (await db.query('select route_gizmo_fortnox_project_invoice_sync($1,$2,$3,$4,$5) result',
    [claim.lease_id, number, data, reason, body])).rows[0].result
}

async function finishSync(claim, counts = {}, error = null) {
  return (await db.query('select finish_gizmo_fortnox_project_invoice_sync($1,$2,$3) finished',
    [claim.lease_id, counts, error])).rows[0].finished
}

test('auto sync installation is repeatable, requires explicit opt-in, and gives expected Swedish local run times', async () => {
  await db.exec(syncMigration)
  await db.exec(syncMigration)
  assert.deepEqual(await claimSync(), [])
  assert.deepEqual((await db.query(syncSettings, [org, project])).rows, [])
  assert.equal((await db.query('select invoke_gizmo_fortnox_project_invoice_cron() request_id')).rows[0].request_id, null)
  await assert.rejects(db.query('select configure_gizmo_fortnox_project_invoice_cron()'), /FORTNOX_SYNC_CRON_EXTENSIONS_REQUIRED/)
  const times = await db.query(`select next_gizmo_fortnox_supplier_invoice_night('2026-12-07 01:59:00Z') winter,
    next_gizmo_fortnox_supplier_invoice_night('2026-07-07 01:01:00Z') summer,
    next_gizmo_fortnox_supplier_invoice_night('2026-03-29 00:00:00Z') dst`)
  assert.deepEqual(times.rows.map(Object.values).flat().map(x => x.toISOString()),
    ['2026-12-07T02:00:00.000Z', '2026-07-08T01:00:00.000Z', '2026-03-29T01:00:00.000Z'])
  const access = await db.query(`select
    has_function_privilege('authenticated','public.claim_gizmo_fortnox_project_invoice_sync(integer)','EXECUTE') as client_worker,
    has_function_privilege('service_role','public.gizmo_fortnox_invoice_cron_config()','EXECUTE') as service_secrets,
    has_table_privilege('service_role','public.gizmo_fortnox_project_invoice_sync','UPDATE') as direct_write`)
  assert.deepEqual(access.rows, [{ client_worker: false, service_secrets: false, direct_write: false }])
})

test('only an active administrator can opt in the current mapped project using CAS', async () => {
  await assert.rejects(setSync(true, 0, { actor: member }), /ORG_ADMIN_REQUIRED/)
  await assert.rejects(setSync(true, 0, { caseId: foreignProject }), /FORTNOX_PROJECT_UNAVAILABLE/)
  await assert.rejects(setSync(true, 0, { caseId: closedProject, number: '3112' }), /FORTNOX_PROJECT_UNAVAILABLE/)
  await assert.rejects(setSync(true, 0, { number: '1111' }), /FORTNOX_PROJECT_LINK_STALE/)
  await assert.rejects(setSync(true, 0, { version: 2 }), /FORTNOX_IMPORT_CONNECTION_STALE/)
  const enabled = await setSync(true, 0)
  assert.ok(enabled.enabled && enabled.revision === 1 && enabled.enabled_by === admin)
  assert.equal(enabled.lease_id, undefined)
  assert.deepEqual(await setSync(true, 1), enabled)
  await assert.rejects(setSync(false, 0), /FORTNOX_SYNC_STALE/)
  assert.deepEqual(await claimSync(), [])
})

test('cron configuration reuses installed task dispatcher Vault values and ties the target to an approved path', async () => {
  await db.exec(`
    create schema vault;
    create table vault.decrypted_secrets(name text,decrypted_secret text,updated_at timestamptz not null default now());
    insert into vault.decrypted_secrets(name,decrypted_secret) values
      ('hushub_task_followup_endpoint_url','https://fixture.invalid/api/cron/tasks/followup'),
      ('hushub_task_followup_cron_secret','synthetic-fixture-only');
  `)
  const [config] = (await db.query('select * from gizmo_fortnox_invoice_cron_config()')).rows
  assert.deepEqual(config, { endpoint: 'https://fixture.invalid/api/cron/fortnox/supplier-invoices', secret: 'synthetic-fixture-only' })
  await db.exec(`insert into vault.decrypted_secrets(name,decrypted_secret) values
    ('hushub_fortnox_supplier_invoice_cron_url','https://fixture.invalid/unknown')`)
  await assert.rejects(db.query('select * from gizmo_fortnox_invoice_cron_config()'), /FORTNOX_SYNC_VAULT_CONFIG_REQUIRED/)
})

test('only due enabled projects are claimed, with exact routing, unchanged detach and idempotent retry', async () => {
  await dueSync()
  await assert.rejects(claimSync(6), /FORTNOX_SYNC_INVALID/)
  const [claim, ...extra] = await claimSync(5)
  assert.deepEqual(extra, [])
  assert.deepEqual([claim.org_id, claim.tenant_id, claim.case_id, claim.project_number, claim.actor_id], [org, '45001', project, '3111', admin])
  assert.equal(claim.last_completed_at, null)
  assert.deepEqual(await claimSync(), [])
  const body = draft()
  await assert.rejects(routeSync(claim, '2500', body, snapshot(body, '3112')), /FORTNOX_SYNC_INVALID/)
  const entry = await routeSync(claim, '2501', body)
  assert.equal(entry.outcome, 'created')
  assert.equal(entry.project_case_id, project)
  const mixedDraft = draft()
  const mixed = await routeSync(claim, '2508', mixedDraft, snapshot(mixedDraft), 'mixed_projects')
  assert.deepEqual([mixed.status, mixed.project_case_id, mixed.supplier_invoice_id, mixed.reason, mixed.snapshot.projectNumber],
    ['review', null, null, 'mixed_projects', '3111'])
  const detached = await move(entry, null)
  assert.deepEqual(await routeSync(claim, '2501', body), { ...detached, outcome: 'needs_review' })
  const ledgerResult = (await ledger()).filter(row => row.external_id === '45001:2501')
  assert.equal(ledgerResult.length, 1)
  assert.deepEqual(ledgerResult[0].body.allocations, [])
  assert.equal(await finishSync(claim, { matched: 1, imported: 1 }), true)
  assert.equal(await finishSync(claim), false)
  const [reported] = (await db.query(syncSettings, [org, project])).rows
  assert.equal(reported.last_completed_at.toISOString(), claim.started_at.toISOString())
  assert.deepEqual(reported.last_counts, { matched: 1, imported: 1 })
  assert.equal(reported.last_error, null)
})

test('failure leaves checkpoint intact, and disable or remap invalidates an in-flight writer', async () => {
  await dueSync()
  const [failure] = await claimSync()
  assert.ok(failure.last_completed_at)
  await assert.rejects(finishSync(failure, { payload: 'unused' }), /FORTNOX_SYNC_INVALID/)
  await assert.rejects(finishSync(failure, JSON.stringify('unused')), /FORTNOX_SYNC_INVALID/)
  assert.equal(await finishSync(failure, { matched: 1, skipped: 1 }, 'FORTNOX_TIMEOUT'), true)
  const [reported] = (await db.query(syncSettings, [org, project])).rows
  assert.equal(reported.last_completed_at.toISOString(), failure.last_completed_at.toISOString())
  assert.equal(reported.last_error, 'FORTNOX_TIMEOUT')
  assert.ok(reported.next_run_at > reported.last_attempt_at)
  assert.deepEqual(await claimSync(), [])

  await dueSync()
  const [beforeDisable] = await claimSync()
  const paused = await setSync(false, 1)
  assert.equal(paused.enabled, false)
  assert.equal(paused.next_run_at, null)
  await assert.rejects(routeSync(beforeDisable, '2502', draft()), /FORTNOX_SYNC_STALE/)
  assert.equal(await finishSync(beforeDisable), false)

  await setSync(true, paused.revision)
  await dueSync()
  const [beforeRemap] = await claimSync()
  await db.query('select save_gizmo_fortnox_project_link($1,$2,$3,$4,$5,$6)', [org, admin, project, '3115', '3111', 3])
  await assert.rejects(routeSync(beforeRemap, '2503', draft()), /FORTNOX_SYNC_STALE/)
  assert.equal(await finishSync(beforeRemap), false)
  const [afterRemap] = (await db.query(syncSettings, [org, project])).rows
  assert.deepEqual([afterRemap.project_number, afterRemap.enabled, afterRemap.last_completed_at], ['3115', false, null])
})

test('connection changes, lost membership, closed projects and expired leases cannot write', async () => {
  const report = await setSync(true, 0, { targetOrg: otherOrg, actor: otherAdmin, caseId: foreignProject, version: 4 })
  assert.ok(report.enabled)
  await dueSync(foreignProject, otherOrg)
  const [staleVersion] = await claimSync()
  await db.query('update fortnox_connections set connection_version=5 where org_id=$1', [otherOrg])
  const body = draft({ allocations: [allocation(foreignProject)] })
  await assert.rejects(routeSync(staleVersion, '2504', body), /FORTNOX_IMPORT_CONNECTION_STALE/)
  assert.equal(await finishSync(staleVersion), false)
  const [staleReported] = (await db.query(syncSettings, [otherOrg, foreignProject])).rows
  assert.equal(staleReported.last_completed_at, null)
  assert.equal(staleReported.last_error, 'FORTNOX_SYNC_STALE')

  await dueSync(foreignProject, otherOrg)
  const [beforeExpiry] = await claimSync()
  await db.query("update gizmo_fortnox_project_invoice_sync set lease_until=clock_timestamp()-interval '30 seconds' where lease_id=$1", [beforeExpiry.lease_id])
  await assert.rejects(routeSync(beforeExpiry, '2505', body), /FORTNOX_SYNC_STALE/)
  const [newLease] = await claimSync()
  assert.notEqual(newLease.lease_id, beforeExpiry.lease_id)
  assert.equal(await finishSync(beforeExpiry), false)
  await db.query("update action_cases set status='cancelled' where id=$1", [foreignProject])
  await assert.rejects(routeSync(newLease, '2506', body), /FORTNOX_SYNC_STALE/)
  assert.equal(await finishSync(newLease), false)
  await dueSync(foreignProject, otherOrg)
  assert.deepEqual(await claimSync(), [])
  await db.query("update action_cases set status='in_progress' where id=$1", [foreignProject])
  const [beforeRevocation] = await claimSync()
  await db.query('update org_members set is_active=false where org_id=$1 and profile_id=$2', [otherOrg, otherAdmin])
  await assert.rejects(routeSync(beforeRevocation, '2507', body), /ORG_ADMIN_REQUIRED/)
  assert.equal(await finishSync(beforeRevocation), false)
  await dueSync(foreignProject, otherOrg)
  assert.deepEqual(await claimSync(), [])
})

async function queue(entries, options = {}) {
  const { rows } = await db.query('select queue_fortnox_supplier_invoices($1,$2,$3,$4,$5,$6) result',
    [options.org ?? org, options.user ?? admin, options.tenant ?? '45001', options.version ?? 3,
      JSON.stringify(entries), options.allowBeforeCutoff ?? false])
  return rows[0].result
}

test('company intake is repeatable and accepts unallocated, paid, foreign and cancelled invoices without ledger writes', async () => {
  const previousLedger = await ledger()
  await db.exec(companyQueueMigration)
  await db.exec(companyQueueMigration)

  const ordinary = draft({ invoiceDate: '2027-01-01', dueDate: '2027-01-31' })
  const payload = [
    { givenNumber: '3001', snapshot: { ...snapshot(ordinary, null), dueDate: ordinary.dueDate, balanceOre: 0,
      booked: true, paymentPending: false, extraField: 'do not persist' } },
    { givenNumber: '3002', snapshot: { ...snapshot(draft({ invoiceDate: '2027-01-02', currency: 'EUR' })),
      credit: true, cancelled: true, totalAmountOre: -10_000 } },
    { givenNumber: '3003', snapshot: { supplierName: 'Okänt datum' } },
  ]
  const result = await queue(payload)
  assert.deepEqual(result.map(({ givenNumber, outcome, entry }) => [
    givenNumber, outcome, entry.status, entry.project_case_id, entry.supplier_invoice_id, entry.reason,
  ]), payload.map(({ givenNumber }) => [givenNumber, 'queued', 'review', null, null, 'manual_review']))
  assert.equal(result[0].entry.snapshot.extraField, undefined)
  assert.equal(result[0].entry.snapshot.balanceOre, 0)
  assert.equal(result[0].entry.snapshot.booked, true)
  assert.equal(result[1].entry.snapshot.totalAmountOre, -10_000)
  assert.equal(result[1].entry.snapshot.credit, true)
  assert.equal(result[1].entry.snapshot.cancelled, true)
  assert.deepEqual(await queue(payload), result.map(row => ({ ...row, outcome: 'unchanged' })))

  const [changed] = await queue([{ ...payload[0], snapshot: { ...snapshot(ordinary), totalAmountOre: 128_000 } }])
  assert.equal(changed.outcome, 'updated')
  assert.equal(changed.entry.id, result[0].entry.id)
  assert.equal(changed.entry.revision, result[0].entry.revision + 1)
  assert.equal(changed.entry.snapshot.totalAmountOre, 128_000)
  assert.equal(changed.entry.snapshot.balanceOre, 0)
  assert.equal(changed.entry.snapshot.booked, true)
  assert.deepEqual(await ledger(), previousLedger)
})

test('company intake guards cutoff, stale authority and duplicate batches atomically', async () => {
  const valid = { givenNumber: '3004', snapshot: snapshot(draft({ invoiceDate: '2027-01-04' })) }
  const historical = { givenNumber: '3005', snapshot: snapshot(draft({ invoiceDate: '2026-12-31' })) }
  await assert.rejects(queue([valid, historical]), /INVOICE_INVALID/)
  await assert.rejects(queue([valid, valid]), /INVOICE_INVALID/)
  await assert.rejects(queue([{ ...valid, snapshot: { ...valid.snapshot, invoiceDate: '2027-02-31' } }]), /INVOICE_INVALID/)
  await assert.rejects(queue([valid], { user: member }), /ORG_ADMIN_REQUIRED/)
  await assert.rejects(queue([valid], { tenant: '45002' }), /FORTNOX_IMPORT_CONNECTION_STALE/)
  await assert.rejects(queue([valid], { version: 2 }), /FORTNOX_IMPORT_CONNECTION_STALE/)
  assert.deepEqual((await db.query("select id from fortnox_supplier_invoice_inbox where given_number in ('3004','3005')")).rows, [])
  const [savedHistorical] = await queue([historical], { allowBeforeCutoff: true })
  assert.equal(savedHistorical.entry.status, 'review')
  await db.exec("set request.jwt.claim.role='authenticated'")
  try { await assert.rejects(queue([valid]), /INVOICE_FORBIDDEN/) }
  finally { await db.exec("set request.jwt.claim.role='service_role'") }
  const signature = 'queue_fortnox_supplier_invoices(uuid,uuid,text,bigint,jsonb,boolean)'
  const { rows } = await db.query("select has_function_privilege('authenticated',$1,'EXECUTE') as allowed", [signature])
  assert.equal(rows[0].allowed, false)
})

test('company intake preserves a deliberate placement and protects queued invoices from historical project routing', async () => {
  const body = draft({ invoiceDate: '2027-01-05', dueDate: '2027-02-05' })
  const source = snapshot(body)
  const previousLedger = await ledger()
  const guard = await route('3006', body)
  assert.equal(guard.outcome, 'needs_review')
  assert.equal(guard.supplier_invoice_id, null)
  assert.equal(guard.project_case_id, null)
  assert.deepEqual(await ledger(), previousLedger)
  const placed = await move(guard, project, { body })
  const [unmodified] = await queue([{ givenNumber: '3006', snapshot: source }])
  assert.equal(unmodified.outcome, 'existing')
  assert.deepEqual(unmodified.entry, placed)

  const allocatedLedger = await ledger()
  const [changed] = await queue([{ givenNumber: '3006', snapshot: { ...source, totalAmountOre: 126_000 } }])
  assert.equal(changed.outcome, 'updated')
  assert.equal(changed.entry.status, 'project')
  assert.equal(changed.entry.project_case_id, project)
  assert.equal(changed.entry.supplier_invoice_id, placed.supplier_invoice_id)
  assert.equal(changed.entry.reason, 'source_changed')
  assert.deepEqual(await ledger(), allocatedLedger)

  const historical = draft({ invoiceDate: '2026-12-31', dueDate: '2027-01-31' })
  await queue([{ givenNumber: '3007', snapshot: snapshot(historical) }], { allowBeforeCutoff: true })
  assert.equal((await route('3007', historical)).outcome, 'needs_review')
  assert.deepEqual(await ledger(), allocatedLedger)
})

test('the legacy project sync queues dated 2027 invoices and cannot post them to project costs', async () => {
  await db.query('select save_gizmo_fortnox_project_link($1,$2,$3,$4,$5,$6)', [org, admin, project, '3111', '3115', 3])
  const current = (await db.query(syncSettings, [org, project])).rows[0]
  await setSync(true, current.revision)
  await dueSync()
  const [claim] = await claimSync()
  const previousLedger = await ledger()
  const invoice = draft({ invoiceDate: '2027-01-07', dueDate: '2027-02-07' })
  const entry = await routeSync(claim, '3008', invoice)
  assert.deepEqual([entry.outcome, entry.status, entry.project_case_id, entry.supplier_invoice_id],
    ['needs_review', 'review', null, null])
  assert.deepEqual(await ledger(), previousLedger)
  assert.equal(await finishSync(claim, { review: 1 }), true)
})

test('company intake review is independent of project placement and reopens on changed invoice totals', async () => {
  await db.exec(companyReviewMigration)
  await db.exec(companyReviewMigration)
  const body = draft({ invoiceDate: '2027-01-08', dueDate: '2027-02-08' })
  const source = snapshot(body)
  const [{ entry }] = await queue([{ givenNumber: '3009', snapshot: source }])
  const review = (revision, reviewed = true) => db.query(
    'select review_fortnox_supplier_invoice($1,$2,$3,$4,$5,$6,$7) result',
    [org, admin, '45001', 3, entry.id, revision, reviewed]).then(({ rows }) => rows[0].result)
  await assert.rejects(move(entry, project, { body }), /FORTNOX_INBOX_REVIEW_REQUIRED/)
  const reviewed = await review(entry.revision)
  assert.ok(reviewed.reviewed_at)
  assert.equal(reviewed.reviewed_by, admin)
  assert.equal(reviewed.status, 'review')
  assert.equal(reviewed.project_case_id, null)
  await assert.rejects(review(entry.revision), /FORTNOX_INBOX_STALE/)
  const [{ entry: paid }] = await queue([{ givenNumber: '3009', snapshot: { ...source, booked: true, balanceOre: 0 } }])
  assert.equal(paid.reviewed_at, reviewed.reviewed_at)
  const [{ entry: changed }] = await queue([{ givenNumber: '3009', snapshot: { ...source, totalAmountOre: 33_000 } }])
  assert.equal(changed.reviewed_at, null)
  assert.equal(changed.reviewed_by, null)
})

test('one atomic review creates only the approved project shares, including zero VAT and outside cost', async () => {
  const migration = sql('2026-12-19_03_fortnox_review_distribution')
  await db.exec(migration)
  await db.exec(migration)
  const body = draft({ invoiceDate: '2027-01-08', dueDate: '2027-02-08', vatAmountOre: 0 })
  const [{ entry }] = await queue([{ givenNumber: '3019', snapshot: { ...snapshot(body), booked: true, vatAmountOre: 0, balanceOre: 0 } }])
  assert.ok(!('balanceOre' in entry.snapshot))
  const [repeat] = await queue([{ givenNumber: '3019', snapshot: {
    ...snapshot(body), booked: true, vatAmountOre: 0, balanceOre: 50000, paymentPending: true,
  } }])
  assert.equal(repeat.entry.revision, entry.revision)
  assert.deepEqual(repeat.entry.snapshot, entry.snapshot)
  const first = { caseId: project, amountOre: 55123 }
  const second = { caseId: alternateProject, amountOre: 33877 }
  const outside = { caseId: null, amountOre: 11000 }
  const assign = (parts, user = admin, target = entry) => db.query(
    'select assign_reviewed_fortnox_invoice($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) result',
    [org, user, '45001', 3, target.id, target.revision, project, body, null, parts && JSON.stringify(parts)])
    .then(({ rows }) => rows[0].result)
  const parts = [first, second, outside]
  await assert.rejects(assign(parts, member), /ADMIN_REQUIRED|FORBIDDEN/)
  for (const bad of [closedProject, foreignProject]) {
    await assert.rejects(assign([first, { ...second, caseId: bad }, outside]), /FORTNOX_PROJECT_UNAVAILABLE/)
  }
  for (const bad of [[first, second], [first, first], [first, second, outside, outside],
    [first, second, { ...outside, amountOre: 11001 }], [first, { ...second, amountOre: 0 }, outside]]) {
    await assert.rejects(assign(bad), /INVOICE_ALLOCATION_INVALID/)
  }
  const before = (await db.query('select reviewed_at,revision from fortnox_supplier_invoice_inbox where id=$1', [entry.id])).rows[0]
  assert.deepEqual(before, { reviewed_at: null, revision: entry.revision })
  const routed = await assign(parts)
  assert.equal(routed.status, 'project')
  assert.equal(routed.reviewed_by, admin)
  await assert.rejects(assign(parts), /FORTNOX_INBOX_STALE/)
  await assert.rejects(move(routed, null), /FORTNOX_INBOX_SOURCE_MISMATCH/)
  const { rows } = await db.query('select i.body,e.snapshot from supplier_invoices i join supplier_invoice_events e on e.invoice_id=i.id where i.id=$1', [routed.supplier_invoice_id])
  assert.equal(rows.length, 1)
  assert.deepEqual(rows[0].snapshot, rows[0].body)
  assert.deepEqual(rows[0].body.allocations.map(({ caseId, amountOre }) => ({ caseId, amountOre })), [first,second])
  assert.equal(rows[0].body.projectExclusions[0].amountOre, outside.amountOre)
  assert.equal(rows[0].body.netAmountOre, body.netAmountOre)
  assert.equal(rows[0].body.vatAmountOre, 0)
  assert.equal(rows[0].body.reviewParts, undefined)
  assert.equal(rows[0].body.approvalStatus, 'registered')
  const [{ entry: single }] = await queue([{ givenNumber: '3020', snapshot: snapshot(draft({ invoiceDate: '2027-01-08' })) }])
  const response = await db.query('select assign_reviewed_fortnox_invoice($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) result',
    [org,admin,'45001',3,single.id,single.revision,project,null,'details_unavailable',null])
  assert.equal(response.rows[0].result.project_case_id, project)
})

test('a partial split stays in review, never posts cost and cannot overwrite a concurrent decision', async () => {
  const migration = sql('2026-12-19_04_fortnox_review_drafts')
  await db.exec(migration)
  await db.exec(migration)
  const body = draft({ invoiceDate: '2027-01-08' })
  const [{ entry }] = await queue([{ givenNumber: '3030', snapshot: { ...snapshot(body), booked: true } }])
  const outside = (rev) => db.query('select review_fortnox_supplier_invoice($1,$2,$3,$4,$5,$6,true) result',
    [org,admin,'45001',3,entry.id,rev]).then(({ rows }) => rows[0].result)
  const save = (rev, rows, user = admin) => db.query('select save_fortnox_review_draft($1,$2,$3,$4,$5,$6,$7) result',
    [org,user,'45001',3,entry.id,rev,rows && JSON.stringify(rows)]).then(({ rows }) => rows[0].result)
  const parts = [{ project, amount: '999,99' }, { project: '', amount: '' }]
  const reviewed = await outside(entry.revision)
  assert.ok(reviewed.reviewed_at)
  await assert.rejects(save(reviewed.revision, parts, member), /ADMIN_REQUIRED|FORBIDDEN/)
  await assert.rejects(save(reviewed.revision, [parts[0], { project: foreignProject, amount: '' }]), /FORTNOX_PROJECT_UNAVAILABLE/)
  const open = await save(reviewed.revision, null)
  assert.equal(open.reviewed_at, null)
  const draftRow = await save(open.revision, parts)
  assert.deepEqual(draftRow.review_draft, parts)
  assert.equal(draftRow.reviewed_at, null)
  assert.equal(draftRow.supplier_invoice_id, null)
  assert.equal(draftRow.project_case_id, null)
  assert.equal(draftRow.status, 'review')
  await assert.rejects(outside(open.revision), /FORTNOX_INBOX_STALE/)
  const final = await outside(draftRow.revision)
  assert.equal(final.review_draft, null)
  assert.ok(final.reviewed_at)
  await assert.rejects(save(draftRow.revision, parts), /FORTNOX_INBOX_STALE/)
  const pair = await queue(['3031','3032'].map(givenNumber => ({
    givenNumber, snapshot: { ...snapshot(draft({ invoiceDate: '2027-01-08' })), booked: true },
  })))
  const selected = pair.map(({ entry: { id, revision } }) => ({ id, revision })).sort((a,b) => a.id.localeCompare(b.id))
  const exclude = (items, user = admin) => db.query('select exclude_fortnox_review_batch($1,$2,$3,3,$4) result',
    [org,user,'45001',JSON.stringify(items)]).then(({ rows }) => rows[0].result)
  await assert.rejects(exclude(selected, member), /ADMIN_REQUIRED|FORBIDDEN/)
  await assert.rejects(exclude([selected[0], { ...selected[1], revision: 99 }]), /FORTNOX_INBOX_STALE/)
  const marked = await exclude(selected)
  assert.equal(marked.length, 2)
  assert.ok(marked.every(r => r.reviewed_at && !r.project_case_id && !r.supplier_invoice_id))
  await assert.rejects(exclude(selected), /FORTNOX_INBOX_STALE/)
})

const companyOptIn = (expected, enabled) => db.query(
  'select set_gizmo_fortnox_company_invoice_sync($1,$2,$3,$4,$5,$6) result',
  [org, admin, '45001', 3, expected, enabled]).then(({ rows }) => rows[0].result)
const claimCompany = () => db.query('select * from claim_gizmo_fortnox_company_invoice_sync()').then(({ rows }) => rows)
const companyPage = (claim, page, entries, more, totalPages, totalResources) => db.query(
  'select queue_gizmo_fortnox_company_invoice_sync_page($1,$2,$3,$4,$5,$6) result',
  [claim.lease_id, page, JSON.stringify(entries), more, totalPages, totalResources]).then(({ rows }) => rows[0].result)
const finishCompany = (claim, error = null) => db.query('select finish_gizmo_fortnox_company_invoice_sync($1,$2) result', [
  claim.lease_id, error,
]).then(({ rows }) => rows[0].result)
const companyRow = (givenNumber, invoiceDate) => ({
  givenNumber, snapshot: snapshot(draft({ invoiceDate }), null),
})

test('company sync opts in, guards date and connection, and resumes annual windows after a controlled yield', async () => {
  // Exercise the runtime clock without waiting until 2027 or skipping the cutoff.
  await db.exec(`create function public.company_sync_fixture_clock() returns timestamptz language sql as
    $$ select current_setting('fixture.fortnox_now')::timestamptz $$;`)
  const timeControlled = [companySyncMigration, newCountMigration, countReadMigration].join('\n').replaceAll('clock_timestamp()', 'public.company_sync_fixture_clock()')
  await db.exec(timeControlled)
  await db.exec(timeControlled)
  const { rows: [access] } = await db.query(`select
    has_column_privilege('service_role','public.gizmo_fortnox_company_invoice_sync','last_new_count','SELECT') as can_read,
    has_column_privilege('service_role','public.gizmo_fortnox_company_invoice_sync','last_new_count','UPDATE') as can_edit,
    has_column_privilege('service_role','public.gizmo_fortnox_company_invoice_sync','sweep_new_count','SELECT') as can_read_pending,
    has_column_privilege('authenticated','public.gizmo_fortnox_company_invoice_sync','last_new_count','SELECT') as member,
    has_column_privilege('anon','public.gizmo_fortnox_company_invoice_sync','last_new_count','SELECT') as anon`)
  assert.deepEqual(access, { can_read: true, can_edit: false, can_read_pending: false, member: false, anon: false })
  await db.exec("set fixture.fortnox_now='2026-12-30T12:00:00Z'")
  await dueSync()
  assert.deepEqual(await claimSync(), [])
  const { rows: legacyAccess } = await db.query(
    "select has_function_privilege('service_role','route_gizmo_fortnox_project_invoice_sync(uuid,text,jsonb,text,jsonb)','EXECUTE') allowed")
  assert.equal(legacyAccess[0].allowed, false)
  assert.deepEqual(await claimCompany(), [])
  const enabled = await companyOptIn(0, true)
  assert.equal(enabled.enabled, true)
  assert.equal(new Date(enabled.next_run_at).toISOString(), '2027-01-01T02:00:00.000Z')
  assert.deepEqual(await claimCompany(), [])
  await assert.rejects(companyOptIn(0, true), /FORTNOX_SYNC_STALE/)
  await db.exec("set fixture.fortnox_now='2028-01-08T02:01:00Z'")
  const [first] = await claimCompany()
  assert.ok(first.lease_id)
  assert.equal(first.actor_id, admin)
  assert.equal(first.connection_version, 3)
  assert.deepEqual(await claimCompany(), [])
  assert.deepEqual([first.sweep_from_date.toISOString().slice(0,10), first.sweep_to_date.toISOString().slice(0,10), first.page],
    ['2027-01-01','2027-12-31',1])
  await assert.rejects(companyPage(first, 1, [companyRow('3111', '2028-01-08')], true, 2, 2), /FORTNOX_SYNC_INVALID/)
  const initialRow = companyRow('3111', '2027-03-05')
  const initial = await companyPage(first, 1, [initialRow], true, 2, 2)
  assert.deepEqual([initial.completed,initial.reset,initial.page,initial.results[0].outcome], [false,false,2,'queued'])
  assert.ok(await finishCompany(first))
  const [resumed] = await claimCompany()
  assert.equal(resumed.page, 2)
  assert.equal(resumed.total_pages, 2)
  assert.equal(resumed.total_resources, 2)
  const moved = await companyPage(resumed, 2, [initialRow], false, 2, 2)
  assert.deepEqual([moved.reset,moved.completed,moved.page], [true,false,1])
  assert.deepEqual(await claimCompany(), [])
  await db.exec("set fixture.fortnox_now='2028-01-08T02:12:00Z'")
  const [retry] = await claimCompany()
  assert.equal(retry.page, 1)
  assert.equal((await companyPage(retry, 1, [initialRow], true, 2, 2)).results[0].outcome, 'unchanged')
  assert.ok(await finishCompany(retry, 'FORTNOX_SYNC_PAGE_CHANGED'))
  await db.exec("set fixture.fortnox_now='2028-01-08T02:23:00Z'")
  const [reset] = await claimCompany()
  assert.equal(reset.page, 1)
  assert.equal(reset.total_pages, null)
  assert.equal((await companyPage(reset, 1, [initialRow], true, 2, 2)).results[0].outcome, 'unchanged')
  const next = await companyPage(reset, 2, [companyRow('3112', '2027-02-08')], false, 2, 2)
  assert.deepEqual([next.sweepFromDate,next.sweepToDate,next.page,next.completed], ['2028-01-01','2028-01-08',1,false])
  await db.query('update fortnox_connections set connection_version=4 where org_id=$1', [org])
  await assert.rejects(companyPage(reset, 1, [], false, 0, 0), /FORTNOX_IMPORT_CONNECTION_STALE/)
  assert.ok(await finishCompany(reset, 'FORTNOX_IMPORT_CONNECTION_STALE'))
  await db.exec("set fixture.fortnox_now='2028-01-08T02:55:00Z'")
  const [newConnection] = await claimCompany()
  assert.equal(newConnection.page, 1)
  assert.equal(newConnection.connection_version, 4)
  assert.equal(newConnection.total_pages, null)
  assert.equal((await companyPage(newConnection, 1, [initialRow], false, 1, 1)).completed, false)
  const completed = await companyPage(newConnection, 1, [], false, 0, 0)
  assert.deepEqual([completed.completed,completed.page], [true,null])
  const [current] = (await db.query('select * from gizmo_fortnox_company_invoice_sync where org_id=$1', [org])).rows
  assert.equal(Number(current.last_new_count), 0, 'previous connection is not part of this run')
  assert.equal(current.last_completed_at.toISOString(), '2028-01-08T02:55:00.000Z')
  assert.equal(current.lease_id, null)
  assert.equal(current.last_error, null)
})

test('December cutover accepts only booked invoices and historical rows on mapped projects', async () => {
  const migration = bookedCutoverMigration.replaceAll('clock_timestamp()', 'public.company_sync_fixture_clock()')
  const previousLedger = await ledger()
  await db.exec(migration)
  await db.exec(migration)
  await db.query('update fortnox_connections set connection_version=3 where org_id=$1', [org])
  const row = (givenNumber, invoiceDate, projectNumber = null, booked = true) => ({
    givenNumber,
    snapshot: { ...snapshot(draft({ invoiceDate }), projectNumber), booked },
  })

  await assert.rejects(queue([row('3900', '2026-11-30')]), /INVOICE_INVALID/)
  await assert.rejects(queue([row('3901', '2026-11-30')], { allowBeforeCutoff: true }), /INVOICE_INVALID/)
  await assert.rejects(queue([row('3902', '2026-12-01', '3111')], { allowBeforeCutoff: true }), /INVOICE_INVALID/)
  await assert.rejects(queue([row('3903', '2026-11-30', '3112')], { allowBeforeCutoff: true }), /INVOICE_INVALID/)
  await assert.rejects(queue([row('3904', '2026-11-30', '3111', false)], { allowBeforeCutoff: true }), /INVOICE_INVALID/)
  const [historic] = await queue([row('3905', '2026-11-30', '3111')], { allowBeforeCutoff: true })
  assert.deepEqual([historic.outcome, historic.entry.status, historic.entry.project_case_id], ['queued', 'review', null])

  const payload = [
    row('3906', '2026-12-01'),
    row('3907', '2026-12-02', null, false),
    row('3908', '2026-12-03', null, null),
    row('3909', ''),
    row('3910', '2026-12-04', null, 'true'),
  ]
  const [december, ...unexpected] = await queue(payload)
  assert.deepEqual(unexpected, [])
  assert.deepEqual([december.givenNumber, december.outcome, december.entry.snapshot.booked], ['3906', 'queued', true])
  assert.equal((await queue(payload))[0].outcome, 'unchanged')
  assert.deepEqual((await db.query("select given_number from fortnox_supplier_invoice_inbox where given_number in ('3907','3908','3909','3910')")).rows, [])
  const { rows } = await db.query(`select has_function_privilege('service_role',
    'public.route_fortnox_supplier_invoice(uuid,uuid,text,bigint,text,text,jsonb,text,uuid,jsonb)', 'EXECUTE') as legacy_allowed`)
  assert.equal(rows[0].legacy_allowed, false)
  assert.deepEqual(await ledger(), previousLedger)
})

test('December nightly reconciliation counts withheld rows and resumes at the next calendar year', async () => {
  await db.exec("set fixture.fortnox_now='2026-12-14T12:00:00Z'")
  const { rows: [current] } = await db.query('select revision from gizmo_fortnox_company_invoice_sync where org_id=$1', [org])
  const disabled = await companyOptIn(current.revision, false)
  const enabled = await companyOptIn(disabled.revision, true)
  assert.equal(new Date(enabled.next_run_at).toISOString(), '2026-12-15T02:00:00.000Z')
  assert.deepEqual(await claimCompany(), [])
  await db.exec("set fixture.fortnox_now='2027-01-03T02:01:00Z'")
  const [first] = await claimCompany()
  assert.deepEqual([first.sweep_from_date.toISOString().slice(0,10), first.sweep_to_date.toISOString().slice(0,10)],
    ['2026-12-01', '2026-12-31'])
  const unbooked = companyRow('3911', '2026-12-02')
  const result = await companyPage(first, 1, [unbooked], true, 2, 2)
  assert.deepEqual([result.page, result.reset, result.results], [2, false, []])
  assert.ok(await finishCompany(first))
  const [resumed] = await claimCompany()
  assert.deepEqual([resumed.page, resumed.total_resources], [2, 2])
  const booked = companyRow('3912', '2026-12-03')
  booked.snapshot.booked = true
  const next = await companyPage(resumed, 2, [booked], false, 2, 2)
  assert.deepEqual([next.sweepFromDate, next.sweepToDate, next.page, next.completed, next.results[0].outcome],
    ['2027-01-01', '2027-01-03', 1, false, 'queued'])
  const counters = async () => (await db.query('select sweep_new_count::int as pending, last_new_count::int as previous from gizmo_fortnox_company_invoice_sync where org_id=$1', [org])).rows[0]
  assert.deepEqual(await counters(), { pending: 1, previous: 0 })
  const january = companyRow('3913', '2027-01-02')
  january.snapshot.booked = true
  const finished = await companyPage(resumed, 1, [january], false, 1, 1)
  assert.equal(finished.completed, true)
  assert.deepEqual(await counters(), { pending: null, previous: 2 })
  await db.exec("set fixture.fortnox_now='2027-01-04T02:01:00Z'")
  const [following] = await claimCompany()
  await companyPage(following, 1, [booked], false, 1, 1)
  await companyPage(following, 1, [january], false, 1, 1)
  assert.deepEqual(await counters(), { pending: null, previous: 0 })
})

test('archive is private, opt-in and insert-only; retry leases cannot replace a saved original', async () => {
  await db.exec('alter table fortnox_connections add column connected_by_profile_id uuid')
  const migration = sql('2026-12-19_05_fortnox_original_archive')
  await db.exec(migration)
  await db.exec(migration)
  const claim = () => db.query('select * from claim_fortnox_invoice_archive()').then(({ rows }) => rows)
  const finish = (job, files, done) => db.query('select finish_fortnox_invoice_archive($1,$2,$3,$4)',
    [job.lease_id, job.connection_version, JSON.stringify(files), done])
  const jobs = () => db.query('select * from fortnox_invoice_archive').then(({ rows }) => rows)
  assert.equal((await db.query("select public from storage.buckets where id='fortnox-invoice-originals'")).rows[0].public, false)
  assert.equal((await db.query("select has_table_privilege('authenticated','fortnox_invoice_archive','select') as allowed")).rows[0].allowed, false)
  const item = { givenNumber: '4301', snapshot: { ...snapshot(draft({ invoiceDate: '2027-01-08' })), booked: true } }
  await queue([{ ...item, givenNumber: '4300' }])
  await db.query("insert into fortnox_invoice_archive_enabled(org_id,tenant_id) values ($1,'45001')", [org])
  assert.deepEqual(await jobs(), [])
  const [{ entry }] = await queue([item])
  await queue([item])
  assert.equal((await jobs()).length, 1)
  assert.deepEqual(await claim(), [])
  await db.query("update fortnox_connections set connected_by_profile_id=$2, granted_scopes=array['supplierinvoice','connectfile','archive'] where org_id=$1", [org,admin])
  const [first] = await claim()
  assert.equal(first.inbox_id, entry.id)
  assert.deepEqual(await claim(), [])
  await assert.rejects(finish(first, [], true), /INVOICE_INVALID/)
  await finish(first, [], false)
  assert.deepEqual(await claim(), [])
  const retry = () => db.exec("update fortnox_invoice_archive set next_attempt_at=now()")
  await retry()
  const [second] = await claim()
  const file = { id: 'pdf-1', name: 'Underlag.pdf', size: 95, contentType: 'application/pdf', digest: 'c'.repeat(64) }
  await assert.rejects(finish(first, [file], true), /FORTNOX_ARCHIVE_STALE/)
  await finish(second, [file], false)
  await retry()
  const [third] = await claim()
  assert.deepEqual(third.files, [file])
  const saveDetail = d => db.query('select store_fortnox_invoice_detail($1,$2,$3)', [third.lease_id, third.connection_version, d])
  const detail = { ...item.snapshot, givenNumber: item.givenNumber, vatAmountOre: 25000, roundingOre: 50, cancelled: false, credit: false }
  await assert.rejects(saveDetail({ ...detail, totalAmountOre: 4 }), /FORTNOX_INBOX_SOURCE_MISMATCH/)
  await assert.rejects(saveDetail({ ...detail, balanceOre: 4 }), /FORTNOX_INBOX_SOURCE_MISMATCH/)
  await saveDetail(detail)
  await assert.rejects(finish(third, [file], true), /INVOICE_INVALID/)
  await finish(third, [{ ...file, id: 'pdf-2' }], true)
  await queue([item])
  assert.deepEqual(await claim(), [])
  const [result] = await jobs()
  assert.equal(result.files.length, 2)
  assert.ok(result.completed_at)
  assert.equal(result.next_attempt_at, null)
  const body = draft({ ...item.snapshot, netAmountOre: item.snapshot.totalAmountOre - 25000 - 50, vatAmountOre: 25000 })
  delete body.totalAmountOre
  delete body.projectNumber
  delete body.booked
  const assign = b => db.query('select assign_reviewed_fortnox_invoice($1,$2,$3,3,$4,$5,$6,$7,null,null) result',
    [org,admin,'45001',entry.id,entry.revision,project,b]).then(({ rows }) => rows[0].result)
  await assert.rejects(assign({ ...body, netAmountOre: body.netAmountOre + 50 }), /FORTNOX_INBOX_SOURCE_MISMATCH/)
  const routed = await assign(body)
  assert.ok(routed.supplier_invoice_id)
  const invoice = (await db.query('select body from supplier_invoices where id=$1', [routed.supplier_invoice_id])).rows[0].body
  assert.equal(invoice.allocations[0].amountOre, body.netAmountOre)
  const enable = (tenant, existing) => db.query('select enable_fortnox_invoice_archive($1,$2,$3) as count', [org,tenant,existing])
  await assert.rejects(enable('45002',true), /FORTNOX_IMPORT_CONNECTION_STALE/)
  assert.equal((await enable('45001',false)).rows[0].count, 0)
  assert.ok((await enable('45001',true)).rows[0].count > 0)
  assert.equal((await enable('45001',true)).rows[0].count, 0)
  const saved = (await db.query('select import_detail,revision from fortnox_supplier_invoice_inbox where id=$1',[entry.id])).rows[0]
  assert.deepEqual(saved, { import_detail: detail, revision: routed.revision })
})

test('signed Fortnox purchases and returns balance per project without rewriting the original', async () => {
  const script = sql('2026-12-19_06_signed_invoice_shares')
  await db.exec(script)
  await db.exec(script)
  async function review(givenNumber, total, vat, parts) {
    const body = draft({ invoiceDate: '2027-01-08', dueDate: '2027-02-08', netAmountOre: Math.abs(total - vat),
      vatAmountOre: Math.abs(vat), documentKind: total < 0 ? 'credit' : 'invoice' })
    const summary = { ...snapshot(body), booked: true, totalAmountOre: total, vatAmountOre: vat, cancelled: false, credit: null }
    const [{ entry }] = await queue([{ givenNumber, snapshot: summary }])
    const detail = { ...summary, givenNumber, roundingOre: 0 }
    await db.query('update fortnox_supplier_invoice_inbox set import_detail=$1 where id=$2', [detail, entry.id])
    const assign = (draft, shares) => db.query('select assign_reviewed_fortnox_invoice($1,$2,$3,3,$4,$5,$6,$7,null,$8) result',
      [org,admin,'45001',entry.id,entry.revision,project,draft,shares && JSON.stringify(shares)]).then(r=>r.rows[0].result)
    await assert.rejects(assign({ ...body, documentKind: total < 0 ? 'invoice' : 'credit' }, parts), /SOURCE_MISMATCH/)
    if (parts) await assert.rejects(assign(body, parts.map((p,n)=>n ? p : {...p,amountOre:p.amountOre+1})), /ALLOCATION_INVALID/)
    const { supplier_invoice_id: id } = await assign(body, parts)
    return (await ledger()).find(row=>row.id === id)
  }
  const split = (first,second) => [{caseId:project,amountOre:first},{caseId:alternateProject,amountOre:second}]
  const purchase = await review('4501',625000,125000,split(800000,-300000))
  assert.deepEqual(purchase.body.allocations.map(a=>a.amountOre),[800000,-300000])
  const context = async (target, user = admin) => (await db.query('select project_supplier_invoice_context($1,$2,$3) ctx', [org,target,user])).rows[0].ctx
  assert.equal((await context(project)).invoiceImports[purchase.id].grossOre,625000)
  assert.equal((await context(alternateProject)).invoiceImports[purchase.id].givenNumber,'4501')
  assert.equal((await context(project, member)).invoiceImports[purchase.id],undefined)
  const credit = await review('4502',-625000,-125000,split(300000,-800000))
  assert.equal(credit.body.documentKind,'credit')
  assert.deepEqual(credit.body.allocations.map(a=>a.amountOre),[-300000,800000])
  const simple = await review('4503',-100000,0,null)
  assert.equal(simple.body.allocations[0].amountOre,100000)
  const outside = await review('4504',500000,0,[{caseId:project,amountOre:800000},{caseId:null,amountOre:-300000}])
  assert.equal(outside.body.projectExclusions[0].amountOre,-300000)
  const save = (row, changes,user=admin) => db.query('select write_supplier_invoice($1,$2,$3,$4,$5)',
    [org,user,row.id,row.revision,{...row.body,...changes}])
  const [a,b]=purchase.body.allocations
  await assert.rejects(save(purchase,{supplierName:'Different'}),/EXTERNAL_READ_ONLY/)
  await assert.rejects(save(purchase,{allocations:[{...a,amountOre:700000},{...b,amountOre:-200000}]}),/ALLOCATION_INVALID/)
  const allocations=[{...a,amountOre:900000},{...allocation(),amountOre:-100000},b]
  await assert.rejects(save(purchase,{allocations},member),/EXTERNAL_READ_ONLY|FORBIDDEN/)
  await save(purchase,{allocations})
  const updated=(await ledger()).find(r=>r.id===purchase.id)
  assert.deepEqual(updated.body.allocations,allocations)
  assert.equal(updated.body.netAmountOre,500000)
  assert.equal(updated.events,2)
})

test('reassign, split and bulk review keep one original and protect allocations, drafts and stale choices', async () => {
  const migration = sql('2026-12-20_01_fortnox_batch_review_choices')
  await db.exec(migration)
  await db.exec(migration)
  const inbox = async n => (await db.query("select * from fortnox_supplier_invoice_inbox where tenant_id='45001' and given_number=$1",[n])).rows[0]
  const read = async e => (await ledger()).find(r => r.id === e.supplier_invoice_id)
  const batch = (rows, outside, user = admin) => db.query('select review_fortnox_invoice_batch($1,$2,$3,3,$4,$5) result',
    [org,user,'45001',JSON.stringify(rows.map(e => ({ id:e.id, revision:e.revision,
      projectCaseId:e.project_case_id, invoiceRevision:e.supplier_invoice_revision }))),outside]).then(r=>r.rows[0].result)
  const edit = (e, parts, draft = null, user = admin) => db.query(
    'select revise_fortnox_project_choice($1,$2,$3,3,$4,$5,$6,$7,$8,false) result', [org,user,'45001',
      e.id,e.revision,e.supplier_invoice_revision,parts && JSON.stringify(parts),draft && JSON.stringify(draft)]).then(r=>r.rows[0].result)
  const simple = await inbox('4503')
  const original = await read(simple)
  const other = await inbox('4504')
  const sorted = [simple, other].sort((a,b) => a.id.localeCompare(b.id))
  const before = await read(sorted[0])
  await assert.rejects(batch(sorted, true, member), /ADMIN_REQUIRED|FORBIDDEN/)
  await assert.rejects(batch([sorted[0],{...sorted[1],revision:99}],true),/INBOX_STALE/)
  assert.deepEqual(await read(sorted[0]), before)
  assert.equal((await inbox(sorted[0].given_number)).revision,sorted[0].revision)
  const partial = [{project,amount:'-700'},{project:'',amount:''}]
  const changed = [{caseId:alternateProject,amountOre:-100000}]
  await assert.rejects(edit(simple,changed,null,member), /ADMIN_REQUIRED|FORBIDDEN/)
  await assert.rejects(edit(simple,[{caseId:foreignProject,amountOre:-100000}]), /PROJECT_UNAVAILABLE/)
  await assert.rejects(edit(simple,[{caseId:project,amountOre:-99999}]), /ALLOCATION_INVALID/)
  const moved = await edit(simple,changed)
  assert.equal(moved.project_case_id,alternateProject)
  assert.equal((await read(moved)).body.allocations[0].caseId,alternateProject)
  const unfinished = await edit(moved,null,partial)
  assert.equal(unfinished.status,'review')
  assert.equal(unfinished.reviewed_at,null)
  assert.deepEqual(unfinished.review_draft,partial)
  assert.deepEqual((await read(unfinished)).body.allocations,[])
  await assert.rejects(batch([unfinished],true),/INBOX_STALE/)
  await assert.rejects(edit(unfinished,[{caseId:project,amountOre:-70000},{caseId:alternateProject,amountOre:-29999}]), /ALLOCATION_INVALID/)
  const split = await edit(unfinished,[{caseId:project,amountOre:-70000},{caseId:alternateProject,amountOre:-30000}])
  assert.equal(split.review_draft,null)
  assert.equal(split.supplier_invoice_id,original.id)
  assert.deepEqual((await read(split)).body.allocations.map(r=>r.amountOre),[70000,30000])
  const marked = await batch([split,other],true)
  assert.ok(marked.every(r=>r.status==='review' && r.reviewed_at && !r.project_case_id))
  assert.deepEqual((await read(split)).body,{...original.body,allocations:[]})
  const returned = await batch(marked,false)
  assert.ok(returned.every(r=>!r.reviewed_at && !r.project_case_id && r.status==='review'))
  const again = await edit(returned.find(e=>e.id===split.id),changed)
  assert.equal(again.supplier_invoice_id,original.id)
  assert.equal((await read(again)).body.allocations[0].amountOre,100000)
  const allocated = await inbox('4501')
  await assert.rejects(batch([allocated],true),/SOURCE_MISMATCH/)
  await assert.rejects(edit({...allocated,supplier_invoice_revision:(await read(allocated)).revision},changed),/SOURCE_MISMATCH/)
  const pair = await queue(['4701','4702'].map(givenNumber => ({
    givenNumber, snapshot: { ...snapshot(draft({ invoiceDate:'2027-01-08' })), booked:true },
  })))
  const fresh = await batch(pair.map(({entry})=>entry),true)
  assert.ok(fresh.every(r=>r.reviewed_at && !r.supplier_invoice_id))
  assert.ok((await batch(fresh,false)).every(r=>!r.reviewed_at))
})

test('explicit unlock restarts only one invoice; billing, history, revisions and original are protected', async () => {
  const migration = sql('2026-12-20_02_fortnox_unlock_distribution')
  await db.exec(migration)
  await db.exec(migration)
  const entry = (await db.query("select * from fortnox_supplier_invoice_inbox where tenant_id='45001' and given_number='4501'")).rows[0]
  const all = await ledger()
  const old = all.find(i => i.id === entry.supplier_invoice_id)
  const unlock = (user = admin, rev = old.revision, version = entry.revision) =>
    db.query('select unlock_fortnox_invoice_distribution($1,$2,$3,3,$4,$5,$6) result',
      [org,user,'45001',entry.id,version,rev]).then(r => r.rows[0].result)
  await assert.rejects(unlock(member), /ADMIN_REQUIRED|FORBIDDEN/)
  await assert.rejects(unlock(admin, old.revision - 1), /INBOX_STALE/)
  await assert.rejects(unlock(admin, old.revision, entry.revision + 1), /INBOX_STALE/)
  const row = old.body.allocations[0]
  const basis = randomUUID()
  await db.query("insert into action_case_invoice_basis(id,org_id,action_case_id,revision,body) values($1,$2,$3,1,'{}')", [basis,org,project])
  await db.query(`insert into supplier_invoice_basis_sources(org_id,invoice_id,allocation_id,action_case_id,basis_id,line_id,customer_net_ore,agreement,snapshot,created_by)
    values($1,$2,$3,$4,$5,$6,100000,'running','{}',$7)`, [org,old.id,row.id,project,basis,randomUUID(),admin])
  await assert.rejects(unlock(), /INVOICE_SOURCE_IN_USE/)
  await db.query('delete from supplier_invoice_basis_sources where invoice_id=$1', [old.id])
  await db.query(`insert into action_case_billing_supplier_claims(org_id,invoice_id,allocation_id,action_case_id,cost_id,snapshot)
    values($1,$2,$3,$4,$5,'{}')`, [org,old.id,row.id,project,randomUUID()])
  await assert.rejects(unlock(), /INVOICE_SOURCE_IN_USE/)
  await db.query('delete from action_case_billing_supplier_claims where invoice_id=$1', [old.id])
  assert.deepEqual(await ledger(), all)
  const reset = await unlock()
  assert.equal(reset.status, 'review')
  assert.equal(reset.reviewed_at, null)
  assert.equal(reset.project_case_id, null)
  assert.equal(reset.supplier_invoice_id, old.id)
  assert.deepEqual(reset.import_detail, entry.import_detail)
  const after = await ledger()
  assert.deepEqual(after.filter(i => i.id !== old.id), all.filter(i => i.id !== old.id))
  assert.deepEqual(after.find(i => i.id === old.id).body, {...old.body, allocations:[], approvalStatus:'registered'})
  const history = await db.query('select previous_allocations from fortnox_supplier_invoice_routing_events where inbox_id=$1 and revision=$2',[entry.id,reset.revision])
  assert.deepEqual(history.rows[0].previous_allocations, old.body.allocations)
  await assert.rejects(unlock(), /INBOX_STALE/)
  const result = await db.query('select revise_fortnox_project_choice($1,$2,$3,3,$4,$5,$6,$7,null,false) result',
    [org,admin,'45001',entry.id,reset.revision,reset.supplier_invoice_revision,JSON.stringify([{ caseId:alternateProject,amountOre:old.body.netAmountOre }])])
  assert.equal(result.rows[0].result.project_case_id, alternateProject)
  assert.equal(result.rows[0].result.supplier_invoice_id, old.id)
})

test('adding the Other target after Fortnox routing preserves existing invoices and signed allocations', async () => {
  const before = await ledger()
  const migration = sql('2026-12-23_01_supplier_other_target')
  await db.exec(migration)
  await db.exec(migration)
  assert.deepEqual(await ledger(), before)
})
