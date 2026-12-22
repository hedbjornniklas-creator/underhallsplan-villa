import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { randomUUID, createHash } from 'node:crypto'
import ts from 'typescript'
import * as domain from '../src/lib/fortnox/domain.ts'
import { offerId } from '../src/lib/action-cases/customerOffers.ts'

function load(file, dependencies) {
  const source = readFileSync(new URL('../src/lib/' + file + '.ts', import.meta.url), 'utf8')
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const compiled = { exports: {} }
  new Function('require', 'module', 'exports', code)(name => {
    if (name === 'server-only') return {}
    if (!(name in dependencies)) throw Error(name)
    return dependencies[name]
  }, compiled, compiled.exports)
  return compiled.exports
}

const provider = load('fortnox/provider', { './domain': domain })
const customerDomain = load('customers/domain', { '@/lib/fortnox/domain': domain })
const ctx = { orgId: randomUUID(), userId: randomUUID(), isOrgAdmin: true }
const project = randomUUID()
const remote = { CustomerNumber: '0007', Name: 'Test Kund', Type: 'PRIVATE', Active: true, City: 'Stockholm',
  OrganisationNumber: '19800101-1234', Comments: 'internal', EmailInvoice: 'test@example.test' }
function fixture(customers = []) {
  const calls = [], writes = [], customer = { ...remote }
  const access = { accessToken: 'test-token', profileId: ctx.userId, tenantId: '44' }
  const read = async (url, opts) => {
    assert.equal(opts.method, 'GET')
    assert.equal(opts.cache, 'no-store')
    const u = new URL(url)
    assert.equal(u.hostname, 'api.fortnox.se')
    calls.push(u)
    if (u.pathname === '/3/customers') return Response.json({ Customers: [customer, { ...customer, Active: false }] })
    assert.equal(u.pathname, '/3/customers/0007')
    return Response.json({ Customer: customer })
  }
  const api = load('action-cases/projectBillingFortnoxServer', {
    'node:crypto': { createHash }, './customerOffers': { offerId },
    '@/lib/fortnox/domain': domain, '@/lib/customers/domain': customerDomain,
    '@/lib/fortnox/provider': {
      searchFortnoxDirectory: (token, query) => provider.searchFortnoxDirectory(token, query, read),
      readFortnoxDirectoryCustomer: (token, number) => provider.readFortnoxDirectoryCustomer(token, number, read),
    },
    './projectBillingServer': { getProjectBilling: async () => ({ available: true, registry: { customers, organization: { canManage: true } } }) },
    '@/lib/fortnox/server': { getFortnoxCustomerDirectoryAccess: async () => access },
    '@/lib/supabase/admin': { createSupabaseAdminClient: () => ({ rpc: async (name, args) => {
      assert.equal(name, 'link_action_case_fortnox_customer')
      writes.push(args)
      return { error: null }
    } }) },
  })
  const run = (body, actor = ctx) => api.projectFortnoxCustomer(actor, project, body)
  const search = async (query = 'Test Kund') => {
    const { matches } = await run({ operation: 'search', query })
    assert.equal(matches.length, 1)
    assert.deepEqual(Object.keys(matches[0]).sort(), ['address', 'city', 'name', 'number', 'postalCode', 'selection'])
    return { operation: 'link', confirmed: true, number: '0007', selection: matches[0].selection,
      customerId: null, requestId: randomUUID(), revision: 1 }
  }
  return { calls, writes, access, customer, run, search }
}
test('search and import use only GETs, keep leading zeros and do not copy private numbers', async () => {
  const f = fixture()
  await f.search('test@example.test')
  await f.search('0007')
  const link = await f.search()
  assert.equal(f.writes.length, 0)
  assert.equal(f.calls[0].searchParams.get('email'), 'test@example.test')
  assert.equal(f.calls[1].searchParams.get('customernumber'), '0007')
  assert.equal(f.calls[2].searchParams.get('name'), 'Test Kund')
  await f.run({ ...link, customer: { name: 'Ignored' }, tenantId: '99' })
  const [write] = f.writes
  assert.equal(write.p_tenant_id, '44')
  assert.equal(write.p_number, '0007')
  assert.equal(write.p_data.customer.name, remote.Name)
  assert.equal(write.p_data.customer.identityNumber, null)
  assert.equal(write.p_data.customer.email, remote.EmailInvoice)
})
test('unconfirmed links, switched tenant, changed or inactive customers never reach the database', async () => {
  const f = fixture()
  await assert.rejects(f.run({ operation: 'search', query: 'x' }, { ...ctx, isOrgAdmin: false }), /FORBIDDEN/)
  assert.equal(f.calls.length, 0)
  const link = await f.search()
  await assert.rejects(f.run({ ...link, confirmed: false }), /INVALID/)
  f.access.tenantId = '45'
  await assert.rejects(f.run(link), /CHANGED/)
  f.access.tenantId = '44'
  f.customer.City = 'Uppsala'
  await assert.rejects(f.run(link), /CHANGED/)
  f.customer.City = remote.City
  f.customer.Active = false
  await assert.rejects(f.run(link), /CHANGED/)
  assert.equal(f.writes.length, 0)
})
test('matching names require explicit choice, linking an existing card never overwrites it', async () => {
  const card = { id: randomUUID(), name: remote.Name, customerType: 'private', isActive: true, version: 3 }
  const f = fixture([card])
  const link = await f.search()
  await assert.rejects(f.run(link), /DUPLICATE/)
  const confirmed = { ...link, customerId: card.id, customerVersion: card.version }
  await f.run(confirmed)
  assert.equal(f.writes[0].p_data.customerId, card.id)
  assert.equal(f.writes[0].p_data.customer, undefined)
  card.identityNumber = '990101-2345'
  await assert.rejects(f.run(confirmed), /CONFLICT/)
  assert.equal(f.writes.length, 1)
})
