import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import ts from 'typescript'
import type * as Originals from '../src/lib/supplier-invoices/fortnoxOriginalsServer'
// @ts-expect-error Node's strip-types runner requires the source extension.
import { administrationUuid } from '../src/lib/action-cases/projectCompletion.ts'

const source = readFileSync(new URL('../src/lib/supplier-invoices/fortnoxOriginalsServer.ts', import.meta.url), 'utf8')
const code = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText

const orgId = 'c740b876-6362-43a8-9988-5cc86e82120a'
const entryId = '78e47ce1-79cb-46f8-bd75-41d5aaa2ba62'
const tenantId = '234567'
const original = { id: 'pdf-id', name: 'Faktura.pdf' }

function harness(row: { tenant_id: string; given_number: string } | null) {
  const filters: [string, string][] = []
  const calls: unknown[][] = []
  const query = {
    eq(field: string, value: string) { filters.push([field, value]); return query },
    async maybeSingle() { return { data: row, error: null } },
  }
  const dependencies: Record<string, unknown> = {
    'server-only': {},
    '@/lib/action-cases/projectCompletion': { administrationUuid },
    '@/lib/fortnox/provider': {
      async listFortnoxSupplierInvoiceFiles(...args: unknown[]) {
        calls.push(['list', ...args])
        return [original]
      },
      async fetchFortnoxSupplierInvoiceOriginal(...args: unknown[]) {
        calls.push(['file', ...args])
        return { bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]), contentType: 'application/pdf' }
      },
    },
    '@/lib/fortnox/server': {
      async getFortnoxSupplierInvoiceAccess(...args: unknown[]) {
        calls.push(['access', ...args])
        return { tenantId, accessToken: 'original-operations-token' }
      },
    },
    '@/lib/supabase/admin': { createSupabaseAdminClient: () => ({ from: () => ({ select: () => query }) }) },
    './fortnoxInboxStorage': { fortnoxInboxDbError: () => 'INVOICE_SCHEMA_REQUIRED' },
  }
  const module = { exports: {} }
  new Function('require', 'module', 'exports', code)((name: string) => {
    if (!(name in dependencies)) assert.fail(`Unexpected dependency: ${name}`)
    return dependencies[name]
  }, module, module.exports)
  return { server: module.exports as typeof Originals, filters, calls }
}

test('Fortnox originals use only invoice references belonging to the active organization and tenant', async () => {
  const missing = harness(null)
  await assert.rejects(missing.server.listSupplierInvoiceOriginals(orgId, entryId), /FORTNOX_INBOX_NOT_FOUND/)
  assert.deepEqual(missing.filters, [['org_id', orgId], ['id', entryId]])
  assert.deepEqual(missing.calls, [])

  const otherTenant = harness({ tenant_id: '999999', given_number: '37' })
  await assert.rejects(otherTenant.server.listSupplierInvoiceOriginals(orgId, entryId), /FORTNOX_INBOX_NOT_FOUND/)
  assert.deepEqual(otherTenant.calls, [['access', orgId, true]])
})

test('Fortnox archive file download requires a matching connection on the selected invoice', async () => {
  const row = { tenant_id: tenantId, given_number: '37' }
  const unsupported = harness(row)
  await assert.rejects(unsupported.server.getSupplierInvoiceOriginal(orgId, entryId, 'other-file'), /FORTNOX_SUPPLIER_INVOICE_ORIGINAL_NOT_FOUND/)
  assert.deepEqual(unsupported.calls, [['access', orgId, true], ['list', 'original-operations-token', '37']])

  const supported = harness(row)
  assert.deepEqual(await supported.server.listSupplierInvoiceOriginals(orgId, entryId), { files: [original] })
  assert.equal((await supported.server.getSupplierInvoiceOriginal(orgId, entryId, original.id)).contentType, 'application/pdf')
  assert.deepEqual(supported.calls.at(-1), ['file', 'original-operations-token', original.id])
})
