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
  Total: '1250.00', VAT: 250, Balance: '1250', Cancelled: false, Credit: false, ...changes })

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
      if (table === 'fortnox_supplier_invoice_inbox') return {
        select() { return this },
        eq(field, value) {
          assert.ok(field === 'org_id' ? value === context.orgId : field === 'tenant_id' && value === '89')
          return this
        },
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
      return { data: options.result ?? {
        id: id(9), given_number: payload.p_given_number, status: payload.p_expected_project_case_id ? 'project' : 'review',
        project_case_id: payload.p_expected_project_case_id, supplier_invoice_id: payload.p_body ? id(4) : null,
        snapshot: payload.p_snapshot, reason: payload.p_reason, revision: 1,
        outcome: payload.p_body ? 'created' : payload.p_expected_project_case_id ? 'project_metadata' : 'needs_review',
      }, error: null }
    },
  }
  const backend = load(`${path}/fortnoxImportServer.ts`, {
    'server-only': {}, 'node:crypto': crypto,
    '@/lib/fortnox/server': { getFortnoxSupplierInvoiceAccess: async (orgId) => {
      assert.equal(orgId, context.orgId)
      return { tenantId: '89', profileId: options.actor ?? context.userId, accessToken: 'mock-token', connectionVersion: options.connectionVersion ?? 4 }
    } },
    '@/lib/fortnox/provider': {
      getFortnoxConfiguration: () => ({ clientSecret: 'test-key' }),
      listFortnoxSupplierInvoices: async (token, input) => {
        assert.equal(token, 'mock-token')
        queries.push(input)
        const pages = options.pages ?? [[source()]]
        return { rows: pages[input.page ? input.page - 1 : 0], totalPages: pages.length,
          totalResources: pages.reduce((sum, rows) => sum + rows.length, 0) }
      },
      fetchFortnoxSupplierInvoice: async (_token, value) => {
        details.push(value)
        const result = options.detail ?? options.pages?.flat().find((row) => row.GivenNumber === value) ?? source({ VAT: '250.00' })
        return result
      },
    },
    '@/lib/supabase/admin': { createSupabaseAdminClient: () => db },
    './domain': domain, './fortnoxImportDomain': importDomain, './fortnoxImportContracts': contracts, './fortnoxInboxStorage': inboxStorage,
    './fortnoxProjectLinks': { readGizmoFortnoxProjectLinks: async (_db, org, tenant) => {
      assert.deepEqual([org, tenant], [context.orgId, '89'])
      return options.links ?? [{ caseId: id(3), projectNumber: '3111', title: 'Provprojekt', isClosed: false }]
    } },
  })
  const preview = (overrides = {}) => backend.runFortnoxSupplierInvoiceImport(context, { operation: 'preview', ...search, ...overrides })
  const apply = (previewToken, overrides = {}) => backend.runFortnoxSupplierInvoiceImport(context, {
    operation: 'import', ...search, givenNumbers: ['1001'], previewToken, ...overrides,
  })
  return { options, calls, queries, details, preview, apply }
}

test('date bounds, validated project codes and canonical numbers reject malformed selections', () => {
  assert.throws(() => importDomain.parseInvoiceImportRequest({ operation: 'preview', ...search, fromDate: '2026-02-30' }), /PERIOD_INVALID/)
  assert.throws(() => importDomain.parseInvoiceImportRequest({ operation: 'preview', ...search, fromDate: '2025-02-01' }), /PERIOD_INVALID/)
  assert.throws(() => importDomain.parseInvoiceImportRequest({ operation: 'preview', ...search, projectNumber: 'bad space' }), /REQUEST_INVALID/)
  assert.throws(() => importDomain.parseInvoiceImportRequest({ operation: 'preview', ...search, organizationId: '' }), /REQUEST_INVALID/)
  assert.throws(() => importDomain.parseInvoiceImportRequest({ operation: 'import', ...search, givenNumbers: ['1001', '01001'], previewToken: `v1.1111111111111.${'A'.repeat(43)}` }), /REQUEST_INVALID/)
  assert.equal(importDomain.canonicalGivenNumber('0001001'), '1001')
  assert.equal(importDomain.canonicalGivenNumber(2147483648), null)
})

test('preview never writes; submit uses date, provider ID, tenant and one confirmed project allocation', async () => {
  const h = harness()
  const initial = await h.preview()
  assert.equal(initial.rows[0].status, 'new')
  assert.equal(initial.rows[0].projectName, 'Provprojekt')
  assert.equal(h.calls.length, 0)
  const result = await h.apply(initial.previewToken)
  assert.equal(result.imported, 1)
  assert.equal(result.placedInProject, 1)
  assert.equal(result.rows[0].invoiceId, id(4))
  assert.deepEqual(h.details, ['1001'])
  assert.equal(h.queries[0].projectNumber, '3111')
  const [call] = h.calls
  assert.equal(call.name, 'route_fortnox_supplier_invoice')
  const { p_org_id, p_tenant_id, p_connection_version, p_given_number, p_fortnox_project_number, p_body } = call.payload
  assert.deepEqual([p_org_id, p_tenant_id, p_connection_version, p_given_number, p_fortnox_project_number], [context.orgId, '89', 4, '1001', '3111'])
  assert.equal(p_body.netAmountOre, 100000)
  assert.equal(p_body.vatAmountOre, 25000)
  assert.equal(p_body.invoiceDate, '2026-02-03')
  assert.equal(p_body.allocations[0].caseId, id(3))
  assert.equal(p_body.allocations[0].itemId, null)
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
  assert.equal(newPreview.rows[0].status, 'new')
  assert.equal((await newInvoice.apply(newPreview.previewToken)).imported, 1)
})

test('known project invoices with unresolved financial fields stay visible outside project totals', async () => {
  for (const fields of [{ Balance: '0' }, { Balance: 500 }, { Credit: true }, { Cancelled: true }, { Currency: 'EUR' },
    { CreditReference: 29 }, { DueDate: '' }, { Credit: undefined }]) {
    const h = harness({ pages: [[source(fields)]] })
    const preview = await h.preview()
    assert.equal(preview.rows[0].status, 'review', JSON.stringify(fields))
    assert.equal(preview.rows[0].disposition, 'project_pending')
    const result = await h.apply(preview.previewToken)
    assert.equal(result.placedInProject, 1)
    assert.equal(result.imported, 0)
    assert.equal(result.savedForReview, 0)
    assert.equal(h.calls[0].payload.p_expected_project_case_id, id(3))
    assert.equal(h.calls[0].payload.p_body, null)
  }
})

test('missing, mixed, and unmapped projects are saved for manual review', async () => {
  for (const options of [{ links: [] }, { pages: [[source({ Project: '' })]] },
    { pages: [[source({ SupplierInvoiceRows: [{ Project: '3112' }] })]] }]) {
    const h = harness(options)
    const preview = await h.preview()
    assert.equal(preview.rows[0].disposition, 'review')
    assert.equal(preview.rows[0].canSave, true)
    const result = await h.apply(preview.previewToken)
    assert.equal(result.savedForReview, 1)
    assert.equal(result.review, 1)
    assert.equal(h.calls[0].payload.p_expected_project_case_id, null)
    assert.equal(h.calls[0].payload.p_body, null)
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

test('a later preview can promote auto-routed project metadata from sparse list plus valid details', async () => {
  const h = harness({
    inbox: [{
      id: id(9), given_number: '1001', status: 'project', revision: 1, reason: importDomain.IMPORT_REVIEW.missingFields,
      project_case_id: id(3), supplier_invoice_id: null, manually_routed: false,
      snapshot: inboxStorage.fortnoxInboxSnapshot(importDomain.readFortnoxInvoice(source())),
    }],
    pages: [[source({ VAT: undefined, Credit: undefined })]], detail: source(),
  })
  const preview = await h.preview()
  assert.equal(preview.rows[0].disposition, 'project')
  assert.equal(preview.rows[0].canSave, true)
  assert.equal((await h.apply(preview.previewToken)).imported, 1)
  assert.equal(h.calls[0].payload.p_expected_project_case_id, id(3))
})

test('a possible duplicate is kept in review even if a later document leaves the ambiguous match unresolved', async () => {
  const h = harness({ ledger: [local({ supplierName: 'Annan leverantör' })] })
  const preview = await h.preview()
  assert.equal(preview.rows[0].reason, importDomain.IMPORT_REVIEW.possibleDuplicate)
  assert.equal(preview.rows[0].disposition, 'review')
  assert.equal((await h.apply(preview.previewToken)).savedForReview, 1)
  assert.equal(h.calls[0].payload.p_body, null)
  assert.equal(h.calls[0].payload.p_reason, 'possible_duplicate')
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
  await assert.rejects(backend.getFortnoxSupplierInvoiceInbox({ ...context, isAdmin: false }, id(20)), /FORBIDDEN/)
  assert.deepEqual(queries, [])
  const workspace = await backend.getFortnoxSupplierInvoiceInbox({ ...context, isAdmin: true }, id(3))
  assert.equal(workspace.canManage, true)
  assert.deepEqual(workspace.entries.map((entry) => entry.canMove), [true, false])
  assert.ok(queries.some(([table, key, value]) => table === 'fortnox_supplier_invoice_inbox' && key === 'project_case_id' && value === id(3)))
  const member = await backend.getFortnoxSupplierInvoiceInbox({ ...context, isAdmin: false }, id(3))
  assert.equal(member.canManage, false)
  assert.equal(member.entries.length, 2)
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
