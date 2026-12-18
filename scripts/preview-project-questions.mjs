// Real question components, fictional local data, no database or email.
import { mkdir, readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import assert from 'node:assert/strict'
import puppeteer from 'puppeteer-core'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import postcss from 'postcss'
import tailwind from '@tailwindcss/postcss'

const require = createRequire(import.meta.url)
const { webpack } = require('next/dist/compiled/webpack/webpack')
const output = resolve('tmp/project-question-stability-preview')
await mkdir(output, { recursive: true })
await new Promise((ok, fail) => webpack({
  mode: 'development', devtool: false,
  plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'development' }) })],
  entry: resolve('test/fixtures/project-question-stability.tsx'), output: { path: output, filename: 'view.js' },
  resolve: { extensions: ['.tsx', '.ts', '.js'], alias: {
    './project-questions.css': false, './uppdrag-theme.css': false, './gizmo-recipient-layout.css': false,
    '@/lib/supabaseClient$': resolve('test/helpers/project-supabase-stub.ts'), '@': resolve('src'),
  } },
  module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: resolve('test/helpers/transpile-loader.mjs') }, { test: /\.css$/, type: 'asset/source' }] },
}, (error, stats) => error || stats.hasErrors() ? fail(error ?? Error(stats.toString('errors-only'))) : ok()))
const cssSource = (await readFile('src/app/globals.css', 'utf8')).replace('@import "tailwindcss";', '@import "tailwindcss" source(none);\n@source "../components/tasks";')
const globalCss = (await postcss([tailwind()]).process(cssSource, { from: resolve('src/app/globals.css') })).css
const css = globalCss + '\n' + await readFile('src/components/tasks/uppdrag-theme.css', 'utf8') + '\n' + await readFile('src/components/tasks/project-questions.css', 'utf8') + '\n' + await readFile('src/components/tasks/gizmo-recipient-layout.css', 'utf8') +
  '\nbody{margin:0}.fixture-workspace{max-width:1280px;margin:auto;padding:24px}.fixture-controls{position:fixed;z-index:100;left:8px;top:8px;max-width:260px;background:white;border:1px solid #d5dcdd;padding:8px;font:12px Arial}.fixture-controls button{border:1px solid #d5dcdd;padding:6px;margin:3px}.fixture-controls summary{cursor:pointer}.fixture-controls:has(details:not([open])){max-width:160px}'
const assets = new Map([
  ['/api/action-cases/00000000-0000-4000-8000-000000000099/attachments/00000000-0000-4000-8000-000000000074', {body:await readFile('public/landing/renovering-editorial-v2.png'),type:'image/png'}],
  ['/view.js', { body: await readFile(resolve(output, 'view.js')), type: 'text/javascript' }],
  ['/uppdrag/brand/manrope.ttf', { body: await readFile('public/uppdrag/brand/manrope.ttf'), type: 'font/ttf' }],
])
const server = createServer((request, response) => {
  response.setHeader('Cache-Control', 'no-store')
  response.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'none'; form-action 'none'; base-uri 'none'")
  const path = new URL(request.url, 'http://127.0.0.1').pathname
  const asset = assets.get(path)
  if (request.method !== 'GET') { response.writeHead(405); response.end(); return }
  if (asset) { response.setHeader('Content-Type', asset.type); response.end(asset.body); return }
  if (path !== '/') { response.writeHead(404); response.end(); return }
  response.setHeader('Content-Type', 'text/html; charset=utf-8')
  response.end(`<!doctype html><html lang="sv"><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Fragor och beslut - fiktivt funktionstest</title><style>${css}</style></head><body><div id="root"></div><script src="/view.js"></script></body></html>`)
})
const portFlag = process.argv.indexOf('--port')
await new Promise(ok => server.listen(portFlag < 0 ? 0 : Number(process.argv[portFlag + 1]), '127.0.0.1', ok))
console.log(`Question stability preview: http://127.0.0.1:${server.address().port}/`)
if (process.argv.includes('--test')) {
  let browser
  try {
    browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    page.setDefaultTimeout(6000)
    const reads = () => page.evaluate(() => window.questionReads)
    const close = async () => {
      await page.click('[role="dialog"] header [title="Stäng"]')
      await page.waitForSelector('[role="dialog"]', { hidden: true })
      await page.waitForFunction(() => document.querySelector('.gizmo-question-toolbar [role="status"]')?.textContent === '2 frågor')
    }
    await page.goto(`http://127.0.0.1:${server.address().port}/`)
    await page.waitForSelector('.gizmo-question-open')
    const initial = await reads()
    assert.equal(initial.length, 1)
    assert.match(initial[0], /questions\?view=list$/)
    await page.click('.gizmo-question-open')
    await page.waitForSelector('[role="dialog"] h2')
    assert.equal(await page.$eval('[role="dialog"] h2', e => e.textContent), 'TEST - En ansvarig')
    assert.match((await reads())[1], /questionId=[a-f0-9-]+001$/)
    await page.waitForFunction(() => document.querySelector('[role="dialog"]').textContent.includes('Fiktiv exempelbild.png'))
    await close()
    await page.evaluate(() => {
      const buttons = document.querySelectorAll('.gizmo-question-open')
      buttons[0].click(); buttons[1].click()
    })
    await page.waitForSelector('[role="dialog"] h2')
    assert.equal(await page.$eval('[role="dialog"] h2', e => e.textContent), 'TEST - Grupp och historik')
    await page.evaluate(() => Array.from(document.querySelectorAll('[role="tab"]')).find(el => el.textContent === 'Historik').click())
    await page.waitForFunction(() => document.querySelector('[role="dialog"]').textContent.includes('Testperson B'))
    await close()
    await page.evaluate(() => Array.from(document.querySelectorAll('button')).find(el => el.textContent === 'Ny fråga').click())
    await page.waitForSelector('[role="dialog"] h2')
    assert.equal(await page.$eval('[role="dialog"] h2', e => e.textContent), 'Ny fråga')
    assert.ok((await reads()).some(url => url.endsWith('?questionId=new')))
    // Hold the status endpoint indefinitely: reads allow navigation, writes block it until acknowledged.
    const overview = `http://127.0.0.1:${server.address().port}/?overview`
    await page.goto(overview)
    await page.waitForFunction(() => window.finishStatus && document.body.innerText.includes('Hämtar projektstatus'))
    await page.click('#questions')
    await page.waitForSelector('.gizmo-question-open, .gizmo-save-dialog')
    assert.equal(await page.$('.gizmo-save-dialog'), null, 'A pending status GET must not block opening questions')
    await page.waitForSelector('.gizmo-question-open')
    await page.goto(overview)
    await page.waitForFunction(() => window.finishStatus)
    await page.evaluate(() => { window.finishStatus(); delete window.finishStatus })
    await page.waitForSelector('input[type="checkbox"]:enabled')
    await page.click('input[type="checkbox"]')
    await page.waitForFunction(() => window.finishStatus && document.querySelector('.gizmo-save-protection') !== null)
    await page.click('#questions')
    await page.waitForSelector('.gizmo-save-dialog')
    assert.equal(await page.$('.gizmo-question-open'), null)
    await page.evaluate(() => window.finishStatus())
    await page.waitForSelector('.gizmo-question-open')
    console.log('PASS: navigation during pending status read, protection during pending write')
    assert.deepEqual(errors, [])
    console.log('PASS: list only, one selected question, attachment, rapid switch, history, new question')
  } finally { await browser?.close(); server.closeAllConnections(); await new Promise(done => server.close(done)) }
}
