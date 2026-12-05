import assert from 'node:assert/strict'
import { readFileSync, existsSync, mkdirSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { dirname, resolve, extname } from 'node:path'
import ts from 'typescript'
import puppeteer from 'puppeteer-core'

/** Small in-memory CJS graph: no webpack/build cache, installation or disk copy. */
function browserBundle() {
  const root = resolve('.')
  const nativeRequire = createRequire(import.meta.url)
  const modules = []
  const ids = new Map()
  const passThrough = `const React=require('react');module.exports={__esModule:true,default:({children})=>React.createElement(React.Fragment,null,children)}`
  const link = `const React=require('react');module.exports={__esModule:true,default:({href,children,prefetch,autoPending,pendingLabel,icon,...props})=>React.createElement('a',{href,...props},icon,children)}`
  const mocks = new Map([
    ['@/components/Protected', passThrough],
    ['next/link', link],
    ['next/navigation', `module.exports={useRouter:()=>({push(){},replace(){},refresh(){}})}`],
    ['@/components/besiktapp/GettingStarted', `const React=require('react');module.exports={__esModule:true,default:({heading})=>React.createElement('header',null,heading)}`],
    ['@/components/eb/EbNewInspectionDialog', `module.exports={__esModule:true,default:()=>null,canReusePreviousFinalInspection:()=>false}`],
    ['@/components/eb/EbReportDeliveryDialog', `module.exports={__esModule:true,default:()=>null}`],
    ['lucide-react', `const React=require('react');module.exports=new Proxy({},{get:(_,name)=>props=>React.createElement('svg',{width:20,height:20,...props,'data-icon':name})})`],
  ])
  function add(specifier, parent) {
    const mock = mocks.get(specifier)
    let path
    if (mock !== undefined) path = `mock:${specifier}`
    else if (specifier.endsWith('.css')) path = `css:${specifier}`
    else if (specifier.startsWith('@/')) path = resolve(root, 'src', specifier.slice(2))
    else if (specifier.startsWith('.')) path = resolve(dirname(parent), specifier)
    else path = createRequire(parent).resolve(specifier)
    if (!mock && !path.startsWith('css:') && !extname(path)) {
      path = ['.ts', '.tsx', '.js'].map(extension => path + extension).find(candidate => existsSync(candidate)) ?? path
    }
    if (ids.has(path)) return ids.get(path)
    const id = modules.length
    ids.set(path, id)
    modules.push(null)
    let code = mock ?? (path.startsWith('css:') ? 'module.exports={}' : readFileSync(path, 'utf8'))
    if (/\.tsx?$/.test(path)) code = ts.transpileModule(code, { fileName: path, compilerOptions: {
      jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
    } }).outputText
    const dependencies = {}
    for (const match of code.matchAll(/\brequire\(\s*['"]([^'"]+)['"]\s*\)/g)) {
      dependencies[match[1]] = add(match[1], path.startsWith('mock:') ? resolve(root, 'test/fixture.js') : path)
    }
    modules[id] = `[function(require,module,exports,process){\n${code}\n},${JSON.stringify(dependencies)}]`
    return id
  }
  const entry = add('./test/fixtures/eb-dashboard-refresh-preview.tsx', resolve(root, 'entry.js'))
  // Verify React came from installed project dependencies; do not install or copy it.
  assert.ok(nativeRequire.resolve('react'))
  return `(()=>{const modules=[${modules.join(',')}],cache={};function load(id){if(cache[id])return cache[id].exports;const module={exports:{}};cache[id]=module;const [factory,deps]=modules[id];factory(name=>load(deps[name]),module,module.exports,{env:{NODE_ENV:'development'}});return module.exports}load(${entry})})();`
}

export async function testEbDashboardRefresh() {
  const bundle = browserBundle()
  assert.ok(bundle.length < 2_500_000, 'Lightweight fixture remains an in-memory bundle, not a production build')
  const css = ['src/components/ob/ob-overview.css', 'src/components/eb/eb-overview.css'].map(path => readFileSync(path, 'utf8')).join('\n')
  const font = readFileSync('public/ob/brand/manrope.ttf')
  const server = createServer((request, response) => {
    const path = new URL(request.url, 'http://127.0.0.1').pathname
    response.setHeader('Cache-Control', 'no-store')
    if (path === '/fixture.js') { response.setHeader('Content-Type', 'text/javascript'); response.end(bundle); return }
    if (path === '/ob/brand/manrope.ttf') { response.setHeader('Content-Type', 'font/ttf'); response.end(font); return }
    response.setHeader('Content-Type', 'text/html; charset=utf-8')
    response.end(`<!doctype html><html lang="sv"><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>
      *{box-sizing:border-box}body{margin:0;background:#f4f6f8;font-family:Arial,sans-serif}button,input,select{font:inherit}button{margin:0}.obo-home-inner{padding:16px;margin:auto}header{display:flex;align-items:center;gap:12px}h1{font-size:26px;margin:12px 0}svg{flex-shrink:0}${css}
      </style></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>`)
  })
  await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok) })
  const base = `http://127.0.0.1:${server.address().port}`
  let browser
  let page
  const errors = []
  const measurements = []
  const ready = () => page.waitForSelector('.eb-overview[aria-busy="false"]')
  const busy = () => page.waitForSelector('.eb-overview[aria-busy="true"]')
  const release = async (status = 200) => { await page.evaluate(status => window.__ebRefreshTest.release(status), status); await ready() }
  async function snapshot() {
    return page.evaluate(() => {
      const top = selector => {
        const element = document.querySelector(selector)
        return element ? element.getBoundingClientRect().top + scrollY : null
      }
      return {
        toolbar: top('.obo-toolbar'), table: top('.obo-table'), row: top('tr[data-row-id]'), pagination: top('.obo-pagination'),
        empty: top('.obo-empty'), scrollY, rows: [...document.querySelectorAll('tr[data-row-id]')].map(node => node.dataset.rowId),
        search: document.querySelector('input[type="search"]').value,
        sort: document.querySelector('.obo-sort select').value, filter: document.querySelector('.obo-filter-select select').value,
        pageSize: document.querySelector('.obo-page-size select').value,
        paginationText: document.querySelector('.obo-pagination').textContent,
        checkboxes: [...document.querySelectorAll('.obo-check input')].map(node => node.checked),
      }
    })
  }
  async function assertPendingAccessible() {
    assert.equal(await page.$eval('button[aria-label="Uppdatera besiktningslistan"]', node => node.disabled), true)
    assert.equal(await page.$$eval('.obo-spinning', nodes => nodes.length), 1)
    const status = await page.evaluate(() => {
      const element = [...document.querySelectorAll('[role="status"]')].find(node => node.textContent === 'Uppdaterar besiktningslistan…')
      if (!element) return null
      const box = element.getBoundingClientRect()
      return { sr: element.classList.contains('obo-sr'), width: box.width, height: box.height, live: element.getAttribute('aria-live') }
    })
    assert.ok(status?.sr, 'Refresh announcement is present for assistive technology only')
    assert.ok(status.width <= 1 && status.height <= 1, 'Announcement reserves no visible list space')
    assert.equal(status.live, 'polite')
  }
  async function trigger(kind) {
    if (kind === 'manual') await page.$eval('button[aria-label="Uppdatera besiktningslistan"]', node => node.click())
    else await page.evaluate(kind => {
      window.__ebRefreshTest.offset += 6000
      if (kind === 'focus') window.dispatchEvent(new Event('focus'))
      else document.dispatchEvent(new Event('visibilitychange'))
    }, kind)
    await busy()
  }
  async function stableRefresh(kind, label) {
    const before = await snapshot()
    await trigger(kind)
    await assertPendingAccessible()
    assert.deepEqual(await snapshot(), before, `${label}: pending ${kind} refresh preserves geometry, scroll and filters`)
    await release()
    assert.deepEqual(await snapshot(), before, `${label}: settled ${kind} refresh preserves geometry, scroll and filters`)
  }
  async function assertAddressAndDistinctDestinations(width) {
    assert.equal(await page.$eval('.obo-table thead th:nth-child(2)', node => node.textContent.trim()), 'Adress / besiktning')
    for (const [inspectionId, type] of [['inspection-slab', 'Slutbesiktning 1'], ['inspection-after', 'Efterbesiktning 2']]) {
      const row = `tr[data-row-id="${inspectionId}"]`
      const presentation = await page.$eval(row, node => {
        const title = node.querySelector('.eb-inspection-name')
        const secondary = [...node.querySelector('.obo-identity').querySelectorAll('.obo-meta')]
          .find(item => item.textContent.trim() === 'Slutbesiktning 1' || item.textContent.trim() === 'Efterbesiktning 2')
        return { title: title.textContent.trim(), accessibleTitle: title.getAttribute('aria-label'), titleTop: title.getBoundingClientRect().top, titleWidth: title.getBoundingClientRect().width,
          secondary: secondary?.textContent.trim(), secondaryTop: secondary?.getBoundingClientRect().top }
      })
      assert.equal(presentation.title, 'Testgatan 1', `${width}: address is the primary linked row title`)
      assert.ok(presentation.accessibleTitle.includes(presentation.title), `${width}: the visible address is included in the accessible link name`)
      assert.equal(presentation.secondary, type, `${width}: inspection type remains visible below its address`)
      assert.ok(presentation.secondaryTop >= presentation.titleTop, `${width}: inspection type follows the primary address`)
      for (const [selector, letter, label, expected] of [
        ['.obo-inspection-link', 'B', 'Besiktning', `/eb/projects/project-alpha/inspections/${inspectionId}/perform`],
        ['.obo-confirmation-link', 'U', 'Utlåtande', `/eb/projects/project-alpha/inspections/${inspectionId}/perform`],
        ['.eb-project-link', 'E', 'Entreprenad', '/eb/projects/project-alpha'],
      ]) {
        const action = await page.$eval(`${row} ${selector}`, node => {
          const label = node.querySelector(':scope > span')
          const textRange = document.createRange()
          if (label) textRange.selectNodeContents(label)
          return {
            href: node.getAttribute('href'), badge: node.querySelector('.eb-action-letter')?.textContent.trim(),
            text: node.textContent, visible: node.checkVisibility(), width: node.getBoundingClientRect().width,
            height: node.getBoundingClientRect().height, labelVisible: label?.checkVisibility(),
            labelWidth: label?.clientWidth, textWidth: label ? textRange.getBoundingClientRect().width : null,
            labelOverflow: label ? label.scrollWidth > label.clientWidth + 1 : true,
          }
        })
        assert.equal(action.href, expected, `${width}: ${label} keeps the selected visit ID, not its sibling's ID`)
        assert.equal(action.badge, letter)
        assert.ok(action.text.includes(label) && action.visible && action.labelVisible && action.width >= 44,
          `${width}: ${letter} and full ${label} remain visible`)
        assert.equal(action.labelOverflow, false, `${width}: ${label} is not clipped or ellipsized`)
        if (width === 390) assert.ok(action.height >= 48, `${width}: ${label} retains a mobile touch target`)
        if (inspectionId === 'inspection-slab' && letter === 'E') measurements.push({ viewport: width,
          addressWidth: presentation.titleWidth, actionWidth: action.width, actionHeight: action.height,
          labelWidth: action.labelWidth, textWidth: action.textWidth })
      }
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false,
      `${width}: address and labelled actions do not overflow the page`)
  }
  try {
    browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
    page = await browser.newPage()
    page.on('pageerror', error => errors.push(error.message))
    const screenshotDirectory = process.env.EB_REFRESH_SCREENSHOTS
    if (screenshotDirectory) mkdirSync(screenshotDirectory, { recursive: true })
    for (const width of [1440, 390]) {
      await page.setViewport({ width, height: 900 })
      await page.goto(base, { waitUntil: 'load' })
      await busy()
      await page.evaluate(() => document.fonts.ready)
      const mounted = await snapshot()
      await assertPendingAccessible()
      await release()
      assert.deepEqual(await snapshot(), mounted, `${width}: automatic mount refresh never moves the initial list`)
      await assertAddressAndDistinctDestinations(width)
      if (screenshotDirectory) await page.screenshot({ path: resolve(screenshotDirectory, `eb-refresh-${width}.jpg`), type: 'jpeg', quality: 55 })
      if (screenshotDirectory && width === 390) {
        const firstCard = await page.$('tr[data-row-id]')
        await firstCard.screenshot({ path: resolve(screenshotDirectory, 'eb-refresh-mobile-card.jpg'), type: 'jpeg', quality: 55 })
      }
      await page.select('.obo-sort select', 'date-asc')
      await page.select('.obo-page-size select', '25')
      await page.type('input[type="search"]', 'Exempel')
      await page.evaluate(() => { document.activeElement.blur(); window.scrollTo(0, 220) })
      await stableRefresh('manual', `${width}: populated`)
      await stableRefresh('focus', `${width}: populated`)
      await stableRefresh('visibility', `${width}: populated`)
      await page.select('.obo-page-size select', '10')
      await page.select('.obo-filter-select select', 'all')
      await page.$eval('.obo-check:last-child input', node => node.click())
      await page.$eval('button[aria-label="Nästa sida"]', node => node.click())
      assert.match((await snapshot()).paginationText, /2 \/ 2/)
      await stableRefresh('manual', `${width}: selected filter, archive toggle and second page`)
      await page.$eval('input[type="search"]', node => { node.value = ''; node.dispatchEvent(new Event('input', { bubbles: true })) })
      await page.click('button[aria-label="Rensa sökning"]')
      await page.type('input[type="search"]', 'INGEN-SYNTETISK-TRÄFF')
      await page.waitForSelector('.obo-empty')
      await page.evaluate(() => { document.activeElement.blur(); window.scrollTo(0, 70) })
      await stableRefresh('manual', `${width}: filtered empty`)
      await page.goto(`${base}/?state=empty`, { waitUntil: 'load' })
      await busy()
      const emptyMounted = await snapshot()
      await release()
      assert.deepEqual(await snapshot(), emptyMounted, `${width}: automatic empty refresh keeps the empty block mounted`)
      await stableRefresh('manual', `${width}: empty`)
      await stableRefresh('focus', `${width}: empty`)
    }
    for (const width of [1120, 1280]) {
      await page.setViewport({ width, height: 900 })
      await page.goto(base, { waitUntil: 'load' }); await busy(); await page.evaluate(() => document.fonts.ready); await release()
      await assertAddressAndDistinctDestinations(width)
    }
    await page.goto(base, { waitUntil: 'load' }); await busy(); await release()
    const rowsBeforeError = (await snapshot()).rows
    await trigger('manual'); await release(503)
    assert.deepEqual((await snapshot()).rows, rowsBeforeError, 'Ordinary refresh errors preserve existing inspection data')
    assert.match(await page.$eval('[role="alert"]', node => node.textContent), /503/)
    await trigger('manual'); await release()
    assert.equal(await page.$$eval('[role="alert"]', nodes => nodes.length), 0)
    await trigger('manual'); await release(401)
    assert.deepEqual((await snapshot()).rows, [], 'Unauthorized refresh still clears protected inspection data')
    assert.match(await page.$eval('[role="alert"]', node => node.textContent), /401/)
    assert.equal(await page.evaluate(() => window.__ebRefreshTest.writes), 0)
    assert.deepEqual(errors, [], 'Fixture has no React/runtime failures')
    return measurements
  } finally {
    try { await browser?.close() }
    finally { await new Promise(resolve => server.close(resolve)) }
  }
}
