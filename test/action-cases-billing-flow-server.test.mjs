import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID as id } from 'node:crypto'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import * as domain from '../src/lib/action-cases/billingFlow.ts'
import * as economy from '../src/lib/action-cases/economyOverview.ts'
import * as sources from '../src/lib/action-cases/billingFlowSources.ts'
import * as completion from '../src/lib/action-cases/projectCompletion.ts'
import * as fortnox from '../src/lib/fortnox/domain.ts'

const ctx = { orgId: id(), userId: id() }, caseId = id(), hash = '0123456789abcdef0123456789abcdef'
function load(file, dependencies) {
  const code = ts.transpileModule(readFileSync(new URL('../' + file, import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, m = { exports: {} }
  new Function('require', 'module', 'exports', code)(name => { if (name in dependencies) return dependencies[name]; throw Error(name) }, m, m.exports)
  return m.exports
}
function harness(options = {}) {
  const reads = [], calls = [], raw = { source: { caseId, title: 'Test', manager: options.denied ? id() : ctx.userId, status: 'in_progress', legacy: [], openQuestions: 0 }, body: options.body ?? null, revision: options.revision ?? 0, contextHash: hash, history: [] }
  const db = { rpc: async (name, args) => { calls.push({ name, args }); return options.error ? { error: options.error } : { data: name.startsWith('read_') ? raw : { revision: 1 } } },
    from(table) { const read = { table, filters: [] }; reads.push(read); const q = { select() { return q }, eq(...args) { read.filters.push(args); return q }, maybeSingle: async () => ({ data: options.previous || null }) }; return q } }
  const server = load('src/lib/action-cases/billingFlowServer.ts', { 'server-only': {}, '@/lib/supabase/admin': { createSupabaseAdminClient: () => db }, '../fortnox/domain': fortnox, './projectCompletion': completion, './billingFlow': domain, './billingFlowSources': sources })
  return { ...server, reads, calls, raw }
}
const command = { operation: 'confirm_legacy', note: 'Fiktiv avstämning' }
const request = () => ({ requestId: id(), revision: 0, contextHash: hash, command })

test('billing reads remain read-only and scoped to the authenticated organization/project', async () => {
  const h = harness(), w = await h.getBillingFlow(ctx, caseId)
  assert.equal(w.revision, 0); assert.deepEqual(w.flow, domain.emptyBillingFlow()); assert.equal(w.canManage, true)
  assert.deepEqual(h.calls, [{ name: 'read_project_billing_flow', args: { p_org: ctx.orgId, p_case: caseId, p_actor: ctx.userId } }])
  await assert.rejects(harness({ body: { version: 1 } }).getBillingFlow(ctx, caseId), /INVALID/)
  await assert.rejects(harness({ error: { code: '42883' } }).getBillingFlow(ctx, caseId), /SCHEMA_REQUIRED/)
})

test('only manager commands reach the billing RPC; arbitrary client body/contract fields are ignored', async () => {
  const h = harness(), payload = { ...request(), body: { prices: 'attack' }, contract: 'attack' }
  await h.writeBillingFlow(ctx, caseId, payload)
  const write = h.calls.at(-1)
  assert.equal(write.name, 'write_project_billing_flow'); assert.deepEqual(write.args.p_body, { ...domain.emptyBillingFlow(), legacyConfirmed: true, legacyNote: command.note })
  assert.deepEqual(write.args.p_request, command); assert.equal(write.args.p_actor, ctx.userId); assert.equal(write.args.p_org, ctx.orgId)
  assert.deepEqual(h.reads[0].filters.slice(1), [['org_id', ctx.orgId], ['action_case_id', caseId]])
  const denied = harness({ denied: true }); await assert.rejects(denied.writeBillingFlow(ctx, caseId, request()), /FORBIDDEN/)
  assert.equal(denied.calls.length, 1)
  for (const patch of [{ requestId: 'x' }, { revision: -1 }, { contextHash: '' }, { command: { operation: 'paid' } }]) await assert.rejects(harness().writeBillingFlow(ctx, caseId, { ...request(), ...patch }), /INVALID/)
})

test('uncertain responses replay exactly while stale or altered commands cannot overwrite newer data', async () => {
  const r = request(), previous = { revision: 1, request: command, actor_id: ctx.userId }, h = harness({ revision: 9, previous })
  assert.deepEqual(await h.writeBillingFlow(ctx, caseId, r), { revision: 1 }); assert.equal(h.calls.length, 1)
  await assert.rejects(h.writeBillingFlow(ctx, caseId, { ...r, command: { ...command, note: 'Ändrat' } }), /STALE/)
  await assert.rejects(harness({ revision: 1 }).writeBillingFlow(ctx, caseId, r), /STALE/)
  await assert.rejects(harness().writeBillingFlow(ctx, caseId, { ...r, contextHash: '1'.repeat(32) }), /SOURCE_CHANGED/)
})

function route(options = {}) {
  const basis = { id: id(), version: 1, title: 'Testunderlag', date: '2026-11-09', projectTitle: 'Fryst projektnamn', issuer: 'Fryst AB', recipient: 'Fryst kund', note: 'Kundnotering', lines: [{ id: id(), description: 'Fiktiv post', netOre: 10000, vatRate: 25 }], status: options.status || 'exported', historical: !!options.historical, exportedAt: '2026-11-09' }
  const calls = [], deps = { 'next/server': { NextResponse: Response }, '@/lib/action-cases/customerOffersHttp': { customerOfferContext: async () => { calls.push('auth'); if (options.denied) throw Error('DENIED'); return ctx }, offerRequestBody: async () => { calls.push('body'); if (options.badOrigin) throw Error('ORIGIN'); return request() } },
    '@/lib/action-cases/billingFlowHttp': { billingFlowError: e => Response.json({ error: e.message }, { status: 409 }) }, '@/lib/action-cases/projectCompletion': completion,
    '@/lib/action-cases/invoiceStatus': {}, '@/lib/supabase/admin': {}, '@/lib/action-cases/economyOverview': economy,
    '@/lib/action-cases/billingFlow': { billingPdfDetails: () => [] },
    '@/lib/action-cases/billingOriginals': {
      billingOriginals: async () => ({ options: ['first', 'second'], files: new Map([['first', 1], ['second', 2]]) }),
      selectBillingOriginals: (files, keys) => keys.map(k => files.get(k)),
    },
    '@/lib/action-cases/invoiceBasisPdf': { appendInvoiceOriginals: async (buffer, files) => Buffer.from(buffer.toString() + files.join(',')),
      renderInvoiceBasisPdf: async (record, title, tax) => { calls.push('render'); assert.equal(record.body.issuer, 'Fryst AB'); assert.equal(record.body.recipient, 'Fryst kund'); assert.equal(title, 'Fryst projektnamn'); assert.equal(tax, true); return Buffer.from('%PDF-test') } },
    '@/lib/action-cases/billingFlowServer': { getBillingFlow: async (actual, project) => { assert.deepEqual(actual, ctx); assert.equal(project, caseId); const second = calls.includes('read'); calls.push('read'); return { title: 'Ändrat projektnamn', canManage: true, contextHash: second && options.changed ? 'changed' : hash, flow: { bases: [{ ...basis, ...(second && options.cancelled ? { status: 'cancelled' } : {}) }] } } }, writeBillingFlow: async () => { calls.push('write'); return { revision: 1 } } } }
  deps['@/lib/action-cases/billingPdfServer'] = load('src/lib/action-cases/billingPdfServer.ts', { ...deps, 'server-only': {} })
  const pdf = load('src/app/api/action-cases/[caseId]/billing-flow/[basisId]/pdf/route.ts', deps), api = load('src/app/api/action-cases/[caseId]/billing-flow/route.ts', deps)
  return { calls, pdf: (query = '') => pdf.GET(new Request('http://localhost/pdf' + query), { params: Promise.resolve({ caseId, basisId: basis.id }) }), post: () => api.POST(new Request('http://localhost/api', { method: 'POST' }), { params: Promise.resolve({ caseId }) }) }
}
test('only eligible, current, project-scoped originals can be exported; split invoices require opt-in', async () => {
  const invoiceId = id(), allocationId = id(), inbox = id()
  const supplier = { invoiceId, allocationId, key: invoiceId + ':' + allocationId, revision: 1, title: 'VVS' }
  const invoice = { id: invoiceId, revision: 1, supplierName: 'Test', invoiceNumber: '1', allocations: [{ id: allocationId, caseId, amountOre: 100 }], attachments: [], netAmountOre: 100, source: 'fortnox' }
  const data = { canManage: true, suppliers: [supplier], flow: {} }
  const basis = { id: id() }
  const { billingOriginals, selectBillingOriginals } = load('src/lib/action-cases/billingOriginals.ts', {
    'server-only': {}, 'node:crypto': await import('node:crypto'),
    '@/lib/supabase/admin': { createSupabaseAdminClient: () => ({}) },
    './billingFlow': { ...domain, billingBasisSuppliers: () => new Map([[invoiceId, [supplier]]]) },
    '../supplier-invoices/projectServer': { getProjectSupplierInvoiceContext: async () => ({ invoiceImports: { [invoiceId]: { id: inbox, original: true } } }) },
    '../supplier-invoices/server': { getSupplierInvoiceWorkspace: async (actual, ids) => {
      assert.equal(actual.orgId, ctx.orgId); assert.deepEqual(ids, [invoiceId]); return { invoices: [invoice] }
    } },
    '../supplier-invoices/fortnoxOriginalArchive': { readInvoiceArchive: async (_db, entryId) => {
      assert.equal(entryId, inbox)
      return { complete: true, files: [1, 2].map(n => ({ id: String(n), name: 'Test.pdf', size: 10, contentType: 'application/pdf', digest: 'identical' })) }
    } },
  })
  const read = () => billingOriginals({ ...ctx, isOrgAdmin: true }, caseId, data, basis)
  const original = await read(), key = original.options[0].files[0].key
  assert.equal(original.options[0].warning, '')
  assert.equal(original.options[0].files.length, 1)
  assert.equal(selectBillingOriginals(original.files, [key]).length, 1)
  assert.throws(() => selectBillingOriginals(original.files, [key, key]), /ORIGINAL_CHANGED/)
  assert.throws(() => selectBillingOriginals(original.files, ['wrong']), /ORIGINAL_CHANGED/)
  assert.equal((await billingOriginals(ctx, caseId, data, basis)).files.size, 0)
  invoice.allocations.push({ caseId: id(), id: id(), amountOre: 200 })
  const shared = await read()
  assert.match(shared.options[0].warning, /utanför/)
  assert.throws(() => selectBillingOriginals(shared.files, [key]), /ORIGINAL_CHANGED/)
  invoice.allocations.pop()
  invoice.projectExclusions = [{ caseId, amountOre: 50 }]
  assert.match((await read()).options[0].warning, /utanför/)
  invoice.source = 'manual'
  invoice.attachments = [{ id: id(), contentType: 'image/png', fileSizeBytes: 123, fileName: 'kontroll.png' }]
  assert.match((await read()).options[0].files[0].href, /attachments/)
  data.suppliers = []
  assert.equal((await read()).files.size, 0)
  data.canManage = false
  await assert.rejects(read(), /FORBIDDEN/)
})

test('PDF export appends each distinct file once, including images, and never silently omits a failed file', async () => {
  const { PDFDocument, degrees } = await import('pdf-lib')
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const { appendInvoiceOriginals } = await import('../src/lib/action-cases/invoiceBasisPdf.ts')
  const sharp = (await import('sharp')).default
  const image = await sharp({ create: { width: 10, height: 20, channels: 3, background: 'white' } }).png().toBuffer()
  const pdf = await PDFDocument.create()
  pdf.addPage()
  pdf.addPage()
  const basis = Buffer.from(await pdf.save())
  const rotated = pdf.addPage([650, 900])
  rotated.setCropBox(30, 60, 560, 750)
  rotated.setRotation(degrees(90))
  const bytes = await pdf.save()
  const original = bytes.slice()
  const file = { download: async () => ({ bytes, contentType: 'application/pdf' }) }
  const joined = await appendInvoiceOriginals(basis, [file, file, { download: async () => ({ bytes: image, contentType: 'image/png' }) }])
  const task = getDocument({ data: new Uint8Array(joined), verbosity: 0 })
  try {
    const doc = await task.promise
    assert.equal(doc.numPages, 6)
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i)
      const marks = (await page.getTextContent()).items.filter(item => item.str === 'BILAGA - BILAGA - BILAGA - BILAGA')
      assert.equal(marks.length, i <= 2 ? 0 : 1, 'Watermark only on attachments, including every page and the image')
      if (marks.length) {
        const { transform: [a, b, , , x, y], width } = marks[0]
        const viewport = page.getViewport({ scale: 1 })
        const scale = width / Math.hypot(a, b)
        const start = viewport.convertToViewportPoint(x, y)
        const end = viewport.convertToViewportPoint(x + a * scale, y + b * scale)
        assert.ok(start[0] < end[0] && start[1] > end[1], 'Mark reads from bottom left to top right')
        for (const [px, py] of [start, end]) assert.ok(px > 0 && px < viewport.width && py > 0 && py < viewport.height)
      }
    }
  } finally { await task.destroy() }
  assert.deepEqual(bytes, original)
  await assert.rejects(appendInvoiceOriginals(basis, [file, { download: async () => { throw Error('missing') } }]), /ORIGINAL_INVALID/)
})

test('PDF choices neither reserve nor export, and a source change blocks the combined PDF', async () => {
  const preview = route({ status: 'reserved' })
  assert.deepEqual(await (await preview.pdf('?options=1')).json(), { options: ['first', 'second'] })
  assert.deepEqual(preview.calls, ['auth', 'read'])
  assert.equal(await (await route().pdf('?original=second')).text(), '%PDF-test2')
  assert.equal((await route({ changed: true }).pdf('?original=second')).status, 409)
  assert.equal((await route({ cancelled: true }).pdf('?original=first')).status, 409)
})

test('new PDF exports frozen data only, authenticates twice through scoped reads and blocks cancelled/historical documents', async () => {
  const h = route(), result = await h.pdf()
  assert.equal(result.status, 200); assert.equal(result.headers.get('Cache-Control'), 'no-store'); assert.match(result.headers.get('Content-Disposition'), /20261109/)
  assert.deepEqual(h.calls, ['auth', 'read', 'render', 'read'])
  for (const option of [{ status: 'reserved' }, { historical: true }, { denied: true }, { cancelled: true }]) assert.equal((await route(option).pdf()).status, 409)
})
test('POST authenticates and validates the request origin before a mutation', async () => {
  const denied = route({ denied: true }); await denied.post(); assert.deepEqual(denied.calls, ['auth'])
  const origin = route({ badOrigin: true }); await origin.post(); assert.deepEqual(origin.calls, ['auth', 'body'])
  const ok = route(); assert.equal((await ok.post()).status, 200); assert.deepEqual(ok.calls, ['auth', 'body', 'write'])
})
