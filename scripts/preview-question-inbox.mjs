// Real inbox and question editor, fictional local reads only. No production credentials.
import { mkdir, readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import postcss from 'postcss'
import tailwind from '@tailwindcss/postcss'
import assert from 'node:assert/strict'
import puppeteer from 'puppeteer-core'
const require = createRequire(import.meta.url), { webpack } = require('next/dist/compiled/webpack/webpack')
const output = resolve('tmp/question-inbox-preview')
await mkdir(output, { recursive: true })
await new Promise((done, fail) => webpack({ mode: 'development', devtool: false,
  entry: resolve('test/fixtures/question-inbox-view.tsx'), output: { path: output, filename: 'view.js' },
  plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'development' }) }),
    new webpack.optimize.LimitChunkCountPlugin({ maxChunks: 1 }),
    new webpack.NormalModuleReplacementPlugin(/^(?:@\/components\/Protected|\.\/ActionCaseWorkspace|\.\/TaskIssuerAnalyticsPanel)$/, resolve('test/fixtures/task-time-estimate-stub.tsx'))],
  resolve: { extensions: ['.tsx', '.ts', '.js'], alias: { 'next/navigation$': resolve('test/helpers/question-inbox-navigation.ts'), 'next/image$': resolve('test/helpers/fixture-next-image.tsx'), '@/lib/supabaseClient$': resolve('test/helpers/project-supabase-stub.ts'), '@': resolve('src') } },
  module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: resolve('test/helpers/transpile-loader.mjs') }, { test: /\.css$/, type: 'asset/source' }] },
}, (error, stats) => error || stats.hasErrors() ? fail(error || Error(stats.toString('errors-only'))) : done()))
const source = (await readFile('src/app/globals.css', 'utf8')).replace('@import "tailwindcss";', '@import "tailwindcss" source(none);\n@source "../components/tasks";\n@source "../components/ui/AppToastProvider.tsx";')
let css = (await postcss([tailwind()]).process(source, { from: resolve('src/app/globals.css') })).css
for (const file of ['uppdrag-theme.css', 'project-questions.css', 'gizmo-recipient-layout.css', 'task-attachment-drop-zone.css', 'gizmo-lobby.css']) css += await readFile(`src/components/tasks/${file}`, 'utf8')
const js = await readFile(resolve(output, 'view.js')), font = await readFile('public/uppdrag/brand/manrope.ttf')
const server = createServer((req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; frame-src 'self'; img-src 'self' data:; connect-src 'none'; base-uri 'none'")
  const path = new URL(req.url, 'http://127.0.0.1').pathname
  if (req.method !== 'GET') { res.writeHead(405); return res.end() }
  if (path === '/view.js') { res.setHeader('Content-Type', 'text/javascript'); return res.end(js) }
  if (path === '/uppdrag/brand/manrope.ttf') return res.end(font)
  if (/\/questions\/tasks\/[^/]+\/files\/00000000-0000-4000-8000-000000000080$/.test(path)) {
    res.setHeader('Content-Type','image/png')
    return void readFile('test/fixtures/ob-brand-assets/bathroom-demo.png').then(bytes=>res.end(bytes),()=>{res.writeHead(404);res.end()})
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  if (path === '/mobile') return res.end('<html><head><title>Mobiltest 390px</title></head><body style="margin:0"><iframe title="Mobilvy" src="/uppdrag/00000000-0000-4000-8000-000000000099?view=questions&question=00000000-0000-4000-8000-000000000021" style="border:0;width:390px;height:844px"></iframe></body></html>')
  res.end(`<!doctype html><html lang="sv"><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Gizmo - samlad frågevy, fiktivt test</title><style>${css}\nbody{margin:0}</style></head><body><div id="root"></div><script src="/view.js"></script></body></html>`)
})
await new Promise(done => server.listen(0, '127.0.0.1', done))
console.log(`TEST_URL=http://127.0.0.1:${server.address().port}`)
if (process.argv.includes('--test')) {
  let browser
  try {
    browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
    const page = await browser.newPage(), errors = []
    page.on('pageerror', error => errors.push(error.message))
    const title = () => page.$eval('.gizmo-question-panel label input', input => input.value)
    const draftId = () => page.evaluate(() => new URLSearchParams(location.search).get('draft'))
    const editorOpen = () => page.waitForSelector('[aria-label="Stäng fråga"]', { visible: true })
    const backToInbox = async () => {
      await page.click('[aria-label="Tillbaka till Att göra"]')
      await page.waitForFunction(() => location.search === '?view=current')
    }
    for (const width of [1280, 390]) {
      await page.goto(`http://127.0.0.1:${server.address().port}/`)
      await page.evaluate(() => localStorage.clear())
      await page.reload()
      await page.setViewport({ width, height: 900 })
      const create = width < 640 ? '.gizmo-task-create-mobile' : '.gizmo-index-header button'
      await page.locator(create).click()
      await editorOpen()
      await page.locator('::-p-aria(Rubrik)').fill('Ett ofullständigt första utkast')
      const firstDraft = await draftId()
      assert.match(firstDraft ?? '', /^[0-9a-f-]{36}$/)
      await backToInbox()
      await page.locator(create).click()
      await editorOpen()
      const secondDraft = await draftId()
      assert.notEqual(secondDraft, firstDraft)
      assert.equal(await title(), '', 'Ny fråga öppnar en tom fråga, även om ett lokalt utkast finns')
      await page.locator('::-p-aria(Rubrik)').fill('Oberoende andra utkastet')
      await page.reload()
      await editorOpen()
      assert.equal(await title(), 'Oberoende andra utkastet')
      await backToInbox()
      await page.locator(create).click()
      await editorOpen()
      await page.locator('::-p-text(Tidigare lokala utkast)').click()
      await page.locator('::-p-aria(Öppna: Ett ofullständigt första utkast)').click()
      await page.waitForFunction(id => new URLSearchParams(location.search).get('draft') === id, {}, firstDraft)
      assert.equal(await draftId(), firstDraft)
      assert.equal(await title(), 'Ett ofullständigt första utkast')
      await backToInbox()
      await page.locator(create).click()
      await editorOpen()
      assert.equal(await title(), '')
      await page.locator('::-p-aria(Rubrik)').fill('Fristående fiktiv fråga')
      await page.locator('textarea').fill('Ingen projektkoppling och inget utskick')
      await page.waitForFunction(() => /question=[0-9a-f-]{36}$/.test(location.href))
      assert.equal(await page.$eval('.gizmo-question-attachment-sources', node => node.textContent.includes('Från projektet')), false)
      await page.click('[aria-label="Tillbaka till Att göra"]')
      await page.waitForFunction(() => location.search === '?view=current')
      const inboxRow = '.gq-row button[aria-label="Öppna uppdraget F-023: Fristående fiktiv fråga"]'
      try {
        await page.waitForSelector(inboxRow, {visible:true,timeout:5000})
        assert.ok(await page.$eval(inboxRow, node => node.closest('.gq-row').querySelector('[aria-label^="Intern kommentar:"]') !== null))
        await page.locator(inboxRow).setTimeout(5000).click()
      }
      catch (error) {
        const state = await page.evaluate(() => ({
          path: location.pathname, alerts: [...document.querySelectorAll('[role=alert]')].map(e => e.textContent),
          titles: [...document.querySelectorAll('[aria-label^="Öppna uppdraget"]')].map(e => e.getAttribute('aria-label')),
          saved: Boolean(localStorage.getItem('test-new-standalone')),
        }))
        throw new Error(JSON.stringify({ state, errors }), { cause: error })
      }
      await page.waitForSelector('[aria-label="Stäng fråga"]')
      assert.equal(await page.$eval('textarea', node => node.value), 'Ingen projektkoppling och inget utskick')
      const originalQuestion = await page.evaluate(() => new URLSearchParams(location.search).get('question'))
      await page.locator('::-p-text(Koppla till projekt)').click()
      const select = '[aria-label="Projektkoppling"] select'
      await page.waitForSelector(select)
      const projectId = await page.$eval(select, select => select.options[1].value)
      await page.select(select, projectId)
      await page.locator('::-p-text(Spara projektkoppling)').click()
      await page.waitForFunction(() => document.body.innerText.includes('Frågan är kopplad till projektet. Inget utskick har gjorts.'))
      assert.equal(await page.evaluate(() => new URLSearchParams(location.search).get('question')), originalQuestion)
      await page.click('[aria-label="Tillbaka till Att göra"]')
      await page.waitForSelector(inboxRow, {visible:true})
      assert.match(await page.$eval(inboxRow, node => node.closest('.gq-row').textContent), /Fiktivt testprojekt/)
      await page.goto(`http://127.0.0.1:${server.address().port}/uppdrag/${projectId}?view=questions`)
      const projectRow = `a.gizmo-question-open[href*="${originalQuestion}"]`
      await page.waitForSelector(projectRow, {visible:true})
      assert.equal((await page.$$(projectRow)).length, 1)
      await page.click(projectRow)
      await page.waitForSelector('[aria-label="Tillbaka till projektets frågor"]', {visible:true})
      assert.equal(await page.$eval('textarea', node => node.value), 'Ingen projektkoppling och inget utskick')
      await page.locator('[role="tab"]::-p-text(Historik)').click()
      await page.waitForFunction(() => document.body.innerText.includes('Kopplad till Fiktivt testprojekt'))
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true)
      await page.click('[aria-label="Tillbaka till projektets frågor"]')
      await page.waitForSelector(projectRow)
    }
    assert.deepEqual(errors, [])
    console.log('Fristående frågor: nya utkast är oberoende, lokala utkast kan återupptas, och sparade frågor kan kopplas och återöppnas utan utskick.')
  } finally { await browser?.close(); server.closeAllConnections(); await new Promise(done => server.close(done)) }
}
