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
      await page.waitForSelector('.go-row summary', { visible: true })
      await page.click('.go-details summary')
    }
    const summary = () => page.$$eval('.go-estimate > div', cells =>
      Object.fromEntries(cells.map(cell => [cell.querySelector('dt').textContent, cell.querySelector('dd').childNodes[0].textContent.replace(/\s+/gu, ' ')])))
    await page.setViewport({ width: 1440, height: 900 })
    await goto('budget=unpriced')
    const mainValues = () => page.$$eval('.go-row summary strong', els => els.map(el=>el.textContent.replace(/\s+/gu,' ')))
    assert.equal((await mainValues())[2],'—')
    assert.equal((await mainValues())[3],'—')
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
    assert.equal((await mainValues())[1],'—')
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
    assert.equal((await mainValues())[2],'20 000 kr')
    await page.goto(base+'/?overview')
    await page.waitForFunction(()=>document.querySelector('[data-row=time] strong')?.textContent==='820 tim')
    const values=await mainValues()
    assert.equal(values.length,4)
    assert.equal(values[0],'123 457 kr')
    assert.equal(values[1],'108 957 kr')
    assert.equal(await page.$eval('[data-row=cost] .go-hint',el=>el.textContent),'2 leverantörsfakturor')
    assert.equal(values[2],'1 200 000 kr')
    assert.equal(await page.$$eval('.gizmo-budget details[open]',els=>els.length),0)
    for (const width of [1440,768,390,320]) {
      await page.setViewport({width,height:820})
      const rightEdges=await page.$$eval('.go-row summary strong',els=>els.map(el=>el.getBoundingClientRect().right))
      assert.ok(Math.max(...rightEdges)-Math.min(...rightEdges)<1)
      if (width===1440 || width===390) await page.screenshot({path:resolve(output,width===1440?'overview-desktop.png':'overview-mobile.png')})
      for (const key of ['sales','cost','fixed','time']) {
        const row = '.go-row[data-row='+key+']'
        await page.click(row+' summary')
        await page.waitForSelector(row+'[open] dl',{visible:true,timeout:2500})
        const text = await page.$eval(row+' dl',el=>el.innerText.replace(/\s+/gu,' '))
        if (key==='sales') {
          assert.match(text,/123 456,78 kr/)
          assert.match(text,/15 000,00 kr/)
          assert.match(text,/500,00 kr/)
          if (width===1440) await page.screenshot({path:resolve(output,'overview-expanded.png')})
        }
        if (key==='cost') assert.match(text,/Grundarbete 108 956,78 kr/)
        if (key==='fixed') assert.equal(text.match(/Gästhus/gu)?.length,1)
        if (key==='time') assert.match(text,/Reserv 20 tim/)
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth))
        await page.click(row+' summary')
      }
    }
    assert.deepEqual(await page.evaluate(()=>window.fixture.calls),[])
    await page.setViewport({width:1440,height:920})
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
