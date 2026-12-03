import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import puppeteer from 'puppeteer-core'

export async function testTuHelp(base, output) {
  const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, protocolTimeout: 30000 })
  const page = await browser.newPage()
  const errors = []
  const external = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('dialog', async dialog => {
    errors.push(`Unexpected ${dialog.type()} dialog`)
    await dialog.accept()
  })
  await page.setRequestInterception(true)
  page.on('request', request => {
    if (!request.url().startsWith(base) && !request.url().startsWith('data:')) { external.push(request.url()); request.abort(); return }
    request.continue()
  })
  const clickText = async (selector, text) => {
    const buttons = await page.$$(selector)
    for (const button of buttons) {
      if (!await button.isVisible()) continue
      if ((await button.evaluate(element => element.textContent)).includes(text)) { await button.click(); return }
    }
    throw Error(`Missing ${selector}: ${text}`)
  }
  const open = async () => {
    await page.locator('.tu-help-trigger').click()
    await page.waitForSelector('.tu-help-dialog[open]')
  }
  const close = async () => {
    await page.click('.tu-help-dialog[open] [aria-label="Stäng hjälpen"]')
    await page.waitForFunction(() => !document.querySelector('.tu-help-dialog[open]'))
  }
  const fit = async () => {
    const result = await page.$eval('.tu-help-dialog[open]', dialog => ({
      overflow: dialog.scrollWidth > dialog.clientWidth + 1,
      contentOverflow: dialog.querySelector('.tu-help-content').scrollWidth > dialog.querySelector('.tu-help-content').clientWidth + 1,
      width: dialog.getBoundingClientRect().width,
      height: dialog.getBoundingClientRect().height,
    }))
    assert.equal(result.overflow, false)
    assert.equal(result.contentOverflow, false)
    assert.ok(result.height <= page.viewport().height + 1)
    assert.ok(result.width <= page.viewport().width + 1)
  }
  try {
    for (const viewport of [{ width: 1440, height: 980 }, { width: 390, height: 844 }, { width: 320, height: 640 }]) {
      await page.setViewport(viewport)
      await page.goto(`${base}/?context=report`, { waitUntil: 'networkidle0' })
      assert.equal(await page.$('.tu-help-dialog[open]'), null, 'Never auto-open help')
      await page.type('#draft', ' med egna ändringar')
      const draft = await page.$eval('#draft', element => element.value)
      const url = page.url()
      await open()
      await fit()
      assert.ok(await page.$eval('.tu-help-dialog[open]', element => element.textContent.includes('Hur får rapporten ett uppdragsnummer?')))
      await page.type('.tu-help-dialog[open] input[type=search]', 'arbetsnummer')
      await clickText('.tu-help-dialog[open] .tu-help-list button', 'uppdragsnummer')
      await page.waitForSelector('.tu-help-steps')
      await fit()
      assert.ok(await page.$eval('.tu-help-steps', element => element.textContent.includes('Besiktningsdatum')))
      await page.screenshot({ path: resolve(output, `help-${viewport.width}.png`) })
      await clickText('.tu-help-dialog[open] .tu-help-list button', 'inte syns eller inte sparas')
      assert.ok(await page.$eval('.tu-help-content article h3', element => element.textContent.includes('inte syns eller inte sparas')))
      await clickText('.tu-help-dialog[open] .tu-help-list button', 'uppdragsnummer')
      await clickText('.tu-help-dialog[open] .tu-help-back', 'Tillbaka till frågorna')
      assert.equal(await page.$eval('.tu-help-dialog[open] input[type=search]', element => element.value), 'arbetsnummer')
      await page.click('[aria-label="Rensa sökning"]')
      await page.type('.tu-help-dialog[open] input[type=search]', 'ingen-traff-xyz')
      await page.waitForSelector('.tu-help-empty')
      await clickText('.tu-help-empty button', 'Visa alla frågor')
      await page.select('.tu-help-select', 'appearance')
      assert.equal(await page.$$('.tu-help-dialog[open] .tu-help-list li').then(items => items.length), 3)
      await page.keyboard.press('Escape')
      await page.waitForFunction(() => !document.querySelector('.tu-help-dialog[open]') && document.body.style.overflow === '')
      assert.equal(await page.$eval('#draft', element => element.value), draft)
      assert.equal(page.url(), url)
      assert.ok(await page.evaluate(() => document.activeElement?.classList.contains('tu-help-trigger')))
      assert.equal(await page.evaluate(() => document.body.style.overflow), '')
      await open()
      // Native modal focus must remain inside help when tabbing repeatedly.
      for (let index = 0; index < 18; index++) {
        await page.keyboard.press('Tab')
        assert.ok(await page.evaluate(() => document.activeElement === document.body || Boolean(document.activeElement?.closest('.tu-help-dialog'))))
      }
      await close()
      await page.click('#open-parent')
      await page.type('#customer-name', ' ändrad')
      const customer = await page.$eval('#customer-name', element => element.value)
      await page.click('#parent-form .tu-help-trigger')
      await page.waitForSelector('#parent-form .tu-help-dialog[open]')
      await page.keyboard.press('Escape')
      await page.waitForFunction(() => !document.querySelector('.tu-help-dialog[open]'))
      assert.ok(await page.$eval('#parent-form', element => element.open), 'Closing help must preserve the parent form')
      assert.equal(await page.$eval('#customer-name', element => element.value), customer)
    }
    await page.setViewport({ width: 1440, height: 980 })
    await page.goto(`${base}/`, { waitUntil: 'networkidle0' })
    await open()
    await page.mouse.click(40, 100)
    await page.waitForFunction(() => !document.querySelector('.tu-help-dialog[open]'))
    // Real entry-point components, with synthetic records and request mocks.
    for (const width of [1440, 390]) {
    await page.setViewport({ width, height: 980 })
    for (const path of ['/tu', '/assignment?state=sent&orgId=test-org', '/editor?view=report']) {
      console.log(`Checking ${path.split('?')[0]} at ${width}px`)
      await page.goto(`${base}${path}`, { waitUntil: 'networkidle0' })
      await page.waitForSelector('.tu-help-trigger')
      const url = page.url()
      const requests = await page.$eval('#request-count', element => element.textContent).catch(() => null)
      await open()
      await fit()
      await page.screenshot({ path: resolve(output, `integration-${path.split('?')[0].slice(1)}-${width}.png`) })
      await close()
      assert.equal(page.url(), url)
      if (requests !== null) assert.equal(await page.$eval('#request-count', element => element.textContent), requests)
      if (path === '/tu') {
        await clickText('button', 'Ny utredning')
        await page.waitForSelector('dialog[open]:not(.tu-help-dialog)')
        await page.screenshot({ path: resolve(output, `creation-${width}.png`) })
        await page.click('dialog[open] .tu-help-trigger')
        await page.waitForSelector('.tu-help-dialog[open]')
        await page.keyboard.press('Escape')
        await page.waitForFunction(() => !document.querySelector('.tu-help-dialog[open]'))
        assert.ok(await page.$('dialog[open]:not(.tu-help-dialog)'), 'Real creation dialog stays open')
      }
      if (path.startsWith('/editor')) {
        const body = '[data-tu-section-textarea]'
        await page.evaluate(() => { window.__tuEditorTest.delay = 500 })
        await page.type(body, ' Egen text medan hjälpen öppnas.')
        const text = await page.$eval(body, element => element.value)
        await open()
        await close()
        assert.equal(await page.$eval(body, element => element.value), text, 'Real report text is preserved')
        assert.equal(page.url(), url)
        await page.waitForFunction(value => window.__tuEditorTest.active === 0 && JSON.parse(sessionStorage.getItem('tu-editor-saved') || 'null')?.reportDraft?.sections.some(section => section.text === value), {}, text)
      }
    }
    }
    assert.deepEqual(errors, [])
    assert.deepEqual(external, [])
    console.log('TU help: desktop/mobile, search, categories, focus, Escape, backdrop, nested forms, draft preservation and 3 real entry points passed.')
  } catch (error) {
    console.error(error.message)
    await page.screenshot({ path: resolve(output, 'help-test-failure.png') }).catch(() => {})
    if (errors.length) console.error(errors)
    throw error
  } finally { await browser.close() }
}
