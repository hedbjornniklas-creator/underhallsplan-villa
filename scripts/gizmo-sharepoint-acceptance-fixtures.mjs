import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { PDFDocument, rgb, StandardFonts } from 'pdf-lib'
import sharp from 'sharp'

const directory = process.argv[2]
if (!directory) throw Error('Pass the dedicated acceptance output directory')
await mkdir(directory, { recursive: true })

const pdf = await PDFDocument.create()
const page = pdf.addPage([600, 400])
const font = await pdf.embedFont(StandardFonts.HelveticaBold)
page.drawText('Gizmo | Fiktiv testritning', { x: 30, y: 352, size: 25, font, color: rgb(0.13, 0.3, 0.28) })
page.drawText('Testfil utan projektuppgifter', { x: 30, y: 320, size: 13, font })
page.drawRectangle({ x: 30, y: 38, width: 540, height: 245, borderColor: rgb(0.13, 0.3, 0.28), borderWidth: 3 })
page.drawLine({ start: { x: 345, y: 38 }, end: { x: 345, y: 283 }, thickness: 3 })
page.drawText('A', { x: 160, y: 140, size: 36, font })
page.drawText('B', { x: 430, y: 140, size: 36, font })

// Incompressible synthetic pixels force multiple upload fragments without personal data.
const width = 2700, height = 1450, pixels = Buffer.alloc(width * height * 3)
let state = 0x5a192df4
for (let index = 0; index < pixels.length; index++) {
  state ^= state << 13
  state ^= state >>> 17
  state ^= state << 5
  pixels[index] = state & 255
}
const noise = await sharp(pixels, { raw: { width, height, channels: 3 } }).png().toBuffer()
pdf.addPage([600, 400]).drawImage(await pdf.embedPng(noise), { x: 30, y: 55, width: 540, height: 290 })
pdf.setCreationDate(new Date('2026-12-04T00:00:00Z'))
pdf.setModificationDate(new Date('2026-12-04T00:00:00Z'))

const image = await sharp(Buffer.from(`<svg width="800" height="500" xmlns="http://www.w3.org/2000/svg">
  <rect width="800" height="500" fill="#eff2f0"/><path d="M50 390h700V110H50z M425 110v280 M50 255h375" fill="none" stroke="#2c615b" stroke-width="8"/>
  <path d="M95 300h270v55H95z M485 170h200v170H485z" fill="#e0ac49"/>
</svg>`)).jpeg({ quality: 87 }).toBuffer()

for (const [name, bytes] of [['Gizmo-test-ritning-20261204.pdf', Buffer.from(await pdf.save())], ['Gizmo-test-bild-20261204.jpg', image]]) {
  const file = resolve(directory, name)
  try { await writeFile(file, bytes, { flag: 'wx' }) }
  catch (error) {
    if (error.code !== 'EEXIST' || !(await readFile(file)).equals(bytes)) throw error
  }
  console.log(`${name}: ${bytes.length} bytes, SHA-256 ${createHash('sha256').update(bytes).digest('hex')}`)
}
