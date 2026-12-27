import assert from 'node:assert/strict'
import puppeteer from 'puppeteer-core'
import { resolve } from 'node:path'

export async function testChoiceSheet(base, output) {
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
  try {
    for (const width of [1380, 390]) {
      const page = await browser.newPage()
      page.setDefaultTimeout(6500)
      const errors = [], changes = []
      page.on('pageerror', e => { errors.push(e.message); console.error(e.message.slice(0,200)) })
      await page.setRequestInterception(true)
      page.on('request', req => {
        const url = new URL(req.url())
        if (!['data:', 'blob:'].includes(url.protocol) && url.origin !== base) return void req.abort()
        if (req.method() === 'POST') changes.push({ path: url.pathname, data: req.postData() })
        void req.continue()
      })
      const shot = name => page.screenshot({path:resolve(output, `choice-${width}-${name}.png`)})
      const click = async (label, selector = 'button') => {
        const node = (await page.$$(selector))
        for (const element of node) if (await element.evaluate((e,t) => e.innerText.trim() === t,label)) { await element.click(); return }
        throw Error('Missing button ' + label)
      }
      const fill = async (selector, value) => {
        await page.waitForSelector(selector)
        await page.$eval(selector, (e,v) => {
          Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e),'value').set.call(e,v)
          e.dispatchEvent(new Event('input',{bubbles:true}))
        },value)
      }
      const fits = async selector => assert.ok(await page.$eval(selector, el=>el.scrollWidth <= el.clientWidth+1), selector+' overflows')
      await page.setViewport({width,height:885})
      await page.goto(base+'/?choice')
      const first = '[aria-label="Redigera Underarbete och tätskikt"]'
      await page.waitForSelector(first)
      await fits('.gizmo-project-work')
      assert.equal(await page.$$eval('.gizmo-work-rows', els => els.length), 1)
      assert.equal(await page.$$eval('.gizmo-work-row', els => els.length), 2)
      assert.equal(await page.$$eval('.gizmo-add-work button[type=submit]', els => els.length), 1)
      assert.deepEqual(await page.$$eval('.gizmo-work-need', els => els.map(el=>el.textContent)), ['Badrum', 'Badrum'])
      assert.equal(await page.$('.gizmo-editor-row-toggle'), null)
      assert.equal(await page.$eval('.gizmo-work-margin b', el=>el.innerText), 'Ej beräknat')
      await shot('list')
      await page.click(first)
      await page.waitForSelector('[role=dialog]')
      assert.deepEqual(await page.$$eval('[role=dialog] [role=tab]',tabs=>tabs.map(t=>t.innerText.trim())), ['Omfattning','Kalkyl','Instruktioner'])
      await page.focus('[role=tab][aria-selected=true]')
      await page.keyboard.press('ArrowRight')
      await page.waitForSelector('.gizmo-cost-table')
      assert.equal(changes.length,0)
      await click('Lägg till rad')
      await fill('input[name=description]','Fiktivt arbete')
      await fill('input[name=quantity]','10')
      await fill('input[name=unitCost]','100')
      await fill('input[name=reservePercent]','10')
      await fill('input[name=markupPercent]','15')
      await page.waitForFunction(()=>document.querySelector('.gizmo-cost-table tfoot')?.innerText.replace(/\s/g,'').includes('1265'))
      await fits('[role=tabpanel]')
      await shot('cost')
      await click('Instruktioner','[role=tab]')
      await page.waitForSelector('.work-instruction-label textarea')
      const saved = JSON.parse(changes.findLast(x=>x.path.endsWith('customer-planning')).data)
      assert.equal(saved.items[0].budgetOre,82500000)
      assert.equal(Object.keys(saved.costing).length,1)
      assert.equal(saved.costing[saved.items[0].id].rows[0].reservePercent,10)
      const note = 'Intern anvisning, bredd ' + width
      await fill('.work-instruction-label textarea', note)
      await click('Kalkyl','[role=tab]')
      await page.waitForSelector('.gizmo-cost-table')
      await click('Instruktioner','[role=tab]')
      await page.waitForFunction(t=>document.querySelector('.work-instruction-label textarea')?.value===t,{},note)
      await page.waitForSelector('[aria-label="Stäng alternativ"]:not(:disabled)')
      await page.click('[aria-label="Stäng alternativ"]')
      await page.waitForSelector('[role=dialog]',{hidden:true})
      const margin = await page.$eval(first+' .gizmo-work-margin-values', el=>el.textContent.replace(/\s/g,''))
      assert.equal(margin, '658900,00kr99,8%')
      await fits('.gizmo-work-row')
      await shot('margin')
      await page.click('[aria-label="Redigera Annat alternativ"]')
      await click('Kalkyl','[role=tab]')
      await page.waitForSelector('.gizmo-cost-empty')
      async function closeOption() {
        await page.waitForSelector('[aria-label="Stäng alternativ"]:not(:disabled)')
        await page.click('[aria-label="Stäng alternativ"]')
        await page.waitForSelector('[role=dialog]', {hidden:true})
      }
      await closeOption()
      const submit = '.gizmo-add-work button[type=submit]'
      const lastSave = () => JSON.parse(changes.findLast(x=>x.path.endsWith('customer-planning')).data)
      const waitSaved = async () => page.waitForFunction(()=>document.querySelector('[data-testid=planning-save-status]')?.innerText.includes('Sparat'))
      async function addOption(title) {
        await fill('[name=optionTitle]', title)
        await page.waitForSelector(submit+':not(:disabled)')
        await page.click(submit)
        await page.waitForSelector('[role=dialog]')
        await waitSaved()
        await closeOption()
      }
      await addOption('Värmegolv')
      const firstGroup = lastSave().categories[0]
      assert.equal(firstGroup.optionIds.length,3)
      await page.select('select[name=categoryId]','new')
      await fill('input[name=categoryTitle]', 'Målning')
      await fits('.gizmo-add-choice')
      await addOption('Måla vägg')
      const plan = lastSave()
      assert.equal(plan.categories.length,2)
      assert.deepEqual(plan.categories[0],firstGroup)
      assert.deepEqual(plan.categories[1].optionIds,[plan.items.find(i=>i.title==='Måla vägg').id])
      assert.equal(plan.items[0].budgetOre,82500000)
      assert.equal(plan.costing[plan.items[0].id].rows[0].reservePercent,10)
      await page.click('[aria-label="Hantera kategorier"]')
      await page.waitForSelector('.gizmo-editor-row-toggle')
      const group = await page.$$('.gizmo-editor-row-toggle')
      assert.equal(group.length,2)
      await group[1].click()
      await fill('input[aria-label="Kategori: Målning"]','Måleri')
      await waitSaved()
      assert.equal(lastSave().categories[1].title,'Måleri')
      await page.click('[aria-label="Hantera kategorier"]')
      await page.waitForFunction(()=>[...document.querySelectorAll('.gizmo-work-need')].some(s=>s.textContent==='Måleri'))
      assert.equal(await page.$$eval('.gizmo-work-rows', els=>els.length),1)
      assert.ok(changes.every(x=>!x.path.endsWith('customer-planning') || JSON.parse(x.data).operation==='save'))
      assert.ok(changes.every(x=>x.path.endsWith('customer-planning')||x.path.endsWith('instructions')))
      assert.deepEqual(errors,[])
      console.log('Choice sheet OK',width)
      await page.close()
    }
  } finally { await browser.close() }
}
