import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { dirname, resolve, extname } from 'node:path'
import ts from 'typescript'
import puppeteer from 'puppeteer-core'

// Exercise the real mobile round, textarea and save queue without a Next build.
function browserBundle(sourceOverrides) {
  const root = resolve('.')
  const modules = [], ids = new Map()
  const mocks = new Map([
    ['@/components/Protected', `const React=require('react');module.exports={__esModule:true,default:({children})=>React.createElement(React.Fragment,null,children)}`],
    ['next/link', `const React=require('react');module.exports={__esModule:true,default:({href,children,...props})=>React.createElement('a',{href,...props},children)}`],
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
    ids.set(path, id); modules.push(null)
    let code = mock ?? (path.startsWith('css:') ? 'module.exports={}' : sourceOverrides[path] ?? readFileSync(path, 'utf8'))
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
  const entry = add('./test/fixtures/eb-mobile-note-suggestions-preview.tsx', resolve(root, 'entry.js'))
  return `(()=>{const modules=[${modules.join(',')}],cache={};function load(id){if(cache[id])return cache[id].exports;const module={exports:{}};cache[id]=module;const [factory,deps]=modules[id];factory(name=>load(deps[name]),module,module.exports,{env:{NODE_ENV:'development'}});return module.exports}load(${entry})})();`
}

export async function testEbMobileNoteSuggestions(sourceOverrides = {}) {
  const bundle = browserBundle(sourceOverrides)
  assert.ok(bundle.length < 2_500_000)
  const server = createServer((request, response) => {
    response.setHeader('Cache-Control', 'no-store')
    if (request.url === '/fixture.js') { response.setHeader('Content-Type', 'text/javascript'); response.end(bundle); return }
    response.setHeader('Content-Type', 'text/html; charset=utf-8')
    response.end(`<!doctype html><html lang="sv"><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>
      *{box-sizing:border-box}body{margin:0;font:14px Arial,sans-serif}button,input,textarea,select{font:inherit}button{min-height:32px}textarea,input,select{display:block;width:100%}label{display:block;margin:6px}svg{width:20px;height:20px}.hidden{display:none}.fixed{position:fixed}.inset-0{inset:0}.fixed:has(form){z-index:110}.h-full{height:100%}.flex{display:flex}.flex-col{flex-direction:column}.flex-1{flex:1}.min-h-0{min-height:0}.overflow-auto{overflow:auto}.bg-white{background:white}form>div:first-child{max-height:calc(100vh - 135px);overflow:auto}form>div:last-child{background:white}
      </style></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>`)
  })
  await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok) })
  const base = `http://127.0.0.1:${server.address().port}`
  let browser, page
  const errors = []
  const getButton = async text => {
    await page.waitForFunction(text => [...document.querySelectorAll('button')].some(node => node.textContent.trim() === text), {}, text)
    const handle = await page.evaluateHandle(text => [...document.querySelectorAll('button')].find(node => node.textContent.trim() === text), text)
    return handle.asElement()
  }
  const activate = async (text, keyboard = false) => {
    const button = await getButton(text)
    await button.scrollIntoView()
    if (keyboard) { await button.focus(); await page.keyboard.press('Enter') }
    else await button.tap()
  }
  const typeText = async value => {
    await page.focus('form textarea')
    await page.keyboard.down('Control'); await page.keyboard.press('A'); await page.keyboard.up('Control')
    await page.type('form textarea', value)
  }
  const textValue = () => page.$eval('form textarea', node => node.value)
  const waitSaved = text => page.waitForFunction(text => Object.values(window.__ebMobileSuggestionTest.saved).some(note => note.noteText === text), {}, text)
  const reload = async () => { await page.goto(base, { waitUntil: 'load' }); await getButton('Ny notering') }
  try {
    browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
    page = await browser.newPage()
    page.setDefaultTimeout(10000)
    page.on('pageerror', error => errors.push(error.message))
    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })

    // Choose a suggestion before debounce: the inner draft is still focused and dirty.
    await reload(); await activate('Ny notering')
    await typeText('Spr')
    await activate('Spricka i fog.')
    assert.equal(await textValue(), 'Spricka i fog.', 'Touch choice replaces the live dirty textarea, not only parent state')
    await waitSaved('Spricka i fog.')
    assert.equal(await textValue(), 'Spricka i fog.', 'Old debounce never restores the typed prefix')

    // The existing controlled room autocomplete remains functional.
    const room = await page.$('form input')
    await room.focus(); await page.keyboard.down('Control'); await page.keyboard.press('A'); await page.keyboard.up('Control')
    await room.type('Bad'); await activate('Badrum')
    assert.equal(await room.evaluate(node => node.value), 'Badrum')
    const location = (await page.$$('form input'))[1]
    await location.focus(); await page.keyboard.down('Control'); await page.keyboard.press('A'); await page.keyboard.up('Control')
    await location.type('Vä'); await activate('Vägg')
    assert.equal(await location.evaluate(node => node.value), 'Vägg', 'Plats suggestion remains a controlled selection')
    const detail = (await page.$$('form input'))[2]
    await detail.type('Vid'); await activate('Vid golvbrunn')
    assert.equal(await detail.evaluate(node => node.value), 'Vid golvbrunn', 'Detalj selects a prior saved detail')
    await activate('Spara och stäng')
    await page.waitForFunction(() => !document.querySelector('form textarea'))
    assert.equal(await page.evaluate(() => Object.values(window.__ebMobileSuggestionTest.saved).find(note => note.noteText === 'Spricka i fog.')?.placeDetail), 'Vid golvbrunn', 'Selected detail is included in the saved note')
    const savedCard = await page.evaluateHandle(() => [...document.querySelectorAll('article button')].find(node => node.textContent.includes('Spricka i fog.')))
    await savedCard.asElement().tap()
    assert.equal(await textValue(), 'Spricka i fog.', 'Close/reopen preserves selected phrase')
    assert.equal(await (await page.$$('form input'))[2].evaluate(node => node.value), 'Vid golvbrunn', 'Selected detail survives close/reopen')

    // Close a fresh draft immediately, without waiting for either debounce.
    await reload(); await activate('Ny notering')
    await typeText('Spr'); await activate('Spricka i fog.')
    await page.tap('button[aria-label="Stäng"]')
    await page.waitForFunction(() => !document.querySelector('form textarea'))
    await waitSaved('Spricka i fog.')
    const quicklySavedCard = await page.evaluateHandle(() => [...document.querySelectorAll('article button')].find(node => node.textContent.includes('Spricka i fog.')))
    await quicklySavedCard.asElement().tap()
    assert.equal(await textValue(), 'Spricka i fog.', 'Immediate close saves the suggestion, not the former prefix')

    // An older HTTP save remains in flight while a new phrase is selected.
    await reload()
    await page.$eval('article button', node => node.click())
    await page.evaluate(() => { window.__ebMobileSuggestionTest.holdNext = true })
    await typeText('Spr')
    await page.waitForFunction(() => window.__ebMobileSuggestionTest.pending.length === 1)
    await activate('Spricka i fog.')
    assert.equal(await textValue(), 'Spricka i fog.')
    await page.evaluate(() => window.__ebMobileSuggestionTest.pending.shift()())
    await waitSaved('Spricka i fog.')
    assert.equal(await textValue(), 'Spricka i fog.', 'Delayed prefix response cannot replace the selected phrase')
    await activate('Spara och stäng')
    await page.waitForFunction(() => !document.querySelector('form textarea'))
    await page.$eval('article button', node => node.click())
    assert.equal(await textValue(), 'Spricka i fog.')

    // Keyboard activation must follow the same replacement path.
    await page.evaluate(() => { window.__ebMobileSuggestionTest.saved = {} })
    await typeText('Spr')
    await activate('Spricka i fog.', true)
    await page.waitForFunction(() => document.querySelector('form textarea')?.value === 'Spricka i fog.', { timeout: 1000 })
    assert.equal(await textValue(), 'Spricka i fog.')
    await waitSaved('Spricka i fog.')

    // Editing may continue after selecting a phrase; close must preserve the suffix too.
    await page.evaluate(() => { window.__ebMobileSuggestionTest.saved = {} })
    await page.focus('form textarea')
    await page.$eval('form textarea', node => node.setSelectionRange(node.value.length, node.value.length))
    await page.type('form textarea', ' Ny kontroll.')
    await page.focus('button[aria-label="Stäng"]')
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => !document.querySelector('form textarea'))
    await waitSaved('Spricka i fog. Ny kontroll.')
    await page.$eval('article button', node => node.click())
    assert.equal(await textValue(), 'Spricka i fog. Ny kontroll.', 'Typing after replacement remains the latest saved edit')
    assert.deepEqual(errors, [], 'Actual mobile component has no runtime failures')
  } finally {
    try { await browser?.close() }
    finally { await new Promise(resolve => server.close(resolve)) }
  }
}
