import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { PDFDocument } from 'pdf-lib'
import { renderInvoiceBasisPdf } from '../src/lib/action-cases/invoiceBasisPdf.ts'
import { emptyInvoiceBasis } from '../src/lib/action-cases/projectCompletion.ts'

const record = () => ({ id: randomUUID(), revision: 3, body: { ...emptyInvoiceBasis({ issuer: 'Fiktiv avsandare AB', recipient: 'Fiktiv kund' }), date: '2026-11-07', lines: Array.from({ length: 24 }, (_, i) => ({ id: randomUUID(), description: `Fiktivt arbete ${i + 1}`, quantity: 10, unit: 'tim', unitPriceOre: i ? 60000 : 0, vatRate: 25 })) }, updatedAt: '2026-11-07' })
test('the shared PDF renderer produces branded paginated invoice support, preserving source rows', async () => {
  const r = record(), before = JSON.stringify(r), pdf = await PDFDocument.load(await renderInvoiceBasisPdf(r, 'Testprojekt'))
  assert.equal(pdf.getTitle(), 'Fakturaunderlag'); assert.equal(pdf.getAuthor(), 'Fiktiv avsandare AB')
  assert.equal(pdf.getForm().getFields().length, 0); assert.ok(pdf.getPageCount() >= 2)
  for (const page of pdf.getPages()) { assert.equal(Math.round(page.getWidth()), 595); assert.equal(Math.round(page.getHeight()), 842) }
  assert.equal(JSON.stringify(r), before)
  r.body.lines[0].unitPriceOre = null
  await assert.rejects(renderInvoiceBasisPdf(r, 'Testprojekt'), /INCOMPLETE/)
})

test('supplier PDF separates excluded purchases from discounts and only shows the columns in use', async () => {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const purchases = [
    ['260426409322', 214038, 48357, 0, 24852],
    ['260443265228', 65719, 8984, 0, 8510],
    ['260444774129', 56735, 0, 5000, 7760],
    ['000240202', 3000000, 0, 0, 450000],
  ]
  for (const indices of [[0, 1, 2], [1], [2], [3]]) {
    const r = record()
    const details = indices.map(i => {
      const [number, invoiceNetOre, excluded, discountOre, feeOre] = purchases[i]
      return { invoiceId: randomUUID(), invoiceNetOre, supplierLabel: 'Fiktiv Bygghandel AB · Faktura ' + number,
        price: { baseOre: invoiceNetOre - excluded, discountOre, discountBps: null, feeOre, markupBps: 1500, roundingOre: 0 } }
    })
    r.body.lines = details.map(({ price: p }) => ({
      id: randomUUID(), description: 'Internt meddelande', quantity: 1, unit: 'post',
      unitPriceOre: p.baseOre - p.discountOre + p.feeOre, vatRate: 25,
    }))
    const pdf = await renderInvoiceBasisPdf(r, 'Testprojekt', true, details)
    const task = getDocument({ data: new Uint8Array(pdf), verbosity: 0 })
    try {
      const page = await (await task.promise).getPage(1)
      const { items } = await page.getTextContent()
      const cell = text => items.find(i => i.str?.replaceAll(/\s/g, ' ') === text)
      const sameRow = (...texts) => {
        let last
        for (const text of texts) {
          const c = cell(text)
          assert.ok(c, 'Missing ' + text)
          if (last) {
            assert.ok(last.transform[4] + last.width < c.transform[4], 'Overlap at ' + text)
            assert.ok(Math.abs(last.transform[5] - c.transform[5]) < 0.6, 'Not aligned at ' + text)
          }
          last = c
        }
      }
      assert.ok(cell('EA*') && cell('* EA = Entreprenörsarvode'))
      assert.ok(!cell('15 %') && !cell('Sats') && !cell('Internt meddelande'))
      assert.equal(!!cell('Rabatt'), indices.includes(2))
      assert.equal(!!cell('Avgår'), indices.includes(1))
      if (indices.length === 3) {
        sameRow('Leverantör', 'Fakturanr', 'Fakturabelopp', 'Avgår', 'Rabatt', 'EA*')
        sameRow('260426409322', '2 140,38', '−483,57', '248,52', '2 381,66')
        sameRow('260443265228', '657,19', '−89,84', '85,10', '815,56')
        sameRow('260444774129', '567,35', '−50,00', '77,60', '743,69')
        sameRow('Summa', '3 364,92', '−573,41', '411,22', '3 940,91')
        assert.ok(cell('3 152,73 kr') && cell('788,18 kr') && cell('3 940,91 kr'))
      }
      if (indices.includes(3)) {
        sameRow('000240202', '30 000,00', '4 500,00', '43 125,00')
        assert.ok(cell('34 500,00 kr') && cell('8 625,00 kr') && cell('43 125,00 kr'))
      }
    } finally { await task.destroy() }
  }
})

test('a multi-page supplier basis repeats headers, not purchases, and explains EA only at the end', async () => {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const r = record()
  r.body.lines = Array.from({ length: 26 }, () => ({
    id: randomUUID(), description: 'Kostnad', quantity: 1, unit: 'post', unitPriceOre: 11500, vatRate: 25,
  }))
  const details = r.body.lines.map((l, i) => ({
    invoiceId: l.id, invoiceNetOre: 12000, supplierLabel: 'Fiktiv AB · Faktura ' + (260000000000 + i),
    price: { baseOre: 10000, discountOre: 0, discountBps: null, feeOre: 1500, markupBps: 1500, roundingOre: 0 },
  }))
  const pdf = await renderInvoiceBasisPdf(r, 'Testprojekt', true, details)
  const task = getDocument({ data: new Uint8Array(pdf), verbosity: 0 })
  try {
    const doc = await task.promise
    assert.ok(doc.numPages > 1)
    const numbers = []
    for (let i = 1; i <= doc.numPages; i++) {
      const { items } = await (await doc.getPage(i)).getTextContent()
      const cells = items.map(c => c.str)
      assert.ok(cells.includes('Fakturanr') && cells.includes('Avgår') && cells.includes('EA*'))
      assert.equal(cells.includes('* EA = Entreprenörsarvode'), i === doc.numPages)
      numbers.push(...cells.filter(c => /^2600\d{8}$/.test(c)))
    }
    assert.deepEqual(numbers, details.map((_, i) => String(260000000000 + i)))
  } finally { await task.destroy() }
})

const routeCode = ts.transpileModule(readFileSync(new URL('../src/app/api/action-cases/[caseId]/invoice-basis/[basisId]/pdf/route.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
function harness(options = {}) {
  const r = record(), caseId = randomUUID(), ctx = { orgId: randomUUID(), userId: randomUUID() }, calls = [], reads = []
  const db = { from(table) { const read = { table, filters: [] }; reads.push(read); const q = { select() { return q }, eq(...args) { read.filters.push(args); return q }, async single() { return { data: table === 'action_cases' ? { title: 'Testprojekt' } : { revision: options.changed ? 4 : 3 } } } }; return q } }
  const routeModule = { exports: {} }
  new Function('require', 'module', 'exports', routeCode)(name => {
    if (name === 'next/server') return { NextResponse: Response }
    if (name.includes('customerOffersHttp')) return { customerOfferContext: async () => { calls.push('auth'); if (options.denied) throw Error('FORBIDDEN'); return ctx }, customerOfferError: e => Response.json({ error: e.message }, { status: 409 }) }
    if (name.includes('projectCompletionServer')) return { getProjectCompletion: async (actual, project) => { assert.deepEqual(actual, ctx); assert.equal(project, caseId); calls.push('workspace'); return { bases: [r] } } }
    if (name.endsWith('projectCompletion')) return { administrationUuid: value => /^[0-9a-f-]{36}$/.test(value) }
    if (name.includes('invoiceBasisPdf')) return { renderInvoiceBasisPdf: async () => { calls.push('render'); return Buffer.from('%PDF-test') } }
    if (name.includes('supabase/admin')) return { createSupabaseAdminClient: () => db }
    throw Error(name)
  }, routeModule, routeModule.exports)
  return { run: (revision = 3) => routeModule.exports.GET(new Request(`http://localhost/pdf?revision=${revision}`), { params: Promise.resolve({ caseId, basisId: r.id }) }), calls, reads, ctx, caseId }
}
test('PDF download authenticates first, scopes post-render checks, and uses the saved revision', async () => {
  const h = harness(), result = await h.run()
  assert.equal(result.status, 200); assert.equal(result.headers.get('Content-Type'), 'application/pdf')
  assert.match(result.headers.get('Content-Disposition'), /Fakturaunderlag-20261107-/)
  assert.deepEqual(h.calls, ['auth', 'workspace', 'render'])
  for (const r of h.reads) assert.ok(r.filters.some(([field, value]) => field === 'org_id' && value === h.ctx.orgId))
  const wrong = harness(); assert.equal((await wrong.run(2)).status, 409); assert.ok(!wrong.calls.includes('render'))
  assert.equal((await harness({ changed: true }).run()).status, 409)
  const denied = harness({ denied: true }); assert.equal((await denied.run()).status, 409); assert.deepEqual(denied.calls, ['auth'])
})
