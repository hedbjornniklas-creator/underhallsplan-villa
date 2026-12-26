import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import puppeteer from 'puppeteer-core'

export async function testTuInlineImages(base, output) {
  const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, protocolTimeout: 30000 })
  const page = await browser.newPage()
  const errors = [], external = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('dialog', async dialog => { errors.push(`Unexpected ${dialog.type()}`); await dialog.accept() })
  await page.setRequestInterception(true)
  page.on('request', request => {
    if (!request.url().startsWith(base) && !request.url().startsWith('data:')) { external.push(request.url()); request.abort(); return }
    request.continue()
  })
  const area = '[data-tu-inline-editor$=":main"]'
  const detail = '[data-tu-inline-editor$=":detail"]'
  const open = async (target = area) => {
    await page.locator(`${target} > button`).click()
    await page.waitForSelector('dialog[open]')
  }
  const insert = async (target = area, picture = 1) => {
    await open(target)
    await page.select('dialog[open] select', '1')
    await page.click(`dialog[open] input[aria-label="Välj bild ${picture}"]`)
    await page.locator('dialog[open] footer button').click()
    await page.waitForFunction(() => !document.querySelector('dialog[open]'))
  }
  const clickText = async text => {
    const buttons = await page.$$('button')
    for (const button of buttons) if (await button.isVisible() && (await button.evaluate(node => node.textContent)).includes(text)) { await button.click(); return }
    throw Error(`Missing button: ${text}`)
  }
  const preview = async () => {
    await clickText('Förhandsgranska utkast')
    await page.waitForFunction(() => location.pathname.endsWith('/print'))
    await page.waitForSelector('[data-tu-print-pagination-ready="1"]')
  }
  const saved = () => page.evaluate(() => JSON.parse(sessionStorage.getItem('tu-inline-record')))
  try {
    for (const width of [1440, 390]) {
      await page.setViewport({ width, height: 1000 })
      await page.goto(base, { waitUntil: 'networkidle0' })
      await page.waitForSelector(area)
      const original = await page.$eval('[data-tu-section-textarea]', node => node.value)
      await insert()
      await page.type(`${area} textarea`, 'Bild mitt i utlåtandet.')
      await insert(detail, 2)
      await page.type(`${detail} textarea`, 'Stående detaljbild.')
      await page.evaluate(() => { window.__tuInlineTest.delay = 500 })
      await page.$eval(area, node => node.scrollIntoView({ block: 'center' }))
      await page.screenshot({ path: resolve(output, `inline-editor-${width}.png`) })
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'Editor has no horizontal overflow')
      await preview()
      const record = await saved()
      assert.equal(record.reportDraft.sections[0].text, original)
      assert.equal(record.reportDraft.sections[0].inlineImages[0].caption, 'Bild mitt i utlåtandet.')
      assert.equal(record.reportDraft.sections[0].subsections[0].inlineImages[0].caption, 'Stående detaljbild.')
      await page.setViewport({ width: 1440, height: 1100 })
      await page.waitForFunction(() => [...document.querySelectorAll('.tu-report-page .tu-report-inline-image img')].every(image => image.complete && image.naturalWidth > 0))
      const geometry = await page.$$eval('.tu-report-page .tu-report-inline-image', figures => figures.map(figure => {
        const image = figure.querySelector('img')
        const box = figure.getBoundingClientRect()
        const sheet = figure.closest('.tu-report-page').getBoundingClientRect()
        return { width: image.getBoundingClientRect().width, height: image.getBoundingClientRect().height, inside: box.bottom <= sheet.bottom && box.top >= sheet.top, fit: getComputedStyle(image).objectFit }
      }))
      assert.equal(geometry.length, 2)
      assert.ok(geometry.every(image => image.width > 500 && image.height > 300 && image.inside && image.fit === 'contain'))
      const pageText = await page.$$eval('.tu-report-page', pages => pages.map(sheet => sheet.innerText).join('\n'))
      assert.ok(pageText.indexOf('Första stycket') < pageText.indexOf('Bild mitt i utlåtandet.'))
      assert.ok(pageText.indexOf('Bild mitt i utlåtandet.') < pageText.indexOf('Andra stycket'))
      assert.ok(!pageText.includes('Bildbilaga'))
      const sheets = await page.$$('.tu-report-page')
      await sheets[1].screenshot({ path: resolve(output, `inline-print-${width}.png`) })
      if (width === 1440) await page.pdf({ path: resolve(output, 'tu-inline-images.pdf'), format: 'A4', printBackground: true })
      await page.goto(`${base}/digital`, { waitUntil: 'networkidle0' })
      await page.setViewport({ width, height: 1000 })
      await page.waitForSelector('figure img')
      const report = await page.$eval('main', node => node.innerText)
      assert.ok(report.indexOf('Första stycket') < report.indexOf('Bild mitt i utlåtandet.'))
      assert.ok(report.indexOf('Bild mitt i utlåtandet.') < report.indexOf('Andra stycket'))
      assert.equal(await page.$$eval('figure img', images => images.filter(image => image.naturalWidth > 0).length), 2)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'Digital report fits mobile')
      await page.$eval('figure', node => node.scrollIntoView({ block: 'center' }))
      await page.screenshot({ path: resolve(output, `inline-digital-${width}.png`) })
    }
    await page.goto(`${base}/?resume`, { waitUntil: 'networkidle0' })
    await page.click(`${area} [aria-label="Ta bort bild ur texten"]`)
    await page.waitForFunction(() => JSON.parse(sessionStorage.getItem('tu-inline-record')).reportDraft.sections[0].inlineImages.length === 0)
    await open()
    assert.equal(await page.$$('dialog[open] input[type=checkbox]').then(items => items.length), 2, 'Removing a placement keeps the source image')
    const uploadInput = await page.$('dialog[open] input[type=file]')
    await uploadInput.uploadFile(resolve('public/report-assets/BesiktApp.png'))
    await page.waitForFunction(() => !document.querySelector('dialog[open]'))
    assert.equal(await page.evaluate(() => window.__tuInlineTest.uploads), 1)
    assert.equal(await page.evaluate(() => JSON.parse(sessionStorage.getItem('tu-inline-images')).at(-1).sectionKey), 'bank')
    await open()
    await page.$eval('dialog[open] div.border-dashed', element => {
      const transfer = new DataTransfer()
      transfer.items.add(new File(['synthetic'], 'drop.png', { type: 'image/png' }))
      element.dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer: transfer }))
    })
    await page.waitForFunction(() => !document.querySelector('dialog[open]'))
    assert.equal(await page.evaluate(() => window.__tuInlineTest.uploads), 2)
    const beforeMove = (await saved()).reportDraft.sections[0].inlineImages.map(image => image.id)
    await page.locator(`${area} [aria-label="Flytta bild ned"]:not(:disabled)`).click()
    await page.waitForFunction(id => JSON.parse(sessionStorage.getItem('tu-inline-record')).reportDraft.sections[0].inlineImages[0].id !== id, {}, beforeMove[0])
    assert.deepEqual((await saved()).reportDraft.sections[0].inlineImages.map(image => image.id), [...beforeMove].reverse())
    await page.evaluate(() => { window.__tuInlineTest.fail = true })
    await page.type(`${area} textarea`, 'Osparad bildtext')
    await clickText('Förhandsgranska utkast')
    await page.waitForFunction(() => document.body.innerText.includes('Förhandsgranskningen kunde inte öppnas'))
    assert.ok(!page.url().endsWith('/print'))
    assert.equal(await page.$eval(`${area} textarea`, node => node.value), 'Osparad bildtext')
    await page.evaluate(() => { window.__tuInlineTest.fail = false })
    await preview()
    await page.evaluate(() => {
      const record = JSON.parse(sessionStorage.getItem('tu-inline-record'))
      const section = record.reportDraft.sections[0]
      section.text = Array.from({ length: 10 }, (_, index) => `Stycke ${index + 1}. ` + 'Syntetisk längre text för att kontrollera sidbrytning. '.repeat(10)).join('\n\n')
      section.inlineImages = [{ ...section.inlineImages[0], afterParagraph: 2, caption: 'Längre bildtext för sidbrytning. '.repeat(35) }]
      record.reportDraft.sections.push({ ...section, id: 'image-only', title: 'Enbart bild', text: '', subsections: [], inlineImages: [{ ...section.inlineImages[0], id: 'last', afterParagraph: 0, caption: 'Bild utan löptext.' }] })
      sessionStorage.setItem('tu-inline-record', JSON.stringify(record))
    })
    await page.reload({ waitUntil: 'networkidle0' })
    await page.waitForSelector('[data-tu-print-pagination-ready="1"]')
    assert.equal(await page.$$eval('.tu-report-page .tu-report-inline-image', images => images.length), 3)
    assert.ok(await page.$$eval('.tu-report-page .tu-report-inline-image', figures => figures.every(figure => {
      const box = figure.getBoundingClientRect()
      const sheet = figure.closest('.tu-report-page').getBoundingClientRect()
      return box.bottom < sheet.bottom - 40 && box.top > sheet.top
    })), 'Long captions and image-only sections fit within print pages')
    assert.ok(await page.$$eval('.tu-report-page', pages => pages.some(sheet => sheet.innerText.includes('Enbart bild') && sheet.innerText.includes('Bild utan löptext.'))), 'Image-only heading stays with its image')
    await page.screenshot({ path: resolve(output, 'inline-print-long.png'), fullPage: true })
    await page.goto(`${base}/?locked`, { waitUntil: 'networkidle0' })
    assert.equal(await page.$eval(`${area} > button`, node => node.disabled), true)
    await page.goto(base, { waitUntil: 'networkidle0' })
    await page.evaluate(() => { window.__tuInlineTest.fail = true })
    await insert()
    assert.equal(await page.$$(`${area} textarea`).then(items => items.length), 1, 'A failed insert remains visible once for save retry')
    await page.evaluate(() => { window.__tuInlineTest.fail = false })
    await preview()
    assert.equal((await saved()).reportDraft.sections[0].inlineImages.length, 1, 'Retry saves the retained placement without duplicating it')
    assert.deepEqual(errors, [])
    assert.deepEqual(external, [])
    console.log('Inline images: desktop/mobile insertion, subsection, caption flush, preview/PDF/digital order, uploads/drop, removal, locked reports and save-failure protection passed.')
  } catch (error) {
    console.error(error.message)
    await page.screenshot({ path: resolve(output, 'inline-failure.png') }).catch(() => {})
    throw error
  } finally { await browser.close() }
}
