import { mkdir, readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import postcss from 'postcss'
import tailwind from '@tailwindcss/postcss'

const require = createRequire(import.meta.url)
const { webpack } = require('next/dist/compiled/webpack/webpack')
const output = resolve('tmp/ob-overview-preview')
await mkdir(output, { recursive: true })
await new Promise((ok, fail) => webpack({
  mode: 'development', devtool: false, entry: resolve('test/fixtures/ob-overview-preview.tsx'),
  output: { path: output, filename: 'view.js' },
  resolve: { extensions: ['.tsx', '.ts', '.js'], alias: {
    '@/lib/supabaseClient': resolve('test/fixtures/ob-overview-client.ts'),
    'next/link': resolve('test/fixtures/ob-overview-navigation.tsx'),
    'next/navigation': resolve('test/fixtures/ob-overview-navigation.tsx'),
    './ob-overview.css': false, './ob-home.css': false, './ob-billing-overview.css': false, '@': resolve('src'),
  } },
  module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: resolve('test/helpers/transpile-loader.mjs') }, { test: /\.css$/, type: 'asset/source' }] },
}, (error, stats) => error || stats.hasErrors() ? fail(error ?? Error(stats.toString('errors-only'))) : ok()))
const globalCss = await postcss([tailwind()]).process(await readFile('src/app/globals.css', 'utf8'), { from: resolve('src/app/globals.css') })
const css = `${globalCss.css}\n${await readFile('src/components/ob/ob-overview.css', 'utf8')}\n${await readFile('src/components/ob/ob-billing-overview.css', 'utf8')}\n${await readFile('src/components/ob/ob-home.css', 'utf8')}\n${await readFile('src/components/ob/ob-inspection-actions.css', 'utf8')}\n
body{margin:0;background:#f4f6f8;color:#25313b;font-family:ObOverviewManrope,sans-serif}
.preview-notice{padding:6px 16px;background:#edf3fc;color:#245eb5;font-size:14px;text-align:center}
.preview-header{display:flex;align-items:center;justify-content:space-between;padding:18px 24px;border-bottom:1px solid #d4dce4;background:white;gap:16px}
.preview-header img{width:140px;height:auto}.preview-header span{font-size:14px;min-width:0;overflow-wrap:anywhere}
.preview-header > :last-child{flex:1;min-width:0;max-width:28rem}
@media(max-width:639px){.preview-header{padding:12px 16px;gap:12px}.preview-header img{width:110px;flex-shrink:0}}
html[data-large-text]{font-size:200%}
`
const assets = new Map()
for (const [url, file, type] of [
  ['/view.js', resolve(output, 'view.js'), 'text/javascript'],
  ['/ob/brand/manrope.ttf', 'public/ob/brand/manrope.ttf', 'font/ttf'],
  ['/report-assets/BesiktApp.png', 'public/report-assets/BesiktApp.png', 'image/png'],
]) assets.set(url, { body: await readFile(file), type })
const server = createServer((request, response) => {
  response.setHeader('Cache-Control', 'no-store')
  response.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'none'; form-action 'none'; base-uri 'none'")
  const path = new URL(request.url, 'http://127.0.0.1').pathname
  if (request.method !== 'GET') { response.writeHead(405); response.end(); return }
  if (path === '/favicon.ico') { response.writeHead(204); response.end(); return }
  const asset = assets.get(path)
  if (asset) { response.setHeader('Content-Type', asset.type); response.end(asset.body); return }
  if (path !== '/' && path !== '/ob') { response.writeHead(404); response.end('Preview: this link opens an existing workflow in the real app.'); return }
  response.setHeader('Content-Type', 'text/html; charset=utf-8')
  response.end(`<!doctype html><html lang="sv"><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>ÖB-uppdrag · testdata</title><style>${css}</style></head><body><div id="root"></div><script src="/view.js"></script></body></html>`)
})
const portIndex = process.argv.indexOf('--port')
await new Promise((ok, fail) => { server.once('error', fail); server.listen(portIndex < 0 ? 0 : Number(process.argv[portIndex + 1]), '127.0.0.1', ok) })
const base = `http://127.0.0.1:${server.address().port}`
console.log(`OB overview preview (synthetic only): ${base}/ob`)
if (process.argv.includes('--test') || process.argv.includes('--test-actions') || process.argv.includes('--test-guide') || process.argv.includes('--test-retirement') || process.argv.includes('--test-billing') || process.argv.includes('--test-lifecycle')) {
  try {
    if (process.argv.includes('--test-lifecycle')) {
      const { testInspectionLifecycle } = await import('../test/helpers/ob-inspection-lifecycle-browser.mjs'); await testInspectionLifecycle(base, output)
    }
    if (process.argv.includes('--test-billing')) {
      const { testOverviewBilling } = await import('../test/helpers/ob-overview-billing-browser.mjs'); await testOverviewBilling(base, output)
    }
    if (process.argv.includes('--test-retirement')) {
      const { testOverviewRetirement } = await import('../test/helpers/ob-overview-retirement-browser.mjs'); await testOverviewRetirement(base, output)
    }
    if (process.argv.includes('--test-guide')) {
      const { testHomeGuide } = await import('../test/helpers/ob-home-guide-browser.mjs'); await testHomeGuide(base, output)
    }
    if (process.argv.includes('--test-actions')) {
      const { testHomeActions } = await import('../test/helpers/ob-home-actions-browser.mjs'); await testHomeActions(base, output)
    }
    if (process.argv.includes('--test')) { const { testOverview } = await import('../test/helpers/ob-overview-browser.mjs'); await testOverview(base, output) }
  }
  finally { server.close() }
}
