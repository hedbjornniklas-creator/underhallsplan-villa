import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { resolve, sep } from 'node:path'
import { PDFDocument } from 'pdf-lib'
import postcss from 'postcss'
import tailwind from '@tailwindcss/postcss'

const require = createRequire(import.meta.url)
const { webpack } = require('next/dist/compiled/webpack/webpack')
const output = resolve(process.env.SUPPLIER_INVOICES_PREVIEW_OUTPUT ?? 'tmp/supplier-invoices-preview')
await mkdir(output, { recursive: true })
await new Promise((ok, fail) => webpack({
  mode: 'development', devtool: false, entry: resolve('test/fixtures/supplier-invoices-view.tsx'),
  output: { path: output, filename: 'view.js', publicPath: '/' },
  resolve: { extensions: ['.tsx', '.ts', '.js'], alias: { '@': resolve('src') } },
  module: { rules: [
    { test: /\.tsx?$/, exclude: /node_modules/, use: resolve('test/helpers/transpile-loader.mjs') },
    { test: /\.css$/, type: 'asset/source' },
  ] },
}, (error, stats) => error || stats.hasErrors() ? fail(error ?? Error(stats.toString('errors-only'))) : ok()))
const source = (await readFile('src/app/globals.css', 'utf8')).replace('@import "tailwindcss";', '@import "tailwindcss" source(none);\n@source "../components/tasks/SupplierInvoiceEditor.tsx";\n@source "../components/tasks/SupplierInvoiceWorkspace.tsx";\n@source "../components/tasks/FortnoxCompanyImport.tsx";\n@source "../components/tasks/FortnoxSupplierInvoiceImport.tsx";\n@source "../components/tasks/FortnoxSupplierInvoiceOriginals.tsx";\n@source "../components/tasks/FortnoxSupplierInvoiceProjects.tsx";\n@source "../components/tasks/FortnoxSupplierInvoiceReview.tsx";\n@source "../components/ui/ActionButton.tsx";\n@source "../components/ui/AppToastProvider.tsx";\n@source "../../test/fixtures/supplier-invoices-view.tsx";')
const globalCss = await postcss([tailwind()]).process(source, { from: resolve('src/app/globals.css') })
const css = `${await readFile('src/components/tasks/supplier-invoice-register.css', 'utf8')}\n${globalCss.css}\n${await readFile('src/components/tasks/uppdrag-theme.css', 'utf8')}\n${await readFile('src/components/tasks/supplier-invoice-pdf-preview.css','utf8')}\n${await readFile('src/components/tasks/project-supplier-invoices.css','utf8')}\n${await readFile('src/components/tasks/project-billing-flow.css','utf8')}\nbody{margin:0;background:#f4f6f6;color:#252a2d;font-family:'Uppdrag Manrope',Arial,sans-serif}`
const pdf = await PDFDocument.create()
const first = pdf.addPage([595, 842])
first.drawText('TESTFAKTURA 1702', { x: 45, y: 755, size: 23 })
first.drawText('Exkl. moms 1 000,00 kr     Moms 250,00 kr     Totalt 1 250,00 kr', { x: 45, y: 690, size: 14 })
pdf.addPage([595, 842]).drawText('Specifikation', { x: 45, y: 755, size: 23 })
const invoice = await pdf.save()
await writeFile(resolve(output, 'invoice.pdf'), invoice)
const server = createServer(async (request, response) => {
  response.setHeader('Cache-Control', 'no-store')
  response.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self' blob:; connect-src 'self'; form-action 'none'; base-uri 'none'")
  const url = new URL(request.url, 'http://127.0.0.1')
  if (request.method !== 'GET') { response.writeHead(405); response.end('Only synthetic browser-side changes are available'); return }
  if (url.pathname === '/favicon.ico') { response.writeHead(204); response.end(); return }
  if (url.pathname === '/invoice.pdf') { response.setHeader('Content-Type', 'application/pdf'); response.end(invoice); return }
  if (/^\/[a-zA-Z0-9_.-]+\.js$/.test(url.pathname)) {
    try { response.setHeader('Content-Type', 'text/javascript'); response.end(await readFile(resolve(output, url.pathname.slice(1)))) }
    catch { response.writeHead(404); response.end() }
    return
  }
  if (url.pathname.startsWith('/vendor/pdfjs/')) {
    const root = resolve('public/vendor/pdfjs'), file = resolve('public', '.' + decodeURIComponent(url.pathname))
    if (!file.startsWith(root + sep)) { response.writeHead(404); response.end(); return }
    try { const bytes = await readFile(file); response.setHeader('Content-Type', file.endsWith('.mjs') ? 'text/javascript' : 'application/octet-stream'); response.end(bytes) }
    catch { response.writeHead(404); response.end() }
    return
  }
  if (url.pathname === '/uppdrag/brand/manrope.ttf') { response.setHeader('Content-Type', 'font/ttf'); response.end(await readFile('public/uppdrag/brand/manrope.ttf')); return }
  if (url.pathname !== '/') { response.writeHead(404); response.end(); return }
  response.setHeader('Content-Type', 'text/html; charset=utf-8')
  response.end(`<!doctype html><html lang="sv"><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Leverantörsfakturor · testdata</title><style>${css}</style></head><body><div id="root"></div><script src="/view.js"></script></body></html>`)
})
await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok) })
const base = `http://127.0.0.1:${server.address().port}`
console.log(`Supplier invoice preview (synthetic only): ${base}`)
if (process.argv.includes('--test')) {
  try { const { testSupplierInvoices } = await import('../test/helpers/supplier-invoices-browser.mjs'); await testSupplierInvoices(base, output) }
  finally { await new Promise((ok) => server.close(ok)) }
}
