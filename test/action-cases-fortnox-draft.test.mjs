import test from 'node:test'
import assert from 'node:assert/strict'
import * as crypto from 'node:crypto'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import * as domain from '../src/lib/fortnox/domain.ts'
import * as flow from '../src/lib/action-cases/billingFlow.ts'
import * as statuses from '../src/lib/action-cases/invoiceStatus.ts'
import * as completion from '../src/lib/action-cases/projectCompletion.ts'

function load(file, deps) {
  const code = ts.transpileModule(readFileSync(new URL('../src/lib/' + file + '.ts', import.meta.url), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const m = { exports: {} }
  new Function('require', 'module', 'exports', code)(name => {
    if (name === 'server-only') return {}
    if (!(name in deps)) throw Error(name)
    return deps[name]
  }, m, m.exports)
  return m.exports
}
const provider = load('fortnox/provider', { './domain': domain })
const { fortnoxInvoiceDraft } = load('fortnox/invoiceDraft', { './domain': domain, './provider': provider })
const id = crypto.randomUUID
const ctx = { orgId: id(), userId: id(), isOrgAdmin: true }
const date = '2026-12-22'
function setup(flags = {}) {
  const caseId = id(), basisId = id(), calls = [], writes = []
  const candidate = { key: 'change:fixed', title: 'Test', group: 'change', mode: 'fixed', fixedGrossOre: 6951123,
    hourlyGrossOre: null, markupPercent: null, budgetGrossOre: null, reference: 'Test', conditions: '', fingerprint: 'v1' }
  const state = { candidates: [candidate], suppliers: [], canManage: true, cancelled: false, legacyCount: 0,
    openQuestions: 0, issuer: 'Testbolag', recipient: 'Test Kund', billingCustomerId: id(), fortnoxDraftEnabled: true,
    flow: flow.emptyBillingFlow(), revision: 1, contextHash: 'A'.repeat(32) }
  const run = (operation, rest) => flow.applyBillingCommand(state.flow, { operation, id: id(), date, ...rest }, state, date + 'T12:00:00Z')
  const agreementId = id()
  state.flow = run('register_agreement', { id: agreementId, key: candidate.key, fingerprint: 'v1', vatRate: 25,
    evidence: 'Testvillkor', approvedBy: 'Testkund', approvedOn: date })
  for (const netOre of [3951760, 1609138]) state.flow = run('create_entry', { agreementId, description: 'VVS',
    netOre, fulfilled: 'Arbetet utfört', reason: 'Test' })
  const entries = state.flow.entries.map(e => ({ id: id(), entryId: e.id, netOre: e.netOre }))
  state.flow = run('reserve_basis', { id: basisId, title: 'Test', note: '', lines: flags.twoBases ? entries.slice(0, 1) : entries })
  if (flags.twoBases) state.flow = run('reserve_basis', { title: 'Test 2', note: '', lines: entries.slice(1) })
  let invoice, links = []
  async function send(url, opts) {
    const { pathname, search } = new URL(url)
    assert.equal(opts.redirect, 'error')
    calls.push(opts.method + ' ' + pathname)
    if (pathname === '/3/inbox') {
      if (opts.method === 'GET') return Response.json({ Folder: { Folders: flags.folders ?? [
        { Name: 'Inbox_s', Id: 'not-this' }, { Name: 'Inbox_kf', Id: 'customer-invoices' }
      ] } })
      assert.equal(search, '?folderid=customer-invoices')
      const request = new Request(url, opts)
      assert.equal(await (await request.formData()).get('file').text(), '%PDF-test')
      return Response.json({ File: { Id: 'inbox-1', ArchiveFileId: 'file-1' } }, { status: flags.uploadFail ? 403 : 201 })
    }
    if (pathname === '/3/inbox/customer-invoices' && opts.method === 'GET') {
      return Response.json({ Folder: { Id: 'customer-invoices', Files: [
        { Id: 'other', Name: 'Fakturaunderlag-' + basisId.slice(0, 8) + '.pdf', ArchiveFileId: 'other-file' },
        { Id: 'inbox-1', Name: flags.wrongName ? 'unrelated.pdf' : 'Fakturaunderlag-' + basisId.slice(0, 8) + '.pdf', ArchiveFileId: 'file-1' }
      ] } })
    }
    if (pathname === '/3/invoices' && opts.method === 'GET') {
      assert.equal(new URLSearchParams(search).get('externalinvoicereference1'), invoice.ExternalInvoiceReference1)
      if ((flags.year || flags.rejection) && !flags.found && calls.filter(c => c === 'POST /3/invoices').length === 1) {
        return Response.json({ Invoices: [], MetaInformation: { '@TotalResources': flags.total ?? 0 } })
      }
      return Response.json({ Invoices: [{ ...invoice, DocumentNumber: '123' }], MetaInformation: { '@TotalResources': flags.matches ?? 1 } })
    }
    if (pathname === '/3/invoices') {
      invoice = JSON.parse(opts.body).Invoice
      if ((flags.year || flags.rejection) && calls.filter(c => c === 'POST /3/invoices').length === 1) {
        return Response.json({ ErrorInformation: { Code: flags.rejection ?? 2001358 } }, { status: flags.yearStatus ?? 400 })
      }
      if (flags.unknown) throw Error('lost')
      return Response.json({ Invoice: { DocumentNumber: '123' } }, { status: 201 })
    }
    if (pathname === '/3/invoices/123') return Response.json({ Invoice: { ...invoice, DocumentNumber: '123',
      Net: 55608.98, TotalVAT: 13902.25, Total: flags.wrongTotal ? 69511 : 69511.23, Sent: false, Booked: false, Cancelled: false,
      ...flags.remote } })
    assert.equal(pathname, '/api/fileattachments/attachments-v1')
    if (opts.method === 'POST') {
      links = JSON.parse(opts.body)
      if (flags.attachmentTimeout) throw Error('lost')
    }
    return Response.json(links)
  }
  const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: { name: 'Test Kund',
    fortnox_tenant_id: flags.mismatch ? 'other' : '42', fortnox_customer_number: '0007' } }) }
  const server = load('action-cases/fortnoxDraftServer', {
    'node:crypto': crypto, './billingFlow': flow, './projectCompletion': completion,
    '@/lib/supabase/admin': { createSupabaseAdminClient: () => ({ from: table => {
      if (table === 'organization_customers') return q
      assert.equal(table, 'gizmo_fortnox_project_links')
      const filters = {}
      const query = {
        select: () => query,
        eq: (key, value) => { filters[key] = value; return query },
        maybeSingle: async () => {
          assert.deepEqual(filters, { org_id: ctx.orgId, tenant_id: '42', case_id: caseId })
          return { data: flags.project ? { project_number: flags.project } : null, error: flags.linkError }
        },
      }
      return query
    } }) },
    '@/lib/fortnox/server': { getFortnoxDraftAccess: async (_, target) => {
      if (target.tenantId !== '42') flow.billingFail('FORBIDDEN')
      return { profileId: ctx.userId, tenantId: '42', accessToken: 'test', companyName: 'Testbolag' }
    } },
    '@/lib/fortnox/invoiceDraft': { fortnoxInvoiceDraft: token => fortnoxInvoiceDraft(token, send) },
    '@/lib/fortnox/provider': { readFortnoxDirectoryCustomer: async () => ({ name: 'Test Kund', number: flags.wrongNumber ? '8' : '0007' }) },
    './billingPdfServer': { renderBillingPdf: async (_, __, ___, b, keys) => {
      assert.equal(b.recipient, 'Test Kund')
      assert.equal(b.status, 'exported'); assert.deepEqual(keys, ['selected']); return Buffer.from('%PDF-test')
    } },
    './billingFlowServer': { getBillingFlow: async () => structuredClone(state),
      saveFortnoxDraftStep: async (_, __, data, next, basis, step) => {
        if (state.revision !== data.revision) flow.billingFail('STALE')
        assert.equal(basis, basisId)
        flow.billingValidateFlow(next); writes.push(step)
        state.revision++; state.flow = structuredClone(next)
      } },
  })
  const request = (operation, body = {}, selected = basisId) => server.projectFortnoxDraft(ctx, caseId, selected,
    { operation, revision: state.revision, contextHash: state.contextHash, ...body })
  const confirm = async () => ({ ...await request('preview'), originals: ['selected'], confirmed: true })
  return { state, caseId, server, basisId, request, confirm, run, calls, writes, send, invoice: () => invoice, links: () => links }
}

test('leased batch reads only changes, retains the receipt on failure and notices cancellation', async () => {
  const flags = { remote: {} }
  const s = setup(flags)
  await s.request('create', await s.confirm())
  Object.assign(flags.remote, { Booked: true, Sent: true })
  const ledger = structuredClone(s.state.flow)
  const job = { org_id: ctx.orgId, action_case_id: s.caseId, customer_name: 'Test Kund',
    customer_number: '0007', tenant_id: '42', connection_version: 1, lease_id: id(), checks: {}, cursor_at: null }
  const reads = []
  let changed = false, offline = false
  const db = {
    rpc: async name => { assert.equal(name, 'claim_gizmo_invoice_status'); return { data: job } },
    from(table) {
      const filters = {}
      let patch
      const q = { eq(k, v) { filters[k] = v; return q }, gt: () => q, select: () => q,
        update(value) { assert.equal(table, 'gizmo_invoice_status'); patch = value; return q },
        async single() {
          assert.equal(filters.org_id, ctx.orgId)
          assert.equal(filters.action_case_id, s.caseId)
          if (table === 'action_case_billing_flows') return { data: { body: ledger } }
          assert.equal(filters.lease_id, job.lease_id)
          Object.assign(job, patch, { lease_id: id() })
          return {}
        } }
      return q
    },
  }
  const sync = load('action-cases/invoiceStatusSync', {
    './billingFlow': flow, './invoiceStatus': statuses,
    '@/lib/supabase/admin': { createSupabaseAdminClient: () => db },
    '@/lib/fortnox/server': { getLeasedInvoiceStatusToken: async () => 'fake' },
    '@/lib/fortnox/provider': { readFortnoxDirectoryCustomer: async () => ({ number: '0007', name: 'Test Kund' }) },
    '@/lib/fortnox/invoiceDraft': { fortnoxInvoiceDraft: token => fortnoxInvoiceDraft(token, (url, opts) => {
      assert.equal(opts.method, 'GET')
      const { pathname, searchParams } = new URL(url)
      reads.push(pathname)
      if (offline) throw Error('timeout')
      if (pathname === '/3/invoices') {
        assert.ok(searchParams.has('lastmodified'))
        assert.equal(searchParams.get('customernumber'), '0007')
        return Response.json({ Invoices: changed ? [{ CustomerNumber: '0007', DocumentNumber: 123 }] : [], MetaInformation: { '@TotalPages': 1 } })
      }
      return s.send(url, opts)
    }) },
  })
  const run = () => sync.syncInvoiceStatus(Date.now() + 20000)
  const done = () => flow.confirmedBasisKeys(s.caseId, statuses.visibleChecks(statuses.readyInvoices(ledger), job)).size
  await run()
  assert.equal(done(), 1)
  reads.length = 0
  await run()
  assert.deepEqual(reads, ['/3/invoices'])
  offline = true
  await run()
  assert.ok(job.failed_at)
  assert.equal(done(), 1)
  offline = false
  changed = true
  flags.remote.Cancelled = true
  await run()
  assert.equal(job.failed_at, null)
  assert.equal(done(), 0)
  assert.equal(job.checks[s.basisId].state, 'cancelled')
  assert.deepEqual(ledger, s.state.flow)
})

test('unsaved basis preview validates actual amounts, uses a clone and cannot write or submit a draft', async () => {
  const { state, caseId, server, writes, calls, request } = setup({ project: '3111' })
  const current = structuredClone(state), basis = current.flow.bases.pop()
  const command = { operation: 'reserve_basis', id: basis.id, title: basis.title, date, lines: basis.lines, note: '' }
  const payload = { revision: state.revision, contextHash: state.contextHash, command, includeDraft: true }
  const before = structuredClone(current)
  const { projectBillingPreview } = load('action-cases/billingPreviewServer', {
    './billingFlow': flow, './fortnoxDraftServer': server,
    './billingOriginals': { billingOriginals: async () => ({ options: [] }) },
    './billingPdfServer': { renderBillingPdf: async (_, __, workspace, b, keys) => {
      assert.deepEqual(keys, [])
      assert.equal(workspace.flow.bases.length, 1)
      assert.deepEqual(b.lines, basis.lines)
      return Buffer.from('%PDF-preview')
    } },
  })
  const preview = await projectBillingPreview(ctx, caseId, current, payload)
  assert.equal(preview.draft.projectNumber, '3111')
  assert.equal(preview.grossOre, 6951123)
  assert.equal(preview.draft.destination, (await request('preview')).destination)
  assert.equal(Buffer.from(preview.pdf, 'base64').toString(), '%PDF-preview')
  assert.deepEqual(current, before)
  const snapshot = structuredClone(state)
  const saved = { revision: state.revision, contextHash: state.contextHash, basisId: basis.id }
  const reopened = await projectBillingPreview(ctx, caseId, state, saved)
  assert.equal(reopened.pdf, preview.pdf)
  assert.equal(reopened.grossOre, preview.grossOre)
  assert.deepEqual(state, snapshot)
  await assert.rejects(projectBillingPreview(ctx, caseId, state, { ...saved, command }), /INVALID/)
  await assert.rejects(projectBillingPreview(ctx, caseId, state, { ...saved, basisId: id() }), /NOT_FOUND/)
  const cancelled = structuredClone(state)
  cancelled.flow.bases[0].status = 'cancelled'
  await assert.rejects(projectBillingPreview(ctx, caseId, cancelled, saved), /CANCELLED/)
  await assert.rejects(projectBillingPreview(ctx, caseId, current, { ...payload, revision: 0 }), /STALE/)
  await assert.rejects(projectBillingPreview(ctx, caseId, current, { ...payload, command: { operation: 'register_invoice' } }), /INVALID/)
  await assert.rejects(projectBillingPreview(ctx, caseId, { ...current, canManage: false }, payload), /FORBIDDEN/)
  assert.equal((await projectBillingPreview({ ...ctx, isOrgAdmin: false }, caseId, current, payload)).draft, undefined)
  assert.deepEqual(writes, [])
  assert.deepEqual(calls, [])
})

test('Inbox upload has a fixed length, closing CRLF, and one unmodified binary PDF part', async () => {
  const pdf = new Uint8Array([0, ...Buffer.from('%PDF-1.7\r\n'), 255, 0, 128, 1]).subarray(1, 14)
  let request
  const api = fortnoxInvoiceDraft('test', async (url, opts) => {
    if (opts.method === 'GET') return Response.json({ Folder: { Folders: [{ Name: 'Kundfakturor', Id: 'test-kf' }] } })
    request = new Request(url, opts)
    return Response.json({ File: { Id: 'saved-pdf', ArchiveFileId: 'archived-pdf' } }, { status: 201 })
  })
  assert.deepEqual(await api.upload(pdf, 'e2ee4a06-' + id()), { fileId: 'saved-pdf', archiveFileId: 'archived-pdf' })
  assert.equal(request.url, 'https://api.fortnox.se/3/inbox?folderid=test-kf')
  const bytes = Buffer.from(await request.clone().arrayBuffer())
  assert.equal(request.headers.get('content-length'), String(bytes.length))
  const boundary = request.headers.get('content-type').split('boundary=')[1]
  assert.ok(boundary && bytes.toString('latin1').endsWith('--' + boundary + '--\r\n'))
  const form = await request.formData()
  assert.deepEqual([...form.keys()], ['file'])
  const file = form.get('file')
  assert.equal(file.name, 'Fakturaunderlag-e2ee4a06.pdf')
  assert.equal(file.type, 'application/pdf')
  assert.deepEqual(new Uint8Array(await file.arrayBuffer()), pdf)
})

test('upload rejection records only status, a numeric provider code and a fixed category', async t => {
  const warn = t.mock.method(console, 'warn', () => {})
  const api = fortnoxInvoiceDraft('test', async () => Response.json({
    ErrorInformation: { Code: 12345, Message: 'Ingen fil var uppladdad för kund Hemlig' }
  }, { status: 400 }))
  await assert.rejects(api.upload(new Uint8Array([1]), id()), /BILLING_DRAFT_UPLOAD/)
  assert.deepEqual(warn.mock.calls[0].arguments, ['Fortnox draft rejected',
    { stage: 'UPLOAD', status: 400, providerCode: '12345', reason: 'missing-file', format: 'json' }])
})

test('parameter rejection is not mistaken for an unsupported PDF and never retried', async t => {
  const warn = t.mock.method(console, 'warn', () => {})
  const calls = []
  const api = fortnoxInvoiceDraft('test', async (url, opts) => {
    calls.push(opts.method)
    if (opts.method === 'GET') return Response.json({ Folder: { Folders: [{ Name: 'Inbox_kf', Id: 'Inbox_kf' }] } })
    return Response.json({ ErrorInformation: { Code: 2000588, Message: 'Ogiltig parameter i anropet.' } }, { status: 400 })
  })
  await assert.rejects(api.upload(new Uint8Array([1]), id()), /BILLING_DRAFT_UPLOAD/)
  assert.deepEqual(calls, ['GET', 'POST'])
  assert.equal(warn.mock.calls[0].arguments[1].reason, 'invalid-parameter')
})

test('no upload or invoice when the customer invoice folder cannot be identified safely', async t => {
  t.mock.method(console, 'warn', () => {})
  const good = { Name: 'Inbox_kf', Id: 'folder-id' }
  for (const folders of [[], [{ Name: 'Inbox_s', Id: 'other' }], [good, good], [{ ...good, Id: 'other&path=root' }]]) {
    const s = setup({ folders })
    await assert.rejects(s.request('create', await s.confirm()), /BILLING_DRAFT_UPLOAD/)
    assert.deepEqual(s.calls, ['GET /3/inbox'])
    assert.deepEqual(s.state.flow.fortnoxDrafts, [])
  }
})

test('non-JSON inbox rejections do not leak the response body', async t => {
  const warn = t.mock.method(console, 'warn', () => {})
  const api = fortnoxInvoiceDraft('test', async () => new Response(
    '<ErrorInformation><Code>32</Code><Message>Mapp saknas för Hemlig</Message></ErrorInformation>', { status: 400 }))
  await assert.rejects(api.upload(new Uint8Array([1]), id()), /BILLING_DRAFT_UPLOAD/)
  assert.deepEqual(warn.mock.calls[0].arguments[1],
    { stage: 'UPLOAD', status: 400, providerCode: '32', reason: 'folder', format: 'xml' })
})

test('drafts use exact consent, no existing supplier scope is added', () => {
  const scopes = domain.getFortnoxRequestedConnectionScopes(false, false, true)
  assert.deepEqual(scopes, ['companyinformation', 'customer', 'invoice', 'inbox'])
  assert.deepEqual(domain.getFortnoxCurrentConnectionScopes(scopes), scopes)
  assert.throws(() => domain.getFortnoxRequestedConnectionScopes(true, false, true))
  const combined = domain.getFortnoxRequestedConnectionScopes(true, true, true)
  assert.deepEqual(combined, [...domain.getFortnoxRequestedConnectionScopes(true, true), 'inbox'])
  assert.deepEqual(domain.getFortnoxCurrentConnectionScopes(combined), combined)
})

test('basis predating customer link requires matching number and explicit confirmation of the older recipient name', async () => {
  const bad = setup({ wrongNumber: true })
  await assert.rejects(bad.confirm(), /DRAFT_CUSTOMER/)
  const s = setup()
  s.state.projectCustomerName = 'Alias (Test Kund)'
  s.state.recipient = 'Test Kund\nProjektgatan 1'
  s.state.flow.bases[0].recipient = 'Alias (Annan Kund)'
  await assert.rejects(s.confirm(), /DRAFT_CUSTOMER/)
  s.state.flow.bases[0].recipient = 'Alias (Test Kund)'
  const preview = await s.confirm()
  assert.equal(preview.previousRecipient, 'Alias (Test Kund)')
  assert.equal(preview.companyName, 'Testbolag')
  await assert.rejects(s.request('create', preview), /DRAFT_CUSTOMER/)
  assert.equal(s.writes.length, 0)
  await s.request('create', { ...preview, confirmRecipient: true })
  assert.equal(s.state.flow.bases[0].recipient, 'Alias (Test Kund)')
})

test('one summary line + PDF, no address overwrite, no duplicate on concurrent submit, reserved not posted', async () => {
  const s = setup(), preview = await s.confirm()
  assert.equal(preview.grossOre, 6951123)
  assert.deepEqual(s.calls, []); assert.deepEqual(s.writes, [])
  const attempts = await Promise.allSettled([s.request('create', preview), s.request('create', preview)])
  assert.equal(attempts.filter(r => r.status === 'fulfilled').length, 1, String(attempts[0].reason))
  const invoice = s.invoice()
  assert.deepEqual(invoice.InvoiceRows, [{ Description: preview.description, DeliveredQuantity: '1', Price: 55608.98, VAT: 25 }])
  assert.equal(invoice.CustomerNumber, '0007')
  assert.equal(invoice.Address1, undefined); assert.equal(invoice.ZipCode, undefined)
  assert.deepEqual(s.links(), [{ entityId: 123, entityType: 'F', fileId: 'file-1', includeOnSend: true }])
  assert.deepEqual(s.calls.filter(v => v.startsWith('POST')), ['POST /3/inbox', 'POST /3/invoices', 'POST /api/fileattachments/attachments-v1'])
  assert.equal(s.state.flow.invoices.length, 0)
  assert.equal(s.state.flow.fortnoxDrafts[0].stage, 'ready')
  for (const op of ['release_basis', 'cancel_basis']) assert.throws(() => s.run(op, { id: s.basisId, confirmed: true }), /DRAFT_LOCKED/)
  const register = number => s.run('register_invoice', { number, issuer: s.state.issuer, kind: 'invoice',
    externalNetOre: 0, note: '', confirmed: true, lines: s.state.flow.bases[0].lines.map(l => ({ basisId: s.basisId, lineId: l.id, netOre: l.netOre })) })
  assert.throws(() => register('124'), /DRAFT_LOCKED/)
  assert.equal(register('123').invoices.length, 1)
})

test('existing draft with only Inbox Id recovers ArchiveFileId by id and exact name, without another upload or invoice', async () => {
  const flags = { wrongTotal: true, wrongName: true }
  const s = setup(flags)
  await assert.rejects(s.request('create', await s.confirm()), /MISMATCH/)
  const old = s.state.flow.fortnoxDrafts[0]
  assert.equal(old.fileId, 'inbox-1')
  delete old.archiveFileId
  flags.wrongTotal = false
  await assert.rejects(s.request('retry', await s.confirm()), /DRAFT_ATTACHMENT/)
  assert.deepEqual(s.links(), [])
  flags.wrongName = false
  await s.request('retry', await s.confirm())
  assert.equal(s.state.flow.fortnoxDrafts[0].archiveFileId, 'file-1')
  assert.equal(s.state.flow.fortnoxDrafts[0].stage, 'ready')
  assert.equal(s.links()[0].fileId, 'file-1')
  assert.deepEqual(s.calls.filter(v => v.startsWith('POST')), ['POST /3/inbox', 'POST /3/invoices', 'POST /api/fileattachments/attachments-v1'])
})

test('a linked project supports new bases without any per-project or per-basis switches', async () => {
  const s = setup({ twoBases: true })
  assert.equal((await s.confirm()).companyName, 'Testbolag')
  assert.equal((await s.request('preview', {}, s.state.flow.bases[1].id)).netOre, 1609138)
  await assert.rejects(s.request('preview', {}, id()), /NOT_FOUND/)
  s.state.flow.bases[0].recipient = 'Alias (Test Kund)'
  await assert.rejects(s.confirm(), /DRAFT_CUSTOMER/)
  s.state.fortnoxDraftEnabled = false
  await assert.rejects(s.confirm(), /FORBIDDEN/)
  assert.deepEqual(s.calls, [])
})

test('draft visibility requires an active same-tenant customer, connection, admin and project manager, not a pilot record', async () => {
  const s = setup({ twoBases: true })
  const source = { manager: ctx.userId, customer: { id: s.state.billingCustomerId } }
  const customer = { fortnox_customer_number: '0007', fortnox_tenant_id: '42' }
  const connection = { tenant_id: '42', granted_scopes: domain.FORTNOX_COMBINED_CONNECTION_SCOPES }
  const db = {
    rpc: async () => ({ data: { body: s.state.flow, source, history: [] } }),
    from(table) {
      assert.ok(['organization_customers', 'fortnox_connections'].includes(table))
      const filters = {}
      const q = { select: () => q, eq(k, v) { filters[k] = v; return q }, async maybeSingle() {
        const isCustomer = table === 'organization_customers'
        assert.deepEqual(filters, isCustomer ? { org_id: ctx.orgId, id: source.customer.id, is_active: true }
          : { org_id: ctx.orgId, status: 'connected' })
        return { data: isCustomer ? customer : connection }
      } }
      return q
    },
  }
  const server = load('action-cases/billingFlowServer', { '@/lib/supabase/admin': { createSupabaseAdminClient: () => db },
    './billingFlow': flow, './projectCompletion': completion, './billingFlowSources': { billingSourceContext: () => ({}) }, '../fortnox/domain': domain })
  const read = async (viewer = ctx) => (await server.getBillingFlow(viewer, id())).fortnoxDraftEnabled === true
  assert.equal(await read(), true)
  s.state.flow = flow.emptyBillingFlow()
  assert.equal(await read(), true, 'the first preview can offer a draft without saving a basis first')
  assert.equal(await read({ ...ctx, isOrgAdmin: false }), false)
  assert.equal(await read({ ...ctx, userId: id() }), false)
  connection.granted_scopes = domain.FORTNOX_SUPPLIER_INVOICE_ORIGINAL_CONNECTION_SCOPES
  assert.equal(await read(), false)
  connection.granted_scopes = domain.FORTNOX_DRAFT_CONNECTION_SCOPES
  assert.equal(await read(), true)
  customer.fortnox_tenant_id = '43'
  assert.equal(await read(), false)
  customer.fortnox_tenant_id = '42'
  customer.fortnox_customer_number = ''
  assert.equal(await read(), false)
  source.customer = null
  assert.equal(await read(), false)
})

test('auto check resolves a lost receipt and respects the replacement in Fortnox without touching either attachment', async () => {
  const s = setup({ unknown: true })
  await assert.rejects(s.request('reconcile'), /DRAFT_INVALID/)
  await assert.rejects(s.request('create', await s.confirm()), /DRAFT_UNKNOWN/)
  const replacement = { entityId: 123, entityType: 'F', fileId: 'customer-copy', includeOnSend: true }
  s.links().push(replacement)
  s.invoice().InvoiceRows[0].Description = 'Redigerad i Fortnox'
  const before = s.calls.length, version = s.state.revision
  const check = { number: '123', attachment: 'external', state: 'draft', amountChanged: false, booked: false, sent: false }
  assert.deepEqual(await s.request('reconcile'), { ...check, updated: true })
  assert.deepEqual(await s.request('reconcile'), check)
  assert.equal(s.state.revision, version + 1)
  assert.equal(s.state.flow.fortnoxDrafts[0].externalAttachment, true)
  assert.equal(s.state.flow.fortnoxDrafts[0].stage, 'ready')
  assert.equal(s.state.flow.invoices.length, 0)
  assert.equal(s.writes.at(-1), 'reconciled')
  assert.deepEqual(s.links(), [replacement])
  assert.ok(s.calls.slice(before).every(c => c.startsWith('GET ')))
  await assert.rejects(s.confirm(), /DRAFT_LOCKED/)
})

test('invoice status and external edits are informational, not a request to repair, send or post', async () => {
  const flags = { attachmentTimeout: true }
  const s = setup(flags)
  await assert.rejects(s.request('create', await s.confirm()), /DRAFT_ATTACHMENT/)
  const before = s.calls.length, version = s.state.revision
  flags.wrongTotal = true
  assert.equal((await s.request('reconcile')).amountChanged, true)
  flags.wrongTotal = false
  flags.remote = { Net: 1245.67, Sent: true }
  assert.deepEqual(await s.request('reconcile'), { number: '123', state: 'sent', booked: false, sent: true,
    attachment: 'original', amountChanged: true, netOre: 124567 })
  flags.remote = { Cancelled: true }
  assert.equal((await s.request('reconcile')).state, 'cancelled')
  flags.remote = { Booked: true }
  s.links()[0].includeOnSend = false
  assert.equal((await s.request('reconcile')).attachment, 'excluded')
  assert.equal(s.state.revision, version)
  s.links()[0].includeOnSend = true
  assert.deepEqual(await s.request('reconcile'), { number: '123', state: 'booked', attachment: 'original', amountChanged: false, booked: true, sent: false, updated: true })
  const confirmedRevision = s.state.revision
  assert.deepEqual(await s.request('status'), { completed: false })
  flags.remote = { Sent: true, Booked: false }
  assert.deepEqual(await s.request('status'), { completed: false })
  flags.remote = { Sent: true, Booked: true, Cancelled: true }
  assert.deepEqual(await s.request('status'), { completed: false })
  flags.remote = { Booked: true }
  flags.remote.Sent = true
  assert.deepEqual(await s.request('status'), { completed: true })
  assert.equal(s.state.revision, confirmedRevision)
  s.links()[0].fileId = 'changed'
  assert.equal((await s.request('reconcile')).attachment, 'external')
  s.links().pop()
  assert.deepEqual(await s.request('reconcile'), { number: '123', state: 'sent', attachment: 'missing', amountChanged: false, booked: true, sent: true })
  assert.equal(s.state.flow.invoices.length, 0)
  assert.ok(s.calls.slice(before).every(c => c.startsWith('GET ')))
})

test('missing file, ambiguous match, wrong invoice or customer and active transfer never bind a draft', async () => {
  const flags = { unknown: true }
  const s = setup(flags)
  await assert.rejects(s.request('create', await s.confirm()), /DRAFT_UNKNOWN/)
  const before = s.calls.length, version = s.state.revision
  assert.equal((await s.request('reconcile')).attachment, 'missing')
  flags.matches = 2
  await assert.rejects(s.request('reconcile'), /DRAFT_UNKNOWN/)
  flags.matches = 1
  for (const remote of [{ CustomerNumber: 'other' }, { ExternalInvoiceReference1: 'other' }, { DocumentNumber: '456' }]) {
    flags.remote = remote
    await assert.rejects(s.request('reconcile'), /DRAFT_MISMATCH/)
  }
  flags.remote = {}
  s.links().push({ entityId: 888, entityType: 'F', fileId: 'other', includeOnSend: true })
  await assert.rejects(s.request('reconcile'), /DRAFT_MISMATCH/)
  s.state.flow.fortnoxDrafts[0].busyUntil = Date.now() + 10000
  await assert.rejects(s.request('reconcile'), /DRAFT_LOCKED/)
  assert.equal(s.state.revision, version)
  assert.ok(s.calls.slice(before).every(c => c.startsWith('GET ')))
})

test('lost attachment response retries reading same invoice and existing attachment, no duplicate uploads', async () => {
  const s = setup({ attachmentTimeout: true })
  await assert.rejects(s.request('create', await s.confirm()), /DRAFT_ATTACHMENT/)
  assert.equal(s.state.flow.fortnoxDrafts[0].number, '123')
  await s.request('retry', await s.confirm())
  assert.equal(s.state.flow.fortnoxDrafts[0].stage, 'ready')
  assert.equal(s.calls.filter(v => v.startsWith('POST')).length, 3)
})

test('inbox failure leaves no invoice, unknown invoice outcome never retries POST', async () => {
  const a = setup({ uploadFail: true })
  await assert.rejects(a.request('create', await a.confirm()), /DRAFT_UPLOAD/)
  assert.deepEqual(a.calls, ['GET /3/inbox', 'POST /3/inbox']); assert.deepEqual(a.state.flow.fortnoxDrafts, [])
  const s = setup({ unknown: true })
  await assert.rejects(s.request('create', await s.confirm()), /DRAFT_UNKNOWN/)
  const preview = await s.confirm()
  await assert.rejects(s.request('create', preview), /STALE/)
  await s.request('retry', preview)
  assert.equal(s.state.flow.fortnoxDrafts[0].stage, 'ready')
  assert.equal(s.calls.filter(v => v === 'POST /3/invoices').length, 1)
})

test('Fortnox project link is scoped to the current tenant, shown in preview and bound to the posted row', async () => {
  const flags = { project: '003114' }
  const s = setup(flags)
  const preview = await s.confirm()
  assert.equal(preview.projectNumber, '003114')
  assert.equal(preview.projectLinked, true)
  await assert.rejects(s.request('create', { ...preview, projectNumber: 'other' }), /DRAFT_PROJECT/)
  flags.project = '001'
  await assert.rejects(s.request('create', preview), /STALE/)
  flags.linkError = true
  await assert.rejects(s.request('preview'), /DRAFT_PROJECT/)
  assert.deepEqual(s.calls, [])
  flags.linkError = false
  await s.request('create', await s.confirm())
  assert.equal(s.invoice().InvoiceRows[0].Project, '001')
  assert.equal(s.links().length, 1)
})

test('explicit 2002378 rejection can resume with a project and the same PDF, without duplicate posting', async t => {
  t.mock.method(console, 'warn', () => {})
  const s = setup({ rejection: '2002378' })
  const first = await s.confirm()
  assert.equal(first.projectLinked, false)
  await assert.rejects(s.request('create', { ...first, projectNumber: '3114\nother' }), /DRAFT_PROJECT/)
  await assert.rejects(s.request('create', first), /DRAFT_REJECTED/)
  const rejected = s.state.flow.fortnoxDrafts[0]
  assert.equal(rejected.stage, 'invoice_rejected')
  assert.equal(rejected.busyUntil, 0)
  const next = { ...await s.confirm(), projectNumber: '3114' }
  assert.equal(next.resume, true)
  await assert.rejects(s.request('resume', { ...next, confirmed: false }), /STALE/)
  const results = await Promise.allSettled([s.request('resume', next), s.request('resume', next)])
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  assert.equal(s.invoice().InvoiceRows[0].Project, '3114')
  assert.equal(s.invoice().ExternalInvoiceReference1, rejected.reference)
  assert.equal(s.state.flow.fortnoxDrafts[0].stage, 'ready')
  assert.equal(s.calls.filter(v => v === 'POST /3/inbox').length, 1)
  assert.equal(s.calls.filter(v => v === 'POST /3/invoices').length, 2)
  assert.equal(s.links().length, 1)
})

test('uncertain response is not a rejection and a different project cannot receive the PDF', async t => {
  t.mock.method(console, 'warn', () => {})
  for (const flags of [{ rejection: 2002378, yearStatus: 500 }, { rejection: 12345 }]) {
    const s = setup(flags)
    await assert.rejects(s.request('create', await s.confirm()), /DRAFT_UNKNOWN/)
    assert.equal((await s.confirm()).resume, false)
    await assert.rejects(s.request('resume', await s.confirm()), /STALE/)
    assert.equal(s.calls.filter(v => v === 'POST /3/invoices').length, 1)
  }
  const remote = {}
  const s = setup({ project: '3114', remote })
  const preview = await s.confirm()
  remote.InvoiceRows = [{ Description: preview.description, Project: '3115', DeliveredQuantity: '1', Price: 55608.98, VAT: 25 }]
  await assert.rejects(s.request('create', preview), /DRAFT_MISMATCH/)
  assert.equal(s.links().length, 0)
})

test('confirmed year rejection reuses the upload once, only after a new confirmation and empty lookup', async t => {
  t.mock.method(console, 'warn', () => {})
  const s = setup({ year: true })
  await assert.rejects(s.request('create', await s.confirm()), /BILLING_DRAFT_YEAR/)
  const rejected = s.state.flow.fortnoxDrafts[0]
  assert.equal(rejected.stage, 'year_rejected')
  const confirmed = await s.confirm()
  assert.equal(confirmed.resume, true)
  await assert.rejects(s.request('retry', confirmed), /STALE/)
  const results = await Promise.allSettled([s.request('resume', confirmed), s.request('resume', confirmed)])
  assert.equal(results.filter(a => a.status === 'fulfilled').length, 1)
  const final = s.state.flow.fortnoxDrafts[0]
  assert.equal(final.stage, 'ready')
  assert.equal(final.reference, rejected.reference)
  assert.equal(final.fileId, rejected.fileId)
  assert.deepEqual(s.calls.filter(v => v.startsWith('POST')), [
    'POST /3/inbox', 'POST /3/invoices', 'POST /3/invoices', 'POST /api/fileattachments/attachments-v1'
  ])
})

test('existing invoice is reused; conflicting count and uncertain errors cannot authorize another invoice', async t => {
  t.mock.method(console, 'warn', () => {})
  for (const flags of [{ found: true }, { total: 1 }, { yearStatus: 500 }, { unknown: true }]) {
    const s = setup({ year: true, ...flags })
    await assert.rejects(s.request('create', await s.confirm()), flags.yearStatus ? /DRAFT_UNKNOWN/ : /DRAFT_YEAR/)
    if (flags.found) await s.request('resume', await s.confirm())
    else await assert.rejects(s.request('resume', await s.confirm()), flags.yearStatus ? /STALE/ : /DRAFT_UNKNOWN/)
    if (flags.unknown) {
      assert.equal((await s.confirm()).resume, false)
      await assert.rejects(s.request('resume', await s.confirm()), /STALE/)
      await s.request('retry', await s.confirm())
    }
    assert.equal(s.calls.filter(c => c === 'POST /3/invoices').length, flags.unknown ? 2 : 1)
    assert.equal(s.calls.filter(c => c === 'POST /3/inbox').length, 1)
  }
})

test('only an expired pre-invoice upload can be replaced; an active claim stays locked', async () => {
  const s = setup()
  const basis = s.state.flow.bases[0]
  basis.status = 'exported'; basis.exportedAt = date + 'T12:00:00Z'
  const draft = { basisId: s.basisId, stage: 'uploading', reference: 'first', customerNumber: '0007',
    description: 'Test', tenantId: '42', number: '', fileId: '', busyUntil: Date.now() + 120000 }
  s.state.flow.fortnoxDrafts = [draft]
  await assert.rejects(s.confirm(), /DRAFT_LOCKED/)
  draft.busyUntil = 0
  await s.request('create', await s.confirm())
  assert.equal(s.state.flow.fortnoxDrafts.length, 1)
  assert.notEqual(s.state.flow.fortnoxDrafts[0].reference, 'first')
  assert.equal(s.state.flow.fortnoxDrafts[0].stage, 'ready')
})

test('an exact Fortnox rounding difference allows attachment; altered prices, VAT and unexplained differences do not', async () => {
  for (const included of [false, true]) {
    const d = { number: '1398', customerNumber: 'test', reference: 'GZtest', archiveFileId: 'original',
      netOre: 2135566, vatOre: 533892, vatRate: 25, description: 'Enligt specifikation', projectNumber: '3114' }
    const row = { Price: included ? 26694.58 : 21355.66, Description: d.description, Project: d.projectNumber, DeliveredQuantity: 1, VAT: 25 }
    const invoice = { DocumentNumber: d.number, CustomerNumber: d.customerNumber, InvoiceType: 'INVOICE',
      Net: 21355.66, TotalVAT: 5338.92, Total: 26695, RoundOff: 0.42, Currency: 'SEK', VATIncluded: included,
      Sent: false, Booked: false, Cancelled: false, ExternalInvoiceReference1: d.reference, InvoiceRows: [row] }
    let links = [], posts = 0
    const api = fortnoxInvoiceDraft('test', async (url, opts) => {
      if (String(url).endsWith('/invoices/1398')) return Response.json({ Invoice: invoice })
      if (opts.method === 'POST') { posts++; links = JSON.parse(opts.body) }
      return Response.json(links)
    })
    await api.attach(d)
    assert.equal((await api.inspect(d)).amountChanged, false)
    assert.equal(links[0].includeOnSend, true)
    for (const changes of [{ RoundOff: undefined }, { RoundOff: 0.41 }, { Total: 26696, RoundOff: 1.42 },
      { Net: 21355.67 }, { TotalVAT: 5338.93 }, { InvoiceRows: [{ ...row, Price: row.Price + 0.01 }] }]) {
      const before = { ...invoice }
      Object.assign(invoice, changes)
      await assert.rejects(api.attach(d), /DRAFT_MISMATCH/)
      Object.assign(invoice, before)
    }
    assert.equal(posts, 1)
  }
  const down = setup({ remote: { Total: 69511, RoundOff: -0.23 } })
  await down.request('create', await down.confirm())
  assert.equal(down.links().length, 1)
})

test('blocks changed customer, tenant, amount, unexpected VAT and unavailable draft access', async () => {
  const s = setup({ mismatch: true })
  await assert.rejects(s.confirm(), /FORBIDDEN/)
  assert.deepEqual(s.calls, [])
  const a = setup({ wrongTotal: true })
  await assert.rejects(a.request('create', await a.confirm()), /DRAFT_MISMATCH/)
  assert.deepEqual(a.links(), [])
  const b = setup(), preview = await b.confirm()
  b.state.recipient = 'Ny kund'
  await assert.rejects(b.request('create', preview), /DRAFT_CUSTOMER/)
  b.state.recipient = 'Test Kund'
  b.state.flow.bases[0].lines[0].vatRate = 12
  await assert.rejects(b.confirm(), /DRAFT_INVALID/)
  b.state.fortnoxDraftEnabled = false
  await assert.rejects(b.confirm(), /FORBIDDEN/)
  assert.deepEqual(b.calls, [])
})
