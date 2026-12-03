// Real TU entry points, synthetic fixtures only. Outgoing requests are blocked.
import { mkdir, readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import postcss from 'postcss'
import tailwind from '@tailwindcss/postcss'

const require = createRequire(import.meta.url)
const { webpack } = require('next/dist/compiled/webpack/webpack')
const output = resolve('tmp/tu-assignment-preview/help')
await mkdir(output, { recursive: true })
await new Promise((ok, fail) => webpack({
  mode: 'development', devtool: false, entry: Object.fromEntries([
    ['help', 'tu-help-preview'], ['overview', 'tu-overview-preview'],
    ['assignment', 'tu-assignment-preview'], ['editor', 'tu-report-editor-preview'],
  ].map(([key, file]) => [key, resolve(`test/fixtures/${file}.tsx`)])),
  output: { path: output, filename: '[name].js' },
  resolve: { extensions: ['.tsx', '.ts', '.js'], alias: {
    'next/navigation': resolve('test/fixtures/tu-assignment-preview-shims.tsx'),
    'next/link': resolve('test/fixtures/ob-overview-navigation.tsx'),
    '@/lib/supabaseClient': resolve('test/fixtures/ob-overview-client.ts'),
    '@/components/Protected': resolve('test/fixtures/tu-assignment-preview-shims.tsx'), '@': resolve('src'),
  } },
  module: { rules: [
    { test: /\.tsx?$/, exclude: /node_modules/, use: resolve('test/helpers/transpile-loader.mjs') },
    { test: /\.css$/, type: 'asset/source' },
  ] },
}, (error, stats) => error || stats.hasErrors() ? fail(error ?? Error(stats.toString('errors-only'))) : ok()))
const globalCss = await postcss([tailwind()]).process(await readFile('src/app/globals.css', 'utf8'), { from: resolve('src/app/globals.css') })
let css = globalCss.css
for (const path of ['ob/ob-overview.css', 'ob/ob-home.css', 'tu/tu-overview.css', 'tu/tu-help.css']) css += '\n' + await readFile(`src/components/${path}`, 'utf8')
css += '\n.preview-notice{padding:6px 16px;background:#edf3fc;font-size:14px;text-align:center}.preview-header{display:flex;align-items:center;justify-content:space-between;padding:18px 24px;border-bottom:1px solid #d4dce4;background:white;gap:16px}.preview-header img{width:140px;height:auto}.preview-header span{font-size:14px;min-width:0;overflow-wrap:anywhere}'
const assets = new Map()
for (const name of ['help', 'overview', 'assignment', 'editor']) assets.set(`/${name}.js`, { body: await readFile(resolve(output, `${name}.js`)), type: 'text/javascript' })
for (const [url, type] of [['/ob/brand/manrope.ttf', 'font/ttf'], ['/report-assets/BesiktApp.png', 'image/png']]) assets.set(url, { body: await readFile(`public${url}`), type })
const server = createServer((request, response) => {
  response.setHeader('Cache-Control', 'no-store')
  response.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'")
  const path = new URL(request.url, 'http://127.0.0.1').pathname
  if (request.method !== 'GET') { response.writeHead(405); response.end(); return }
  if (path === '/favicon.ico') { response.writeHead(204); response.end(); return }
  if (path === '/test-image.svg') { response.setHeader('Content-Type', 'image/svg+xml'); response.end('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400"><rect width="600" height="400" fill="#bfe3cf"/></svg>'); return }
  const asset = assets.get(path)
  if (asset) { response.setHeader('Content-Type', asset.type); response.end(asset.body); return }
  const entry = path === '/tu' ? 'overview' : path === '/assignment' ? 'assignment' : path === '/editor' ? 'editor' : 'help'
  response.setHeader('Content-Type', 'text/html; charset=utf-8')
  response.end(`<!doctype html><html lang="sv"><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>TU-hjälp - lokalt test</title><style>${css}\nbody{margin:0;font-family:Arial,sans-serif}</style></head><body><div id="root"></div><script src="/${entry}.js"></script></body></html>`)
})
const portIndex = process.argv.indexOf('--port')
await new Promise((ok, fail) => { server.once('error', fail); server.listen(portIndex < 0 ? 0 : Number(process.argv[portIndex + 1]), '127.0.0.1', ok) })
const base = `http://127.0.0.1:${server.address().port}`
console.log(`TU help preview (synthetic only): ${base}`)
if (process.argv.includes('--test')) {
  try {
    const { testTuHelp } = await import('../test/helpers/tu-help-browser.mjs')
    await testTuHelp(base, output)
  } finally { server.close() }
}
