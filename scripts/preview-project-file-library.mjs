// Compiles real Gizmo components; all data and cloud requests are fictional and loopback-only.
import { mkdir, readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import postcss from 'postcss'
import tailwind from '@tailwindcss/postcss'
import sharp from 'sharp'
import { PDFDocument, StandardFonts } from 'pdf-lib'
const require = createRequire(import.meta.url), { webpack } = require('next/dist/compiled/webpack/webpack')
const output = resolve('tmp/project-file-library-preview')
await mkdir(output, { recursive: true })
await new Promise((done, fail) => webpack({ mode: 'development', devtool: false, entry: resolve('test/fixtures/project-file-library.tsx'), output: { path: output, filename: 'view.js' },
  resolve: { extensions: ['.tsx', '.ts', '.js'], alias: { 'next/image$': resolve('test/fixtures/diary-image-library-next-image.tsx'), '@': resolve('src') } },
  plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'development' }) }), new webpack.optimize.LimitChunkCountPlugin({ maxChunks: 1 })],
  module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: resolve('test/helpers/transpile-loader.mjs') }, { test: /\.css$/, type: 'asset/source' }] },
}, (error, stats) => error || stats.hasErrors() ? fail(error ?? Error(stats.toString('errors-only'))) : done()))
const source = (await readFile('src/app/globals.css', 'utf8')).replace('@import "tailwindcss";', '@import "tailwindcss" source(none);\n@source "../components/tasks";\n@source "../../test/fixtures/project-file-library.tsx";')
let css = (await postcss([tailwind()]).process(source, { from: resolve('src/app/globals.css') })).css
for (const path of ['uppdrag-theme.css', 'project-file-library.css', 'project-save-protection.css']) css += '\n' + await readFile(`src/components/tasks/${path}`, 'utf8')
const js = await readFile(resolve(output, 'view.js')), font = await readFile('public/uppdrag/brand/manrope.ttf')
const image = await sharp('public/landing/renovering-editorial-v2.png').resize(900, 600, { fit: 'cover' }).jpeg().toBuffer()
const pdf = await PDFDocument.create(), page = pdf.addPage(), pdfFont = await pdf.embedFont(StandardFonts.Helvetica)
page.drawText('Gizmo - fictional project file', { x: 45, y: 780, size: 20, font: pdfFont }); page.drawText('No project, contract or invoice data.', { x: 45, y: 745, font: pdfFont, size: 12 })
const pdfBytes = await pdf.save()
const server = createServer((request, response) => {
  const url = new URL(request.url, 'http://127.0.0.1')
  response.setHeader('Cache-Control', 'no-store')
  if (url.pathname === '/view.js') { response.setHeader('Content-Type', 'text/javascript'); return response.end(js) }
  if (url.pathname === '/fixture.jpg' || url.searchParams.get('file') === 'foto') { response.setHeader('Content-Type', 'image/jpeg'); return response.end(image) }
  if (url.pathname === '/fixture.pdf' || url.searchParams.has('file')) { response.setHeader('Content-Type', 'application/pdf'); return response.end(Buffer.from(pdfBytes)) }
  if (url.pathname === '/uppdrag/brand/manrope.ttf') { response.setHeader('Content-Type', 'font/ttf'); return response.end(font) }
  if (url.pathname !== '/') { response.writeHead(404); return response.end() }
  response.setHeader('Content-Type', 'text/html; charset=utf-8')
  response.end(`<!doctype html><html lang="sv"><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Gizmo projektfiler - fiktiv pilot</title><style>${css}</style></head><body><div id="root"></div><script src="/view.js"></script></body></html>`)
})
const flag = process.argv.indexOf('--port')
await new Promise(done => server.listen(flag < 0 ? 0 : Number(process.argv[flag + 1]), '127.0.0.1', done))
console.log(`Fictional file library: http://127.0.0.1:${server.address().port}/`)
