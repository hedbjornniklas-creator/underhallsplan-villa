import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import * as crypto from 'node:crypto'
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

const archiveCode = ts.transpileModule(readFileSync(new URL('../src/lib/supplier-invoices/fortnoxOriginalArchive.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText

function harness(row: { tenant_id: string; given_number: string } | null) {
  const filters: [string, string][] = []
  const calls: unknown[][] = []
  const query = {
    eq(field: string, value: string) { filters.push([field, value]); return query },
    async maybeSingle() { return { data: row, error: null } },
  }
  const saved = new Map<string, Blob>()
  const job = { org_id: orgId, tenant_id: tenantId, given_number: '37', connection_version: 2, lease_id: 'only', inbox_id: entryId, files: [] as unknown[], needs_files: true }
  const state = { claimed: false, complete: false, later: false, files: [original] }
  const db = {
    from(table: string) {
      if (table !== 'fortnox_invoice_archive') return { select: () => query }
      return { select: () => ({ eq(field: string, value: string) {
        assert.deepEqual([field, value], ['inbox_id', entryId])
        return { maybeSingle: () => ({ data: state.claimed ? { files: job.files, completed_at: state.complete ? 'now' : null } : null }) }
      } }) }
    },
    storage: { from(bucket: string) {
      assert.equal(bucket, 'fortnox-invoice-originals')
      return {
        upload(path: string, bytes: Uint8Array<ArrayBuffer>, options: { upsert: boolean }) {
          assert.ok(path.startsWith(orgId + '/' + entryId + '/'))
          assert.equal(options.upsert, false)
          if (saved.has(path)) return { error: true }
          saved.set(path, new Blob([bytes]))
          return { error: null }
        },
        download(path: string) { return { data: saved.get(path) } },
      }
    } },
    async rpc(name: string, payload: { p_new_files: unknown[]; p_complete: boolean }) {
      if (name === 'claim_fortnox_invoice_archive') {
        if (state.claimed) return { data: [] }
        state.claimed = true
        return { data: [job] }
      }
      assert.equal(name, 'finish_fortnox_invoice_archive')
      state.complete = payload.p_complete
      job.files.push(...payload.p_new_files)
      return { error: null }
    },
  }
  const dependencies: Record<string, unknown> = {
    'server-only': {},
    'node:crypto': crypto,
    '@/lib/action-cases/projectCompletion': { administrationUuid },
    '@/lib/fortnox/provider': {
      async listFortnoxSupplierInvoiceFiles(...args: unknown[]) {
        calls.push(['list', ...args])
        if (state.later) throw new Error('offline')
        return state.files
      },
      async fetchFortnoxSupplierInvoiceOriginal(...args: unknown[]) {
        calls.push(['file', ...args])
        return { bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]), contentType: 'application/pdf' }
      },
    },
    '@/lib/fortnox/server': {
      async getLeasedFortnoxSupplierInvoiceToken(...args: unknown[]) {
        assert.deepEqual(args, [orgId, tenantId, 2, true])
        return 'original-operations-token'
      },
      async getFortnoxSupplierInvoiceAccess(...args: unknown[]) {
        calls.push(['access', ...args])
        return { tenantId, accessToken: 'original-operations-token' }
      },
    },
    '@/lib/supabase/admin': { createSupabaseAdminClient: () => db },
    './fortnoxInboxStorage': { fortnoxInboxDbError: () => 'INVOICE_SCHEMA_REQUIRED' },
  }
  const originalsModule = { exports: {} }
  const archiveModule = { exports: {} }
  new Function('require', 'module', 'exports', archiveCode)((name: string) => dependencies[name], archiveModule, archiveModule.exports)
  dependencies['./fortnoxOriginalArchive'] = archiveModule.exports
  new Function('require', 'module', 'exports', code)((name: string) => {
    if (!(name in dependencies)) assert.fail(`Unexpected dependency: ${name}`)
    return dependencies[name]
  }, originalsModule, originalsModule.exports)
  const archive = archiveModule.exports as typeof import('../src/lib/supplier-invoices/fortnoxOriginalArchive')
  return { server: originalsModule.exports as typeof Originals, filters, calls, archive, saved, state, job }
}

test('new originals survive provider removal and never expose an unlinked file or a corrupt copy', async () => {
  const h = harness({ tenant_id: tenantId, given_number: '37' })
  const batch = () => h.archive.runFortnoxArchiveBatch(Date.now() + 30000)
  h.state.files = []
  assert.deepEqual(await batch(), { claimed: 1, completed: 0 })
  h.state.files = [original]
  h.state.claimed = false
  assert.equal((await batch()).completed, 1)
  assert.equal(h.saved.size, 1)
  h.state.claimed = false
  h.job.files = []
  assert.equal((await batch()).completed, 1, 'reconcile a lost acknowledgement with stored bytes')
  assert.equal(h.saved.size, 1)
  h.state.later = true
  h.calls.length = 0
  assert.deepEqual(await h.server.listSupplierInvoiceOriginals(orgId, entryId), { files: [{ ...original, archived: true }], pending: false })
  const file = await h.server.getSupplierInvoiceOriginal(orgId, entryId, original.id)
  assert.equal(new TextDecoder().decode(file.bytes), '%PDF-')
  await assert.rejects(h.server.getSupplierInvoiceOriginal(orgId, entryId, 'unknown'), /NOT_FOUND/)
  h.saved.set([...h.saved.keys()][0], new Blob(['wrong']))
  await assert.rejects(h.server.getSupplierInvoiceOriginal(orgId, entryId, original.id), /UNREADABLE/)
  assert.equal(h.calls.length, 0)
})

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
