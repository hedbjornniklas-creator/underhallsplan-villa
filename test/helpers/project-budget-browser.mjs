import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import puppeteer from 'puppeteer-core'

export async function testProjectBudget(base, output) {
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
  try {
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    const goto = async (query) => {
      await page.goto(`${base}/?${query}`)
      await page.waitForSelector('.gizmo-budget-summary', { visible: true })
    }
    const summary = () => page.$$eval('.gizmo-budget-summary > div', cells =>
      Object.fromEntries(cells.map(cell => [cell.querySelector('dt').textContent, cell.querySelector('dd').childNodes[0].textContent.replace(/\s+/gu, ' ')])))
    await page.setViewport({ width: 1440, height: 900 })
    await goto('budget=unpriced')
    assert.deepEqual(await summary(), {
      'Preliminärt kundpris': '48 300,00 kr',
      'Beräknad internkostnad': '42 000,00 kr',
      'Preliminärt resultat': '6 300,00 kr',
      'Preliminär marginal': '13 %',
    })
    const forecast = await summary()
    assert.match(await page.$eval('.gizmo-budget tbody', node => node.innerText), /Kalkylens kundpris, ej avtalat/)
    assert.doesNotMatch(await page.$eval('.gizmo-budget tbody', node => node.innerText), /I klumpsumman/)
    await page.screenshot({ path: resolve(output, 'budget-forecast.png') })
    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
    await goto('budget=unpriced&supplier-read-error=1')
    await page.waitForSelector('.gizmo-budget-error', { visible: true })
    assert.deepEqual(await summary(), forecast)
    assert.equal(await page.$eval('.gizmo-budget tfoot td:nth-child(4)', node => node.textContent), '—')
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    await page.screenshot({ path: resolve(output, 'budget-forecast-mobile.png') })
    const protectedBefore = await page.evaluate(() => window.fixture.protected())
    await page.click('[aria-label="Uppdatera budgetutfall"]')
    await page.waitForSelector('.gizmo-budget-error', { hidden: true })
    await page.waitForFunction(() => document.querySelector('.gizmo-budget tfoot td:nth-child(4)')?.textContent !== '—')
    assert.deepEqual(await summary(), forecast)
    assert.deepEqual(await page.evaluate(() => window.fixture.protected()), protectedBefore)
    assert.deepEqual(await page.evaluate(() => window.fixture.calls), [])
    await goto('budget=priced')
    assert.equal((await summary())['Beräknat kundpris'], '60 000,00 kr')
    assert.equal((await summary())['Preliminärt resultat'], '18 000,00 kr')
    assert.match(await page.$eval('.gizmo-budget tbody', node => node.innerText), /I klumpsumman/)
    await goto('budget=locked')
    assert.equal((await summary())['Preliminärt resultat'], '—')
    assert.deepEqual(errors, [])
    console.log('Godkänt: kalkylprognos, preliminär marginal, ofullständigt underlag, hämtfel för utfall, avtalat pris och inga skrivningar.')
  } finally { await browser.close() }
}
