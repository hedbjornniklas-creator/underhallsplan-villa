// Run against the local, explicitly enabled demo. Uses a fresh browser profile.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import puppeteer from 'puppeteer-core'

const origin = 'http://127.0.0.1:3274'
const url = origin + '/gizmo-mobil/tid'
const output = process.env.GIZMO_SCREENSHOTS
const executablePath = [
  process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/chromium',
].find(path => path && existsSync(path))
const browser = await puppeteer.launch({ executablePath, headless: true, args: ['--disable-background-networking'] })
const errors = []
try {
  const page = await browser.newPage()
  page.on('pageerror', e => errors.push(e.message))
  await page.setRequestInterception(true)
  page.on('request', request => {
    if (new URL(request.url()).origin === origin || request.url().startsWith('data:image/')) void request.continue()
    else {
      errors.push(new URL(request.url()).origin)
      void request.abort()
    }
  })
  await page.emulateTimezone('Europe/Stockholm')
  const resize = width => page.setViewport({ width, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })
  await resize(390)
  await page.evaluateOnNewDocument(() => {
    Date.now = () => Date.parse('2026-12-16T' + (sessionStorage.testTime || '08:15:00'))
  })
  const advance = clock => page.evaluate(clock => { sessionStorage.testTime = clock }, clock)
  const wait = text => page.waitForFunction(t => document.body.innerText.includes(t), {}, text)
  const read = selector => page.$eval(selector, el => el.textContent)
  const click = async label => {
    const button = await page.waitForFunction(text =>
      [...document.querySelectorAll('button')].find(el => !el.disabled && el.innerText.trim() === text), {}, label)
    await button.click()
  }
  const fill = (selector, value) => page.$eval(selector, (el, value) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
  }, value)
  const capture = async name => {
    await page.evaluate(() => document.fonts.ready)
    assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth), true, name)
    if (output) {
      await mkdir(output, { recursive: true })
      await page.screenshot({ path: join(output, name + '.png'), fullPage: true })
    }
  }
  const back = () => page.click('.gm-back')
  await page.goto(url, { waitUntil: 'networkidle2', timeout: 60000 })
  await wait('Lokal demo')
  await wait('Starta')
  await capture('01-Min-dag')
  assert.equal(await page.evaluate(async () => (await navigator.serviceWorker.ready).scope), origin + '/gizmo-mobil/')
  const client = await page.createCDPSession()
  assert.deepEqual((await client.send('Page.getInstallabilityErrors')).installabilityErrors, [])
  await click('Starta')
  await wait('Stoppa')
  await advance('08:30:00')
  await page.reload()
  await wait('00:15:00')
  await capture('02-Klocka')
  await click('Lägg till tid')
  await wait('1 h 15 min')
  await capture('03-Efterregistrering')
  const end = '.gm-pair label:last-child input'
  await fill(end, '08:16')
  await wait('överlappar')
  assert.equal(await page.$eval('.gm-primary', el => el.disabled), true)
  await fill(end, '08:15')
  await click('Spara tid')
  await wait('Tillagd i efterhand')
  await wait('Stoppa')
  await click('Granska dagen')
  await wait('Stoppa klockan')
  assert.equal(await page.$eval('.gm-primary', el => el.disabled), true)
  await back()
  await advance('12:00:00')
  await click('Stoppa')
  await wait('Granska tid')
  await page.reload()
  await wait('Granska tid')
  await fill('.gm-minutes input', '225')
  await wait('kortare än passet')
  await fill('.gm-minutes input', '30')
  await wait('3 h 15 min')
  await capture('04-Granska-tid')
  await click('Spara tid')
  await wait('4 h 30 min')
  await page.click('.gm-work')
  await page.waitForSelector('select')
  await page.select('select', 'linden')
  await page.select('label:nth-child(2) select', 'Snickeri')
  await click('Välj arbete')
  await wait('Snickeri')
  await click('Starta')
  await wait('Stoppa')
  await advance('15:30:00')
  await click('Stoppa')
  await wait('3 h 30 min')
  await click('Spara tid')
  await wait('8 h')
  await click('Granska dagen')
  await wait('Skicka för attest')
  assert.equal(await read('.gm-total strong'), '8 h')
  assert.deepEqual(await page.$$eval('.gm-group h2 strong', nodes => nodes.map(n => n.innerText)), ['4 h 30 min', '3 h 30 min'])
  await page.click('.gm-entry')
  await wait('Ändra tid')
  await fill('.gm-minutes input', '15')
  await click('Spara tid')
  await wait('7 h 45 min')
  await page.click('.gm-entry')
  await wait('Ändra tid')
  await fill('.gm-minutes input', '0')
  await click('Spara tid')
  await wait('8 h')
  await click('Skicka för attest')
  await wait('Skickad för attest')
  await page.reload()
  await wait('Skickad för attest')
  assert.equal(await page.$('.gm-toggle'), null)
  await click('Granska dagen')
  await click('Öppna som utkast')
  await wait('Starta')
  await page.click('.gm-example')
  await wait('Till idag')
  await click('Granska dagen')
  await wait('Skicka för attest')
  await capture('05-Granska-dagen')
  for (const width of [320, 430]) {
    await resize(width)
    assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth), true)
  }
  await back()
  await wait('Till idag')
  await fill('input[type=date]', '2026-12-13')
  await wait('Söndag 13 december')
  await click('Lägg till tid')
  await wait('Arbetstid')
  assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth), true)
  assert.deepEqual(errors, [])
  console.log('OK: PWA, reload, active overlap, break, two projects, 8 h, edit, submission, dates, mobile widths')
} finally {
  await browser.close()
}
