// Isolated signed-in UI. Intercept every URL, including assets. No application
// server, Supabase instance or browser profile with real data is used.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import puppeteer from 'puppeteer-core'
import { testBackend } from '../test/helpers/gizmo-mobile-backend.mjs'

const require = createRequire(import.meta.url)
const { webpack } = require('next/dist/compiled/webpack/webpack')
const directory = resolve('.next/gizmo-preview/server-test')
await mkdir(directory, { recursive: true })
await new Promise((done, reject) => webpack({
  mode: 'development', devtool: false, entry: resolve('test/fixtures/gizmo-mobile-client.tsx'),
  output: { path: directory, filename: 'app.js' },
  resolve: { extensions: ['.tsx', '.ts', '.js'], alias: { '@': resolve('src') } },
  module: { rules: [
    { test: /\.tsx?$/, exclude: /node_modules/, use: resolve('test/helpers/transpile-loader.mjs') },
    { test: /\.css$/, type: 'asset/source' },
  ] },
}, (error, stats) => error || stats.hasErrors() ? reject(error ?? Error(stats.toString('errors-only'))) : done()))

const script = await readFile(join(directory, 'app.js'))
const css = await readFile('node_modules/tailwindcss/preflight.css', 'utf8') +
  await readFile('src/components/gizmo-mobile/mobile.css', 'utf8')
const font = await readFile('public/uppdrag/brand/manrope.ttf')
const output = process.env.GIZMO_SCREENSHOTS
const backend = await testBackend()
const props = JSON.stringify({ scope: backend.scope, projects: backend.projects })
const executablePath = [
  process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/chromium',
].find(path => path && existsSync(path))
const browser = await puppeteer.launch({ executablePath, headless: true, args: ['--disable-background-networking'] })
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.setDefaultTimeout(10000)
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })
  await page.setRequestInterception(true)
  const origin = 'http://127.0.0.1'
  await page.evaluateOnNewDocument(() => {
    Date.now = () => Date.parse('2025-01-15T' + (sessionStorage.testTime || '07:00') + ':00+01:00')
  })
  const advance = async clock => {
    backend.now = Date.parse('2025-01-15T' + clock + ':00+01:00')
    await page.evaluate(clock => { sessionStorage.testTime = clock }, clock)
  }
  page.on('request', async req => {
    const url = new URL(req.url())
    if (url.protocol === 'data:') return req.continue()
    if (url.origin !== origin) return req.abort()
    switch (url.pathname) {
      case '/gizmo-mobil/projekt':
        return req.respond({ contentType: 'text/html; charset=utf-8', body:
          `<!doctype html><html lang="sv"><meta name="viewport" content="width=device-width, initial-scale=1">
          <style>${css}</style><div id="root" data-fixture='${props}'></div><script src="/app.js"></script></html>` })
      case '/app.js': return req.respond({ contentType: 'application/javascript', body: script })
      case '/uppdrag/brand/manrope.ttf': return req.respond({ contentType: 'font/ttf', body: font })
      case '/api/gizmo-mobil/tid': {
        const response = await backend.route[req.method()](new Request(url, {
          method: req.method(), headers: req.headers(), body: req.postData(),
        }))
        return req.respond({ status: response.status, contentType: 'application/json', body: await response.text() })
      }
      default: return req.abort()
    }
  })
  const wait = text => page.waitForFunction(t => document.body.innerText.includes(t), {}, text)
  const click = async label => {
    const button = await page.waitForFunction(text =>
      [...document.querySelectorAll('button')].find(el => !el.disabled && el.innerText.trim() === text), {}, label)
    await button.click()
  }
  const shot = async name => {
    if (!output) return
    await mkdir(output, { recursive: true })
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: join(output, name + '.png'), fullPage: true })
  }
  await page.goto(origin + '/gizmo-mobil/projekt')
  await advance('07:00')
  await wait('Mitt konto')
  await click('Starta')
  await click('Bekräfta start')
  await wait('Stoppa')
  await advance('12:00')
  await page.reload()
  await wait('05:00:00')
  await click('Stoppa')
  await click('Bekräfta stopp')
  await wait('Granska tid')
  await page.reload()
  await wait('Granska tid')
  await page.click('.gm-minutes input', { clickCount: 3 })
  await page.keyboard.type('30')
  await wait('4 h 30 min')
  await click('Spara tid')
  await wait('Rapporterad tid')
  await advance('15:30')
  await page.reload()
  await click('Lägg till tid')
  await wait('3 h 30 min')
  await page.select('select', backend.projects[1].id)
  await click('Spara tid')
  await wait('8 h')
  await click('Granska dagen')
  await wait('Tiden är sparad i Gizmo')
  assert.doesNotMatch(await page.evaluate(() => document.body.innerText), /attest|inlämning/i)
  await shot('10-Serverprov-granska')
  await click('Till Min dag')
  await page.reload()
  await wait('8 h')
  await click('Granska dagen')
  await page.waitForSelector('button.gm-entry')
  await page.click('button.gm-entry')
  await wait('Ändra tid')
  await page.click('.gm-minutes input', { clickCount: 3 })
  await page.keyboard.type('15')
  await wait('4 h 45 min')
  await shot('11-Serverprov-ratta')
  await click('Spara tid')
  await wait('8 h 15 min')
  await page.reload()
  await wait('8 h 15 min')
  assert.deepEqual(await page.evaluate(() => indexedDB.databases()), [])
  backend.missing = true
  await page.reload()
  await wait('Databasmigreringen')
  assert.equal(await page.$('.gm-toggle'), null)
  assert.deepEqual(errors, [])
  console.log('OK: isolated account, persistent clock and stop, 8 h, durable correction, no submission, no IndexedDB, schema required')
} finally {
  await browser.close()
  await backend.db.close()
}
