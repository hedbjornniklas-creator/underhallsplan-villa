import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { dirname, extname, resolve } from 'node:path'
import puppeteer from 'puppeteer-core'
import ts from 'typescript'

// Render the real shared component and installed React in memory. There is no
// Next build, production request, copied dependency tree or simulated hook state.
function bundle() {
  const root = resolve('.')
  const entry = resolve(root, 'test/textarea-replacement-fixture.tsx')
  const fixture = `
    import React, { useRef, useState } from 'react';
    import { createRoot } from 'react-dom/client';
    import DebouncedTextarea from '@/components/ob/DebouncedTextarea';
    const api = window.__textareaTest = { saved: [], completed: [], live: [], pending: [], hold: false };
    function App() {
      const handle = useRef(null);
      const [value, setValue] = useState('Ursprunglig text');
      const [mode, setMode] = useState('editable');
      api.replace = text => handle.current.replaceValue(text);
      api.flush = () => handle.current.flush();
      api.echo = setValue;
      api.mode = setMode;
      const save = async text => {
        api.saved.push(text);
        if (api.hold) await new Promise(resolve => api.pending.push(resolve));
        setValue(text);
        api.completed.push(text);
      };
      return <><fieldset disabled={mode === 'fieldset'}><DebouncedTextarea
        aria-label="Text" value={value} draftKey="replacement-test" debounceMs={60000}
        saveHandleRef={handle} disabled={mode === 'disabled'} readOnly={mode === 'readonly'}
        onValueChange={text => api.live.push(text)} onSave={save}
      /></fieldset><button id="blur">Flytta fokus</button></>;
    }
    createRoot(document.getElementById('root')).render(<App />);
  `
  const modules = []
  const ids = new Map()
  function add(specifier, parent) {
    let path = specifier.startsWith('@/') ? resolve(root, 'src', specifier.slice(2))
      : specifier.startsWith('.') ? resolve(dirname(parent), specifier) : createRequire(parent).resolve(specifier)
    if (!extname(path)) path = ['.ts', '.tsx', '.js'].map(extension => path + extension).find(existsSync) ?? path
    if (ids.has(path)) return ids.get(path)
    const id = modules.length
    ids.set(path, id)
    modules.push(null)
    let code = path === entry ? fixture : readFileSync(path, 'utf8')
    if (/\.tsx?$/.test(path)) code = ts.transpileModule(code, { fileName: path, compilerOptions: {
      jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
    } }).outputText
    const dependencies = {}
    for (const match of code.matchAll(/\brequire\(\s*['"]([^'"]+)['"]\s*\)/g)) dependencies[match[1]] = add(match[1], path)
    modules[id] = `[function(require,module,exports,process){\n${code}\n},${JSON.stringify(dependencies)}]`
    return id
  }
  const entryId = add('./test/textarea-replacement-fixture.tsx', resolve(root, 'entry.js'))
  return `(()=>{const modules=[${modules.join(',')}],cache={};function load(id){if(cache[id])return cache[id].exports;const module={exports:{}};cache[id]=module;const [factory,deps]=modules[id];factory(name=>load(deps[name]),module,module.exports,{env:{NODE_ENV:'development'}});return module.exports}load(${entryId})})();`
}

export async function testTextareaReplacement() {
  const script = bundle()
  assert.ok(script.length < 2_500_000, 'Actual component fixture stays small and in memory')
  const server = createServer((request, response) => {
    response.setHeader('Cache-Control', 'no-store')
    if (request.url === '/fixture.js') {
      response.setHeader('Content-Type', 'text/javascript'); response.end(script); return
    }
    response.setHeader('Content-Type', 'text/html; charset=utf-8')
    response.end('<!doctype html><html><body><div id="root"></div><script src="/fixture.js"></script></body></html>')
  })
  await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok) })
  let browser
  let page
  const errors = []
  try {
    browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
    page = await browser.newPage()
    page.on('pageerror', error => errors.push(error.message))
    // The real draft guard can remain installed until React commits a successful
    // flush. Fixture resets intentionally leave that synthetic page; Puppeteer's
    // default dialog dismissal would cancel navigation rather than test anything.
    page.on('dialog', async dialog => {
      if (dialog.type() === 'beforeunload') await dialog.accept()
      else { errors.push(`Unexpected dialog: ${dialog.message()}`); await dialog.dismiss() }
    })
    const base = `http://127.0.0.1:${server.address().port}`
    const reset = async () => {
      await page.goto(base, { waitUntil: 'load' })
      await page.waitForSelector('textarea')
      await page.evaluate(() => localStorage.clear())
      await page.reload({ waitUntil: 'load' })
      await page.waitForSelector('textarea')
    }
    const text = () => page.$eval('textarea', element => element.value)
    const type = async value => {
      await page.focus('textarea')
      await page.keyboard.down('Control')
      await page.keyboard.press('KeyA')
      await page.keyboard.up('Control')
      await page.keyboard.type(value)
    }

    await reset()
    await page.evaluate(async () => {
      window.__textareaTest.replace('Valt textförslag')
      await window.__textareaTest.flush()
    })
    assert.equal(await text(), 'Valt textförslag', 'Immediate flush sees the replacement synchronously')
    assert.deepEqual(await page.evaluate(() => window.__textareaTest.saved), ['Valt textförslag'])
    assert.equal(await page.evaluate(() => localStorage.getItem('ob:text-draft:v1:replacement-test')), null,
      'Successful replacement flush clears its recovery draft')

    await reset()
    await type('Prefix')
    await page.evaluate(() => { window.__textareaTest.hold = true })
    await page.click('#blur')
    await page.waitForFunction(() => window.__textareaTest.pending.length === 1)
    await page.focus('textarea')
    await page.evaluate(() => window.__textareaTest.replace('Prefix med hela förslaget'))
    assert.equal(await text(), 'Prefix med hela förslaget', 'Focused dirty text is explicitly replaceable')
    await page.evaluate(() => { window.__textareaTest.hold = false; window.__textareaTest.pending[0]() })
    await page.waitForFunction(() => window.__textareaTest.completed.includes('Prefix'))
    assert.equal(await text(), 'Prefix med hela förslaget', 'Old save completion and its server echo retain the replacement')
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('ob:text-draft:v1:replacement-test')).value),
      'Prefix med hela förslaget', 'Old completion cannot discard the newer recovery draft')
    await page.evaluate(async () => { await window.__textareaTest.flush() })
    assert.deepEqual(await page.evaluate(() => window.__textareaTest.saved), ['Prefix', 'Prefix med hela förslaget'])
    await page.click('#blur')
    await page.focus('textarea')
    assert.equal(await text(), 'Prefix med hela förslaget', 'Refocusing after successful replacement retains selected text')

    await reset()
    await type('Egen osparad text')
    await page.evaluate(() => window.__textareaTest.echo('Fördröjt serversvar'))
    assert.equal(await text(), 'Egen osparad text', 'Ordinary external prop changes must still preserve a dirty edit')
    await page.evaluate(async () => { await window.__textareaTest.flush() })
    assert.deepEqual(await page.evaluate(() => window.__textareaTest.saved), ['Egen osparad text'])

    for (const mode of ['disabled', 'readonly', 'fieldset']) {
      await reset()
      await page.evaluate(mode => window.__textareaTest.mode(mode), mode)
      await page.waitForFunction(mode => {
        const element = document.querySelector('textarea')
        return mode === 'readonly' ? element.readOnly : element.matches(':disabled')
      }, {}, mode)
      await page.evaluate(async () => {
        window.__textareaTest.replace('Otillåten ersättning')
        await window.__textareaTest.flush()
      })
      assert.equal(await text(), 'Ursprunglig text', `${mode}: replacement cannot edit a locked field`)
      assert.deepEqual(await page.evaluate(() => window.__textareaTest.saved), [], `${mode}: replacement cannot save a locked field`)
      assert.deepEqual(await page.evaluate(() => window.__textareaTest.live), [], `${mode}: replacement cannot notify a locked edit`)
    }
    assert.deepEqual(errors, [], 'Actual shared React component produces no runtime failures')
  } finally {
    try { await browser?.close() }
    finally { await new Promise(resolve => server.close(resolve)) }
  }
}
