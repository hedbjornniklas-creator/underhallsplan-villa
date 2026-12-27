import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import * as crypto from 'node:crypto'
import ts from 'typescript'
import * as domain from '../src/lib/supplier-invoices/domain.ts'

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const context = { orgId: id(1), userId: id(2) }
const path = 'src/lib/supplier-invoices'
const search = { fromDate: '2026-02-01', toDate: '2026-02-28', projectNumber: '3111', connectionVersion: 4, organizationId: context.orgId }
const source = (changes = {}) => ({ GivenNumber: '1001', SupplierName: 'Leverantör AB', SupplierNumber: '17',
  InvoiceNumber: 'F10', InvoiceDate: '2026-02-03', DueDate: '2026-03-03', Project: '3111', Currency: 'SEK',
  Total: '1250.00', VAT: 250, Balance: '1250', Booked: true, Cancelled: false, Credit: false, ...changes })

function load(file, dependencies) {
  const output = ts.transpileModule(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const mod = { exports: {} }
  new Function('require', 'module', 'exports', output)((name) => {
    if (Object.hasOwn(dependencies, name)) return dependencies[name]
    throw new Error(`Unexpected import: ${name}`)
  }, mod, mod.exports)
  return mod.exports
}

const contracts = load(`${path}/fortnoxImportContracts.ts`, {})
const importDomain = load(`${path}/fortnoxImportDomain.ts`, { './domain': domain, './fortnoxImportContracts': contracts })
const inboxStorage = load(`${path}/fortnoxInboxStorage.ts`, { './domain': domain, './fortnoxImportDomain': importDomain })
const local = (changes = {}, row = {}) => ({ id: id(8), source: 'manual', external_id: null, body: {
  invoiceNumber: 'F10', invoiceDate: '2026-02-03', dueDate: '2026-03-03', supplierName: 'Leverantör AB', currency: 'SEK',
  documentKind: 'invoice', netAmountOre: 100000, vatAmountOre: 25000, allocations: [{ caseId: id(3) }], notes: '', ...changes,
}, ...row })

function harness(initial = {}) {
  const options = { ...initial }
  const calls = [], queries = [], details = []
  const db = {
    from(table) {
      if (table === 'fortnox_connections') return {
        select() { return this }, eq() { return this }, not() { return this }, contains() { return this },
        maybeSingle() { return { data: { tenant_id: '89', connection_version: 4 }, error: null } },
      }
      if (table === 'gizmo_fortnox_project_invoice_sync') return {
        select() { return this }, eq() { return this }, order() { return this },
        range() { return { data: options.settings ?? [], error: null } },
      }
      if (table === 'fortnox_supplier_invoice_inbox') return {
        select() { return this },
        eq(field, value) {
          if (options.reviewEntry && (field === 'id' || field === 'status')) assert.equal(options.reviewEntry[field], value)
          else assert.ok(field === 'org_id' ? value === context.orgId : field === 'tenant_id' && value === '89')
          return this
        },
        maybeSingle() { return { data: options.reviewEntry } },
        in(field, values) {
          assert.equal(field, 'given_number')
          return { data: (options.inbox ?? []).filter((entry) => values.includes(entry.given_number)), error: null }
        },
      }
      assert.equal(table, 'supplier_invoices')
      return {
        select() { return this },
        eq(field, value) { assert.deepEqual([field, value], ['org_id', context.orgId]); return this },
        order(field) { assert.equal(field, 'id'); return this },
        range(a, b) { return { data: (options.ledger ?? []).slice(a, b + 1), error: null } },
      }
    },
    async rpc(name, payload) {
      calls.push({ name, payload })
      if (name === 'claim_gizmo_fortnox_project_invoice_sync') {
        return { data: options.claims ?? [], error: null }
      }
      if (name === 'route_gizmo_fortnox_project_invoice_sync') {
        return { data: { outcome: payload.p_reason === 'mixed_projects' || payload.p_reason === 'possible_duplicate'
          ? 'needs_review' : payload.p_body ? 'created' : 'project_metadata' }, error: null }
      }
      if (name === 'finish_gizmo_fortnox_project_invoice_sync') return { data: options.finish ?? true, error: null }
      if (name === 'queue_fortnox_supplier_invoices') return { data: payload.p_invoices.map(({ givenNumber, snapshot }) => ({
        givenNumber, outcome: 'queued',
        entry: { id: id(9), given_number: givenNumber, status: 'review', project_case_id: null, supplier_invoice_id: null, revision: 1, snapshot },
      })), error: null }
      return { data: options.result ?? {
        id: id(9), given_number: payload.p_given_number, status: payload.p_expected_project_case_id ? 'project' : 'review',
        project_case_id: payload.p_expected_project_case_id, supplier_invoice_id: payload.p_body ? id(4) : null,
        snapshot: payload.p_snapshot, reason: payload.p_reason, revision: 1,
        outcome: payload.p_body ? 'created' : payload.p_expected_project_case_id ? 'project_metadata' : 'needs_review',
      }, error: null }
    },
  }
  const dependencies = {
    'server-only': {}, 'node:crypto': crypto,
    '@/lib/fortnox/server': {
      getFortnoxSupplierInvoiceAccess: async (orgId) => {
        assert.equal(orgId, context.orgId)
        if (options.backgroundOnly) throw new Error('interactive auth used for background processing')
        return { tenantId: '89', profileId: options.actor ?? context.userId, accessToken: 'mock-token', connectionVersion: options.connectionVersion ?? 4 }
      },
      getLeasedFortnoxSupplierInvoiceToken: async (...scope) => {
        assert.deepEqual(scope, [context.orgId, '89', 4])
        return 'mock-token'
      },
    },
    '@/lib/fortnox/provider': {
      getFortnoxConfiguration: () => ({ clientSecret: 'test-key' }),
      listFortnoxSupplierInvoices: async (token, input) => {
        assert.equal(token, 'mock-token')
        queries.push(input)
        const pages = options.pages ?? [[source()]]
        if (options.listError) throw new Error(options.listError)
        return { rows: pages[input.page ? input.page - 1 : 0], totalPages: options.reportedPages ?? pages.length,
          totalResources: pages.reduce((sum, rows) => sum + rows.length, 0) }
      },
      fetchFortnoxSupplierInvoice: async (_token, value) => {
        details.push(value)
        const result = options.detailsByNumber?.[value] ?? options.detail ?? options.pages?.flat().find((row) => row.GivenNumber === value) ?? source({ VAT: '250.00' })
        return result
      },
    },
    '@/lib/supabase/admin': { createSupabaseAdminClient: () => db },
    './domain': domain, './fortnoxImportDomain': importDomain, './fortnoxImportContracts': contracts, './fortnoxInboxStorage': inboxStorage,
    './fortnoxProjectLinks': { readGizmoFortnoxProjectLinks: async (_db, org, tenant) => {
      assert.deepEqual([org, tenant], [context.orgId, '89'])
      return options.links ?? [{ caseId: id(3), projectNumber: '3111', title: 'Provprojekt', isClosed: false }]
    } },
  }
  const backend = load(`${path}/fortnoxImportServer.ts`, dependencies)
  const company = load(`${path}/fortnoxCompanyImport.ts`, dependencies)
  const automatic = load(`${path}/fortnoxAutomaticServer.ts`, {
    ...dependencies, './fortnoxImportServer': backend,
  })
  const preview = (overrides = {}) => backend.runFortnoxSupplierInvoiceImport(context, { operation: 'preview', ...search, ...overrides })
  const apply = (previewToken, overrides = {}) => backend.runFortnoxSupplierInvoiceImport(context, {
    operation: 'import', ...search, givenNumbers: ['1001'], previewToken, ...overrides,
  })
  const inbox = options.reviewEntry && load(`${path}/fortnoxInboxServer.ts`, {
    ...dependencies, './fortnoxImportServer': backend,
    '@/lib/action-cases/projectCompletion': { administrationUuid: value => /^00000000-0000-4000-8000-\d{12}$/.test(value) },
    './projectServer': { getProjectSupplierInvoiceContext: (_ctx, caseId) => ({ status: caseId === id(5) ? 'completed' : 'active' }) },
  })
  return { options, calls, queries, details, preview, apply, automatic, company, inbox }
}

test('review compares the live Fortnox net and allows zero VAT, never missing or contradictory amounts', async () => {
  const admin = { ...context, isAdmin: true }
  const saved = { id: id(9), tenant_id: '89', given_number: '1001', revision: 1, status: 'review', company_intake: true,
    project_case_id: null, supplier_invoice_id: null, snapshot: inboxStorage.fortnoxInboxSnapshot(importDomain.readFortnoxInvoice(source())) }
  const result = { ...saved, status: 'project', revision: 3, project_case_id: id(3), supplier_invoice_id: id(12) }
  const h = harness({ reviewEntry: saved, result, detail: source({ VAT: null }) })
  const parts = [{ caseId: id(3), amountOre: 100000 }, { caseId: id(4), amountOre: 24000 }, { caseId: null, amountOre: 1000 }]
  const input = { id: saved.id, caseId: id(3), expectedRevision: 1, organizationId: context.orgId, parts, confirmReview: true }
  const save = (changes = {}) => h.inbox.moveFortnoxSupplierInvoice(admin, { ...input, ...changes })
  await assert.rejects(h.inbox.getReviewAmounts(context, saved.id, 1), /ORG_ADMIN_REQUIRED/)
  assert.equal((await h.inbox.getReviewAmounts(admin, saved.id, 1)).vatAmountOre, null)
  await assert.rejects(save(), /SPLIT_UNAVAILABLE/)
  h.options.detail = source({ VAT: 250 })
  await assert.rejects(save(), /ALLOCATION_INVALID/)
  h.options.detail = source({ VAT: 0, SupplierInvoiceRows: [{ Project: '3111' }, { Project: '3112' }] })
  assert.equal((await h.inbox.getReviewAmounts(admin, saved.id, 1)).vatAmountOre, 0)
  await assert.rejects(save({ parts: [parts[0],parts[0]] }), /ALLOCATION_INVALID/)
  await assert.rejects(save({ parts: [parts[0],{ caseId: id(5), amountOre: 25000 }] }), /PROJECT_UNAVAILABLE/)
  await assert.rejects(save({ confirmReview: false }), /INVOICE_INVALID/)
  saved.snapshot.vatAmountOre = 5000
  await assert.rejects(save(), /SOURCE_MISMATCH/)
  saved.snapshot.vatAmountOre = null
  assert.equal(h.calls.length, 0)
  assert.equal((await save()).entry.invoiceId, id(12))
  assert.equal(h.calls.length, 1)
  assert.equal(h.calls[0].name, 'assign_reviewed_fortnox_invoice')
  assert.deepEqual(h.calls[0].payload.p_parts, parts)
  assert.equal(h.calls[0].payload.p_body.netAmountOre, 125000)
})

test('imported costs use stored detail including posting round-off without reconnecting at review time', async () => {
  const admin = { ...context, isAdmin: true }
  const data = source({ Credit: undefined, Total: '59985', VAT: '11996.90', RoundOffValue: '0',
    SupplierInvoiceRows: [{ Project: '3111', Account: 3740, Debit: 0.50, Credit: 0 }] })
  const detail = importDomain.readFortnoxCostDetail(data)
  assert.equal(detail.roundingOre, 50)
  assert.equal(importDomain.readFortnoxCostDetail({ ...data, SupplierInvoiceRows: [{ Account: 3740, Credit: 0.19 }] }).roundingOre, -19)
  assert.throws(() => importDomain.readFortnoxCostDetail({ ...data, RoundOffValue: -0.5 }), /INVALID_PROVIDER/)
  const saved = { id: id(9), tenant_id: '89', given_number: '1001', revision: 1, status: 'review', company_intake: true,
    project_case_id: null, supplier_invoice_id: null, snapshot: inboxStorage.fortnoxInboxSnapshot(detail), import_detail: detail }
  const result = { ...saved, status: 'project', revision: 3, project_case_id: id(3), supplier_invoice_id: id(12) }
  const h = harness({ reviewEntry: saved, result, backgroundOnly: true })
  const input = { id: saved.id, caseId: id(3), expectedRevision: 1, organizationId: context.orgId, confirmReview: true }
  assert.equal(inboxStorage.fortnoxInboxEntry(saved).vatAmountOre, 1199690)
  const blocked = { ...saved, reason: 'Kontrollera i Fortnox: kreditstatus.' }
  assert.equal(inboxStorage.fortnoxInboxEntry(blocked).reason, null)
  assert.equal(blocked.reason, 'Kontrollera i Fortnox: kreditstatus.')
  assert.ok(inboxStorage.fortnoxInboxEntry({ ...saved, reason: 'possible_duplicate' }).reason)
  await h.inbox.moveFortnoxSupplierInvoice(admin, input)
  assert.equal(h.calls[0].payload.p_body.netAmountOre, 4798760)
  assert.equal(h.calls[0].payload.p_body.vatAmountOre, 1199690)
  saved.status = 'project'
  saved.project_case_id = input.caseId
  const retry = { ...input }
  delete retry.confirmReview
  await h.inbox.moveFortnoxSupplierInvoice(admin, retry)
  assert.equal(h.calls[1].payload.p_body.netAmountOre, 4798760)
  assert.deepEqual(h.details, [])
  saved.import_detail = {}
  await assert.rejects(h.inbox.moveFortnoxSupplierInvoice(admin, retry), /DETAIL_PENDING/)
  assert.equal(h.calls.length, 2)
})

test('stored detail without credit status uses the signed amount for purchases, credits and mixed shares', async () => {
  for (const [Total, VAT, RoundOffValue, expected] of [[1250, 250, 0, 100000], [-1250, -250, 0, -100000], [-1250, 250, 0, -100000], [-1250, 0, -0.5, -124950]]) {
    const detail = importDomain.readFortnoxCostDetail(source({ Total, VAT, RoundOffValue, Credit: undefined }))
    assert.equal(detail.credit, null)
    const saved = { id: id(9), tenant_id: '89', given_number: '1001', revision: 1, status: 'review', company_intake: true,
      project_case_id: null, supplier_invoice_id: null, snapshot: inboxStorage.fortnoxInboxSnapshot(detail), import_detail: detail }
    const result = { ...saved, status: 'project', revision: 3, project_case_id: id(3), supplier_invoice_id: id(12) }
    const h = harness({ reviewEntry: saved, result, backgroundOnly: true })
    const parts = [{ caseId: id(3), amountOre: 130000 }, { caseId: id(4), amountOre: expected - 130000 }]
    const input = { id: saved.id, caseId: id(3), expectedRevision: 1, organizationId: context.orgId, confirmReview: true, parts }
    assert.equal(inboxStorage.fortnoxInboxEntry(saved).detailIssue, null)
    await h.inbox.moveFortnoxSupplierInvoice({ ...context, isAdmin: true }, input)
    const { p_body: body, p_parts: shares } = h.calls[0].payload
    assert.deepEqual(shares, parts)
    assert.equal(body.netAmountOre, Math.abs(expected))
    assert.equal(body.documentKind, expected < 0 ? 'credit' : 'invoice')
    assert.equal(body.vatAmountOre, Math.abs(VAT) * 100)
    assert.deepEqual(h.details, [])
    assert.match(importDomain.reviewedInvoiceIssue({ ...detail, credit: Total > 0 }, detail.roundingOre), /tecken/)
    assert.equal(importDomain.reviewedInvoiceIssue({ ...detail, hasCreditReference: true }, detail.roundingOre), null)
  }
})
test('import verifies amounts in the worker without payments, even when the file provider is down', async () => {
  const remote = source({ Total: '59985.00', VAT: '11996.90', SupplierInvoiceRows: [{ Account: 3740, Debit: 0.5 }] })
  const job = { lease_id: id(1), org_id: context.orgId, tenant_id: '89', connection_version: 4, files: [],
    given_number: '1001', needs_detail: true, needs_files: true }
  const calls = []
  const db = { rpc: async (name, payload) => {
    calls.push({ name, payload })
    return { data: calls.length === 1 ? [job] : [], error: null }
  } }
  const worker = load(path + '/fortnoxOriginalArchive.ts', {
    'server-only': {}, 'node:crypto': crypto, './fortnoxImportDomain': importDomain,
    '@/lib/supabase/admin': { createSupabaseAdminClient: () => db },
    '@/lib/fortnox/server': { getLeasedFortnoxSupplierInvoiceToken: async (_org, _tenant, _version, files) => files ? 'files' : 'details' },
    '@/lib/fortnox/provider': {
      fetchFortnoxSupplierInvoice: async (token, given) => token === 'details' && given === '1001' ? remote : null,
      listFortnoxSupplierInvoiceFiles: async () => { throw new Error('offline') },
    },
  })
  await worker.runFortnoxArchiveBatch(Date.now() + 30000)
  assert.equal(calls[1].name, 'store_fortnox_invoice_detail')
  const detail = calls[1].payload.p_detail
  assert.equal(detail.roundingOre, 50)
  assert.equal(detail.vatAmountOre, 1199690)
  assert.equal('balanceOre' in detail || 'Balance' in detail, false)
  assert.equal(calls[2].payload.p_complete, false)
})

test('one project and split reviews use the full net irrespective of payment or missing balance', async () => {
  const saved = { id: id(9), tenant_id: '89', given_number: '1001', revision: 1, status: 'review', company_intake: true,
    project_case_id: null, supplier_invoice_id: null, snapshot: inboxStorage.fortnoxCompanyInboxSnapshot(importDomain.readFortnoxInvoice(source())) }
  const result = { ...saved, status: 'project', revision: 3, project_case_id: id(3), supplier_invoice_id: id(12) }
  const parts = [{ caseId: id(3), amountOre: 55000 }, { caseId: id(4), amountOre: 40000 }, { caseId: null, amountOre: 5000 }]
  for (const Balance of [1250, 500, 0, undefined]) {
    const h = harness({ reviewEntry: saved, result, detail: source({ Balance, PaymentPending: Balance === 500 }) })
    for (const changes of [{}, { parts }]) {
      await h.inbox.moveFortnoxSupplierInvoice({ ...context, isAdmin: true }, {
        id: saved.id, caseId: id(3), expectedRevision: 1, organizationId: context.orgId, confirmReview: true, ...changes,
      })
      const { name, payload } = h.calls.at(-1)
      assert.equal(name, 'assign_reviewed_fortnox_invoice')
      assert.equal(payload.p_reason, null)
      assert.deepEqual(payload.p_parts, changes.parts ?? null)
      assert.equal(payload.p_body.netAmountOre, 100000)
      assert.equal(payload.p_body.vatAmountOre, 25000)
      assert.equal(payload.p_body.paidOn, null)
    }
  }
})

test('date bounds, validated project codes and canonical numbers reject malformed selections', () => {
  assert.throws(() => importDomain.parseInvoiceImportRequest({ operation: 'preview', ...search, fromDate: '2026-02-30' }), /PERIOD_INVALID/)
  assert.throws(() => importDomain.parseInvoiceImportRequest({ operation: 'preview', ...search, fromDate: '2025-02-01' }), /PERIOD_INVALID/)
  assert.throws(() => importDomain.parseInvoiceImportRequest({ operation: 'preview', ...search, projectNumber: 'bad space' }), /REQUEST_INVALID/)
  assert.throws(() => importDomain.parseInvoiceImportRequest({ operation: 'preview', ...search, projectNumber: undefined }), /REQUEST_INVALID/)
  assert.throws(() => importDomain.parseInvoiceImportRequest({ operation: 'preview', ...search, toDate: '2026-12-01' }), /PERIOD_INVALID/)
  assert.equal(importDomain.parseInvoiceImportRequest({ operation: 'preview', ...search, toDate: '2026-11-30' }).search.toDate, '2026-11-30')
  assert.throws(() => importDomain.parseInvoiceImportRequest({ operation: 'preview', ...search, organizationId: '' }), /REQUEST_INVALID/)
  assert.throws(() => importDomain.parseInvoiceImportRequest({ operation: 'import', ...search, givenNumbers: ['1001', '01001'], previewToken: `v1.1111111111111.${'A'.repeat(43)}` }), /REQUEST_INVALID/)
  assert.equal(importDomain.canonicalGivenNumber('0001001'), '1001')
  assert.equal(importDomain.canonicalGivenNumber(2147483648), null)
})

test('company intake queues booked invoices from December without classifying a project', async () => {
  const first = source({ GivenNumber: '1001', InvoiceDate: '2026-12-01', Balance: 0 })
  const unbooked = source({ GivenNumber: '1003', InvoiceDate: '2026-12-02', Booked: false })
  const unknown = source({ GivenNumber: '1004', InvoiceDate: '2026-12-04', Booked: undefined })
  const undated = source({ GivenNumber: '1005', InvoiceDate: '' })
  const second = source({ GivenNumber: '1002', InvoiceDate: '2026-12-05', Project: '', Cancelled: true, Currency: 'EUR' })
  const h = harness({ pages: [[first, unbooked], [unknown, undated, second]] })
  const input = {
    organizationId: context.orgId, connectionVersion: 4, fromDate: '2026-12-01', toDate: '2026-12-31',
  }
  const page = await h.company.importFortnoxCompanyInvoiceBatch(context, input)
  assert.ok(page.nextCursor)
  assert.deepEqual([page.scanned, page.savedForReview], [2, 1])
  const next = await h.company.importFortnoxCompanyInvoiceBatch(context, { ...input, cursor: page.nextCursor })
  assert.deepEqual(next, { scanned: 3, savedForReview: 1, updated: 0, existing: 0, nextCursor: null })
  assert.deepEqual(h.queries.map(({ page, projectNumber }) => [page, projectNumber]), [[1, undefined], [2, undefined]])
  assert.deepEqual(h.details, [])
  assert.ok(h.calls.every(({ name, payload }) => name === 'queue_fortnox_supplier_invoices' && !payload.p_allow_before_cutoff))
  assert.equal(h.calls[0].payload.p_invoices[0].snapshot.booked, true)
  assert.deepEqual(h.calls.map(({ payload }) => payload.p_invoices.map(({ givenNumber }) => givenNumber)), [['1001'], ['1002']])
  assert.equal(h.calls[1].payload.p_invoices[0].snapshot.cancelled, true)
  assert.equal(h.calls[1].payload.p_invoices[0].snapshot.projectNumber, null)
  await assert.rejects(h.company.importFortnoxCompanyInvoiceBatch(context, { ...input, fromDate: '2026-11-30' }), /PERIOD_INVALID/)
  await assert.rejects(h.company.importFortnoxCompanyInvoiceBatch(context, { ...input, toDate: '2028-01-01', cursor: page.nextCursor }), /CURSOR_INVALID/)
  h.options.pages.push([source({ GivenNumber: '1006', InvoiceDate: '2026-12-06' })])
  await assert.rejects(h.company.importFortnoxCompanyInvoiceBatch(context, { ...input, cursor: page.nextCursor }), /SEARCH_CHANGED/)
  assert.equal(h.calls.length, 2)
})

test('company intake continues past a page containing no booked invoices and across the calendar year', async () => {
  const h = harness({ pages: [[source({ InvoiceDate: '2026-12-01', Booked: false })]] })
  const input = {
    organizationId: context.orgId, connectionVersion: 4, fromDate: '2026-12-01', toDate: '2027-01-03',
  }
  const december = await h.company.importFortnoxCompanyInvoiceBatch(context, input)
  assert.ok(december.nextCursor)
  assert.deepEqual([december.scanned, december.savedForReview], [1, 0])
  assert.equal(h.calls.length, 0)
  h.options.pages = [[source({ GivenNumber: '1002', InvoiceDate: '2027-01-03' })]]
  const january = await h.company.importFortnoxCompanyInvoiceBatch(context, { ...input, cursor: december.nextCursor })
  assert.deepEqual([january.savedForReview, january.nextCursor], [1, null])
  assert.deepEqual(h.queries.map(({ fromDate, toDate }) => [fromDate, toDate]),
    [['2026-12-01', '2026-12-31'], ['2027-01-01', '2027-01-03']])
})

test('nightly company worker resumes its lease and restarts a window if Fortnox removes a page', async () => {
  const lease = {
    org_id: context.orgId, tenant_id: '89', connection_version: '4', lease_id: id(17),
    sweep_from_date: '2027-01-01', sweep_to_date: '2027-04-04', page: 2,
  }
  const corrections = []
  const example = { givenNumber: '1001', snapshot: { invoiceDate: '2027-02-01' } }
  let pageRemoved = false
  const db = { async rpc(name, payload) {
    if (name === 'claim_gizmo_fortnox_company_invoice_sync') return { data: [lease] }
    if (name === 'queue_gizmo_fortnox_company_invoice_sync_page') {
      assert.deepEqual(payload, { p_lease_id: lease.lease_id, p_page: 2, p_invoices: [example],
        p_has_more: false, p_total_pages: 2, p_total_resources: 101 })
      return { data: { completed: true } }
    }
    assert.equal(name, 'finish_gizmo_fortnox_company_invoice_sync')
    corrections.push(payload)
    return { data: true }
  } }
  const sync = load(`${path}/fortnoxCompanySync.ts`, {
    'server-only': {},
    '@/lib/fortnox/server': { getLeasedFortnoxSupplierInvoiceToken: async (...args) => {
      assert.deepEqual(args, [context.orgId, '89', 4])
      return 'mock-token'
    } },
    '@/lib/supabase/admin': { createSupabaseAdminClient: () => db },
    './fortnoxInboxStorage': inboxStorage,
    './fortnoxCompanyImport': {
      readCompanyInvoicePage: async (...args) => {
        assert.deepEqual(args, ['mock-token', '2027-01-01', '2027-04-04', 2])
        if (pageRemoved) throw new Error('FORTNOX_IMPORT_SEARCH_CHANGED')
        return { rows: [{}], totalPages: 2, totalResources: 101 }
      },
      companyInvoicePage: (rows) => rows,
      companyInvoiceSnapshots: () => [example],
    },
  })
  assert.deepEqual(await sync.runFortnoxCompanySyncBatch(), { claimed: 1, completed: 1, failed: 0 })
  pageRemoved = true
  assert.deepEqual(await sync.runFortnoxCompanySyncBatch(), { claimed: 1, completed: 0, failed: 1 })
  assert.deepEqual(corrections, [{ p_lease_id: lease.lease_id, p_error: 'FORTNOX_SYNC_PAGE_CHANGED' }])
})

test('a sparse project invoice in a larger preview is saved when verified on confirmation', async () => {
  const records = Array.from({ length: 21 }, (_, index) =>
    source({ GivenNumber: String(1001 + index), InvoiceNumber: `F${10 + index}`, VAT: undefined }))
  const h = harness({ pages: [records], detail: source() })
  const preview = await h.preview()
  assert.equal(preview.rows[0].disposition, 'review')
  assert.equal(h.details.length, 0)
  const result = await h.apply(preview.previewToken)
  assert.equal(result.savedForReview, 1)
  assert.equal(h.calls[0].payload.p_invoices[0].snapshot.projectNumber, '3111')

  const pending = harness({ pages: [records], detail: source({ Balance: '0' }) })
  const pendingPreview = await pending.preview()
  const pendingResult = await pending.apply(pendingPreview.previewToken)
  assert.equal(pendingResult.placedInProject, 0)
  assert.equal(pendingResult.imported, 0)
  assert.equal(pendingResult.savedForReview, 1)
  const snapshot = pending.calls[0].payload.p_invoices[0].snapshot
  assert.ok(!('balanceOre' in snapshot) && !('paymentPending' in snapshot))
  const legacy = inboxStorage.fortnoxInboxEntry({ snapshot: { ...snapshot, balanceOre: 0, paymentPending: true } })
  assert.ok(!('balanceOre' in legacy) && !('paymentPending' in legacy))
})

const claim = {
  org_id: context.orgId, tenant_id: '89', case_id: id(3), project_number: '3111', connection_version: '4',
  lease_id: id(17), started_at: '2026-12-07T02:05:00Z', last_completed_at: '2026-12-02T23:59:00Z',
}
const official = (n, changes = {}) => source({ GivenNumber: String(n), InvoiceNumber: `G-${n}`, InvoiceDate: '2026-09-11', ...changes })

test('nightly worker uses project and change date, refuses off-project data, and preserves review and detach', async () => {
  const h = harness({
    backgroundOnly: true, claims: [claim],
    pages: [[official(1001), official(1002), official(1003, { Project: '8221' }), official(1004), official(1005), official(1006)]],
    detailsByNumber: {
      '1002': official(1002, { VAT: null }),
      '1004': official(1004, { SupplierInvoiceRows: [{ Project: '3114' }] }),
      '1006': official(1006, { Project: '' }),
    },
    inbox: [{
      id: id(21), given_number: '1005', project_case_id: null, manually_routed: true, status: 'review', revision: 3,
      supplier_invoice_id: null, reason: 'detached', snapshot: inboxStorage.fortnoxInboxSnapshot(importDomain.readFortnoxInvoice(official(1005))),
    }],
  })
  assert.deepEqual(await h.automatic.runFortnoxAutomaticBatch(), { claimed: 1, completed: 1, failed: 0 })
  assert.deepEqual(h.queries, [{ lastModified: '2026-11-30', projectNumber: '3111' }])
  assert.deepEqual(h.details, ['1001', '1002', '1004', '1006'])
  const routed = h.calls.filter((row) => row.name === 'route_gizmo_fortnox_project_invoice_sync')
  assert.deepEqual(routed.map(({ payload }) => payload.p_given_number), ['1001', '1002', '1004'])
  assert.equal(routed[0].payload.p_body.allocations[0].caseId, id(3))
  assert.equal(routed[0].payload.p_body.invoiceDate, '2026-09-11')
  assert.equal(routed[1].payload.p_body, null)
  assert.equal(routed[2].payload.p_reason, 'mixed_projects')
  assert.deepEqual(h.calls.at(-1), {
    name: 'finish_gizmo_fortnox_project_invoice_sync', payload: {
      p_lease_id: claim.lease_id, p_counts: { matched: 1, existing: 1, pending: 1, review: 1, skipped: 2 }, p_error: null,
    },
  })
})

test('worker does not contact the provider without a claim and never checkpoints incomplete work', async () => {
  const inactive = harness()
  assert.deepEqual(await inactive.automatic.runFortnoxAutomaticBatch(), { claimed: 0, completed: 0, failed: 0 })
  assert.deepEqual(inactive.queries, [])
  for (const [options, code] of [
    [{ reportedPages: 6 }, 'FORTNOX_SYNC_PAGE_LIMIT'],
    [{ listError: 'FORTNOX_TEMPORARILY_UNAVAILABLE' }, 'FORTNOX_TEMPORARILY_UNAVAILABLE'],
    [{ pages: [[official(1001)], [official(1001)]] }, 'FORTNOX_IMPORT_SEARCH_CHANGED'],
    [{ finish: false }, null],
  ]) {
    const h = harness({ claims: [claim], ...options })
    assert.deepEqual(await h.automatic.runFortnoxAutomaticBatch(), { claimed: 1, completed: 0, failed: 1 })
    assert.equal(h.calls.at(-1).payload.p_error, code)
    if (code) assert.equal(h.calls.length, 2)
  }
})

test('automatic pilot preview is read only and settings start disabled', async () => {
  const h = harness({ pages: [[official(1001), official(1002, { Project: '9999' })]] })
  const input = { organizationId: context.orgId, caseId: id(3), projectNumber: '3111', connectionVersion: 4 }
  const settings = await h.automatic.getFortnoxAutomaticWorkspace(context.orgId)
  assert.equal(settings.projects[0].enabled, false)
  assert.equal(settings.projects[0].revision, 0)
  const preview = await h.automatic.previewFortnoxAutomaticProject(context, input)
  assert.deepEqual(preview.counts, { matched: 1, pending: 0, existing: 0, skipped: 1, review: 0 })
  assert.equal(preview.rows[0].givenNumber, '1001')
  assert.deepEqual(h.calls, [])
  await assert.rejects(h.automatic.previewFortnoxAutomaticProject(context, { ...input, organizationId: id(33) }), /ORG_SELECTION_INVALID/)
  await assert.rejects(h.automatic.setFortnoxAutomaticProject(context, { ...input, enabled: true, expectedRevision: -1 }), /SYNC_INVALID/)
  await h.automatic.setFortnoxAutomaticProject(context, { ...input, enabled: true, expectedRevision: 0 })
  assert.deepEqual(h.calls[0], {
    name: 'set_gizmo_fortnox_project_invoice_sync', payload: {
      p_org_id: context.orgId, p_actor: context.userId, p_case_id: id(3), p_project_number: '3111',
      p_connection_version: 4, p_expected_revision: 0, p_enabled: true,
    },
  })
})

test('automatic HTTP routes require explicit admin context and a protected cron secret', async () => {
  const json = (body, options) => ({ body, ...options })
  const payload = { organizationId: context.orgId, projectNumber: '3111' }
  const calls = []
  let allowed = false
  const route = load('src/app/api/supplier-invoices/fortnox/automatic/route.ts', {
    'next/server': { NextResponse: { json } },
    '@/lib/fortnox/http': {},
    '@/lib/supplier-invoices/http': {
      supplierInvoiceContext: ({ adminOnly }) => {
        assert.equal(adminOnly, true)
        if (!allowed) throw new Error('ORG_ADMIN_REQUIRED')
        return context
      },
      supplierInvoiceRequestBody: () => payload,
      supplierInvoiceError: (error) => ({ status: 403, error: error.message }),
    },
    '@/lib/supplier-invoices/fortnoxAutomaticServer': {
      fortnoxAutomaticErrorText: () => null,
      getFortnoxAutomaticWorkspace: (orgId) => calls.push(['get', orgId]),
      setFortnoxAutomaticProject: (ctx, input) => calls.push(['set', ctx, input]),
      previewFortnoxAutomaticProject: (ctx, input) => calls.push(['preview', ctx, input]),
    },
  })
  const request = new Request('https://example.test')
  assert.equal((await route.GET()).status, 403)
  assert.equal((await route.PATCH(request)).status, 403)
  assert.equal((await route.POST(request)).status, 403)
  assert.deepEqual(calls, [])
  allowed = true
  for (const response of [await route.GET(), await route.PATCH(request), await route.POST(request)]) {
    assert.equal(response.headers['Cache-Control'], 'private, no-store')
  }
  assert.deepEqual(calls, [['get', context.orgId], ['set', context, payload], ['preview', context, payload]])

  let runs = 0, checks = 0
  const cron = load('src/app/api/cron/fortnox/supplier-invoices/route.ts', {
    '@/lib/action-cases/invoiceStatusSync': { runInvoiceStatusBatch: async () => { checks++; throw Error('unavailable') } },
    '@/lib/supplier-invoices/fortnoxOriginalArchive': { runFortnoxArchiveBatch: async () => ({ claimed: 0, completed: 0 }) },
    '@/lib/supplier-invoices/fortnoxCompanySync': {
      runFortnoxCompanySyncBatch: async () => { runs++; return { claimed: 1, completed: 0, failed: 1 } },
    },
    'next/server': { NextResponse: { json } }, 'node:crypto': crypto,
  })
  const previous = process.env.CRON_SECRET
  try {
    delete process.env.CRON_SECRET
    assert.equal((await cron.GET(request)).status, 503)
    process.env.CRON_SECRET = 'test-secret-value'
    assert.equal((await cron.GET(request)).status, 401)
    assert.equal(runs, 0)
    assert.equal(checks, 0)
    const authorized = new Request('https://example.test', { headers: { authorization: 'Bearer test-secret-value' } })
    assert.equal((await cron.GET(authorized)).status, 503)
    assert.equal(runs, 1)
    assert.equal(checks, 1)
  } finally {
    if (previous === undefined) delete process.env.CRON_SECRET
    else process.env.CRON_SECRET = previous
  }
})

test('historical preview never writes; selected invoice queues for review with no allocation', async () => {
  const h = harness()
  const initial = await h.preview()
  assert.equal(initial.rows[0].status, 'review')
  assert.equal(initial.rows[0].projectName, 'Provprojekt')
  assert.equal(h.calls.length, 0)
  const result = await h.apply(initial.previewToken)
  assert.equal(result.savedForReview, 1)
  assert.equal(result.placedInProject, 0)
  assert.equal(result.rows[0].invoiceId, null)
  assert.deepEqual(h.details, ['1001'])
  assert.equal(h.queries[0].projectNumber, '3111')
  const [call] = h.calls
  assert.equal(call.name, 'queue_fortnox_supplier_invoices')
  const { p_org_id, p_tenant_id, p_connection_version, p_allow_before_cutoff, p_invoices } = call.payload
  assert.deepEqual([p_org_id, p_tenant_id, p_connection_version, p_allow_before_cutoff], [context.orgId, '89', 4, true])
  assert.equal(p_invoices[0].givenNumber, '1001')
  assert.equal(p_invoices[0].snapshot.totalAmountOre, 125000)
  assert.equal(p_invoices[0].snapshot.vatAmountOre, 25000)
  assert.equal(p_invoices[0].snapshot.invoiceDate, '2026-02-03')
  assert.equal(p_invoices[0].snapshot.projectNumber, '3111')
})

test('stable identifiers and strong legacy matches do not create duplicates; uncertain matches go to review', async () => {
  const exact = harness({ ledger: [local({}, { source: 'fortnox', external_id: '89:1001' })] })
  const preview = await exact.preview()
  assert.equal(preview.rows[0].status, 'existing')
  assert.equal((await exact.apply(preview.previewToken)).existing, 1)
  assert.deepEqual(exact.calls, [])
  const priorImport = harness({ ledger: [local({ supplierName: 'Tidigare företagsnamn', notes: 'Källa: Fortnox, Styr Projekt AB. Projekt 3111. Löpnummer 1001.' })] })
  assert.equal((await priorImport.preview()).rows[0].status, 'existing')
  const changed = harness({ ledger: [local({ invoiceNumber: 'previous-reference', notes: 'Källa: Fortnox, STYR. Löpnummer 1001.' })] })
  assert.equal((await changed.preview()).rows[0].status, 'review')
  const otherTenant = harness({ ledger: [local({}, { source: 'fortnox', external_id: '90:1001' })] })
  assert.equal((await otherTenant.preview()).rows[0].status, 'review')
})

test('Fortnox lists without VAT use authoritative details to confirm strict legacy matching', async () => {
  const listRow = source({ VAT: undefined, Credit: undefined })
  const h = harness({ pages: [[listRow]], detail: source(), ledger: [local()] })
  const preview = await h.preview()
  assert.equal(preview.rows[0].status, 'existing')
  assert.equal(preview.rows[0].invoiceId, id(8))
  assert.deepEqual(h.details, ['1001'])
  assert.deepEqual(h.calls, [])
  assert.equal((await h.apply(preview.previewToken)).existing, 1)
  assert.deepEqual(h.calls, [])

  const changedVat = harness({ pages: [[listRow]], detail: source({ VAT: '249.00' }), ledger: [local()] })
  assert.equal((await changedVat.preview()).rows[0].status, 'review')
  const changedProject = harness({ pages: [[listRow]], detail: source({ Project: '3112' }), ledger: [local()] })
  assert.equal((await changedProject.preview()).rows[0].status, 'review')
  const newInvoice = harness({ pages: [[listRow]], detail: source() })
  const newPreview = await newInvoice.preview()
  assert.equal(newPreview.rows[0].status, 'review')
  assert.equal((await newInvoice.apply(newPreview.previewToken)).savedForReview, 1)
})

test('known project invoices with unresolved financial fields stay visible outside project totals', async () => {
  for (const fields of [{ Credit: true }, { Cancelled: true }, { Currency: 'EUR' },
    { CreditReference: 29 }, { DueDate: '' }, { Credit: undefined }]) {
    const h = harness({ pages: [[source(fields)]] })
    const preview = await h.preview()
    assert.equal(preview.rows[0].status, 'review', JSON.stringify(fields))
    assert.equal(preview.rows[0].disposition, 'review')
    const result = await h.apply(preview.previewToken)
    assert.equal(result.placedInProject, 0)
    assert.equal(result.imported, 0)
    assert.equal(result.savedForReview, 1)
    assert.equal(h.calls[0].name, 'queue_fortnox_supplier_invoices')
  }
})

test('historical preview and confirmation only accept booked invoices from the selected mapped project', async () => {
  await assert.rejects(harness({ links: [] }).preview(), /FORTNOX_PROJECT_UNAVAILABLE/)
  const h = harness({ pages: [[source({ SupplierInvoiceRows: [{ Project: '3112' }] }),
    source({ GivenNumber: '1002', Project: '' }), source({ GivenNumber: '1003', Project: '3112' }),
    source({ GivenNumber: '1004', Booked: false }), source({ GivenNumber: '1005', Booked: undefined }),
  ]] })
  const preview = await h.preview()
  assert.deepEqual(preview.rows.map(({ givenNumber, disposition, canSave }) => [givenNumber, disposition, canSave]),
    [['1001', 'review', true]])
  await assert.rejects(h.apply(preview.previewToken, { givenNumbers: ['1004'] }), /PREVIEW_STALE/)
  assert.equal(h.calls.length, 0)
  const result = await h.apply(preview.previewToken)
  assert.equal(result.savedForReview, 1)
  assert.equal(result.review, 1)
  assert.equal(h.calls[0].name, 'queue_fortnox_supplier_invoices')
})

test('historical confirmation rechecks that a selected invoice remains booked', async () => {
  for (const Booked of [false, undefined]) {
    const h = harness({ detail: source({ Booked }) })
    const preview = await h.preview()
    assert.equal(preview.rows[0].canSave, true)
    const result = await h.apply(preview.previewToken)
    assert.equal(result.savedForReview, 0)
    assert.equal(h.calls.length, 0)
  }
})

test('detached invoices remain in review and stale routing decisions cannot be confirmed', async () => {
  const h = harness()
  const pending = await h.preview()
  h.options.inbox = [{
    id: id(9), given_number: '1001', status: 'review', revision: 2, reason: 'detached',
    manually_routed: true, snapshot: inboxStorage.fortnoxInboxSnapshot(importDomain.readFortnoxInvoice(source())),
  }]
  await assert.rejects(h.apply(pending.previewToken), /PREVIEW_STALE/)
  const stayedDetached = await h.preview()
  assert.equal(stayedDetached.rows[0].disposition, 'review')
  assert.equal(stayedDetached.rows[0].canSave, false)
  assert.deepEqual(h.calls, [])
})

test('historical preview preserves project placements from the previous importer', async () => {
  const h = harness({
    inbox: [{
      id: id(9), given_number: '1001', status: 'project', revision: 1, reason: importDomain.IMPORT_REVIEW.missingFields,
      project_case_id: id(3), supplier_invoice_id: null, manually_routed: false,
      snapshot: inboxStorage.fortnoxInboxSnapshot(importDomain.readFortnoxInvoice(source())),
    }],
    pages: [[source({ VAT: undefined, Credit: undefined })]], detail: source(),
  })
  const preview = await h.preview()
  assert.equal(preview.rows[0].disposition, 'project_pending')
  assert.equal(preview.rows[0].canSave, false)
  assert.equal((await h.apply(preview.previewToken)).existing, 1)
  assert.equal(h.calls.length, 0)
})

test('a possible duplicate is kept in review even if a later document leaves the ambiguous match unresolved', async () => {
  const h = harness({ ledger: [local({ supplierName: 'Annan leverantör' })] })
  const preview = await h.preview()
  assert.equal(preview.rows[0].reason, importDomain.IMPORT_REVIEW.possibleDuplicate)
  assert.equal(preview.rows[0].disposition, 'review')
  assert.equal((await h.apply(preview.previewToken)).savedForReview, 1)
  assert.equal(h.calls[0].name, 'queue_fortnox_supplier_invoices')
})

test('project invoice inbox enforces project access and keeps archived entries read only', async () => {
  const active = inboxStorage.fortnoxInboxSnapshot(importDomain.readFortnoxInvoice(source()))
  const queries = []
  const backend = load(`${path}/fortnoxInboxServer.ts`, {
    'server-only': {}, '@/lib/fortnox/server': {}, '@/lib/fortnox/provider': {},
    '@/lib/action-cases/projectCompletion': {}, './fortnoxImportDomain': importDomain,
    './fortnoxImportServer': {}, './fortnoxInboxStorage': inboxStorage,
    './projectServer': { getProjectSupplierInvoiceContext: (_ctx, caseId) => {
      if (caseId !== id(3)) throw new Error('INVOICE_FORBIDDEN')
    } },
    '@/lib/supabase/admin': { createSupabaseAdminClient: () => ({
      from(table) {
        return {
          select() { return this }, order() { return this }, not() { return this }, contains() { return this },
          eq(key, value) { queries.push([table, key, value]); return this },
          maybeSingle() { return { data: { tenant_id: '89', connection_version: 4 } } },
          range() {
            return { data: [
              { tenant_id: '89', snapshot: active },
              { tenant_id: '88', snapshot: active },
            ] }
          },
        }
      },
    }) },
  })
  await assert.rejects(backend.getFortnoxSupplierInvoiceInbox({ ...context, isAdmin: false }, null), /ADMIN_REQUIRED/)
  await assert.rejects(backend.getFortnoxSupplierInvoiceInbox({ ...context, isAdmin: false }, null, true), /ADMIN_REQUIRED/)
  await assert.rejects(backend.getFortnoxSupplierInvoiceInbox({ ...context, isAdmin: false }, id(20)), /FORBIDDEN/)
  assert.deepEqual(queries, [])
  const workspace = await backend.getFortnoxSupplierInvoiceInbox({ ...context, isAdmin: true }, id(3))
  assert.equal(workspace.canManage, true)
  assert.deepEqual(workspace.entries.map((entry) => entry.canMove), [true, false])
  assert.ok(queries.some(([table, key, value]) => table === 'fortnox_supplier_invoice_inbox' && key === 'project_case_id' && value === id(3)))
  const member = await backend.getFortnoxSupplierInvoiceInbox({ ...context, isAdmin: false }, id(3))
  assert.equal(member.canManage, false)
  assert.equal(member.entries.length, 2)
  queries.length = 0
  const scoped = await backend.getFortnoxSupplierInvoiceInbox({ ...context, isAdmin: false }, id(3), true)
  assert.ok(queries.some(([, key, value]) => key === 'project_case_id' && value === id(3)))
  assert.equal(scoped.entries[0].externalId, undefined)
  queries.length = 0
  await backend.getFortnoxSupplierInvoiceInbox({ ...context, isAdmin: true }, null, true)
  assert.ok(queries.some(([table, key, value]) => table === 'fortnox_supplier_invoice_inbox' && key === 'org_id' && value === context.orgId))
  assert.ok(!queries.some(([table, key]) => table === 'fortnox_supplier_invoice_inbox' && key === 'status'))
})

test('detaching a routed invoice checks organization and revision without contacting Fortnox', async () => {
  const admin = { ...context, isAdmin: true }
  const calls = []
  const saved = { id: id(9), tenant_id: '89', given_number: '1001', status: 'project', revision: 3,
    project_case_id: id(3), supplier_invoice_id: id(4), reason: null,
    snapshot: inboxStorage.fortnoxInboxSnapshot(importDomain.readFortnoxInvoice(source())),
  }
  const backend = load(`${path}/fortnoxInboxServer.ts`, {
    'server-only': {},
    '@/lib/fortnox/server': { getFortnoxSupplierInvoiceAccess: () => { throw new Error('Unexpected provider access') } },
    '@/lib/fortnox/provider': {}, '@/lib/action-cases/projectCompletion': { administrationUuid: () => true },
    './fortnoxImportDomain': importDomain, './fortnoxImportServer': {}, './fortnoxInboxStorage': inboxStorage, './projectServer': {},
    '@/lib/supabase/admin': { createSupabaseAdminClient: () => ({
      from(table) {
        return {
          select() { return this }, eq() { return this }, not() { return this }, contains() { return this },
          maybeSingle() { return { data: table === 'fortnox_connections' ? { tenant_id: '89', connection_version: 4 } : saved } },
        }
      },
      rpc(name, payload) {
        calls.push({ name, payload })
        return { data: { ...saved, status: 'review', project_case_id: null, reason: 'detached', revision: 4 } }
      },
    }) },
  })
  const request = { organizationId: context.orgId, id: saved.id, caseId: null, expectedRevision: 3 }
  await assert.rejects(backend.moveFortnoxSupplierInvoice({ ...admin, isAdmin: false }, request), /ORG_ADMIN_REQUIRED/)
  await assert.rejects(backend.moveFortnoxSupplierInvoice(admin, { ...request, organizationId: id(20) }), /ORG_SELECTION_INVALID/)
  await assert.rejects(backend.moveFortnoxSupplierInvoice(admin, { ...request, expectedRevision: 2 }), /FORTNOX_INBOX_STALE/)
  assert.deepEqual(calls, [])
  const { entry } = await backend.moveFortnoxSupplierInvoice(admin, request)
  assert.equal(entry.status, 'review')
  assert.equal(entry.reason, importDomain.IMPORT_REVIEW.detached)
  assert.equal(entry.projectCaseId, null)
  assert.equal(calls[0].name, 'move_fortnox_supplier_invoice')
  assert.equal(calls[0].payload.p_project_case_id, null)
  assert.equal(calls[0].payload.p_tenant_id, '89')
  assert.equal(calls[0].payload.p_body, null)
})

test('batch and saved project changes bind both revisions and admin scope, without a provider request', async () => {
  const calls = []
  const admin = { ...context, isAdmin: true }
  const saved = { id: id(9), tenant_id:'89', given_number:'1725', status:'review', revision:4,
    project_case_id:null, supplier_invoice_id:id(4), supplier_invoice_revision:2,
    snapshot:inboxStorage.fortnoxInboxSnapshot(importDomain.readFortnoxInvoice(source())) }
  const backend = load(`${path}/fortnoxInboxServer.ts`, {
    'server-only': {}, '@/lib/fortnox/server': {}, '@/lib/fortnox/provider': {},
    '@/lib/action-cases/projectCompletion': { administrationUuid: value => [id(3),id(5),id(9)].includes(value) },
    './fortnoxImportDomain': importDomain, './fortnoxImportServer': {}, './fortnoxInboxStorage': inboxStorage, './projectServer': {},
    '@/lib/supabase/admin': { createSupabaseAdminClient: () => ({
      from(table) {
        assert.equal(table, 'fortnox_connections')
        return { select() {return this}, eq() {return this}, not() {return this}, contains() {return this},
          maybeSingle: () => ({ data: { tenant_id:'89', connection_version:4 } }) }
      },
      rpc(name,payload) {
        calls.push({name,payload})
        if (name === 'unlock_fortnox_invoice_distribution') return {data:saved}
        return {data: payload.p_entries ? [saved] : {...saved,status:'project',project_case_id:id(3)}}
      },
    }) },
  })
  const post = (body, actor=admin) => backend.reviewFortnoxSupplierInvoice(actor,{ organizationId:context.orgId, ...body })
  const item = {id:id(9),revision:3,projectCaseId:id(3),invoiceRevision:1}
  const batch = {batch:[item],reviewed:false}
  const parts = [{caseId:id(3),amountOre:70000},{caseId:id(5),amountOre:30000}]
  const change = {id:item.id,expectedRevision:3,invoiceRevision:1,parts,reviewed:false}
  await assert.rejects(post(batch,{...admin,isAdmin:false}), /ADMIN_REQUIRED/)
  await assert.rejects(post({...batch,organizationId:id(99)}), /ORG_SELECTION_INVALID/)
  for (const bad of [{...batch,batch:[item,item]},{...batch,batch:[{...item,invoiceRevision:-1}]},
    {...batch,batch:[{...item,projectCaseId:'bad'}]}, {...change,reviewed:true},{...change,draft:null},
    {...change,parts:[parts[0],parts[0]]},{...change,invoiceRevision:0}])
    await assert.rejects(post(bad), /INVOICE_INVALID|ALLOCATION_INVALID/)
  assert.equal(calls.length,0)
  assert.equal((await post(batch)).entries[0].invoiceRevision,2)
  assert.equal(calls[0].name,'review_fortnox_invoice_batch')
  assert.deepEqual(calls[0].payload.p_entries,[item])
  assert.equal((await post(change)).entry.invoiceRevision,2)
  assert.equal(calls[1].name,'revise_fortnox_project_choice')
  assert.deepEqual(calls[1].payload,{p_org_id:context.orgId,p_user_id:context.userId,p_tenant_id:'89',p_connection_version:4,
    p_inbox_id:item.id,p_expected_revision:3,p_invoice_revision:1,p_parts:parts,p_draft:null,p_reviewed:false})
  const unlock = {id:item.id,expectedRevision:3,invoiceRevision:1,unlock:true,reviewed:false}
  await assert.rejects(post(unlock,{...admin,isAdmin:false}), /ADMIN_REQUIRED/)
  for (const patch of [{unlock:false},{reviewed:true},{draft:null},{parts},{batch:[item]},{invoiceRevision:0}])
    await assert.rejects(post({...unlock,...patch}), /INVOICE_INVALID/)
  assert.equal((await post(unlock)).entry.status, 'review')
  assert.equal(calls[2].name, 'unlock_fortnox_invoice_distribution')
  assert.deepEqual(calls[2].payload,{p_org_id:context.orgId,p_user_id:context.userId,p_tenant_id:'89',p_connection_version:4,
    p_inbox_id:item.id,p_expected_revision:3,p_invoice_revision:1})
})

test('changed detail, stale query, changed mapping and changed consent cannot bypass preview', async () => {
  const h = harness({ detail: source({ Total: '1500', VAT: '300' }) })
  const preview = await h.preview()
  assert.equal((await h.apply(preview.previewToken)).review, 1)
  await assert.rejects(h.apply(preview.previewToken, { givenNumbers: ['999'] }), /PREVIEW_STALE/)
  await assert.rejects(h.apply(preview.previewToken, { toDate: '2026-02-20' }), /PREVIEW_STALE/)
  h.options.links = [{ caseId: id(80), projectNumber: '3111', isClosed: false, title: 'Annat projekt' }]
  await assert.rejects(h.apply(preview.previewToken), /PREVIEW_STALE/)
  h.options.connectionVersion = 5
  await assert.rejects(h.preview(), /CONNECTION_STALE/)
  await assert.rejects(h.preview({ organizationId: id(99), connectionVersion: 5 }), /CONNECTION_STALE/)
  assert.deepEqual(h.calls, [])
})

test('a removed duplicate cannot turn a previous read-only selection into a write', async () => {
  const h = harness({ ledger: [local()] })
  const preview = await h.preview()
  assert.equal(preview.rows[0].status, 'existing')
  h.options.ledger = []
  await assert.rejects(h.apply(preview.previewToken), /PREVIEW_STALE/)
  assert.deepEqual(h.calls, [])
})

test('page ceiling and pagination collisions block incomplete write selections', async () => {
  const h = harness({ pages: Array.from({ length: 6 }, (_, index) => [source({ GivenNumber: String(index + 1001) })]) })
  const preview = await h.preview()
  assert.equal(preview.truncated, true)
  assert.equal(preview.rows.length, 5)
  await assert.rejects(h.apply(preview.previewToken), /SEARCH_TRUNCATED/)
  const collision = harness({ pages: [[source()], [source()]] })
  await assert.rejects(collision.preview(), /SEARCH_CHANGED/)
})

test('route enforces admin Tasks context and private responses; scope errors contain action guidance', async () => {
  let allowed = true, runs = 0
  const route = load('src/app/api/supplier-invoices/fortnox/route.ts', {
    'next/server': { NextResponse: { json: (body, options) => ({ body, ...options }) } },
    '@/lib/fortnox/http': { fortnoxFailure: () => { throw new Error('Unexpected') } },
    '@/lib/supplier-invoices/http': {
      supplierInvoiceContext: ({ adminOnly }) => {
        assert.equal(adminOnly, true)
        if (!allowed) throw new Error('ORG_ADMIN_REQUIRED')
        return context
      },
      supplierInvoiceRequestBody: () => ({}),
      supplierInvoiceError: (error) => ({ status: 403, error: error.message }),
    },
    '@/lib/supplier-invoices/fortnoxImportServer': { runFortnoxSupplierInvoiceImport: () => {
      runs++
      throw new Error('FORTNOX_SUPPLIER_INVOICE_CONSENT_REQUIRED')
    } },
  })
  allowed = false
  assert.equal((await route.POST(new Request('https://example.test/'))).status, 403)
  assert.equal(runs, 0)
  allowed = true
  const response = await route.POST(new Request('https://example.test/'))
  assert.equal(response.status, 409)
  assert.match(response.body.error, /Organisation → Integrationer/)
  assert.equal(response.headers['Cache-Control'], 'private, no-store')
})
