// Runs the actual workspace components against in-browser fixtures, without Next or environment secrets.
import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import postcss from 'postcss'
import tailwind from '@tailwindcss/postcss'
import puppeteer from 'puppeteer-core'

const require = createRequire(import.meta.url)
const { webpack } = require('next/dist/compiled/webpack/webpack')
const output = resolve('tmp/gizmo-lobby-preview')
const testing = process.argv.includes('--test')
const portArg = process.argv.find(arg => arg.startsWith('--port='))
const port = portArg ? Number(portArg.split('=')[1]) : 0
await mkdir(output, { recursive: true })

const { files, chunks } = await new Promise((done, fail) => webpack({
  mode: 'development', devtool: false, entry: resolve('test/fixtures/gizmo-lobby-view.tsx'),
  output: { path: output, filename: 'view.js' },
  plugins: [
    new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'development' }) }),
    new webpack.NormalModuleReplacementPlugin(/^@\/components\/Protected$/, resolve('test/fixtures/task-time-estimate-stub.tsx')),
  ],
  resolve: { extensions: ['.tsx', '.ts', '.js'], alias: {
    'server-only$': false,
    'next/navigation$': resolve('test/helpers/question-inbox-navigation.ts'),
    'next/image$': resolve('test/helpers/fixture-next-image.tsx'),
    '@/lib/supabaseClient$': resolve('test/fixtures/gizmo-lobby-supabase.ts'),
    '@': resolve('src'),
  } },
  module: { rules: [
    { test: /\.tsx?$/, exclude: /node_modules/, use: resolve('test/helpers/transpile-loader.mjs') },
    { test: /\.css$/, type: 'asset/source' },
  ] },
}, (error, stats) => {
  if (error || stats.hasErrors()) return fail(error ?? new Error(stats.toString('errors-only')))
  done({
    files: Array.from(stats.compilation.modules, module => module.resource).filter(file => file?.endsWith('.css')),
    chunks: stats.compilation.getAssets().map(asset => asset.name).filter(name => name.endsWith('.js')),
  })
}))
const global = (await readFile('src/app/globals.css', 'utf8')).replace('@import "tailwindcss";',
  '@import "tailwindcss" source(none);\n@source "../components/tasks";\n@source "../components/ui";\n@source "../components/Topbar.tsx";')
const globalCss = (await postcss([tailwind()]).process(global, { from: resolve('src/app/globals.css') })).css
const bundleCss = await Promise.all([...new Set(files)].sort((a, b) =>
  Number(a.endsWith('gizmo-lobby.css')) - Number(b.endsWith('gizmo-lobby.css'))
).map(file => readFile(file, 'utf8')))
const assets = new Map([
  ...await Promise.all(chunks.map(async name => ['/' + name, ['text/javascript', await readFile(resolve(output, name))]])),
  ['/view.css', ['text/css', [globalCss, ...bundleCss].join('\n')]],
  ['/uppdrag/brand/manrope.ttf', ['font/ttf', await readFile('public/uppdrag/brand/manrope.ttf')]],
  ['/uppdrag/brand/symbol.svg', ['image/svg+xml', await readFile('public/uppdrag/brand/symbol.svg')]],
])
const html = '<!doctype html><html lang="sv"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Gizmo | Lokal testversion</title><link rel="icon" href="/uppdrag/brand/symbol.svg"><link rel="stylesheet" href="/view.css"></head><body><div id="root"></div><script src="/view.js" defer></script></body></html>'
const server = createServer((req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
  const path = new URL(req.url, 'http://127.0.0.1').pathname
  if (req.method !== 'GET') { res.writeHead(405); return res.end() }
  const asset = assets.get(path)
  if (asset) { res.setHeader('Content-Type', asset[0]); return res.end(asset[1]) }
  if (!/^\/(?:uppdrag(?:\/fragor)?(?:\/[0-9a-f-]{36})?)?$/.test(path)) { res.writeHead(404); return res.end() }
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  return res.end(html)
})
await new Promise((done, fail) => server.once('error', fail).listen(port, '127.0.0.1', done))
const url = `http://127.0.0.1:${server.address().port}/uppdrag`
console.log(`TEST_URL=${url}`)

if (testing) {
  let browser
  try {
    browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
    const page = await browser.newPage()
    const errors = [], external = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('request', request => { if (!request.url().startsWith(new URL(url).origin + '/') && !request.url().startsWith('data:')) external.push(request.url()) })
    const section = async (text) => page.waitForFunction(text => document.querySelector('h1')?.textContent === text, {}, text)
    const nav = view => `.gizmo-lobby-nav button:nth-child(${view})`
    const overview = () => section('Välkommen, Alex')
    const assertLayout = () => page.evaluate(() => ({
      fits: document.documentElement.scrollWidth <= innerWidth,
      columns: document.querySelector('.gizmo-lobby-columns') ? getComputedStyle(document.querySelector('.gizmo-lobby-columns')).gridTemplateColumns.split(' ').length : 0,
      menu: !document.querySelector('.gizmo-lobby-nav').hidden,
    }))
    await page.setViewport({ width: 1440, height: 900 })
    await page.goto(url)
    await overview()
    assert.deepEqual(await assertLayout(), { fits: true, columns: 2, menu: true })
    await page.screenshot({ path: resolve(output, 'desktop.png') })
    await page.click('.gizmo-lobby-menu-toggle')
    assert.equal((await assertLayout()).menu, false)
    await page.click('.gizmo-lobby-menu-toggle')
    await page.click('.gizmo-lobby-queue header button')
    assert.equal(await page.$eval('.gizmo-lobby-queue header button', b => b.getAttribute('aria-expanded')), 'false')
    await page.click('.gizmo-lobby-queue header button')
    await page.click('.gizmo-lobby-queue-row')
    await section('Att göra')
    assert.equal(await page.$eval('#task-list-selection', select => select.value), 'overdue')
    await page.waitForFunction(() => document.body.textContent.includes('Bekräfta mått för nya dörrar'))
    assert.equal(await page.evaluate(() => document.body.textContent.includes('Stäm av ritningsrevision')), false)
    await page.goBack()
    await overview()
    await page.click('.gizmo-lobby-notifications')
    await section('Att göra')
    assert.equal(await page.$eval('#task-list-selection', select => select.value), 'unread')
    await page.click(nav(3))
    await section('Projekt')
    await page.waitForFunction(() => document.body.innerText.includes('Kvarteret Verkstaden'))
    assert.equal((await assertLayout()).menu, false)
    await page.click('.gizmo-lobby-menu-toggle')
    await page.click(nav(3))
    assert.equal((await assertLayout()).menu, false, 'Selecting the current page also closes the sidebar')
    await page.click('.gizmo-lobby-menu-toggle')
    await page.click(nav(4))
    assert.equal((await assertLayout()).menu, false)
    await section('Leverantörsfakturor')
    await page.waitForFunction(() => document.body.innerText.includes('TEST-1042'))
    await page.reload()
    await section('Leverantörsfakturor')
    await page.click(nav(5))
    await section('Statistik')
    await page.waitForSelector('#issuer-statistics-heading')
    assert.equal((await assertLayout()).menu, false)
    await page.click('.gizmo-lobby-menu-toggle')
    await page.click(nav(1))
    await overview()
    await page.click('.gizmo-lobby-project-list a')
    await section('Ekdungen 12')
    await page.goto(url)
    await page.click('.gizmo-lobby-primary')
    await page.waitForSelector('[aria-label="Stäng fråga"]', { visible: true })
    await page.locator('::-p-aria(Rubrik)').fill('Prova en ny fråga')
    await page.locator('textarea').fill('Det här sparas bara i den här testfliken.')
    await page.waitForFunction(() => /question=[0-9a-f-]{36}$/.test(location.href))
    await page.click('[aria-label="Tillbaka till Att göra"]')
    await section('Att göra')
    await page.select('#task-list-selection', 'active')
    await page.waitForFunction(() => document.body.innerText.includes('Prova en ny fråga'))
    await page.goto(`${url}?view=statistics&task=00000000-0000-4000-8000-000000000051`)
    await page.waitForSelector('[aria-label="Stäng fråga"]', { visible: true })
    assert.match(page.url(), /view=questions&question=.*&from=todo$/)
    await page.goto(`${url}?view=projects&embed=1`)
    await section('Projekt')
    await page.click(nav(1))
    await overview()
    assert.equal(new URL(page.url()).search, '?embed=1')
    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
    await page.goto(url)
    await overview()
    assert.deepEqual(await assertLayout(), { fits: true, columns: 1, menu: false })
    await page.screenshot({ path: resolve(output, 'mobile.png') })
    await page.click('.gizmo-lobby-menu-toggle')
    assert.equal((await assertLayout()).menu, true)
    await page.keyboard.press('Escape')
    assert.equal((await assertLayout()).menu, false)
    await page.click('.gizmo-lobby-menu-toggle')
    await page.click(nav(2))
    await section('Att göra')
    assert.equal(await page.$eval('.gizmo-lobby-menu-toggle', button => button.getAttribute('aria-expanded')), 'false')
    await page.setViewport({ width: 320, height: 700, isMobile: true, hasTouch: true })
    await page.goto(url)
    await overview()
    assert.equal((await assertLayout()).fits, true)
    await page.goto(`${url}?account=test`)
    await overview()
    await page.waitForSelector('[aria-label="Välj modul"]', { visible: true })
    assert.equal((await assertLayout()).fits, true)
    await page.click('[aria-label="Välj modul"]')
    const menu = await page.waitForSelector('.gizmo-lobby-module-menu', { visible: true })
    const bounds = await menu.evaluate(node => {
      const { left, right } = node.getBoundingClientRect()
      return { left, right, viewport: innerWidth, position: getComputedStyle(node).position }
    })
    assert.ok(bounds.left >= -1 && bounds.right <= bounds.viewport + 1, JSON.stringify(bounds))
    assert.equal(await page.$eval('[role="menuitem"][aria-current="page"]', a => a.getAttribute('href')), '/uppdrag')
    assert.equal(await page.$eval('[aria-label="Öppna profil och inställningar"]', a => a.getAttribute('href')), '/settings')
    assert.ok(await page.$('[aria-label="Logga ut"]'))
    await page.goto(url + '?view=current&scenario=quick')
    await page.waitForSelector('.gq-row')
    await page.click('.gq-tabs button:first-child')
    for (const width of [1440, 980, 768, 390, 320]) {
      await page.setViewport({ width, height: 900 })
      assert.equal((await assertLayout()).fits,true, 'Inbox overflow at ' + width)
      const heights = await page.$$eval('.gq-row', rows => rows.map(r => r.offsetHeight))
      assert.equal(new Set(heights).size,1,'Row heights at ' + width + ': ' + heights.join(', '))
      await page.screenshot({path:resolve(output, 'inbox-' + width + '.png')})
    }
    const searchBox = '[aria-label="Sök uppgifter"]'
    const clearSearch = '.gq-search [aria-label="Rensa sökning"]'
    assert.equal(await page.$(clearSearch), null)
    await page.click('.gq-tabs button:nth-child(2)')
    await page.type(searchBox, 'ritningsrevision')
    await page.waitForFunction(()=>document.querySelectorAll('.gq-row').length===1)
    await page.click(clearSearch)
    await page.waitForFunction(()=>document.querySelectorAll('.gq-row').length===2)
    assert.equal(await page.$(clearSearch), null)
    assert.equal(await page.$eval(searchBox, el=>el.value==='' && document.activeElement===el), true)
    assert.equal(await page.$eval('.gq-tabs button:nth-child(2)',el=>el.getAttribute('aria-pressed')), 'true')
    await page.click('.gq-tabs button:first-child')
    const quick = title => page.click('.gq-actions button[aria-label*="' + title + '"]')
    const compose = '.gq-compose textarea'
    const close = () => page.waitForSelector('.gq-panel', {hidden:true})
    await quick('Stäm av med Kim')
    await page.waitForSelector(compose)
    assert.deepEqual(await page.evaluate(()=>window.quickFetches),[])
    assert.equal(await page.$$eval('.gq-history article', rows=>rows.length),1)
    await page.type(compose,'Svar till Kim')
    await page.click('.gq-audience button:last-child')
    assert.equal(await page.$eval(compose,t=>t.value),'')
    await page.type(compose,'Privat text')
    assert.equal((await assertLayout()).fits,true)
    await page.screenshot({path:resolve(output,'inbox-note.png')})
    await page.click('.gq-compose button')
    await close()
    await page.waitForFunction(()=>window.quickMutations.length===1)
    assert.equal(await page.evaluate(()=>window.quickMutations[0].action),'note')
    await page.setViewport({width:1440,height:900})
    await quick('Stäm av med Kim')
    await page.waitForSelector(compose)
    assert.equal(await page.$eval(compose,t=>t.value),'Svar till Kim')
    await page.evaluate(()=>window.holdReply())
    await page.click('.gq-compose button')
    await close()
    assert.equal(await page.evaluate(()=>window.quickMutations[1].message),'Svar till Kim')
    assert.equal(await page.$eval('[aria-label="Klarmarkera Stäm av med Kim"]', b=>b.disabled),true)
    await quick('Mejl 1')
    await page.waitForSelector(compose)
    await page.type(compose,'Egen anteckning')
    await page.evaluate(()=>window.releaseReply(false))
    await page.waitForSelector('[aria-label="Visa osparat utkast: Stäm av med Kim"]')
    assert.equal(await page.$eval(compose,t=>t.value),'Egen anteckning')
    await quick('Stäm av med Kim')
    await page.waitForSelector(compose)
    assert.equal(await page.$eval(compose,t=>t.value),'Svar till Kim')
    await page.evaluate(()=>window.holdReply())
    await page.click('.gq-compose button')
    await close()
    await quick('Mejl 1')
    await page.waitForSelector(compose)
    assert.equal(await page.evaluate(()=>window.quickMutations[1].requestId===window.quickMutations[2].requestId),true)
    await page.evaluate(()=>window.releaseReply(true))
    await page.waitForSelector('[aria-label="Snabbsvar: Stäm av med Kim"]')
    assert.equal(await page.$eval(compose,t=>t.value),'Egen anteckning')
    await page.click('.gq-compose button')
    await close()
    await page.click('.gq-tabs button:nth-child(2)')
    await page.waitForFunction(()=>document.querySelectorAll('.gq-row').length===2)
    await quick('Stäm av ritningsrevision')
    await page.waitForSelector(compose)
    await page.waitForFunction(()=>document.querySelector('.gizmo-lobby-nav-count')?.textContent==='1')
    assert.deepEqual(await page.evaluate(()=>window.quickMutations.at(-1).messageIds),['00000000-0000-4000-8000-000000000910'])
    await page.type(compose,'Ja, på fredag.')
    const loads = await page.evaluate(()=>window.quickFetches)
    assert.equal(loads.length,1)
    assert.equal(new URLSearchParams(loads[0]).get('view'),'latest')
    assert.equal(new URLSearchParams(loads[0]).get('unreadId'),'00000000-0000-4000-8000-000000000910')
    assert.deepEqual(await page.$$eval('.gq-history article p', rows=>rows.map(r=>r.textContent)),['Kan jag börja på fredag?'])
    await page.screenshot({path:resolve(output,'inbox-answer.png')})
    await page.click('.gq-panel .gq-link')
    await page.waitForSelector('.gq-history article[data-note=true]')
    assert.equal(await page.evaluate(()=>window.quickFetches.length),2)
    assert.equal(await page.$eval(compose,t=>t.value),'Ja, på fredag.')
    await page.click('.gq-compose button')
    await close()
    assert.equal(await page.evaluate(()=>window.quickMutations.at(-1).operation),'reply')
    await page.click('.gq-tabs button:first-child')
    const tableTop = () => page.$eval('.gq-head', el => el.getBoundingClientRect().top + scrollY)
    const top = await tableTop()
    await page.click('[aria-label="Klarmarkera Stäm av med Kim"]')
    await page.waitForSelector('.gq-bulk[role=alert]')
    assert.equal(await tableTop(),top)
    await page.click('.gq-bulk .gq-link')
    await page.click('[aria-label="Klarmarkera Mejl 1"]')
    await page.waitForSelector('.gq-progress button')
    assert.equal(await tableTop(),top)
    await page.setViewport({width:320,height:680})
    assert.equal(await page.$eval('.gq-progress button',b=>{
      const box = b.getBoundingClientRect()
      return box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight
    }),true)
    await page.setViewport({width:1440,height:900})
    await page.click('.gq-progress button')
    assert.equal(await tableTop(),top)
    await page.evaluate(()=>window.holdCompletion())
    await page.click('[aria-label="Klarmarkera Mejl 1"]')
    await page.waitForFunction(()=>document.querySelector('.gq-progress')?.textContent.includes('Sparar'))
    assert.equal(await tableTop(),top)
    await page.click('[aria-label="Klarmarkera Mejl 2"]')
    await page.waitForSelector('.gq-progress button')
    assert.equal(await page.$$eval('[aria-label^="Klarmarkera Mejl"]', buttons=>buttons.length),0)
    await page.click('.gq-progress button')
    assert.equal(await page.$$eval('[aria-label^="Klarmarkera Mejl"]', buttons=>buttons.length),1)
    await quick('Stäm av med Kim')
    await page.waitForSelector(compose)
    await page.type(compose,'Ny text')
    await page.evaluate(()=>window.releaseCompletion(false))
    await page.waitForSelector('[aria-label="Klarmarkera Mejl 1"]')
    assert.equal(await page.$eval(compose,t=>t.value),'Ny text')
    await page.click('[aria-label="Stäng snabbsvar"]')
    await page.type('[aria-label="Sök uppgifter"]','Mejl')
    await page.waitForFunction(()=>document.querySelectorAll('.gq-row').length===2)
    await page.click('.gq-secondary')
    await page.waitForSelector('.gq-bulk input', { visible: true })
    await page.click('.gq-bulk input')
    await page.screenshot({path:resolve(output,'inbox-multi.png')})
    await page.click('.gq-bulk .gq-primary')
    await page.waitForFunction(()=>window.quickMutations.filter(m=>m.action==='complete').length===2)
    assert.deepEqual(await page.evaluate(()=>window.quickMutations.filter(m=>m.action==='complete').map(m=>m.items.length)),[1,2])
    await page.waitForFunction(()=>!document.querySelector('.gq-bulk') && !document.querySelector('.gq-row'))
    await page.click('.gq-tabs button:nth-child(3)')
    await page.waitForFunction(()=>document.querySelectorAll('.gq-row').length===2)
    assert.equal(await page.$$eval('.gq-check button:disabled',items=>items.length),2)
    // The unsent "Ny text" draft must still be protected after the other rows were completed.
    let warned = false
    page.once('dialog', async dialog => {
      warned = dialog.type() === 'beforeunload'
      await dialog.accept()
    })
    await page.goto(url + '?view=current&scenario=quick&many=1')
    assert.ok(warned)
    await page.waitForSelector('.gizmo-task-filter-result .gizmo-task-reset')
    await page.click('.gizmo-task-filter-result .gizmo-task-reset')
    const pageSize = '[aria-label="Rader per sida"]'
    const expectRows = n => page.waitForFunction(count=>document.querySelectorAll('.gq-row').length===count,{timeout:6000},n)
    await expectRows(25)
    await page.select(pageSize,'100')
    await expectRows(100)
    await page.select(pageSize,'all')
    await expectRows(117)
    await page.reload()
    await expectRows(117)
    assert.equal(await page.$eval(pageSize,s=>s.value),'all')
    assert.equal(await page.$('[aria-label="Sidindelning"]'),null)
    await page.click('.gq-head button:nth-child(5)')
    if (await page.$eval('#task-list-sort',s=>s.value)==='created:desc') await page.click('.gq-head button:nth-child(5)')
    await page.waitForFunction(()=>document.querySelector('.gq-created').textContent.includes('2026-03-04'))
    assert.equal(await page.$eval('.gq-title button',b=>b.textContent),'Mejl 2')
    await page.click('.gq-secondary')
    await page.waitForSelector('.gq-bulk input', { visible: true })
    await page.click('.gq-bulk input')
    assert.equal(await page.$$eval('.gq-check input:checked',rows=>rows.length),100)
    await page.click('.gq-bulk .gq-link')
    const pickDate = async (label,date) => {
      const input = '.gq-date input[aria-label*="' + label + '"]'
      await page.click('.gq-date button[aria-label*="' + label + '"]')
      await page.keyboard.press('Escape')
      await page.$eval(input,(node,value)=>{
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(node,value)
        node.dispatchEvent(new Event('input',{bubbles:true}))
      },date)
      await page.waitForFunction((selector,day)=>document.querySelector(selector)?.parentElement.textContent.includes(day),{},input,date)
    }
    await pickDate('Mejl 2','2027-06-11')
    await pickDate('Stäm av med Kim','2026-12-24')
    await pickDate('Bekräfta mått','2026-12-23')
    const dates = await page.evaluate(()=>window.quickMutations)
    assert.deepEqual(dates.map(m=>m.action || m.operation),['set_personal_due_date','edit_task_details','reschedule'])
    assert.equal(dates[0].payload.dueAt,'2027-06-11T14:00:00.000Z')
    assert.equal(dates[1].payload.nextFollowupAt,'2026-12-24T15:00:00.000Z')
    assert.equal(dates[2].dueAt,'2026-12-23T15:00:00.000Z')
    assert.equal(dates[2].taskId,'00000000-0000-4000-8000-000000000904')
    assert.equal(await page.$('.gq-panel'),null)
    await pickDate('Förbered underlag','2027-01-03')
    await pickDate('Förbered underlag','2027-06-14')
    await pickDate('Stäm av ritningsrevision','2027-01-07')
    const internal = await page.evaluate(()=>window.quickMutations.slice(3))
    assert.deepEqual(internal.map(m=>m.operation),['set_internal_due','set_internal_due','set_internal_due'])
    assert.equal(internal[1].revision,internal[0].revision+1)
    assert.ok(internal.every(m=>!m.taskId && !m.confirmed))
    await page.reload()
    await expectRows(117)
    assert.equal(await page.$eval('.gq-date button[aria-label*="Förbered underlag"]',b=>b.textContent),'2027-06-14')
    assert.equal(await page.$eval('.gq-date button[aria-label*="Stäm av ritningsrevision"]',b=>b.textContent),'2027-01-07')
    console.log('Unsent standalone and project dates saved, edited, reloaded; no dispatch.')
    console.log('117 rows, remembered page size, created sort, due dates, retry and non-blocking send passed.')
    console.log('Quick inbox: latest unread, on-demand history, stable table position, overlapping saves, rollback, undo, replies and isolated notes passed.')
    await page.keyboard.press('Escape')
    await page.waitForSelector('.gizmo-lobby-module-menu', { hidden: true })
    assert.deepEqual(errors, [])
    assert.deepEqual(external, [])
    console.log('Chrome: desktop and mobile layouts, menu, filters, navigation, project link and local question draft passed. No external requests.')
  } finally {
    await browser?.close()
    server.closeAllConnections()
    await new Promise(done => server.close(done))
  }
}
