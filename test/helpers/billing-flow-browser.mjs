import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { mkdtemp, readdir, readFile } from 'node:fs/promises'
import puppeteer from 'puppeteer-core'
import { PDFDocument } from 'pdf-lib'

export async function testBillingFlow(base, output) {
  const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
  const downloadPath = await mkdtemp(resolve(output, 'downloads-'))
  const context = await browser.createBrowserContext({ downloadBehavior: { policy: 'allow', downloadPath } })
  const page = await context.newPage(), errors = []
  page.on('pageerror', e => errors.push(e.message))
  const click = async text => {
    await page.waitForFunction(text => [...document.querySelectorAll('button')].some(b => b.textContent.trim() === text && b.getClientRects().length && !b.disabled), { timeout: 10000 }, text)
    const found = await page.evaluate(text => { const b = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === text && b.getClientRects().length); if (!b) return false; if (b.disabled) throw Error('Disabled: ' + text); b.click(); return true }, text)
    if (!found) throw Error('Missing button: ' + text)
  }
  const showOther = async () => {
    if (!await page.$('.gbf-other-expanded')) await click('Övrig fakturering')
  }
  const fill = async (label, value) => page.evaluate((label, value) => {
    const container = document.querySelector('[role=dialog]') || document
    const control = [...container.querySelectorAll('label')].find(l => l.childNodes[0]?.textContent.trim() === label)?.querySelector('input,textarea,select')
    if (!control) throw Error('Missing field: ' + label)
    const prototype = control.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : control.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(prototype, 'value').set.call(control, value)
    control.dispatchEvent(new Event(control.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
  }, label, value)
  const saved = async () => { await page.waitForFunction(() => document.querySelector('[data-testid=dirty]').textContent === 'clean'); await new Promise(r => setTimeout(r, 100)) }
  const checkPlanWidth = async () => assert.ok(await page.$eval('.gbf-plan .sir-scroll', e => e.scrollWidth <= e.clientWidth + 1))
  try {
    await page.setViewport({ width: 1440, height: 1000 })
    const filter = '[aria-label="Visa avtal eller tillägg"]'
    const bathroom = '00000000-0000-4000-8000-000000000005'
    await page.goto(base + '?plan=1&addition=1&milestones=1', { waitUntil: 'networkidle0' })
    await page.waitForSelector(filter)
    await page.select(filter, bathroom)
    await page.waitForFunction(() => document.querySelectorAll('.gbf-plan-rows tbody tr').length === 4)
    assert.ok(await page.$$eval('.gbf-plan-rows tbody td[data-field="date"]', cells => cells.length === 4 && cells.every(e => e.innerText.trim() === '–')))
    await page.click('.gbf-plan-rows input[aria-label*="Flytspackling"]')
    for (const width of [1440, 390]) {
      await page.setViewport({ width, height: 940 })
      await page.screenshot({path: resolve(output, 'schedule-milestones-' + width + '.png'), fullPage:true})
      if (width===1440) {
        const height = await page.$eval('.gbf-plan-rows tbody tr',tr=>tr.getBoundingClientRect().height)
        assert.ok(height<=37.5, 'Payment row height: '+height)
        assert.ok(await page.$eval('.gbf-plan',el=>getComputedStyle(el).paddingTop==='0px' && getComputedStyle(el).boxShadow==='none'))
      }
      await checkPlanWidth()
    }
    assert.equal(await page.evaluate(() => window.fixture.calls.length), 0)
    await click('Skapa fakturaunderlag')
    await click('Spara underlag')
    await page.waitForFunction(() => window.fixture.data().flow.bases.length === 1, { timeout: 5000 })
    await saved()
    assert.deepEqual(await page.evaluate(() => {
      const {entries, bases, plannedPayments} = window.fixture.data().flow
      return [entries.length, bases[0].lines.map(l => l.netOre), entries[0].undatedPlan, (plannedPayments ?? []).length]
    }), [1, [19800000], true, 0])
    await page.setViewport({ width: 1440, height: 1000 })
    await page.goto(base + '?plan=1&addition=1', { waitUntil: 'networkidle0' })
    await page.waitForSelector('[aria-label="Välj Badrum · Slutbetalning"]')
    assert.equal(await page.$$eval('.gbf-plan table',nodes=>nodes.length),1)
    assert.equal(await page.evaluate(()=>window.fixture.calls.length),0)
    assert.equal(await page.$eval('.gbf-plan-rows tbody tr:first-child [data-field=date]',e=>e.innerText),'2027-01-31')
    await page.click('[aria-label="Planerat fakturadatum för Badrum · Slutbetalning"]')
    await page.waitForSelector('[role=dialog]')
    assert.equal(await page.$eval('[role=dialog] input[type=date]', e=>e.value), '2027-01-31')
    assert.ok(await page.$('[role=dialog] input[inputmode=decimal][readonly]'))
    await fill('Planerat fakturadatum','')
    await click('Spara delbetalning')
    await page.waitForFunction(()=>!document.querySelector('[role=dialog]'))
    await page.waitForSelector('[aria-label="Välj Badrum · Slutbetalning"]')
    await saved()
    assert.equal(await page.evaluate(()=>window.fixture.data().flow.plannedPayments[0].date),'')
    await page.click('[aria-label="Ta bort planering för Badrum · Slutbetalning"]')
    await click('Ta bort')
    await page.waitForFunction(()=>!document.querySelector('[role=dialog]'))
    await saved()
    assert.equal(await page.evaluate(()=>window.fixture.data().flow.plannedPayments.length),0)
    await page.click('[aria-label="Välj Badrum · Slutbetalning"]')
    for (const width of [1440,390]) {
      await page.setViewport({ width, height: 940 })
      await page.screenshot({path: resolve(output, 'schedule-addition-' + width + '.png'), fullPage:true})
      await checkPlanWidth()
    }
    await click('Skapa fakturaunderlag')
    await click('Spara underlag')
    await page.waitForFunction(() => window.fixture.data().flow.bases.length === 1, { timeout: 5000 })
    await saved()
    assert.deepEqual(await page.evaluate(() => window.fixture.data().flow.bases[0].lines.map(l => [l.netOre, l.vatRate])), [[66000000, 25]])
    await page.reload({waitUntil:'networkidle0'})
    await page.waitForSelector(filter)
    await page.select(filter, bathroom)
    const balance = await page.$eval('[aria-label="Tilläggets saldo inklusive moms"]', e=>e.innerText.replace(/\s/g,''))
    assert.match(balance,/Reserverat:825000,00kr/)
    assert.match(balance,/Kvarförnyaunderlaginkl.moms:0,00kr/)
    assert.equal(await page.$$('.gbf-plan-rows input').then(nodes=>nodes.length),0)
    await page.setViewport({ width: 1440, height: 1000 })
    await page.goto(base + '?plan=1', { waitUntil: 'networkidle0' })
    await page.waitForSelector('.gbf-plan-rows tbody tr')
    assert.equal(await page.$$eval('.gbf-plan-rows tbody tr',rows=>rows.length),2)
    assert.equal(await page.$$eval('.gbf-plan-rows td[data-field=date]',nodes=>nodes.every(e=>e.innerText==='–')),true)
    await page.click('.gbf-pay-date')
    await page.waitForSelector('[role=dialog] input[inputmode=decimal][readonly]')
    await click('Avbryt')
    await page.waitForFunction(() => !document.querySelector('[role=dialog]'))
    await page.click('.gbf-plan [data-field="amount"] button')
    assert.equal(await page.$eval('.gbf-plan-rows th[data-field="amount"]',el=>el.ariaSort),'ascending')
    await page.click('.gbf-plan .sir-tools [data-status=done]')
    await page.waitForSelector('.gbf-plan-empty')
    await page.click('.gbf-plan .sir-tools [data-status=all]')
    assert.equal(await page.evaluate(() => window.fixture.calls.length), 0)
    for (const [part, desc, gross, date] of [[0, 'Bygg december', '133 375', '2026-12-31'],
      [1, 'Etablering december', '62500', '2026-12-31'], [0, 'Bygg januari', '133375', '2027-01-31']]) {
      await click('Ny delbetalning')
      await page.waitForSelector('[role=dialog]')
      await fill('Avtalsdel', 'base:payment:' + part)
      await fill('Beskrivning på underlaget', desc)
      await fill('Planerat fakturadatum', date)
      await fill('Belopp inkl. moms (kr)', gross)
      if (part === 1) await page.evaluate(() => window.fixture.failNext())
      await click('Spara delbetalning')
      if (part === 1) {
        await click('Bekräfta tidigare försök')
        assert.equal(await page.evaluate(() => window.fixture.calls.at(-1).requestId === window.fixture.calls.at(-2).requestId), true)
      }
      await page.waitForFunction(() => !document.querySelector('[role=dialog]'), { timeout: 5000 })
      await saved()
    }
    await page.reload({ waitUntil: 'networkidle0' })
    await page.waitForSelector('.gbf-plan-rows')
    assert.equal(await page.$$eval('.gbf-plan-rows tbody tr',rows=>rows.length),5)
    assert.equal(await page.evaluate(() => window.fixture.data().flow.entries.length), 0)
    for (const label of ['Bygg december','Etablering december']) await page.click('[aria-label="Välj ' + label + '"]')
    for (const width of [1440,390]) {
      await page.setViewport({ width, height: 940 })
      await checkPlanWidth()
      await page.screenshot({path: resolve(output, 'schedule-' + width + '.png'), fullPage:true})
    }
    const beforePreview = await page.evaluate(() => JSON.stringify(window.fixture.data().flow))
    await click('Skapa fakturaunderlag')
    await page.waitForSelector('[role=dialog]')
    await click('Avbryt')
    await page.waitForFunction(() => !document.querySelector('[role=dialog]'))
    assert.equal(await page.evaluate(() => JSON.stringify(window.fixture.data().flow)), beforePreview)
    assert.equal(await page.$$eval('.gbf-plan-rows :checked', nodes => nodes.length), 2)
    await click('Skapa fakturaunderlag')
    await click('Spara underlag')
    await page.waitForFunction(() => window.fixture.data().flow.bases.length === 1, { timeout: 5000 })
    await saved()
    await page.reload({ waitUntil: 'networkidle0' })
    await page.waitForSelector('.gbf-plan-rows')
    assert.deepEqual(await page.evaluate(() => {
      const { bases, plannedPayments } = window.fixture.data().flow
      return {
        planned: plannedPayments.map(p => p.description),
        reserved: bases.map(b => [b.status, b.lines.map(l => [l.description, l.netOre, l.vatRate]).sort()]),
      }
    }), {
      planned: ['Bygg januari'],
      reserved: [['reserved', [['Bygg december', 10670000, 25], ['Etablering december', 5000000, 25]]]],
    })
    await page.waitForSelector('[aria-label="Välj Bygg januari"]')
    for (const label of ['Bygg december', 'Etablering december']) {
      assert.equal(await page.$$eval('[aria-label="Välj ' + label + '"]', nodes => nodes.length), 0)
    }
    console.log('Schedule passed: direct selection, reload, cancel without reservation, mobile and desktop, only selected payments reserved.')
    await page.setViewport({ width: 1440, height: 1000 }); await page.goto(base, { waitUntil: 'networkidle0' })
    await page.waitForSelector('.gbf-register-bar')
    assert.equal(await page.$('.gbf-tabs, .gbf-other-expanded'), null)
    await showOther(); assert.equal(await page.evaluate(() => window.fixture.calls.length), 0)
    await click('Hämta överenskommelse'); await fill('Överenskommelse att hämta', 'change:windows:running')
    await fill('Godkänt av beställare', 'Fiktiv beställare'); await fill('Hänvisning till beställning / avtal / mejl', 'Fiktivt mejl 2026-11-09'); await click('Bekräfta')
    await page.waitForFunction(() => !document.querySelector('[role=dialog]')); await saved()
    await click('Lägg till kostnad'); await fill('Beskrivning', 'Fiktivt fönstermaterial'); await fill('Faktisk kostnad exkl. moms', '10000'); await fill('Underlag / hänvisning', 'Fiktivt kvitto 1')
    await page.waitForFunction(() => window.fixture.data().flow.costs.length === 1 && document.querySelector('[data-testid=dirty]').textContent === 'clean')
    assert.equal(await page.evaluate(() => window.fixture.data().flow.costs[0].internalNetOre), 1000000)
    await click('Granska och gör fakturerbart'); await page.waitForFunction(() => !document.querySelector('[role=dialog]')); await saved()
    assert.equal(await page.evaluate(() => window.fixture.data().flow.entries[0].netOre), 1150000)
    await showOther(); await page.click('input[aria-label="Välj Fiktivt fönstermaterial"]'); await click('Skapa fakturaunderlag'); await click('Spara underlag'); await saved()
    assert.equal(await page.evaluate(() => window.fixture.data().flow.bases.length), 1)
    await page.waitForSelector('.gbf-register-bar')
    // Isolate pilot state from the manual invoice registration tested below.
    const pilot = await context.newPage()
    await pilot.goto(base, { waitUntil: 'networkidle0' })
    const originalWorkspace = await pilot.evaluate(() => localStorage.getItem('billing-fixture-server'))
    await pilot.evaluate(() => {
      const workspace = window.fixture.data()
      workspace.fortnoxDraftEnabled = true
      workspace.billingCustomerName = 'Fiktiv fakturakund'
      workspace.flow.bases[0].status = 'exported'
      workspace.flow.costs[0].supplier = workspace.suppliers[0]
      localStorage.setItem('billing-fixture-server', JSON.stringify(workspace))
    })
    const setupPilot = () => pilot.evaluate(() => {
      const read = window.fetch
      window.drafts = []
      const file = (key, supported = true) => ({ key, name: key + '.pdf', supported, href: '#' })
      const option = (invoiceId, files, warning = '') => ({ invoiceId, title: 'Test / ' + invoiceId, warning, files })
      window.options = [
        option('481', [file('first')]), option('480', [file('second')]),
        option('shared', [file('shared')], 'Delad faktura'), option('missing', []),
        option('unsupported', [file('unsupported', false)]), option('multiple', [file('a'), file('b')]),
      ]
      // Keep the mock download out of the PDF fixture directory used below.
      HTMLAnchorElement.prototype.click = () => {}
      window.fetch = async (url, opts) => {
        if (url.endsWith('/billing-flow/preview')) {
          const preview = await read(url, opts)
          return Response.json({ ...await preview.json(), options: window.options })
        }
        if (url.endsWith('/pdf?options=1')) return Response.json({ options: window.options })
        if (url.includes('/pdf?original=')) {
          window.downloaded = new URL(url, location.href).searchParams.getAll('original')
          return new Response('mock')
        }
        if (url.endsWith('/fortnox-status')) {
          window.drafts.push({ operation: 'refresh', ...JSON.parse(opts.body) })
          const data = window.fixture.data()
          const check = { number: '123', attachment: 'external', state: 'sent',
            sent: true, booked: false, amountChanged: true, netOre: 1140000 }
          data.invoiceStatus = { pending: false, checks: { [data.flow.bases[0].id]: check } }
          return Response.json({ refreshed: true, status: data.invoiceStatus })
        }
        if (url.endsWith('/fortnox-draft')) {
          const body = JSON.parse(opts.body)
          window.drafts.push(body)
          if (body.operation === 'reconcile') {
            const data = window.fixture.data()
            const draft = data.flow.fortnoxDrafts[0]
            const updated = draft.stage !== 'ready'
            if (updated) {
              Object.assign(draft, { number: '123', stage: 'ready', externalAttachment: true })
              data.invoiceStatus = { pending: false, checks: { [draft.basisId]: { number: '123', attachment: 'external',
                booked: false, sent: false, amountChanged: false, state: 'draft' } } }
              data.revision++
            }
            return Response.json({ number: '123', attachment: 'external', state: window.newAmount ? 'sent' : 'draft',
              updated, booked: false, sent: !!window.newAmount, amountChanged: !!window.newAmount,
              ...(window.newAmount && { netOre: 1140000 }) })
          }
          return Response.json({ companyName: 'Exempelbygg AB', customerName: 'Test Kund', customerNumber: '0007', description: 'Testarbete, enligt bifogad specifikation',
            projectNumber: window.projectLink ?? '', projectLinked: Boolean(window.projectLink),
            selection: 'test', retry: false, netOre: 1150000, vatOre: 287500, grossOre: 1437500, vatRate: 25 })
        }
        return read(url, opts)
      }

    })
    const openDraft = async () => {
      await pilot.waitForSelector('button.gbf-adjust-price')
      await pilot.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Skapa utkast i Fortnox').click())
      await pilot.waitForSelector('.gbf-document-row input')
    }
    const selected = () => pilot.$$eval('.gbf-original input:checked, .gbf-document-row input:checked',
      inputs => inputs.map(i => i.closest('label')?.querySelector('small')?.textContent ?? i.getAttribute('aria-label').split(' · ').at(-1)))
    const projectField = '[role=dialog] input[maxlength="50"]'
    await pilot.reload({ waitUntil: 'networkidle0' })
    await setupPilot()
    await pilot.evaluate(() => { window.projectLink = '003114' })
    await openDraft()
    assert.deepEqual(await pilot.$eval(projectField, el => [el.value, el.readOnly]), ['003114', true])
    assert.deepEqual(await selected(), ['first.pdf', 'second.pdf'])
    assert.match(await pilot.$eval('[role=dialog]', el => el.innerText), /Exempelbygg AB/)
    assert.match(await pilot.$eval('[role=dialog]', el => el.innerText), /med 2 bilagor/)
    assert.equal(await pilot.$eval('[role=dialog] button.gizmo-button', b => b.disabled), false)
    for (const width of [1440, 390]) {
      await pilot.setViewport({ width, height: 900 })
      await pilot.screenshot({ path: resolve(output, `fortnox-draft-${width}.png`) })
      assert.equal(await pilot.$eval('[role=dialog]', el => el.scrollWidth <= el.clientWidth + 1), true)
    }
    await pilot.click('.gbf-document-row input')
    assert.equal(await pilot.$('[role=dialog] .gbf-check input'), null)
    await pilot.evaluate(() => [...document.querySelectorAll('[role=dialog] button')].find(b => b.textContent.trim() === 'Avbryt').click())
    await pilot.click('button[aria-label="PDF Fakturaunderlag"]')
    await pilot.waitForSelector('.gbf-original input')
    assert.deepEqual(await selected(), ['first.pdf', 'second.pdf'], 'Cancelling does not change the selection')
    await pilot.click('.gbf-original input')
    await pilot.click('[role=dialog] button.gizmo-button')
    await pilot.waitForFunction(() => window.downloaded && !document.querySelector('[role=dialog]'))
    assert.deepEqual(await pilot.evaluate(() => window.downloaded), ['second'])
    await pilot.reload({ waitUntil: 'networkidle0' })
    await setupPilot()
    await openDraft()
    assert.deepEqual(await selected(), ['second.pdf'], 'The draft reuses the downloaded selection after reload')
    await pilot.type(projectField, '3114')
    await pilot.click('[role=dialog] button.gizmo-button')
    await pilot.waitForFunction(() => window.drafts.length === 2)
    assert.deepEqual(await pilot.evaluate(() => window.drafts.map(d => d.operation)), ['preview', 'create'])
    assert.deepEqual(await pilot.evaluate(() => window.drafts[1].originals), ['second'])
    assert.equal(await pilot.evaluate(() => window.drafts[1].projectNumber), '3114')
    await pilot.waitForFunction(() => !document.querySelector('[role=dialog]'))
    await pilot.evaluate(() => { window.options[1].files[0].key = 'replacement' })
    await openDraft()
    assert.deepEqual(await selected(), [], 'No silent substitution after a file changes')
    assert.match(await pilot.$eval('[role=dialog] [role=alert]', el => el.innerText), /Kontrollera bilagevalet/)
    assert.equal(await pilot.$eval('[role=dialog] button.gizmo-button', b => b.disabled), true)
    await pilot.evaluate(() => {
      ;[...document.querySelectorAll('[role=dialog] button')].find(b => b.textContent.trim() === 'Avbryt').click()
      const data = window.fixture.data()
      data.flow.fortnoxDrafts = [{ basisId: data.flow.bases[0].id, stage: 'creating', number: '' }]
      window.drafts = []
      document.querySelector('[aria-label="Uppdatera fakturering"]').click()
    })
    await pilot.waitForFunction(() => document.body.textContent.includes('Fortnox-utkast · Bilaga i Fortnox'))
    assert.equal(await pilot.$('.gbf-customer, .gbf-pending, .gbf > header h3'), null)
    assert.doesNotMatch(await pilot.$eval('.gbf-register-bar', el => el.innerText), /Fakturerat netto/)
    const filterBases = label => pilot.evaluate(label => [...document.querySelectorAll('[aria-label="Filtrera fakturaunderlag"] button')]
      .find(b => b.textContent === label).click(), label)
    await filterBases('Skickade')
    assert.equal(await pilot.$('[aria-label="Kundfaktura i Fortnox 123"]'), null)
    await filterBases('Ej skickade')
    assert.ok(await pilot.$('[aria-label="Kundfaktura i Fortnox 123"]'))
    await filterBases('Alla')
    await pilot.setViewport({ width: 1440, height: 900 })
    await pilot.click('.gbf-bases th:nth-child(4) button')
    assert.equal(await pilot.$eval('.gbf-bases tbody tr', tr => tr.offsetHeight), 37)
    assert.equal(await pilot.$eval('.gbf-bases th:nth-child(4)', th => th.getAttribute('aria-sort')), 'ascending')
    const verifyFlags = async (sent) => assert.deepEqual(await pilot.$$eval('.gbf-bases tbody tr:first-child td',
      cells => cells.slice(3, 6).map(el => el.textContent)), ['123', 'Nej', sent])
    await verifyFlags('Nej')
    await pilot.click('[aria-label="Kundfaktura i Fortnox 123"]')
    await pilot.waitForSelector('.gbf-basis-details')
    assert.match(await pilot.$eval('.gbf-basis-details', el => el.innerText), /Fakturakund/)
    assert.deepEqual(await pilot.evaluate(() => window.drafts.map(d => d.operation)), ['reconcile'])
    assert.equal(await pilot.$eval('.gbf', e => /Kontrollera utkast|Koppla PDF|Skapa utkast i Fortnox/.test(e.innerText)), false)
    assert.equal(await pilot.evaluate(() => window.fixture.data().flow.invoices.length), 0)
    await pilot.evaluate(() => {
      window.newAmount = true
      document.querySelector('[aria-label="Uppdatera fakturering"]').click()
    })
    await pilot.waitForFunction(() => document.body.textContent.includes('Annat belopp i Fortnox'))
    await verifyFlags('Ja')
    assert.match(await pilot.$eval('.gbf-bases', e => e.innerText), /11\s?400,00/)
    assert.match(await pilot.$eval('.gbf-bases', e => e.innerText), /11\s?500,00/)
    for (const width of [1440, 390, 320]) {
      await pilot.setViewport({ width, height: 900 })
      await pilot.screenshot({ path: resolve(output, 'billing-bases-' + width + '.png'), fullPage: true })
      assert.ok(await pilot.$eval('.gbf-register-bar', el => el.scrollWidth <= el.clientWidth + 1))
      assert.ok(await pilot.$eval('.gbf-bases', e => e.scrollWidth <= e.clientWidth + 1))
    }
    assert.equal(await pilot.$('.gbf [role=alert]'), null)
    assert.deepEqual(await pilot.evaluate(() => window.drafts.map(d => d.operation)), ['reconcile', 'refresh'])
    assert.equal(await pilot.evaluate(() => window.drafts.at(-1).force), true)
    await pilot.evaluate(value => localStorage.setItem('billing-fixture-server', value), originalWorkspace)
    await pilot.close()
    const pdfResponse = page.waitForResponse(r => r.url().endsWith('/preview-pdf'))
    await page.click('button[aria-label="PDF Fakturaunderlag"]')
    const pdfResult = await pdfResponse; assert.equal(pdfResult.status(), 200)
    let downloaded
    for (let n = 0; n < 100 && !downloaded; n++) { downloaded = (await readdir(downloadPath)).find(f => f.endsWith('.pdf')); if (!downloaded) await new Promise(r => setTimeout(r, 100)) }
    assert.ok(downloaded, 'PDF download completes')
    const pdfBytes = await readFile(resolve(downloadPath, downloaded))
    assert.equal(pdfBytes.subarray(0, 5).toString(), '%PDF-', `PDF header: ${pdfBytes.subarray(0, 80).toString('hex')} (${pdfBytes.length} bytes)`)
    const pdf = await PDFDocument.load(pdfBytes); assert.equal(pdf.getPageCount(), 1); assert.equal(pdf.getAuthor(), 'Testbygg AB'); await saved()
    await click('Registrera Fortnox-faktura'); await fill('Fortnox fakturanummer', 'TEST-1001')
    await page.click('input[aria-label="Fakturera Fiktivt fönstermaterial"]')
    await page.evaluate(() => [...document.querySelectorAll('[role=dialog] input[type=checkbox]')].at(-1).click())
    await click('Bekräfta fakturering'); await page.waitForFunction(() => !document.querySelector('[role=dialog]')); await saved()
    assert.equal(await page.evaluate(() => window.fixture.data().flow.invoices[0].number), 'TEST-1001')
    await page.reload({ waitUntil: 'networkidle0' }); await page.waitForSelector('.gbf-register-bar')
    await page.waitForSelector('.gbf-register-bar')
    assert.match(await page.$eval('.gbf-other > summary', e => e.textContent), /Registrerade kundfakturor i Gizmo \(1\).*11\s?500,00/)
    await showOther()
    await click('Lägg till kostnad'); await page.evaluate(() => window.fixture.failNext()); await fill('Beskrivning', 'Återförsök'); await fill('Faktisk kostnad exkl. moms', '0')
    await page.waitForFunction(() => document.body.textContent.includes('Syntetiskt sparfel'))
    const requestId = await page.evaluate(() => window.fixture.calls.at(-1).requestId)
    // The drawer's retry owns the autosave acknowledgement as well as the HTTP retry.
    await page.evaluate(() => [...document.querySelectorAll('[role=dialog] button')].find(b => b.textContent === 'Försök igen').click())
    await page.waitForFunction(() => window.fixture.data().flow.costs.length === 2 && document.querySelector('[data-testid=dirty]').textContent === 'clean')
    assert.equal(await page.evaluate(() => window.fixture.calls.at(-1).requestId), requestId)
    await fill('Underlag / hänvisning', 'Fiktiv kostnadsfri produkt'); await saved()
    for (const width of [1440, 768, 390]) {
      await page.setViewport({ width, height: 1000 }); await page.evaluate(() => document.fonts.ready)
      await page.screenshot({ path: resolve(output, `cost-drawer-${width}.png`), fullPage: true })
      const overflow = await page.evaluate(() => ({ width: innerWidth, scroll: document.documentElement.scrollWidth, elements: [...document.querySelectorAll('body *')].filter(e => e.getBoundingClientRect().right > innerWidth + 1).slice(0, 12).map(e => [e.tagName, e.className, e.getBoundingClientRect().right]) }))
      assert.ok(overflow.scroll <= width + 1, `No page overflow: ${JSON.stringify(overflow)}`)
    }
    await click('Stäng'); await saved()
    await page.setViewport({ width: 1440, height: 1000 }); await showOther(); await page.screenshot({ path: resolve(output, 'billing-queue-desktop.png'), fullPage: true })
    await showOther(); await click('Hämta överenskommelse'); await fill('Överenskommelse att hämta', 'base:payment:1')
    await fill('Godkänt av beställare', 'Testkund'); await fill('Hänvisning till beställning / avtal / mejl', 'Testavtal version 1'); await click('Bekräfta'); await saved()
    await page.waitForSelector('.gbf-register-bar'); await click('Registrera tidigare fastprisfaktura'); await fill('Tidigare Fortnox fakturanummer', 'TEST-GAMMAL-1')
    await page.click('input[aria-label="Tidigare fakturerat Grundarbete"]')
    await page.evaluate(() => { const input = document.querySelector('input[aria-label="Tidigare belopp Grundarbete"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '5000'); input.dispatchEvent(new Event('input', { bubbles: true })) })
    await fill('Hänvisning till tidigare faktura och avstämning', 'Fiktiv historisk faktura')
    await page.evaluate(() => [...document.querySelectorAll('[role=dialog] input[type=checkbox]')].at(-1).click()); await click('Bekräfta'); await saved()
    assert.equal(await page.evaluate(() => window.fixture.data().flow.bases.filter(b => b.historical).length), 1)
    await showOther(); await fill('Överenskommelse', await page.evaluate(() => window.fixture.data().flow.agreements.find(a => a.mode === 'fixed').id))
    await click('Gör avtalad del fakturerbar')
    assert.equal(await page.$eval('[role=dialog] input:not([type=date])', e => e.value), '15000')
    await fill('Utfört arbete och uppfyllda faktureringsvillkor', 'Fiktivt färdigt grundarbete'); await click('Bekräfta'); await saved()
    await showOther(); await page.click('input[aria-label="Välj Grundarbete"]'); await click('Skapa fakturaunderlag'); await fill('Rubrik', 'Test delbetalning'); await click('Spara underlag'); await saved()
    await page.waitForSelector('.gbf-register-bar'); await click('Registrera Fortnox-faktura'); await fill('Fortnox fakturanummer', 'TEST-DEL-1')
    await page.click('input[aria-label="Fakturera Grundarbete"]')
    await page.evaluate(() => { const input = document.querySelector('input[aria-label="Fakturerat belopp Grundarbete"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '10000'); input.dispatchEvent(new Event('input', { bubbles: true })) })
    await page.evaluate(() => [...document.querySelectorAll('[role=dialog] input[type=checkbox]')].at(-1).click()); await click('Bekräfta fakturering'); await saved()
    await page.click('button[aria-label="Frigör rest: Test delbetalning"]'); await fill('Skäl', 'Resten ska faktureras senare')
    await page.evaluate(() => document.querySelector('[role=dialog] input[type=checkbox]').click()); await click('Bekräfta'); await saved()
    assert.equal(await page.evaluate(() => window.fixture.data().flow.releases[0].netOre), 500000)
    await showOther(); assert.match(await page.$eval('.gbf-other-expanded', e => e.textContent), /5\s?000,00/)
    await showOther(); await fill('Överenskommelse', await page.evaluate(() => window.fixture.data().flow.agreements.find(a => a.mode === 'running').id))
    await page.click('button[aria-label="Koppla faktura till Fiktivt fönstermaterial"]')
    await fill('Leverantörsfaktura / fördelad del', await page.evaluate(() => window.fixture.data().suppliers[0].key)); await fill('Bekräftelse att detta avser samma kostnad', 'Samma inköp som manuellt registrerats'); await click('Bekräfta'); await saved()
    await page.click('button[aria-label="Öppna Fiktivt fönstermaterial"]'); await click('Granska och gör fakturerbart'); await saved()
    assert.equal(await page.evaluate(() => window.fixture.data().flow.entries.at(-1).netOre), -23000)
    assert.equal(await page.evaluate(() => window.fixture.data().flow.costs.length), 2)
    await page.reload({ waitUntil: 'networkidle0' }); await page.waitForSelector('.gbf-register-bar')
    assert.equal(await page.evaluate(() => window.fixture.data().flow.invoices.length), 3)
    assert.deepEqual(errors, [])
    console.log('UI passed: read-only load, agreement, cost autosave, markup, review, reservation, invoice registration, historical fixed invoice, partial billing, release, supplier matching/correction, reload, zero, exact retry and mobile/desktop.')
  } finally { await browser.close() }
}
