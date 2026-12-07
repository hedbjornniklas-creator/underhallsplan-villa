import test from 'node:test'
import assert from 'node:assert/strict'
import { PDFDocument } from 'pdf-lib'
import JSZip from 'jszip'
import { buildSigningExport } from '../src/lib/action-cases/contractSigningExport.ts'
import { signingExportStream } from '../src/lib/action-cases/contractSigning.ts'

async function samplePage(width) {
  const pdf = await PDFDocument.create()
  pdf.addPage([width, 800])
  return Buffer.from(await pdf.save())
}
const file = (id, fileName, contentType, bytes) => ({ id, fileName, contentType, fileSizeBytes: bytes.length, bytes })
const custom = { contractForm: 'custom', termsAttachmentId: null }

test('print export retains every selected PDF page in the saved order', async () => {
  const base = { bytes: await samplePage(400), fileName: 'Avtal för signering.pdf' }
  const files = [file('a', 'Ritning.pdf', 'application/pdf', await samplePage(500)), file('b', 'Offert.pdf', 'application/pdf', await samplePage(600))]
  const result = await buildSigningExport(base, custom, files, async f => f.bytes, 'print')
  assert.equal(result.fileName, base.fileName)
  assert.deepEqual((await PDFDocument.load(result.bytes)).getPages().map(p => p.getWidth()), [400, 500, 600])
  assert.equal((await PDFDocument.load(base.bytes)).getPageCount(), 1)
  await assert.rejects(buildSigningExport(base, custom, files, async () => Buffer.alloc(0), 'print'), /EXPORT_FILES/)
  await assert.rejects(buildSigningExport(base, { contractForm: 'hf17', termsAttachmentId: null }, files, async f => f.bytes, 'print'), /EXPORT_TERMS/)
})

test('non-PDF attachments stop the print export but keep original bytes and safe unique names in ZIP', async () => {
  const base = { bytes: await samplePage(400), fileName: 'Avtal för signering.pdf' }
  const files = [file('a', '../Mängder.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', Buffer.from('original A')),
    file('b', '../Mängder.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', Buffer.from('original B'))]
  await assert.rejects(buildSigningExport(base, custom, files, async f => f.bytes, 'print'), /EXPORT_FILE_TYPE/)
  const result = await buildSigningExport(base, custom, files, async f => f.bytes, 'zip')
  const zip = await JSZip.loadAsync(result.bytes)
  assert.equal(result.fileName, 'Avtal för signering.zip')
  assert.deepEqual(await zip.file(base.fileName).async('nodebuffer'), base.bytes)
  assert.deepEqual(await zip.file('Bilagor/01 - .._Mängder.xlsx').async('nodebuffer'), files[0].bytes)
  assert.deepEqual(await zip.file('Bilagor/02 - .._Mängder.xlsx').async('nodebuffer'), files[1].bytes)
})

test('streamed bundle preserves downloads above the buffered response size', async () => {
  const sample = Buffer.alloc(5_000_001, 0x7f)
  sample[sample.length - 1] = 0xfe
  assert.deepEqual(Buffer.from(await new Response(signingExportStream(sample)).arrayBuffer()), sample)
})
