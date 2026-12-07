import { createHash } from 'node:crypto'
import JSZip from 'jszip'
// @ts-expect-error Explicit extensions support the shared Node PDF test runner.
import { appendPdfDocuments } from '../pdf/appendPages.ts'
// @ts-expect-error Explicit extensions support the shared Node PDF test runner.
import { HF17_TERMS } from './standardContractTerms.ts'
import type { SigningExportFormat } from './contractSigning'
import type { CustomerOfferFile, CustomerOfferSnapshot } from './customerOffers'

const maxExportBytes = 50_000_000
export async function buildSigningExport<T extends CustomerOfferFile>(
  base: { bytes: Buffer; fileName: string },
  snapshot: Pick<CustomerOfferSnapshot, 'contractForm' | 'termsAttachmentId'>,
  files: readonly T[],
  load: (file: T) => Promise<Buffer>,
  format: SigningExportFormat,
) {
  const requiresTerms = snapshot.contractForm === 'hf17' || snapshot.contractForm === 'abs18'
  if (requiresTerms && !files.some(file => file.id === snapshot.termsAttachmentId && file.contentType === 'application/pdf'))
    throw new Error('CUSTOMER_OFFER_EXPORT_TERMS')
  if (!files.length) return { ...base, contentType: 'application/pdf' }
  if (format === 'print' && files.some(file => file.contentType !== 'application/pdf'))
    throw new Error('CUSTOMER_OFFER_EXPORT_FILE_TYPE')
  if (files.some(file => !Number.isSafeInteger(file.fileSizeBytes) || file.fileSizeBytes < 1) ||
      files.reduce((total, file) => total + file.fileSizeBytes, base.bytes.length) > maxExportBytes)
    throw new Error('CUSTOMER_OFFER_PDF_LIMIT')

  const selected = []
  for (const file of files) {
    const bytes = await load(file)
    if (bytes.length !== file.fileSizeBytes) throw new Error('CUSTOMER_OFFER_EXPORT_FILES')
    const hf17 = snapshot.contractForm === 'hf17' && file.id === snapshot.termsAttachmentId
    // The pinned original contains a blank contract form before the actual conditions.
    if (hf17 && format === 'print' && createHash('sha256').update(bytes).digest('hex') !== HF17_TERMS.sha256)
      throw new Error('CUSTOMER_OFFER_EXPORT_TERMS')
    selected.push({ file, bytes, ...(hf17 ? { indices: HF17_TERMS.termsPageIndices } : {}) })
  }
  if (format === 'zip') {
    const zip = new JSZip()
    zip.file(base.fileName, base.bytes)
    selected.forEach(({ file, bytes }, index) => {
      const name = file.fileName.replace(/[\p{C}<>:"/\\|?*]/gu, '_').replace(/[ .]+$/g, '') || 'Bilaga'
      zip.file(`Bilagor/${String(index + 1).padStart(2, '0')} - ${name}`, bytes)
    })
    return { bytes: await zip.generateAsync({ type: 'nodebuffer' }), fileName: base.fileName.replace(/\.pdf$/i, '.zip'), contentType: 'application/zip' }
  }
  let bytes: Buffer
  try { bytes = await appendPdfDocuments(base.bytes, selected) }
  catch { throw new Error('CUSTOMER_OFFER_EXPORT_FILES') }
  if (bytes.length > maxExportBytes) throw new Error('CUSTOMER_OFFER_PDF_LIMIT')
  return { bytes, fileName: base.fileName, contentType: 'application/pdf' }
}
