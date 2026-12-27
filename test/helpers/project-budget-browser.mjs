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
      await page.click('.go-details summary')
    }
    const summary = () => page.$$eval('.go-estimate > div', cells =>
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
    assert.match(await page.$eval('.gizmo-budget-table-wrap tbody', node => node.innerText), /Kalkylens kundpris, ej avtalat/)
    assert.doesNotMatch(await page.$eval('.gizmo-budget-table-wrap tbody', node => node.innerText), /I klumpsumman/)
    await page.screenshot({ path: resolve(output, 'budget-forecast.png') })
    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
    await goto('budget=unpriced&supplier-read-error=1')
    await page.waitForSelector('.gizmo-budget-error', { visible: true })
    assert.deepEqual(await summary(), forecast)
    assert.equal(await page.$eval('.gizmo-budget-table-wrap tfoot td:nth-child(4)', node => node.textContent), '—')
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    await page.screenshot({ path: resolve(output, 'budget-forecast-mobile.png') })
    const protectedBefore = await page.evaluate(() => window.fixture.protected())
    await page.click('[aria-label="Uppdatera budgetutfall"]')
    await page.waitForSelector('.gizmo-budget-error', { hidden: true })
    await page.waitForFunction(() => document.querySelector('.gizmo-budget-table-wrap tfoot td:nth-child(4)')?.textContent !== '—')
    assert.deepEqual(await summary(), forecast)
    assert.deepEqual(await page.evaluate(() => window.fixture.protected()), protectedBefore)
    assert.deepEqual(await page.evaluate(() => window.fixture.calls), [])
    await goto('budget=priced')
    assert.equal((await summary())['Beräknat kundpris'], '60 000,00 kr')
    assert.equal((await summary())['Preliminärt resultat'], '18 000,00 kr')
    assert.match(await page.$eval('.gizmo-budget-table-wrap tbody', node => node.innerText), /I klumpsumman/)
    await goto('budget=locked')
    assert.equal((await summary())['Preliminärt resultat'], '—')
    await page.waitForSelector('.go-facts[aria-label="Nedlagd tid"]')
    await page.click('.go-details summary')
    await page.screenshot({path:resolve(output,'overview-mobile.png')})
    assert.ok(await page.$$eval('.go-wrap', els=>els.every(el=>el.scrollWidth<=el.clientWidth+1)))
    await page.setViewport({width:1440,height:920})
    await page.screenshot({path:resolve(output,'overview-desktop.png')})
    await page.goto(base+'/?time')
    await page.waitForSelector('[aria-label="Timmar rad 1"]')
    const saved = () => page.waitForFunction(()=>document.querySelector('.gt-status')?.textContent==='Sparat',{timeout:5000})
    await page.type('[aria-label="Fritext rad 1"]','Hela laget')
    await page.type('[aria-label="Timmar rad 1"]','30')
    await saved()
    await page.reload()
    await page.waitForSelector('[aria-label="Timmar rad 2"]')
    assert.equal(await page.$eval('[aria-label="Timmar rad 1"]',el=>el.value),'30')
    await page.click('[aria-label="Timmar rad 1"]',{clickCount:3})
    await page.keyboard.type('10')
    await page.type('[aria-label="Timmar rad 2"]','10')
    await page.type('[aria-label="Timmar rad 3"]','10')
    await page.keyboard.press('Enter')
    await saved()
    assert.equal(await page.$eval('.gizmo-time tfoot td',el=>el.textContent),'30 tim')
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('synthetic-hours')).length),3)
    await page.evaluate(()=>window.fixture.failNext('time-conflict'))
    await page.type('[aria-label="Fritext rad 1"]',' Nytt')
    await page.waitForSelector('.gt-warning button',{timeout:5000})
    page.once('dialog', d=>d.accept())
    await page.click('.gt-warning button')
    await page.waitForFunction(()=>document.querySelector('[aria-label="Fritext rad 1"]')?.value==='Hela laget' && !document.querySelector('.gt-warning'))
    await page.evaluate(()=>window.fixture.failNext('time'))
    await page.type('[aria-label="Timmar rad 4"]','2,5')
    await page.waitForSelector('.gt-warning button',{timeout:5000})
    await page.click('.gt-warning button')
    await saved()
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('synthetic-hours')).length),4)
    assert.equal(await page.$eval('.gizmo-time tfoot td',el=>el.textContent),'32,5 tim')
    await page.click('.gizmo-time summary')
    for (const width of [1440,390]) {
      await page.setViewport({width,height:900})
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth))
      await page.screenshot({path:resolve(output,'time-'+width+'.png')})
      if(width===1440) {
        const height = await page.$eval('.gizmo-time > table tbody tr',tr=>tr.getBoundingClientRect().height)
        assert.ok(height <= 37.5, 'Time row height: '+height)
      }
    }
    page.once('dialog', d=>d.accept())
    await page.click('[aria-label="Ta bort rad 4"]')
    await page.waitForFunction(()=>document.querySelector('.gizmo-time tfoot td').textContent==='30 tim')
    await saved()
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('synthetic-hours')).length),3)
    assert.deepEqual(errors, [])
    console.log('Godkänt: kalkylprognos, preliminär marginal, ofullständigt underlag, hämtfel för utfall, avtalat pris och inga skrivningar.')
  } finally { await browser.close() }
}
