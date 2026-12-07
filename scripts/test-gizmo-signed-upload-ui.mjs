import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { resolve, join } from 'node:path'
import postcss from 'postcss'
import tailwind from '@tailwindcss/postcss'
import puppeteer from 'puppeteer-core'
import JSZip from 'jszip'
import { PDFDocument } from 'pdf-lib'
import { syncPdfJsAssets } from './sync-pdfjs-assets.mjs'
const require = createRequire(import.meta.url), { webpack } = require('next/dist/compiled/webpack/webpack')
const output=resolve('tmp/gizmo-signed-upload-ui'), evidence=join(output,'screenshots')
await mkdir(output,{recursive:true}); await mkdir(evidence,{recursive:true});const downloads=await mkdtemp(join(output,'downloads-'))
await new Promise((done,fail)=>webpack({mode:'development',devtool:false,plugins:[new webpack.DefinePlugin({'process.env':JSON.stringify({NODE_ENV:'development'})}), new webpack.optimize.LimitChunkCountPlugin({maxChunks:1})],entry:resolve('test/fixtures/gizmo-signed-upload-view.tsx'),output:{path:output,filename:'view.js'},resolve:{extensions:['.tsx','.ts','.js'],alias:{'next/image$':resolve('test/helpers/fixture-next-image.tsx'),'@/lib/supabaseClient$':resolve('test/helpers/gizmo-upload-storage-stub.ts'),'@':resolve('src')}},module:{rules:[{test:/\.tsx?$/,exclude:/node_modules/,use:resolve('test/helpers/transpile-loader.mjs')},{test:/\.css$/,type:'asset/source'}]}},(error,stats)=>error||stats.hasErrors()?fail(error||Error(stats.toString('errors-only'))):done()))
const source=(await readFile('src/app/globals.css','utf8')).replace('@import "tailwindcss";','@import "tailwindcss" source(none);\n@source "../components/tasks";')
const globalCss=(await postcss([tailwind()]).process(source,{from:resolve('src/app/globals.css')})).css
let css=globalCss
for(const name of ['uppdrag-theme','project-questions','project-save-protection','task-attachment-drop-zone','project-file-library','supplier-invoice-pdf-preview'])
  css+='\n'+await readFile(`src/components/tasks/${name}.css`,'utf8')
const script=await readFile(join(output,'view.js')), photo=await readFile('public/landing/renovering-editorial-v2.png'),font=await readFile('public/uppdrag/brand/manrope.ttf')
const pdf=Buffer.alloc(11_487_242,32);pdf.write('%PDF-1.4\n% Synthetic upload fixture, not a real agreement\n')
await writeFile(join(output,'Fiktivt-signerat.pdf'),pdf);await writeFile(join(output,'Ritning.pdf'),pdf.subarray(0,500));await writeFile(join(output,'photo.png'),photo);await writeFile(join(output,'retry.jpg'),photo)
const combined=await PDFDocument.create();combined.addPage().drawText('Fiktivt bilageprov', {x:46,y:720});combined.addPage()
const printBytes=Buffer.from(await combined.save()), zip=new JSZip()
zip.file('Fiktivt avtal.pdf',printBytes);zip.file('Bilagor/Fiktiv ritning.pdf',printBytes)
const zipBytes=await zip.generateAsync({type:'nodebuffer'})
const assets=await syncPdfJsAssets(), version=require('pdfjs-dist/package.json').version
let printAttempts=0
const server=createServer((req,res)=>{
  const url=new URL(req.url,'http://localhost'), path=url.pathname
  res.setHeader('Cache-Control','no-store')
  if(path==='/view.js'){res.setHeader('Content-Type','text/javascript');res.end(script)}
  else if(path==='/style.css'){res.setHeader('Content-Type','text/css');res.end(css)}
  else if(path==='/fixture-question.pdf'){res.setHeader('Content-Type','application/pdf');res.end(printBytes)}
  else if(path.startsWith(`/vendor/pdfjs/${version}/`)){
    const asset=path.slice(`/vendor/pdfjs/${version}/`.length)
    if(!/^(?:(?:cmaps|standard_fonts|wasm)\/)?[\w-]+(?:\.[\w-]+)+$/.test(asset)){res.writeHead(404).end();return}
    res.setHeader('Content-Type',asset.endsWith('.mjs')?'text/javascript':'application/octet-stream')
    void readFile(resolve(assets,asset)).then(data=>res.end(data),()=>res.writeHead(404).end())
  }
  else if(path.includes('/contract-signing/')&&path.endsWith('/pdf')){
    const format=url.searchParams.get('format'), packageFiles=format==='zip'
    if(format==='print'&&++printAttempts===1){res.writeHead(409,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify({error:'En bilaga är inte en PDF.'}));return}
    const name=packageFiles?'Avtal för signering.zip':'Avtal för signering.pdf'
    res.setHeader('Content-Type',packageFiles?'application/zip':'application/pdf')
    res.setHeader('Content-Disposition',"attachment; filename*=UTF-8''"+encodeURIComponent(name))
    res.end(packageFiles?zipBytes:printBytes)
  }
  else if(path==='/fixture-photo.png'||path.includes('/attachments/')){res.setHeader('Content-Type','image/png');res.end(photo)}
  else if(path==='/uppdrag/brand/manrope.ttf'){res.setHeader('Content-Type','font/ttf');res.end(font)}
  else{res.setHeader('Content-Type','text/html; charset=utf-8');res.end('<!doctype html><html lang="sv"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Gizmo - isolerat uppladdningstest</title><link rel="stylesheet" href="/style.css"><div id="root"></div><script src="/view.js"></script></html>')}
})
await new Promise(done=>server.listen(0,'127.0.0.1',done));const base=`http://127.0.0.1:${server.address().port}`
let browser
try {
  browser=await puppeteer.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true})
  const page=await browser.newPage(),errors=[],external=[]
  page.on('pageerror',error=>errors.push(error.message));page.on('dialog',dialog=>void dialog.dismiss())
  await page.setRequestInterception(true);page.on('request',request=>{if(!request.url().startsWith(base)&&!request.url().startsWith('blob:')&&!request.url().startsWith('data:')){external.push(request.url());void request.abort()}else void request.continue()})
  const click=async label=>{for(const node of await page.$$('button,summary'))if(await node.evaluate((node,label)=>node.textContent.trim()===label,label)){await node.click();return}throw Error(`Missing control: ${label}`)}
  const waitText=text=>page.waitForFunction(text=>document.body.innerText.includes(text),{},text)
  const overflow=()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)
  await page.setViewport({width:1280,height:900});await page.goto(base);await page.waitForSelector('[aria-label="Underskriven avtalskopia"]')
  assert.equal((await page.$$('a[href*="?task="]')).length,0)
  const session=await page.createCDPSession();await session.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads})
  const readDownload=async name=>{
    for(let i=0;i<60;i++){if((await readdir(downloads)).includes(name))return readFile(join(downloads,name));await new Promise(resolve=>setTimeout(resolve,150))}
    throw Error(`Missing download: ${name}`)
  }
  await click('Hämta PDF för signering');await waitText('En bilaga är inte en PDF.')
  await click('Hämta avtal och bilagor (ZIP)')
  assert.deepEqual(await readDownload('Avtal för signering.zip'),zipBytes)
  await click('Hämta PDF för signering')
  assert.deepEqual(await readDownload('Avtal för signering.pdf'),printBytes)
  await click('Fler åtgärder');await click('Öppna för redigering');assert.equal(await page.$eval('[role="alert"] button',node=>node.disabled),true)
  await click('Avbryt')
  await page.screenshot({path:join(evidence,'contract-before-upload-desktop.png'),fullPage:true})
  const fileInput=await page.$('input[type=file][aria-label="Välj signerad PDF-fil"]');await fileInput.uploadFile(join(output,'Fiktivt-signerat.pdf'))
  await click('Frågor och beslut');await page.waitForSelector('[aria-labelledby="gizmo-save-warning-title"]');await click('Stanna kvar')
  await page.click('[aria-label="Underskriven avtalskopia"] input[type=checkbox]');await click('Registrera underskriven kopia');await waitText('Hämta underskriven kopia')
  assert.equal(await page.evaluate(()=>window.gizmoFixture.stats().completeCalls),1)
  assert.equal(await page.evaluate(()=>window.gizmoFixture.stats().newDrafts),0)
  assert.ok(await overflow());await page.screenshot({path:join(evidence,'contract-desktop.png'),fullPage:true})
  await page.setViewport({width:390,height:844});assert.ok(await overflow());await page.screenshot({path:join(evidence,'contract-mobile.png'),fullPage:true})
  await click('Frågor och beslut');await waitText('Interna projektuppgifter');await waitText('Klar · Underskriven kopia registrerad')
  await page.click('.gizmo-question-open');await page.waitForSelector('input[multiple]')
  await page.$eval('.gizmo-question-drop-zone', (zone) => {
    const transfer = new DataTransfer()
    transfer.items.add(new File(['fixture'], 'Ritning.pdf', { type: 'application/pdf' }))
    transfer.items.add(new File(['fixture'], 'photo.png', { type: 'image/png' }))
    transfer.items.add(new File(['fixture'], 'retry.jpg', { type: 'image/jpeg' }))
    zone.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: transfer }))
    zone.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }))
  })
  await waitText('2 av 3 filer bifogade');await waitText('Försök igen med misslyckade filer')
  assert.equal(await page.evaluate(()=>window.gizmoFixture.stats().attached.length),2)
  await page.evaluate(()=>window.gizmoFixture.allowRetry());await click('Försök igen med misslyckade filer');await waitText('3 av 3 filer bifogade')
  assert.equal(await page.evaluate(()=>window.gizmoFixture.stats().attached.length),3)
  assert.equal(await page.evaluate(()=>window.gizmoFixture.stats().uploadCalls),5,'one signed PDF, three initial files and one retry')
  assert.ok(await overflow());await page.screenshot({path:join(evidence,'question-multiple-mobile.png'),fullPage:true})
  const checkPdf = async () => {
    await page.click('[aria-label="Förhandsvisa Ritning.pdf"]')
    await page.waitForSelector('dialog[open] canvas[aria-busy="false"]')
    assert.ok(await page.$eval('dialog[open] canvas', canvas => {
      const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
      return pixels.some((channel, i) => i % 4 === 0 && channel < 180 && pixels[i+3] > 0)
    }))
    assert.ok(await overflow());await page.keyboard.press('Escape')
    await page.waitForSelector('dialog[open]', {hidden:true})
    assert.ok(await page.$('[aria-label="Stäng fråga"]'),'Escape closes the PDF, not the question')
  }
  await checkPdf()
  await page.click('[aria-label="Granska photo.png"]');await waitText('Ladda ned bild')
  await page.waitForFunction(()=>{const image=document.querySelector('[aria-label="Granska bild"] img');return image?.complete&&image.naturalWidth>0})
  await page.evaluate(()=>window.gizmoFixture.failNextDownload());await click('Ladda ned bild');await waitText('Bilden kunde inte laddas ned.')
  await click('Ladda ned bild')
  for(let i=0;i<40;i++){if((await readdir(downloads)).includes('photo.png'))break;await new Promise(resolve=>setTimeout(resolve,150))}
  assert.equal(createHash('sha256').update(await readFile(join(downloads,'photo.png'))).digest('hex'),createHash('sha256').update(photo).digest('hex'))
  assert.ok(await overflow());await page.screenshot({path:join(evidence,'image-download-mobile.png'),fullPage:true})
  await page.setViewport({width:1280,height:900});await page.screenshot({path:join(evidence,'image-download-desktop.png'),fullPage:true})
  await page.click('[aria-label="Stäng bild"]')
  await page.waitForSelector('[aria-label="Granska bild"]', {hidden:true})
  await checkPdf()
  assert.deepEqual(errors,[]);assert.deepEqual(external,[])
  console.log(JSON.stringify({passed:true,checks:['complete signing PDF and ZIP with Swedish download names','locked version retained','reopening requires unsigned confirmation','11.5 MB direct upload','selected file navigation protection','local project task','multiple files via drag and drop','partial failure and retry','original image bytes and filename downloaded','PDF renders on desktop and mobile','no horizontal overflow or external traffic'],screenshots:evidence},null,2))
} finally {await browser?.close();server.closeAllConnections();await new Promise(done=>server.close(done))}
