import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { writeFile } from 'node:fs/promises'
import puppeteer from 'puppeteer-core'

async function checkOriginalToggle(page, output, label, stacked = false) {
  const button = '.sir-original-toggle'
  const measure = () => page.$eval('.sir-original-toggle', toggle => {
    const preview = document.getElementById(toggle.getAttribute('aria-controls'))
    const editor = toggle.parentElement.firstElementChild
    return { visible: !!preview.getClientRects().length, width: editor.clientWidth, parent: editor.parentElement.clientWidth,
      label: toggle.getAttribute('aria-label'), expanded: toggle.getAttribute('aria-expanded') }
  })
  const before = await measure()
  assert.equal(before.visible, true)
  assert.equal(before.label, 'Dölj original')
  await page.click(button)
  const hidden = await measure()
  assert.equal(hidden.label, 'Visa original')
  assert.equal(hidden.expanded, 'false')
  assert.equal(hidden.visible, false)
  if (!stacked) assert.ok(hidden.width > before.width && hidden.width >= hidden.parent - 32)
  assert.equal(await page.$('.sir-project-section summary'), null)
  await page.screenshot({ path: resolve(output, label + '-wide.png') })
  await page.focus(button)
  await page.keyboard.press('Enter')
  assert.deepEqual(await measure(), before)
}

export async function testProjectSupplierInvoices(base, output, original) {
  const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true }), page = await browser.newPage(), errors = []
  page.on('pageerror', e => errors.push(e.message)); page.on('dialog', d => d.accept())
  const click = async text => { for (const button of await page.$$('button')) if ((await button.evaluate(b => b.getClientRects().length ? b.textContent.trim() : '')) === text) { await button.click(); return }; throw Error(`Missing visible button ${text}`) }
  const fill = (label, value) => page.evaluate((label, value) => {
    const control = [...document.querySelectorAll('.psi-panel label')].find(l => l.childNodes[0]?.textContent.trim() === label)?.querySelector('input,textarea')
    if (!control) throw Error(`Missing field ${label}`)
    Object.getOwnPropertyDescriptor(control.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value').set.call(control, value); control.dispatchEvent(new Event('input', { bubbles: true }))
  }, label, value)
  const choose = (label, value) => page.evaluate((label, value) => {
    const control = [...document.querySelectorAll('.psi-panel label')].find(l => l.childNodes[0]?.textContent.trim() === label)?.querySelector('select')
    if (!control) throw Error(`Missing select ${label}`); control.value = value; control.dispatchEvent(new Event('change', { bubbles: true }))
  }, label, value)
  const saved = () => page.waitForFunction(() => document.querySelector('[data-testid=dirty]').textContent === 'clean')
  try {
    await page.setViewport({ width: 1440, height: 1000 }); await page.goto(base, { waitUntil: 'networkidle0' })
    assert.equal(await page.evaluate(() => window.fixture.calls.length), 0)
    await click('Registrera'); await fill('Leverantör', 'Testleverantör AB'); await fill('Fakturanummer', 'F-123'); await fill('Belopp exkl. moms', '10000'); await fill('Momsbelopp', '2500'); await saved()
    assert.equal(await page.evaluate(() => window.fixture.data().invoices[0].dueDate), '')
    assert.equal(await page.evaluate(() => window.fixture.data().invoices[0].allocations[0].amountOre), 1000000)
    // A registered but unassigned invoice still contributes the entire known cost.
    await click('Stäng'); await page.waitForSelector('.psi-panel', { hidden: true }); await saved()
    assert.match(await page.$eval('.psi-summary', e => e.textContent), /10\s?000,00/)
    await click('Testleverantör AB'); await page.waitForSelector('.psi-panel')
    await choose('Moment, val eller ÄTA', 'item:00000000-0000-4000-8000-000000000010')
    await choose('Kunddebitering', 'none'); await saved()
    await page.evaluate(() => window.fixture.failNext()); await fill('Intern anteckning', 'En anteckning som inte ska till kunden')
    await page.waitForFunction(() => document.body.textContent.includes('Syntetiskt sparfel')); await click('Försök igen'); await saved()
    await page.evaluate(() => window.fixture.delay(800)); await fill('Intern anteckning', 'Första texten')
    await page.waitForFunction(() => window.fixture.calls.at(-1)?.body?.invoice?.notes === 'Första texten')
    await fill('Intern anteckning', 'Ny text under pågående sparning'); await saved(); await page.evaluate(() => window.fixture.delay(0))
    assert.equal(await page.evaluate(() => window.fixture.data().invoices[0].notes), 'Ny text under pågående sparning')
    await checkOriginalToggle(page, output, 'manual')
    const originalPath = resolve(output, 'fiktiv-faktura.png'); await writeFile(originalPath, original)
    await click('Välj original'); const picker = await page.$('.psi-original input[type=file]'); await picker.uploadFile(originalPath)
    await page.waitForFunction(() => window.fixture.data().invoices[0].attachments.length === 1); await saved()
    await page.evaluate(() => window.fixture.advanceRevision()); await fill('Intern anteckning', 'Lokal ändring från äldre flik')
    await page.waitForFunction(() => document.body.textContent.includes('Fakturan har ändrats i en annan flik.'))
    await click('Hämta sparad faktura'); await saved()
    assert.equal(await page.evaluate(() => [...document.querySelectorAll('.psi-panel textarea')][0].value), 'Nyare sparad text')
    for (const width of [1440, 768, 390]) {
      await page.setViewport({ width, height: 1000 }); await page.evaluate(() => document.fonts.ready)
      await page.screenshot({ path: resolve(output, `panel-${width}.png`), fullPage: true })
      const overflow = await page.evaluate(() => ({ inner: innerWidth, client: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth, body: document.body.scrollWidth, wide: [...document.querySelectorAll('body *')].filter(e => e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0).slice(0, 10).map(e => ({ tag: e.tagName, class: e.className, width: e.clientWidth, scroll: e.scrollWidth, right: e.getBoundingClientRect().right })) }))
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `No overflow ${width}: ${JSON.stringify(overflow)}`)
      const layout = await page.$eval('.psi-panel', e => { const r = e.getBoundingClientRect(); return { left: r.left, right: r.right, bottom: r.bottom } })
      assert.ok(layout.left >= -1 && layout.right <= width + 1 && layout.bottom <= 1001)
      await page.screenshot({ path: resolve(output, `panel-${width}.png`), fullPage: true })
    }
    await page.setViewport({ width: 1440, height: 1000 })
    assert.doesNotMatch(await page.$eval('.psi-result', e => e.textContent), /Intern projektkostnad utan kunddebitering/)
    assert.equal(await page.$$eval('.psi-allocation-table tbody tr', e => e.length), 2)
    await click('Stäng'); await page.click('.psi-economy summary')
    const economy = await page.$eval('.psi-economy tbody tr', e => e.textContent)
    assert.match(economy, /12\s?000,00.*10\s?000,00.*2\s?000,00/)
    await page.reload({ waitUntil: 'networkidle0' }); await page.waitForSelector('.psi-open')
    await page.click('.psi-original-cell button')
    await page.waitForFunction(() => document.querySelector('.psi-original-dialog img')?.naturalWidth > 0)
    await page.keyboard.press('Escape')
    await click('Testleverantör AB')
    await page.waitForSelector('.psi-panel label input', { visible: true })
    assert.equal(await page.$eval('.psi-panel label input', e => e.value), 'Testleverantör AB')
    assert.equal(await page.$$eval('.psi-original a', nodes => nodes.some(a => a.textContent.includes('fiktiv-faktura.png'))), true)
    await click('Stäng'); await click('Registrera'); await fill('Leverantör', 'Test UE'); await fill('Fakturanummer', 'F-124'); await fill('Belopp exkl. moms', '10000'); await fill('Momsbelopp', '2500'); await saved()
    await choose('Moment, val eller ÄTA', 'item:00000000-0000-4000-8000-000000000011')
    await choose('Kunddebitering', 'fixed')
    await page.$eval('.psi-allocation td:nth-child(4) input', e => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, '6000'); e.dispatchEvent(new Event('input', { bubbles: true })) })
    assert.match(await page.$eval('.psi-allocation-table tfoot', e => e.textContent), /Differens4\s?000,00/)
    await page.$$eval('.psi-allocation', rows => { const e = rows[1].querySelector('select'); e.value = 'change:00000000-0000-4000-8000-000000000012'; e.dispatchEvent(new Event('change', { bubbles: true })) }); await saved()
    assert.deepEqual(await page.evaluate(() => window.fixture.data().invoices[0].allocations.map(a => a.amountOre)), [600000, 400000])
    await page.evaluate(() => window.fixture.failNext('upload')); const picker2 = await page.$('.psi-original input[type=file]'); await picker2.uploadFile(originalPath)
    await page.waitForFunction(() => document.body.textContent.includes('Syntetiskt uppladdningsfel')); await click('Försök ladda upp igen'); await saved()
    await page.waitForFunction(() => window.fixture.data().invoices[0].attachments.length === 1)
    await page.click('.psi-row-billing button')
    assert.match(await page.$eval('.psi-billing-detail-row', e => e.textContent), /fast pris och ger ingen extra kunddebitering/)
    await click('Stäng')
    await page.evaluate(() => [...document.querySelectorAll('[role=tab]')].find(e => e.textContent === 'Underlag och fakturor').click())
    await page.waitForSelector('.gbf-register-bar', { visible: true })
    await click('Övrig fakturering')
    await page.waitForSelector('.gbf-supplier-handoff')
    assert.equal(await page.$$eval('.gbf-supplier-row', nodes => nodes.filter(n => n.textContent.includes('F-124')).length), 2)
    assert.equal(await page.evaluate(() => window.fixture.billing().flow.costs.length), 0, 'Navigation alone never registers costs or billing')
    await page.evaluate(() => [...document.querySelectorAll('[role=tab]')].find(e => e.textContent === 'Inköp').click()); await page.waitForSelector('.psi-open')
    await click('Registrera'); await fill('Leverantör', 'Osparat lokalt utkast'); await click('Stäng')
    await page.waitForFunction(() => document.body.textContent.includes('Öppna osparat fakturautkast')); await click('Öppna osparat fakturautkast'); await page.waitForSelector('.psi-panel')
    assert.equal(await page.$eval('.psi-panel label input', e => e.value), 'Osparat lokalt utkast')
    await click('Återställ osparade ändringar'); await click('Stäng'); await page.waitForSelector('.psi-panel', { hidden: true })
    await page.evaluate(bytes => {
      const transfer = new DataTransfer()
      for (const name of ['faktura-a.png', 'faktura-b.png']) transfer.items.add(new File([new Uint8Array(bytes)], name, { type: 'image/png' }))
      document.querySelector('.psi').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }))
    }, [...original])
    await page.waitForSelector('.psi-panel'); await fill('Leverantör', 'Köleverantör A'); await fill('Fakturanummer', 'F-201'); await fill('Belopp exkl. moms', '100'); await fill('Momsbelopp', '25'); await saved()
    await click('Nästa fil (1)'); await fill('Leverantör', 'Köleverantör B'); await fill('Fakturanummer', 'F-202'); await fill('Belopp exkl. moms', '200'); await fill('Momsbelopp', '50'); await saved()
    await click('Stäng'); await page.waitForSelector('.psi-panel', { hidden: true })
    assert.equal(await page.evaluate(() => window.fixture.data().invoices.length), 4, 'One invoice per dropped original')
    assert.equal(await page.evaluate(() => window.fixture.protected().contract.amountOre), 2500000)
    assert.deepEqual(errors, [])
    console.log('UI passed: full-page invoice workspace, optional due date, internal cost comparison, split work/ÄTA, fixed-cost explanation, autosave/retry/late response, upload/retry, desktop/mobile, billing handoff, reload and local recovery.')
  } catch (e) {
    await page.screenshot({ path: resolve(output, 'workflow-failure.png'), fullPage: true })
    await writeFile(resolve(output, 'workflow-failure.txt'), await page.evaluate(() => JSON.stringify({ body: document.body.innerText, calls: window.fixture.calls, data: window.fixture.data() }, null, 2)))
    throw e
  } finally { await browser.close() }
}

export async function testProjectInvoiceList(base, output) {
  const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
  const page = await browser.newPage()
  try {
    await page.goto(base + '?scenario=fortnox&signed', { waitUntil: 'networkidle0' })
    await page.waitForSelector('.psi-open')
    assert.equal(await page.$eval('.psi-summary div:last-child dd', el => el.textContent), '1 faktura')
    const preview = '.psi-original-cell button'
    assert.equal(await page.$$eval(preview, els => els.length), 1)
    await page.click(preview)
    await page.waitForSelector('.psi-original-dialog .sir-original canvas', { visible: true })
    await page.screenshot({ path: resolve(output, 'list-preview.png') })
    assert.equal(await page.$('.psi-panel'), null)
    await page.keyboard.press('Escape')
    await page.waitForSelector('.psi-original-dialog', { hidden: true })
    assert.equal(await page.evaluate(() => document.activeElement.matches('.psi-original-cell button')), true)
    await page.select('select[aria-label="Fler fakturafilter"]', 'missing')
    await page.waitForFunction(() => document.querySelectorAll('.psi-open').length === 1)
    assert.equal(await page.$eval('.psi-open', el => el.textContent), 'Skyddad Fortnox-faktura')
    await page.select('select[aria-label="Fler fakturafilter"]', 'all')
    await page.type('.sir-search input', '340')
    assert.deepEqual(await page.$$eval('.psi-open', els => els.map(el => el.textContent)), ['Kopplad från Fortnox'])
    await page.goto(base + '?scenario=list', { waitUntil: 'networkidle0' })
    await page.waitForSelector('.psi-open')
    assert.deepEqual(await page.$$eval('.sir-tools [role=group] button', buttons => buttons.map(b => b.textContent)), ['Alla', 'Att granska', 'Att fakturera', 'I underlag', 'Klar'])
    assert.deepEqual(await page.$$eval('.psi-invoice-list th[aria-sort] button', buttons => buttons.map(b => b.getAttribute('aria-label'))),
      ['Löpnr', 'Leverantör', 'Fakturanr', 'Fakturadatum', 'Moment / val / ÄTA', 'Kostnad exkl. moms', 'Status'])
    for (const stage of ['review', 'ready', 'done']) {
      await page.click('.sir-tools button[data-status="' + stage + '"]')
      assert.deepEqual(await page.$$eval('.psi-invoice-list tbody tr', rows => [...new Set(rows.map(row => row.dataset.status))]), [stage])
      assert.deepEqual(await page.$$eval('.psi-invoice-list tbody td:nth-last-child(2)', cells => [...new Set(cells.map(c => c.textContent))]),
        [{ review: 'Att granska', ready: 'Att fakturera', done: 'Klar' }[stage]])
    }
    await page.click('.sir-tools button:first-child')
    await page.select('.sir-footer select', '100')
    await page.waitForFunction(() => document.querySelectorAll('.psi-open').length === 100)
    await page.click(preview)
    await page.waitForSelector('.psi-original-dialog canvas', { visible: true })
    assert.equal(await page.$('.psi-panel'), null)
    await page.click('[aria-label="Stäng original"]')
    await page.waitForSelector('.psi-original-dialog', { hidden: true })
    assert.equal(await page.$$eval('.psi-open', nodes => nodes.length), 100)
    for (const width of [1440, 1100, 768, 390, 320]) {
      await page.setViewport({ width, height: 780 })
      await page.evaluate(() => document.fonts.ready)
      const state = await page.evaluate(() => {
        const list = document.querySelector('.psi-invoice-list')
        return {
          overflow: document.documentElement.scrollWidth > innerWidth || list.scrollWidth > list.clientWidth + 1,
          scrollBox: list.scrollHeight > list.clientHeight + 1,
          heights: [...new Set([...list.querySelectorAll('tbody tr')].map(r => r.offsetHeight))],
          cursor: getComputedStyle(document.querySelector('[role=tab]')).cursor,
          colors: [...new Set([...list.querySelectorAll('tbody tr')].map(r => getComputedStyle(r).backgroundColor))],
        }
      })
      await page.screenshot({ path: resolve(output, 'list-' + width + '.png') })
      assert.equal(state.overflow, false, 'width ' + width)
      assert.equal(state.scrollBox, false)
      assert.deepEqual(state.heights, [37])
      assert.equal(state.cursor, 'pointer')
      assert.ok(state.colors.includes('rgb(188, 234, 251)') && state.colors.includes('rgb(212, 243, 184)'))
    }
    console.log('Project register: archived originals, missing filter, search, 100 rows, status colors and compact layout OK')
  } finally { await browser.close() }
}

export async function testFortnoxProjectSupplierInvoices(base, output) {
  const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
  const page = await browser.newPage(), errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('dialog', d => d.accept())
  const click = async text => {
    await page.waitForFunction(label => [...document.querySelectorAll('button')].some(b => b.getClientRects().length && !b.disabled && b.textContent.trim() === label), {}, text)
    for (const button of await page.$$('button')) {
      if (await button.evaluate((b, label) => b.getClientRects().length && !b.disabled && b.textContent.trim() === label, text)) {
        await button.click()
        return
      }
    }
    throw new Error(`Missing visible button ${text}`)
  }
  try {
    await page.setViewport({ width: 1440, height: 1000 })
    await page.goto(`${base}?scenario=seeded&register&view=payments&supplierInvoice=00000000-0000-4000-8000-000000000301`, { waitUntil: 'networkidle0' })
    await page.waitForSelector('dialog.sir-review .sir-moments .psi-allocation-table', { visible: true, timeout: 5000 })
    assert.equal(await page.$('.sir-project-section summary'), null)
    await page.waitForSelector('section.sir-project-section tbody', { visible: true, timeout: 3000 })
    assert.equal(await page.$eval('.sir-project-section', node => node.textContent.match(/Testprojekt/g)?.length), 1)
    assert.match(await page.$eval('.sir-distribution-heading button', node => node.textContent), /Redigera/)
    await checkOriginalToggle(page, output, 'registered')
    assert.equal(await page.evaluate(() => window.fixture.calls.length), 0)
    await page.goto(`${base}?scenario=fortnox&view=payments&supplierInvoice=00000000-0000-4000-8000-000000000340`, { waitUntil: 'networkidle0' })
    await page.waitForSelector('.psi-panel')
    assert.match(await page.$eval('.psi-panel', panel => panel.textContent), /Kopplad från Fortnox/)
    assert.equal(await page.evaluate(() => window.fixture.calls.length), 0, 'deep link must not save anything')
    await click('Stäng')
    await page.goto(`${base}?scenario=fortnox&view=payments&supplierInvoice=00000000-0000-4000-8000-000000001111`, { waitUntil: 'networkidle0' })
    assert.equal(await page.$('.psi-panel'), null)
    await page.goto(`${base}?scenario=fortnox`, { waitUntil: 'networkidle0' })
    await page.waitForSelector('.psi-fortnox-pending')
    assert.match(await page.$eval('.psi-fortnox-pending', e => e.textContent), /Väntar på belopp.*F-342.*Belopp saknas i Fortnox/)
    assert.match(await page.$eval('.psi-summary dd', e => e.textContent), /20\s?000,00/)
    assert.equal(await page.$$eval('.psi-invoice-list tbody tr', rows => rows.length), 2)

    await click('Skyddad Fortnox-faktura')
    await page.waitForSelector('.psi-panel')
    assert.equal(await page.$$eval('.psi-panel button', buttons => buttons.find(b => b.textContent.trim() === 'Koppla loss från projektet').disabled), true)
    assert.match(await page.$eval('.psi-panel', e => e.textContent), /fakturan används i kundfaktureringen/)
    await click('Stäng'); await page.waitForSelector('.psi-panel', { hidden: true })

    await click('Kopplad från Fortnox')
    await page.waitForSelector('.psi-panel')
    assert.equal(await page.$eval('.psi-edit fieldset', e => e.disabled), true, 'Fortnox accounting fields remain read-only')
    await page.evaluate(() => window.fixture.failNext('fortnox_detach'))
    await click('Koppla loss från projektet')
    await page.waitForFunction(() => document.querySelector('.psi-panel')?.textContent.includes('Fakturan har ändrats i en annan flik.'))
    await click('Koppla loss från projektet')
    await page.waitForSelector('.psi-panel', { hidden: true })
    await page.waitForFunction(() => document.querySelectorAll('.psi-invoice-list tbody tr').length === 1)
    assert.match(await page.$eval('.psi-summary dd', e => e.textContent), /10\s?000,00/)
    assert.equal(await page.$$eval('.psi-invoice-list tbody tr', rows => rows.length), 1)
    assert.equal(await page.evaluate(() => window.fixture.calls.at(-1)?.body.caseId), null)
    await click('Koppla loss')
    await page.waitForSelector('.psi-fortnox-pending', { hidden: true })
    assert.match(await page.$eval('.psi [role=status]', e => e.textContent), /F-342 flyttades till Att granska/)

    await page.evaluate(() => window.fixture.failNext('fortnox_read'))
    await page.click('[aria-label="Uppdatera leverantörsfakturor"]')
    await page.waitForFunction(() => document.querySelector('.psi [role=alert]')?.textContent.includes('Fortnox-kopplingar kunde inte hämtas'))
    assert.equal(await page.$$eval('.psi-invoice-list tbody tr', rows => rows.length), 1, 'The financial list remains visible when the inbox is unavailable')
    await page.goto(`${base}?scenario=fortnox&signed&view=payments&supplierInvoice=00000000-0000-4000-8000-000000000340`, { waitUntil: 'networkidle0' })
    await page.waitForSelector('.psi-panel')
    assert.ok(await page.$('.psi-facts dl'))
    assert.equal(await page.$('.psi-fields input'), null)
    await page.waitForSelector('.psi-original .supplier-pdf-preview canvas', { visible: true })
    await page.screenshot({ path: resolve(output, 'fortnox-rows.png') })
    assert.ok(await page.$eval('.psi-original .supplier-pdf-preview', node => node.clientHeight > innerHeight / 2))
    for (const width of [1280, 390]) {
      await page.setViewport({ width, height: 900 })
      await page.screenshot({ path: resolve(output, 'fortnox-rows-' + width + '.png') })
      assert.ok(await page.$eval('.psi-edit', node => node.scrollWidth <= node.clientWidth + 1))
    }
    await page.setViewport({ width: 1440, height: 1000 })
    assert.doesNotMatch(await page.$eval('.psi-panel', el => el.textContent), /Dela upp beloppet|Hela projektbeloppet|Lägg till fördelning/)
    const amount = '.psi-allocation-table tbody tr td:nth-child(4) input'
    assert.deepEqual(await page.$$eval(amount, inputs => inputs.map(i => i.value)), ['10000', ''])
    await page.click(amount, { clickCount: 3 })
    await page.keyboard.type('13000')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Tab')
    await page.keyboard.press('Tab')
    await page.keyboard.press('Enter')
    assert.deepEqual(await page.$$eval(amount, inputs => inputs.map(i => i.value)), ['13000', '-3000', ''])
    await page.waitForFunction(() => window.fixture.calls.some(c => c.body?.invoice?.allocations.length === 2))
    const { invoice } = await page.evaluate(() => window.fixture.calls.at(-1).body)
    assert.equal(invoice.netAmountOre, 1000000)
    assert.deepEqual(invoice.allocations.map(a => a.amountOre), [1300000, -300000])
    await page.waitForFunction(() => !Object.keys(localStorage).some(key => key.startsWith('supplier-invoice:') && key.endsWith(':pending')), { timeout: 5000 })
    await page.goto(`${base}?scenario=fortnox&signed&register&view=payments`, { waitUntil: 'networkidle0' })
    await page.waitForSelector('.psi-invoice-list .psi-open')
    await page.evaluate(() => {
      const original = window.fetch
      window.timings = []
      window.fetch = async (url, opts) => {
        const path = String(url)
        const delay = path.includes('view=register') ? 800 : path.includes('/originals') ? 350 : 0
        if (delay) {
          window.timings.push([path.split('/').pop(), Math.round(performance.now() - window.started)])
          await new Promise(resolve => setTimeout(resolve, delay))
        }
        return original(url, opts)
      }
      window.started = performance.now()
    })
    await page.click('.psi-invoice-list .psi-open')
    await page.waitForFunction(() => document.querySelector('dialog.sir-review .supplier-pdf-preview canvas')?.width > 0)
    const measured = await page.evaluate(() => ({ ms: Math.round(performance.now() - window.started), reads: window.timings }))
    console.log('Synthetic click to first PDF page:', measured)
    assert.ok(measured.reads.find(([name]) => name === 'originals')[1] < measured.reads.find(([name]) => name.includes('view=register'))[1] + 400)
    assert.equal(measured.reads.filter(([name]) => name === 'pdf').length, 1)
    await page.goto(`${base}?scenario=fortnox&signed&register&view=payments&supplierInvoice=00000000-0000-4000-8000-000000000340`, { waitUntil: 'networkidle0' })
    await page.waitForSelector('dialog.sir-review .sir-moments .psi-allocation-table', { visible: true, timeout: 5000 })
    assert.equal(await page.$('.sir-project-section summary'), null)
    await page.waitForSelector('section.sir-project-section tbody', { visible: true, timeout: 3000 })
    assert.match(await page.$eval('.psi-allocation-table thead', el => el.textContent), /Kunddebitering.*Kundpris\s*inkl\. moms/)
    assert.match(await page.$eval('.sir-project-section tbody', node => node.textContent), /Testprojekt/)
    assert.match(await page.$eval('.sir-project-section', node => node.textContent), /Lås upp/)
    await page.waitForSelector('dialog.sir-review .supplier-pdf-preview canvas', { visible: true, timeout: 5000 })
    for (const width of [1440, 1280, 390]) {
      await page.setViewport({ width, height: 900 })
      assert.ok(await page.$eval('.psi-allocation-table thead', node => node.clientHeight < 60))
      assert.ok(await page.$eval('.psi-edit', node => node.scrollWidth <= node.clientWidth + 1))
      await page.screenshot({ path: resolve(output, 'shared-' + width + '.png') })
      await checkOriginalToggle(page, output, 'shared-' + width, width < 900)
      await page.waitForSelector('dialog.sir-review .supplier-pdf-preview canvas', { visible: true, timeout: 5000 })
    }
    assert.equal(await page.evaluate(() => window.fixture.calls.filter(c => c.body).length), 0)
    assert.deepEqual(errors, [])
    await page.setViewport({ width: 1280, height: 900 })
    await page.select('.psi-billing-cell select', 'separate')
    await page.waitForSelector('.psi-separate-fields', { visible: true, timeout: 5000 })
    await page.type('.psi-separate-fields input[type=number]', '15')
    await page.select('.psi-separate-fields select', '25')
    await page.waitForSelector('.psi-price-cell button', { visible: true, timeout: 6000 })
    assert.match(await page.$eval('.psi-price-cell button', el => el.textContent), /14\s?375,00/)
    assert.ok(await page.$eval('.psi-separate-fields textarea', el => !el.required && !el.value && !el.hasAttribute('aria-required')))
    assert.doesNotMatch(await page.$eval('.psi-edit', el => el.innerText), /Ange hänvisning/)
    for (const width of [1280, 390]) {
      await page.setViewport({ width, height: 900 })
      await page.$eval('.psi-separate-fields', el => el.scrollIntoView({ block: 'center' }))
      assert.ok(await page.$$eval('.psi-separate-fields .psi-field', fields => fields.length === 4 && fields.every(field => {
        const css = getComputedStyle(field)
        return field.getBoundingClientRect().width > 80 && parseFloat(css.borderLeftWidth) >= 1 && css.backgroundColor === 'rgb(255, 255, 255)'
      })))
      assert.ok(await page.$eval('.psi-billing-detail-row', row => {
        const next = row.nextElementSibling || row.closest('table').tFoot
        const end = row.querySelector('td').getBoundingClientRect().bottom
        return row.scrollHeight <= row.clientHeight + 1 && end <= next.getBoundingClientRect().top + 1
      }), 'Customer billing controls must not overlap the next allocation or the totals')
      await page.screenshot({ path: resolve(output, 'separate-' + width + '.png') })
    }
    await page.type('.psi-separate-fields textarea', 'Fiktiv beställning')
    await page.waitForSelector('.psi-price-cell button', { visible: true, timeout: 6000 })
    assert.match(await page.$eval('.psi-price-cell button', el => el.textContent), /14\s?375,00/)
    assert.deepEqual(errors, [])
    console.log('UI passed: pending and ledger-backed Fortnox detachment, protected billing, and independent Fortnox fetch.')
  } catch (e) {
    await page.screenshot({ path: resolve(output, 'fortnox-workflow-failure.png'), fullPage: true })
    await writeFile(resolve(output, 'fortnox-workflow-failure.txt'), await page.evaluate(() => JSON.stringify({ body: document.body.innerText, calls: window.fixture.calls }, null, 2)))
    throw e
  } finally { await browser.close() }
}
