import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import * as domain from '../src/lib/action-cases/projectCompletion.ts'
import * as economy from '../src/lib/supplier-invoices/economy.ts'
import * as billingSources from '../src/lib/action-cases/billingFlowSources.ts'
import * as invoiceStatus from '../src/lib/action-cases/invoiceStatus.ts'
import * as billingFlow from '../src/lib/action-cases/billingFlow.ts'
import * as billingProgress from '../src/lib/supplier-invoices/billingProgress.ts'
import * as listView from '../src/lib/supplier-invoices/listView.ts'
import { companyInvoiceRows } from '../src/lib/supplier-invoices/companyRegister.ts'
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, ctx = { orgId: id(1), userId: id(2) }, project = id(3)
function load(file, dependencies) {
  dependencies['../action-cases/invoiceStatus'] = invoiceStatus
  const code = ts.transpileModule(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, mod = { exports: {} }
  new Function('require', 'module', 'exports', code)(key => { if (key in dependencies) return dependencies[key]; throw Error(key) }, mod, mod.exports)
  return mod.exports
}
function harness(options = {}) {
  const reads = [], calls = [], rows = options.sources ?? []
  const db = { from(table) { const r = { table, filters: [], offset: 0, end: 499 }; reads.push(r); const q = { select() { return q }, eq(...args) { r.filters.push(args); return q }, order() { return q }, range(a, b) { r.offset = a; r.end = b; return q }, maybeSingle: async () => ({ data: options.billingActive ? { revision: 1, body: options.flow ?? billingFlow.emptyBillingFlow() } : null, error: options.flowError }), then(resolve) { resolve({ data: (table === 'action_case_billing_supplier_claims' ? options.claims ?? [] : rows).slice(r.offset, r.end + 1) }) } }; return q }, rpc: async (name, args) => { calls.push({ name, args }); if (options.error) return { error: options.error }; return { data: name === 'project_supplier_invoice_context' ? { userId: ctx.userId, status: 'in_progress', targets: options.targets ?? [], projectExclusionsAvailable: !!options.pricing } : name === 'read_project_billing_flow' ? { source: options.pricing } : { id: args.p_request.id, revision: 1 } } } }
  const server = load('src/lib/supplier-invoices/projectServer.ts', { 'server-only': {}, './economy': economy, '../action-cases/billingFlowSources': billingSources, '../action-cases/billingFlow': billingFlow, './billingProgress': billingProgress, '@/lib/supabase/admin': { createSupabaseAdminClient: () => db }, '@/lib/action-cases/projectCompletion': domain, './server': { getSupplierInvoiceWorkspace: async () => ({ invoices: options.invoices ?? [{ id: id(4), allocations: [{ caseId: project }] }, { id: id(5), allocations: [{ caseId: id(6) }] }] }) } })
  return { server, calls, reads }
}
const request = () => ({ id: id(10), requestId: id(11), confirmed: true, body: domain.emptyInvoiceBasis({ issuer: 'Test AB', recipient: 'Testkund' }), sources: [{ invoiceId: id(4), revision: 1, allocationId: id(7), lineId: id(8), part: 'material', markupPercent: 15, vatRate: 25, description: 'Material', agreement: 'Kundens mejl 2026-11-07' }] })

test('register reads each project once, returns only current stages and never completes a missing share', async () => {
  const reads = []
  const allocation = (n, caseId) => ({ id: id(n), caseId, itemId: id(90), amountOre: 10000, customerBilling: { version: 2, mode: 'none' } })
  const first = { id: id(40), revision: 3, approvalStatus: 'registered', netAmountOre: 20000,
    allocations: [allocation(41, project), allocation(42, id(6))] }
  const second = { ...first, id: id(43), allocations: [allocation(44, project), allocation(45, id(7))] }
  const getBillingFlow = async (actor, caseId) => {
    reads.push({ actor, caseId })
    if (caseId === id(7)) throw new Error('inaccessible')
    return { flow: billingFlow.emptyBillingFlow(), candidates: [], suppliers: [first, second].flatMap(i =>
      i.allocations.filter(a => a.caseId === caseId).map(a => ({
        invoiceId: i.id, allocationId: a.id, key: i.id + ':' + a.id, revision: caseId === project ? 3 : 2,
        customerBilling: a.customerBilling, title: 'Private project detail', netOre: a.amountOre,
      }))) }
  }
  const { registerWork } = load('src/lib/supplier-invoices/registerWorkServer.ts', {
    'server-only': {}, '../action-cases/billingFlowServer': { getBillingFlow },
    '@/lib/supabase/admin': { createSupabaseAdminClient: () => ({}) },
    '../action-cases/billingFlow': billingFlow, './billingProgress': billingProgress, './listView': listView,
  })
  const work = await registerWork({ ...ctx, isOrgAdmin: true }, [first, second])
  assert.deepEqual(reads, [project, id(6), id(7)].map(caseId => ({ actor: ctx, caseId })))
  for (const invoice of [first, second]) {
    assert.deepEqual(work[invoice.id], { revision: 3, projects: { [project]: 'done' } })
    assert.equal(companyInvoiceRows([invoice], [], new Map(), '', work)[0].status, 'review')
  }
})

test('fully excluded invoices remain visible only in their originating project', async () => {
  const h = harness({ invoices: [{ id: id(4), allocations: [], projectExclusions: [{ caseId: project, amountOre: 100, description: 'Verktyg' }] }, { id: id(5), allocations: [], projectExclusions: [{ caseId: id(6), amountOre: 100, description: 'Annat' }] }] })
  assert.deepEqual((await h.server.getProjectSupplierInvoices(ctx, project)).invoices.map(i => i.id), [id(4)])
})

test('price comparison uses an authenticated read-only RPC with the same project and actor', async () => {
  const h = harness({ pricing: {}, targets: [{ id: id(7), kind: 'item' }] })
  const result = await h.server.getProjectSupplierInvoices(ctx, project)
  assert.equal(result.customerPrices[id(7)].netOre, null)
  assert.deepEqual(h.calls.map(c => c.name), ['project_supplier_invoice_context', 'read_project_billing_flow'])
  assert.deepEqual(h.calls[1].args, { p_org: ctx.orgId, p_case: project, p_actor: ctx.userId })
})
test('project list authenticates before reading, scopes and paginates basis sources, filters other projects', async () => {
  const h = harness({ sources: Array.from({ length: 501 }, (_, n) => ({ invoice_id: id(4), allocation_id: id(n + 100), basis_id: id(10), line_id: id(n + 1000), customer_net_ore: '100', agreement: 'Test' })) })
  const result = await h.server.getProjectSupplierInvoices(ctx, project)
  assert.deepEqual(result.invoices.map(i => i.id), [id(4)]); assert.equal(result.links.length, 501)
  assert.equal(h.reads.length, 3); assert.equal(result.billingFlowActive, false)
  for (const read of h.reads) { assert.deepEqual(read.filters, [['org_id', ctx.orgId], ['action_case_id', project]]); assert.ok(['supplier_invoice_basis_sources', 'action_case_billing_flows'].includes(read.table)) }
  assert.deepEqual(h.calls[0].args, { p_org: ctx.orgId, p_case: project, p_actor: ctx.userId })
  assert.equal((await harness({ billingActive: true }).server.getProjectSupplierInvoices(ctx, project)).billingFlowActive, true)
})

test('billing protection is paginated and scoped without exposing snapshots or changing invoices', async () => {
  const h = harness({ billingActive: true, claims: Array.from({ length: 501 }, (_, n) => ({ invoice_id: id(4), allocation_id: id(n + 100), protected: n % 2 === 0, snapshot: { private: 'not exposed' } })) })
  const result = await h.server.getProjectSupplierInvoices(ctx, project)
  assert.equal(result.billingClaims.length, 501)
  assert.deepEqual(result.billingClaims[0], { invoiceId: id(4), allocationId: id(100), protected: true })
  assert.equal(JSON.stringify(result.billingClaims).includes('snapshot'), false)
  assert.equal(h.calls.length, 1, 'read-only context RPC only')
  for (const read of h.reads.filter(r => r.table === 'action_case_billing_supplier_claims')) assert.deepEqual(read.filters, [['org_id', ctx.orgId], ['action_case_id', project]])
})
test('basis requests whitelist data and use server identity, not client organization or internal price', async () => {
  const h = harness(), r = request(); r.sources[0].customerNetOre = 1; r.body.contract = 'ignored'
  await h.server.createProjectSupplierBasis(ctx, project, { ...r, orgId: id(900) })
  const call = h.calls[1]; assert.equal(call.name, 'create_supplier_invoice_basis'); assert.equal(call.args.p_org, ctx.orgId); assert.equal(call.args.p_actor, ctx.userId)
  assert.equal(call.args.p_request.sources[0].customerNetOre, undefined); assert.equal(call.args.p_request.body.contract, undefined)
  assert.equal(call.args.p_request.sources[0].part, 'material')
})

test('billing projection exposes only status and references, never ledger evidence or private notes', async () => {
  const flow = billingFlow.emptyBillingFlow(); flow.legacyNote = 'PRIVATE TEST NOTE'
  const h = harness({ billingActive: true, flow }), result = await h.server.getProjectSupplierInvoices(ctx, project)
  assert.equal(result.billingProgress[id(4)].status, 'unhandled')
  assert.equal(JSON.stringify(result).includes('PRIVATE TEST NOTE'), false)
  assert.equal(result.billingProgress[id(5)], undefined)
  assert.equal(h.calls.some(c => /write|create/.test(c.name)), false)
})

test('missing or malformed ledger never becomes a false unhandled or invoiced status', async () => {
  const missing = await harness({ flowError: { code: '42P01' } }).server.getProjectSupplierInvoices(ctx, project)
  assert.equal(missing.billingProgress, undefined)
  await assert.rejects(harness({ billingActive: true, flow: { version: 99 } }).server.getProjectSupplierInvoices(ctx, project), /BILLING_/)
})
test('malformed money, IDs, dates, parts, missing approvals and schema errors fail before a mutation', async () => {
  for (const patch of [{ markupPercent: null }, { markupPercent: -1 }, { markupPercent: 1.234 }, { markupPercent: Infinity }, { vatRate: '25' }, { allocationId: 'bad' }, { agreement: '' }, { description: '' }, { part: 'secret' }]) {
    const h = harness(), r = request(); r.sources[0] = { ...r.sources[0], ...patch }
    await assert.rejects(h.server.createProjectSupplierBasis(ctx, project, r), /INVALID/); assert.equal(h.calls.length, 1)
  }
  const h = harness({ error: { code: '42883' } }); await assert.rejects(h.server.getProjectSupplierInvoices(ctx, project), /SCHEMA_REQUIRED/); assert.equal(h.reads.length, 0)
})
