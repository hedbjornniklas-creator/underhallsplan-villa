// Compiles real Gizmo components; the loopback preview is fictional unless explicitly wired to the pilot.
import { mkdir, readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { extname, resolve } from 'node:path'
import postcss from 'postcss'
import tailwind from '@tailwindcss/postcss'
import sharp from 'sharp'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { syncPdfJsAssets } from './sync-pdfjs-assets.mjs'
const require = createRequire(import.meta.url), { webpack } = require('next/dist/compiled/webpack/webpack')
const live = process.argv.includes('--live-pilot')
  ? await import('./lib/gizmo-sharepoint-live-preview.mjs').then(module => module.createGizmoSharePointLivePreview())
  : null
const output = resolve('tmp/project-file-library-preview')
await mkdir(output, { recursive: true })
const pdfAssets = await syncPdfJsAssets(), pdfVersion = require('pdfjs-dist/package.json').version
await new Promise((done, fail) => webpack({ mode: 'development', devtool: false, entry: resolve('test/fixtures/project-file-library.tsx'), output: { path: output, filename: 'view.js' },
  resolve: { extensions: ['.tsx', '.ts', '.js'], alias: { 'next/image$': resolve('test/fixtures/diary-image-library-next-image.tsx'), '@': resolve('src') } },
  plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'development' }) }), new webpack.optimize.LimitChunkCountPlugin({ maxChunks: 1 })],
  module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: resolve('test/helpers/transpile-loader.mjs') }, { test: /\.css$/, type: 'asset/source' }] },
}, (error, stats) => error || stats.hasErrors() ? fail(error ?? Error(stats.toString('errors-only'))) : done()))
const source = (await readFile('src/app/globals.css', 'utf8')).replace('@import "tailwindcss";', '@import "tailwindcss" source(none);\n@source "../components/tasks";\n@source "../../test/fixtures/project-file-library.tsx";')
let css = (await postcss([tailwind()]).process(source, { from: resolve('src/app/globals.css') })).css
for (const path of ['uppdrag-theme.css', 'supplier-invoice-pdf-preview.css', 'project-file-library.css', 'project-save-protection.css']) css += '\n' + await readFile(`src/components/tasks/${path}`, 'utf8')
const js = await readFile(resolve(output, 'view.js')), font = await readFile('public/uppdrag/brand/manrope.ttf')
const image = await sharp('public/landing/renovering-editorial-v2.png').resize(900, 600, { fit: 'cover' }).jpeg().toBuffer()
const pdf = await PDFDocument.create(), page = pdf.addPage(), pdfFont = await pdf.embedFont(StandardFonts.Helvetica)
page.drawText('Gizmo - fictional project file', { x: 45, y: 780, size: 20, font: pdfFont }); page.drawText('No project, contract or invoice data.', { x: 45, y: 745, font: pdfFont, size: 12 })
const pdfBytes = await pdf.save()
const server = createServer(async (request, response) => {
  const host = `127.0.0.1:${server.address().port}`, origin = `http://${host}`
  const url = new URL(request.url, origin)
  if (live && (request.headers.host !== host || url.origin !== origin)) { response.writeHead(403); return response.end() }
  response.setHeader('Cache-Control', 'no-store')
  if (live) {
    response.setHeader('Referrer-Policy', 'no-referrer')
    response.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    response.setHeader('X-Frame-Options', 'DENY')
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.setHeader('Content-Security-Policy', `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' blob:; img-src 'self' data: blob:; connect-src 'self' https://${live.siteHost}; frame-ancestors 'none'; form-action 'self'`)
    if (await live.handle(request, response, url)) return
  }
  if (url.pathname === '/view.js') { response.setHeader('Content-Type', 'text/javascript'); return response.end(js) }
  if (url.pathname.startsWith(`/vendor/pdfjs/${pdfVersion}/`)) {
    const asset = url.pathname.slice(`/vendor/pdfjs/${pdfVersion}/`.length)
    if (!/^(?:(?:cmaps|standard_fonts|wasm|iccs)\/)?[\w-]+(?:\.[\w-]+)+$/.test(asset)) { response.writeHead(404); return response.end() }
    try {
      const bytes = await readFile(resolve(pdfAssets, asset))
      response.setHeader('Content-Type', extname(asset) === '.mjs' ? 'text/javascript' : extname(asset) === '.wasm' ? 'application/wasm' : 'application/octet-stream')
      return response.end(bytes)
    } catch { response.writeHead(404); return response.end() }
  }
  if (!live && (url.pathname === '/fixture.jpg' || url.searchParams.get('file') === 'foto')) { response.setHeader('Content-Type', 'image/jpeg'); return response.end(image) }
  if (!live && (url.pathname === '/fixture.pdf' || url.searchParams.has('file'))) { response.setHeader('Content-Type', 'application/pdf'); return response.end(Buffer.from(pdfBytes)) }
  if (url.pathname === '/uppdrag/brand/manrope.ttf') { response.setHeader('Content-Type', 'font/ttf'); return response.end(font) }
  if (url.pathname !== '/') { response.writeHead(404); return response.end() }
  response.setHeader('Content-Type', 'text/html; charset=utf-8')
  response.end(`<!doctype html><html lang="sv"><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Gizmo projektfiler - ${live ? 'SharePoint-test' : 'fiktiv pilot'}</title><style>${css}</style></head><body${live ? ' data-live-pilot' : ''}><div id="root"></div><script src="/view.js"></script></body></html>`)
})
const flag = process.argv.indexOf('--port')
await new Promise(done => server.listen(flag < 0 ? 0 : Number(process.argv[flag + 1]), '127.0.0.1', done))
console.log(`${live ? 'SharePoint file pilot' : 'Fictional file library'}: http://127.0.0.1:${server.address().port}/`)
