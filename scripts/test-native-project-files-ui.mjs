// Real Gizmo list and PDF viewer with a fictional, loopback-only file index.
import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { extname, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import postcss from 'postcss'
import tailwind from '@tailwindcss/postcss'
import puppeteer from 'puppeteer-core'
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'
import sharp from 'sharp'
import { syncPdfJsAssets } from './sync-pdfjs-assets.mjs'
import { caseId, itemId, participantId, workspace } from '../test/fixtures/native-project-files-data.ts'

const require = createRequire(import.meta.url), { webpack } = require('next/dist/compiled/webpack/webpack')
const output = resolve('tmp/gizmo-native-files-preview')
await mkdir(output, { recursive: true })
const assets = await syncPdfJsAssets(), version = require('pdfjs-dist/package.json').version
await new Promise((done, fail) => webpack({ mode: 'development', devtool: false, entry: resolve('test/fixtures/native-project-files.tsx'), output: { path: output, filename: 'view.js' },
  resolve: { extensions: ['.tsx', '.ts', '.js'], alias: {
    'next/image$': resolve('test/fixtures/diary-image-library-next-image.tsx'),
    '@/lib/supabaseClient$': resolve('test/helpers/gizmo-upload-storage-stub.ts'), '@': resolve('src'),
  } },
  plugins: [new webpack.DefinePlugin({ 'process.env': JSON.stringify({ NODE_ENV: 'development' }) }), new webpack.optimize.LimitChunkCountPlugin({ maxChunks: 1 })],
  module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: resolve('test/helpers/transpile-loader.mjs') }, { test: /\.css$/, type: 'asset/source' }] },
}, (error, stats) => error || stats.hasErrors() ? fail(error ?? Error(stats.toString('errors-only'))) : done()))
const source = (await readFile('src/app/globals.css', 'utf8')).replace('@import "tailwindcss";', '@import "tailwindcss" source(none);\n@source "../components/tasks";\n@source "../../test/fixtures/native-project-files.tsx";')
let css = (await postcss([tailwind()]).process(source, { from: resolve('src/app/globals.css') })).css
for (const name of ['uppdrag-theme.css', 'project-file-library.css', 'native-project-files.css', 'supplier-invoice-pdf-preview.css', 'project-save-protection.css']) css += '\n' + await readFile(`src/components/tasks/${name}`, 'utf8')
const js = await readFile(resolve(output, 'view.js')), font = await readFile('public/uppdrag/brand/manrope.ttf')
const pdf = await PDFDocument.create(), sheet = pdf.addPage([600, 420]), face = await pdf.embedFont(StandardFonts.Helvetica)
sheet.drawText('A-40.1 | Test revision B', { x: 45, y: 360, size: 20, font: face })
sheet.drawRectangle({ x: 70, y: 95, width: 440, height: 210, borderWidth: 3, borderColor: rgb(0.12, 0.18, 0.18), color: rgb(0.96, 0.98, 0.98) })
sheet.drawRectangle({ x: 140, y: 130, width: 240, height: 70, borderWidth: 2, borderColor: rgb(0.12, 0.18, 0.18), color: rgb(0.85, 0.91, 0.90) })
pdf.addPage([600, 420]).drawText('A-40.1 | Test page 2', { x: 45, y: 360, size: 20, font: face })
const bytes = Buffer.from(await pdf.save())
const imageBytes = await sharp({ create: { width: 640, height: 400, channels: 3, background: '#dceae6' } }).png().toBuffer()
const index = { folders: [], files: [] }
const uploadCalls = [], storedUploads = new Map(), pendingUploads = new Set()
if (process.argv.includes('--serve')) {
  index.folders.push({ id: randomUUID(), parent_id: null, name: 'Ritningar' })
  for (const [offset, revision] of ['A', 'B'].entries()) index.files.push({ attachment_id: `c0d0e0a0-0000-4000-8000-00000000000${offset + 2}`,
    folder_id: index.folders[0].id, drawing_number: 'A-40.1', revision, is_current: revision === 'B' })
}
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://127.0.0.1')
    const send = (type, body) => { res.setHeader('Content-Type', type); res.setHeader('Cache-Control', 'no-store'); res.end(body) }
    const json = body => send('application/json', JSON.stringify(body))
    const requestBody = async () => { const chunks = []; for await (const chunk of req) chunks.push(chunk); return Buffer.concat(chunks) }
    if (url.pathname === '/view.js') return send('text/javascript', js)
    if (url.pathname === '/uppdrag/brand/manrope.ttf') return send('font/ttf', font)
    if (url.pathname.startsWith(`/vendor/pdfjs/${version}/`)) {
      const asset = url.pathname.slice(`/vendor/pdfjs/${version}/`.length)
      if (!/^(?:(?:cmaps|standard_fonts|wasm|icc)\/)?[\w-]+(?:\.[\w-]+)+$/.test(asset)) { res.writeHead(404).end(); return }
      return send(extname(asset) === '.mjs' ? 'text/javascript' : extname(asset) === '.wasm' ? 'application/wasm' : 'application/octet-stream', await readFile(resolve(assets, asset)))
    }
    if (url.pathname.includes('/attachments/')) return url.pathname.endsWith('000000000005') ? send('image/png', imageBytes) : send('application/pdf', bytes)
    if (url.pathname.endsWith('/schedule')) return json({ available: true, rows: [], sharedRows: [], revision: 1 })
    if (url.pathname.endsWith('/questions')) return json({ userId: 'test-user', managerId: 'test-user', canManageParticipants: true, questions: [], assignees: [], privateFiles: [] })
    if (url.pathname.endsWith('/manager')) return json({ managerId: null, people: [] })
    if (url.pathname === '/fixture-upload' && req.method === 'PUT') {
      const path = req.headers['x-fixture-path']
      assert.equal(req.headers['x-fixture-bucket'], 'isolated')
      assert.ok(pendingUploads.has(path))
      storedUploads.set(path, await requestBody())
      return json({ ok: true })
    }
    if (url.pathname === '/api/action-cases' && req.method === 'POST') {
      const { action, payload } = JSON.parse((await requestBody()).toString('utf8'))
      assert.equal(payload.caseId, caseId)
      if (action === 'create_signed_upload') {
        const filePath = randomUUID()
        pendingUploads.add(filePath)
        return json({ workspace, upload: { bucket: 'isolated', filePath, token: 'fixture-only', contentType: payload.contentType } })
      }
      if (action === 'complete_upload') {
        const id = randomUUID()
        assert.equal(storedUploads.get(payload.filePath)?.length, payload.fileSize)
        uploadCalls.push(payload)
        workspace.cases[0].attachments.push({ id, actionCaseItemId: payload.itemId, title: null,
          fileName: payload.fileName, contentType: payload.contentType, fileSizeBytes: payload.fileSize, grantedParticipantIds: payload.participantIds,
          createdAt: '2026-12-07T10:00:00Z', type: 'document' })
        return json({ workspace, attachmentId: id })
      }
      res.statusCode = 400; return json({ error: 'Unexpected fixture write' })
    }
    if (url.pathname.endsWith('/native-files')) {
      if (req.method === 'GET') return json(index)
      const command = JSON.parse((await requestBody()).toString('utf8'))
      if (command.kind === 'create') {
        const id = randomUUID(); index.folders.push({ id, name: command.name, parent_id: command.folderId }); return json({ folderId: id })
      }
      let file = index.files.find(row => row.attachment_id === command.attachmentId)
      if (!file) { file = { attachment_id: command.attachmentId, folder_id: null, drawing_number: null, revision: null, is_current: false }; index.files.push(file) }
      if (command.kind === 'move') file.folder_id = command.folderId
      if (command.kind === 'drawing') {
        if (command.isCurrent) for (const row of index.files) if (row.drawing_number === command.drawingNumber) row.is_current = false
        Object.assign(file, { drawing_number: command.drawingNumber, revision: command.revision, is_current: command.isCurrent })
      }
      return json({ ok: true })
    }
    if (url.pathname !== '/' && url.pathname !== `/uppdrag/${caseId}`) { res.statusCode = 404; return json({ error: 'Isolated fixture' }) }
    send('text/html; charset=utf-8', `<!doctype html><html lang="sv"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Gizmo · fiktiva projektfiler</title><style>${css}</style><div id="root"></div><script src="/view.js"></script>`)
  } catch (error) { res.writeHead(500).end(String(error)) }
})
const port = Number(process.argv.find(arg => arg.startsWith('--port='))?.split('=')[1] ?? 0)
await new Promise(done => server.listen(port, '127.0.0.1', done))
const base = `http://127.0.0.1:${server.address().port}`
console.log(`Fiktiva projektfiler: ${base}`)
if (process.argv.includes('--serve')) { await new Promise(done => server.on('close', done)); process.exit(0) }

let browser
try {
  browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
  const page = await browser.newPage(), errors = []
  page.on('pageerror', error => { errors.push(error.message); console.error(error) })
  await page.setViewport({ width: 1440, height: 900 })
  await page.goto(`${base}/uppdrag/${caseId}?view=files`, { waitUntil: 'networkidle0' })
  await page.waitForSelector('.gizmo-project-content', { timeout: 5000 })
  const click = async (label, selector = 'button') => {
    const match = await page.waitForFunction((label, selector) => [...document.querySelectorAll(selector)].some(el => el.textContent.trim() === label && !el.disabled && el.getBoundingClientRect().width), {}, label, selector)
    await match.dispose()
    const options = await page.$$(selector)
    for (const node of options) if (await node.evaluate((el, text) => el.textContent.trim() === text && !el.disabled && el.getBoundingClientRect().width, label)) { await node.click(); return }
  }
  const aria = label => page.click(`[aria-label=${JSON.stringify(label)}]`)
  const rows = () => page.$$eval('.gnf tbody tr', elements => elements.map(el => el.textContent))
  const previewPosition = () => page.$eval('.gnf-preview-position', node => node.textContent)
  const previewFile = name => page.waitForFunction(name => document.querySelector('dialog[open] h3')?.textContent === name, {}, name)
  const disabled = label => page.$eval(`dialog button[aria-label=${JSON.stringify(label)}]`, node => node.disabled)
  const closePreview = async () => { await page.keyboard.press('Escape'); await page.waitForSelector('dialog', { hidden: true }) }
  const pdfPage = label => page.waitForFunction(label => {
    const viewer = document.querySelector('dialog .supplier-pdf-preview')
    const current = Number(viewer?.querySelector('.supplier-pdf-counter')?.textContent.split(' / ')[0])
    const canvas = viewer?.querySelectorAll('.supplier-pdf-page')[current - 1]?.querySelector('canvas[aria-busy=false]')
    return canvas?.getAttribute('aria-label') === label
  }, {}, label)
  const toggleMenu = '.gizmo-project-menu-toggle'
  const section = key => `[data-project-tab="${key}"]`
  const contentWidth = () => page.$eval('.gizmo-project-content', el => el.clientWidth)
  const desktopWidth = await contentWidth()
  await page.screenshot({ path: resolve(output, 'list-desktop.png') })
  assert.equal(await page.$eval(toggleMenu, el => el.getAttribute('aria-expanded')), 'true')
  assert.equal(await page.$eval(section('filePilot'), el => el.textContent), 'Projektfiler (pilot)')
  assert.equal(await page.$('.gnf-upload-panel'), null)
  await page.click(toggleMenu)
  assert.ok(await contentWidth() > desktopWidth + 100)
  await page.reload({ waitUntil: 'networkidle0' })
  assert.equal(await page.$eval(toggleMenu, el => el.getAttribute('aria-expanded')), 'false')
  await page.click(toggleMenu)
  await page.click(section('files'))
  assert.equal(await page.$eval(toggleMenu, el => el.getAttribute('aria-expanded')), 'false', 'Selecting the current project tab collapses the menu')
  await page.click(toggleMenu)
  await page.click(section('work'))
  await page.waitForFunction(() => location.search === '?view=work')
  assert.equal(await page.$eval(toggleMenu, el => el.getAttribute('aria-expanded')), 'false')
  assert.ok(await contentWidth() > desktopWidth + 100)
  const workMargin = (selector = '.gizmo-work-row .gizmo-work-margin') => page.$eval(selector, el => [...el.querySelectorAll('b, .gizmo-work-margin-values > span, small')].map(part => part.textContent.replace(/\s+/gu, ' ')))
  assert.deepEqual(await workMargin(), ['157,50 kr', '13 %', 'Preliminärt'])
  assert.deepEqual(await workMargin('.gizmo-work-total .gizmo-work-margin'), ['157,50 kr', '13 %'])
  assert.match(await page.$eval('.gizmo-work-total > div', el => el.innerText), /Preliminärt · 1 ofullständig åtgärd/)
  assert.ok(await page.evaluate(() => {
    const header = document.querySelector('.gizmo-work-columns > span:nth-child(5)').getBoundingClientRect()
    const cell = document.querySelector('.gizmo-work-margin').getBoundingClientRect()
    const priceHeader = document.querySelector('.gizmo-work-columns > span:nth-child(4)').getBoundingClientRect()
    const total = document.querySelector('.gizmo-work-total-price').getBoundingClientRect()
    const marginTotal = document.querySelector('.gizmo-work-total .gizmo-work-margin').getBoundingClientRect()
    return Math.abs(header.left - cell.left) < 1 && Math.abs(header.width - cell.width) < 1 &&
      Math.abs(priceHeader.right - total.right) < 1 && Math.abs(header.right - marginTotal.right) < 1
  }))
  await page.screenshot({ path: resolve(output, 'work-margin-desktop.png') })
  await page.goBack()
  await page.waitForSelector('.gnf', { visible: true })
  await page.focus(section('files'))
  await page.keyboard.press('ArrowUp')
  await page.waitForFunction(() => location.search === '?view=diary')
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-project-tab')), 'diary')
  await page.click(section('properties'))
  await aria('Byt projektnamn')
  await page.type('#project-name-input', ' – osparat')
  await page.click(section('files'))
  await page.waitForSelector('[aria-labelledby="gizmo-save-warning-title"]')
  assert.equal(new URL(page.url()).search, '?view=properties')
  await click('Stanna kvar')
  assert.match(await page.$eval('#project-name-input', el => el.value), /osparat$/)
  await aria('Avbryt namnbyte')
  await page.click(section('files'))
  await page.waitForSelector('.gnf', { visible: true })
  async function revision(file, value) {
    await aria(`Mer för ${file}`); await click('Ritning och revision')
    await page.type('dialog input[maxlength="80"]', 'A-40.1'); await page.type('dialog input[maxlength="40"]', value)
    await page.click('dialog input[type=checkbox]'); await click('Spara', 'dialog button'); await page.waitForSelector('dialog', { hidden: true })
    await page.waitForFunction(file => document.querySelectorAll('.gnf-current').length === 1 && document.querySelector('.gnf-current')?.closest('tr')?.innerText.includes(file), {}, file)
  }
  assert.ok((await rows())[0].includes('Koksritning-B.pdf'))
  await aria('Förhandsvisa Koksritning-B.pdf')
  await pdfPage('Koksritning-B.pdf, sida 1 av 2')
  assert.equal(await previewPosition(), 'Fil 1 / 3')
  assert.equal(await disabled('Föregående fil'), true)
  await aria('Nästa PDF-sida'); await pdfPage('Koksritning-B.pdf, sida 2 av 2')
  assert.equal(await previewPosition(), 'Fil 1 / 3')
  await aria('Nästa fil'); await previewFile('Koksritning-A.pdf'); await pdfPage('Koksritning-A.pdf, sida 1 av 2')
  await page.keyboard.press('ArrowRight'); await previewFile('Z-Detaljbild.png')
  await page.waitForFunction(() => document.querySelector('dialog .gnf-preview-image img')?.naturalWidth === 640)
  assert.equal(await previewPosition(), 'Fil 3 / 3')
  assert.equal(await disabled('Nästa fil'), true)
  assert.equal(await page.$eval('dialog a[aria-label="Ladda ned fil"]', node => new URL(node.href).searchParams.has('download')), true)
  await aria('Föregående fil'); await previewFile('Koksritning-A.pdf'); await closePreview()

  await page.select('select[aria-label="Sortera filer"]', 'name')
  assert.ok((await rows())[0].includes('Koksritning-A.pdf'))
  await page.type('[aria-label="Sök filer i projektet"]', 'Koksritning')
  await aria('Förhandsvisa Koksritning-A.pdf'); await previewFile('Koksritning-A.pdf')
  assert.equal(await previewPosition(), 'Fil 1 / 2')
  await aria('Nästa fil'); await previewFile('Koksritning-B.pdf')
  assert.equal(await disabled('Nästa fil'), true)
  await closePreview()
  await page.focus('[aria-label="Sök filer i projektet"]'); await page.keyboard.down('Control'); await page.keyboard.press('a'); await page.keyboard.up('Control'); await page.keyboard.press('Backspace')
  await click('Ny mapp'); await page.type('dialog input', 'Ritningar'); await click('Spara', 'dialog button')
  await page.waitForSelector('nav [aria-current="location"]'); await click('Alla mappar', 'nav button')
  await revision('Koksritning-A.pdf', 'A'); await revision('Koksritning-B.pdf', 'B')
  assert.equal(await page.$eval('.gnf-current', el => el.closest('tr').innerText.includes('Koksritning-B.pdf')), true)
  await aria('Mer för Koksritning-B.pdf'); await click('Flytta till mapp')
  await page.select('dialog select', index.folders[0].id); await click('Spara', 'dialog button')
  await click('Ritningar'); await page.waitForSelector('[aria-label="Förhandsvisa Koksritning-B.pdf"]')
  await aria('Förhandsvisa Koksritning-B.pdf'); await page.waitForFunction(() => {
    const canvas = document.querySelector('dialog canvas')
    return canvas && canvas.width > 0 && canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data.some((value, i) => i % 4 === 3 && value > 0)
  })
  assert.equal(await previewPosition(), 'Fil 1 / 1')
  assert.equal(await disabled('Föregående fil'), true)
  assert.equal(await disabled('Nästa fil'), true)
  await page.screenshot({ path: resolve(output, 'pdf-desktop.png') })
  await closePreview()
  await page.reload({ waitUntil: 'networkidle0' }); await click('Aktuella ritningar')
  assert.equal((await rows()).length, 1); assert.ok((await rows())[0].includes('Koksritning-B.pdf'))
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
  await click('Aktuella ritningar', 'button[aria-pressed=false]')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  assert.ok(await page.$eval('.gnf th:first-child', el => el.getBoundingClientRect().width > 220))
  await page.screenshot({ path: resolve(output, 'list-mobile.png') })
  await aria('Förhandsvisa Koksritning-B.pdf'); await pdfPage('Koksritning-B.pdf, sida 1 av 2')
  assert.equal(await previewPosition(), 'Fil 1 / 1')
  assert.ok(await page.$eval('dialog', el => el.scrollWidth <= el.clientWidth + 1))
  await page.screenshot({ path: resolve(output, 'pdf-mobile.png') })
  await closePreview()
  await page.setViewport({ width: 320, height: 820, isMobile: true, hasTouch: true })
  await page.waitForFunction(() => document.querySelector('.gizmo-project-menu-toggle')?.getAttribute('aria-expanded') === 'false')
  await page.click(toggleMenu)
  await page.waitForSelector(section('filePilot'), { visible: true })
  await page.click(section('work'))
  await page.waitForSelector(section('filePilot'), { hidden: true })
  await page.waitForSelector('.gizmo-work-margin', { visible: true })
  assert.deepEqual(await workMargin(), ['157,50 kr', '13 %', 'Preliminärt'])
  assert.deepEqual(await workMargin('.gizmo-work-total .gizmo-work-margin'), ['157,50 kr', '13 %'])
  assert.equal(await page.$eval('.gizmo-work-margin-label', el => el.getBoundingClientRect().height > 10), true)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await page.screenshot({ path: resolve(output, 'work-margin-mobile.png') })
  await page.click(toggleMenu)
  await page.click(section('files'))
  await page.waitForSelector('.gnf', { visible: true })
  await page.click('.gnf-upload-toggle')
  await page.waitForSelector('.gnf-upload-panel', { visible: true })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  assert.equal(await page.$eval('.gnf-upload-recipients input', el => el.checked), false)
  assert.equal(await page.$eval('.gnf-upload-options select', el => el.value), '')
  await page.screenshot({ path: resolve(output, 'upload-mobile.png') })
  await page.keyboard.press('Escape')
  await page.waitForSelector('.gnf-upload-panel', { hidden: true })
  await page.setViewport({ width: 1280, height: 850 })
  await click('Ritningar')
  await page.click('.gnf-upload-toggle')
  await page.click('.gnf-upload-recipients input')
  await page.select('.gnf-upload-options select', itemId)
  const drop = names => page.$eval('.gnf-pick-files', (el, names) => {
    const dataTransfer = new DataTransfer()
    for (const name of names) dataTransfer.items.add(new File(['fixture'], name, { type: 'application/pdf' }))
    el.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }))
  }, names)
  await drop(['Fiktiv-1.pdf', 'Fiktiv-2.pdf'])
  await page.waitForSelector('.gnf-upload-panel', { hidden: true })
  await page.waitForSelector('[aria-label="Förhandsvisa Fiktiv-2.pdf"]', { visible: true })
  assert.deepEqual(uploadCalls.map(call => [call.fileName, call.itemId, call.participantIds]), [['Fiktiv-1.pdf', itemId, [participantId]], ['Fiktiv-2.pdf', itemId, [participantId]]])
  assert.equal(index.files.filter(file => file.folder_id === index.folders[0].id).length, 3)
  await page.click('.gnf-upload-toggle')
  await page.waitForSelector('.gnf-upload-panel', { visible: true })
  assert.equal(await page.$eval('.gnf-upload-recipients input', el => el.checked), false)
  assert.equal(await page.$eval('.gnf-upload-options select', el => el.value), '')
  await drop(['Endast-internt.pdf'])
  await page.waitForSelector('[aria-label="Förhandsvisa Endast-internt.pdf"]', { visible: true })
  assert.deepEqual(uploadCalls.at(-1).participantIds, [])
  assert.equal(uploadCalls.at(-1).itemId, null)
  assert.deepEqual(errors, [])
  console.log('Godkänt: kalkylmarginal på dator och mobil, projektmeny, sparskydd, uppladdning, fil- och PDF-bläddring, sortering, sökning och revisioner.')
} finally {
  await browser?.close()
  server.closeAllConnections(); server.close()
}
