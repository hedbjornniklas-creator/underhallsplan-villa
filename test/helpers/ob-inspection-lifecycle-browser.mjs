import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import puppeteer from 'puppeteer-core'

export async function testInspectionLifecycle(base, output) {
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
  const page = await browser.newPage()
  const errors = []; page.on('pageerror', error => errors.push(error.message))
  await page.setRequestInterception(true)
  page.on('request', request => request.url().startsWith(base) || request.url().startsWith('data:') ? request.continue() : request.abort())
  const row = id => `[data-row-id="inspection:${id}"]`
  const actions = id => `${row(id)} + .obo-detail-row .ob-inspection-actions`
  const commandButton = id => `${actions(id)} .ob-inspection-action-buttons > button`
  const dialog = '.ob-inspection-action-dialog[open]'
  async function ready() {
    await page.waitForFunction(() => document.querySelector('.obo')?.getAttribute('aria-busy') === 'false')
    await page.evaluate(() => document.fonts.ready)
  }
  async function expand(id) {
    if (!(await page.$(actions(id)))) await page.click(`${row(id)} .obo-row-toggle`)
    await page.waitForSelector(commandButton(id), { visible: true })
  }
  async function confirm() { await page.click(`${dialog} > div button:last-child`) }
  try {
    for (const width of [320, 390, 1280]) {
      await page.setViewport({ width, height: 900 })
      await page.goto(`${base}/ob?lifecycle`, { waitUntil: 'networkidle0' }); await ready()
      await page.select('.obo-page-size select', '25'); await ready()
      await expand('inspection-1')
      const archive = commandButton('inspection-1')
      await page.click(archive); await page.waitForSelector(dialog)
      assert.equal(await page.$eval(dialog, node => node.querySelector('button') === document.activeElement), true, 'Cancel receives focus')
      assert.ok(await page.$eval(dialog, node => node.scrollWidth <= node.clientWidth), 'Dialog has no horizontal overflow')
      await page.screenshot({ path: resolve(output, `inspection-archive-${width}.png`) })
      await page.keyboard.press('Escape')
      assert.equal(await page.evaluate(() => window.__obLifecycleQa.requests.length), 0)
      await page.click(archive); await confirm()
      await page.waitForFunction(() => !document.querySelector('[data-row-id="inspection:inspection-1"]'))
      const sent = await page.evaluate(() => window.__obLifecycleQa.requests[0])
      assert.deepEqual(sent.body, { action: 'archive', expectedStatus: 'ongoing', expectedRevision: 0, expectedLockedAt: null })
      assert.ok(sent.url.includes('orgId=11111111-1111-4111-8111-111111111111'))
      await page.click('.obo-check:last-child input'); await ready(); await expand('inspection-1')
      assert.match(await page.$eval(commandButton('inspection-1'), node => node.textContent), /Återför/)
      await page.click(commandButton('inspection-1')); await confirm()
      await page.waitForFunction(() => document.querySelector('[data-row-id="inspection:inspection-1"]')?.textContent.includes('Pågår'))
      await ready()
      await page.evaluate(() => { window.__obLifecycleQa.fail = true; window.__obLifecycleQa.delay = 500 })
      await expand('inspection-1'); await page.click(archive); await confirm()
      await page.keyboard.press('Escape')
      assert.equal((await page.$$(dialog)).length, 1, 'Pending command cannot be dismissed')
      assert.equal(await page.$eval(`${dialog} > div button:last-child`, node => node.disabled), true)
      await page.waitForFunction(() => document.body.textContent.includes('Syntetiskt arkivfel'))
      assert.equal((await page.$$(dialog)).length, 0)
      assert.ok((await page.$eval(row('inspection-1'), node => node.textContent)).includes('Pågår'))
      await page.evaluate(() => { window.__obLifecycleQa.fail = false; window.__obLifecycleQa.delay = 0; window.__obLifecycleQa.conflict = true })
      await page.click(archive); await confirm()
      await page.waitForFunction(() => document.body.textContent.includes('Besiktningen har ändrats. Kontrollera åtgärden igen.'))
      await page.evaluate(() => { window.__obLifecycleQa.conflict = false })
      await expand('legacy-7')
      await page.click(commandButton('legacy-7')); await page.waitForSelector(dialog)
      assert.match(await page.$eval(dialog, node => node.textContent), /permanent/)
      await page.screenshot({ path: resolve(output, `inspection-delete-${width}.png`) })
      await page.keyboard.press('Escape')
      assert.ok(await page.$(row('legacy-7')))
      await page.click(commandButton('legacy-7')); await confirm()
      await page.waitForFunction(() => !document.querySelector('[data-row-id="inspection:legacy-7"]'))
      await expand('legacy-8')
      assert.equal(await page.$eval(commandButton('legacy-8'), node => node.disabled), true)
      assert.match(await page.$eval(actions('legacy-8'), node => node.textContent), /Tidigare status saknas/)
      await page.click(`${row('legacy-6')} .obo-row-toggle`)
      assert.equal((await page.$$(actions('legacy-6'))).length, 0, 'Colleague has no lifecycle commands')
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'No page overflow')
      assert.equal(await page.evaluate(() => window.__obOverviewTest.writes), 0, 'No production or unrelated writes')
      console.log(JSON.stringify({ width, archive: 'passed', restore: 'passed', delete: 'passed', conflicts: 'passed' }))
    }
    await page.setViewport({ width: 390, height: 900 })
    await page.goto(`${base}/ob?lifecycle`, { waitUntil: 'networkidle0' }); await ready()
    await page.evaluate(() => document.documentElement.setAttribute('data-large-text', ''))
    await expand('inspection-1'); await page.click(commandButton('inspection-1'))
    assert.ok(await page.$eval(dialog, node => node.scrollWidth <= node.clientWidth))
    assert.ok(await page.$eval(dialog, node => node.querySelector('h3').getBoundingClientRect().top >= node.getBoundingClientRect().top), 'Heading stays visible at 200% text')
    assert.ok(await page.$eval(`${dialog} .ob-inspection-action-footer`, node => node.getBoundingClientRect().bottom <= innerHeight), 'Confirmation buttons stay visible')
    await page.screenshot({ path: resolve(output, 'inspection-archive-large-text.png') })
    assert.deepEqual(errors, [])
  } finally { await browser.close() }
}
