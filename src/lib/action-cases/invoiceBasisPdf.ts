import { createElement as h } from 'react'
import { join } from 'node:path'
import { Document, Font, Page, StyleSheet, Text, View, type DocumentProps } from '@react-pdf/renderer'
import { PDFDocument, StandardFonts, radians, rgb, type PDFFont, type PDFPage } from 'pdf-lib'
import { createHash } from 'node:crypto'
import sharp from 'sharp'
// @ts-expect-error Shared with Node strip-types PDF tests.
import { renderPdfDocument } from '../pdf/renderDocument.ts'
// @ts-expect-error Shared with Node strip-types PDF tests.
import { invoiceBasisTotals } from './projectCompletion.ts'
import type { InvoiceBasisRecord } from './projectCompletion'
// @ts-expect-error Shared with Node strip-types PDF tests.
import { billingRound, billingTotals, type BillingLineDetails, type BillingRate } from './billingFlow.ts'

let registered = false
const money = (ore: number) => `${(ore / 100).toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} kr`
const s = StyleSheet.create({
  page: { paddingTop: 54, paddingHorizontal: 40, paddingBottom: 52, fontFamily: 'InvoiceManrope', fontSize: 9.5, lineHeight: 1.4, color: '#252A2D' },
  top: { borderTopWidth: 5, borderTopColor: '#F2D76A', paddingTop: 12, marginBottom: 16 },
  title: { fontSize: 21, lineHeight: 1.25, fontWeight: 700, marginBottom: 6 }, meta: { fontSize: 9, color: '#596368', marginTop: 5 },
  parties: { flexDirection: 'row', marginBottom: 18 }, party: { width: '50%', paddingRight: 16 },
  label: { fontWeight: 700, marginBottom: 5 }, row: { flexDirection: 'row', borderBottomWidth: 0.7, borderBottomColor: '#AEB8B9' },
  header: { backgroundColor: '#EDF1F1', fontWeight: 600 }, cell: { padding: '6 4', fontSize: 8.5 },
  priceCell: { padding: '6 3', justifyContent: 'center', fontSize: 8.5 },
  feeCell: { justifyContent: 'center', fontSize: 8.5, borderColor: '#C7D2D3', borderLeftWidth: 0.55, borderRightWidth: 0.55 },
  feeHeading: { fontWeight: 700, textAlign: 'center', paddingVertical: 3, borderBottomWidth: 0.55, borderBottomColor: '#BBC9CA' },
  feeAmount: { fontWeight: 700, borderLeftWidth: 0.55, borderLeftColor: '#C7D2D3' },
  summary: { marginTop: 14, padding: 10, backgroundColor: '#FCF7E8' },
  total: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 },
  note: { marginTop: 16 }, footer: { position: 'absolute', bottom: 23, left: 40, right: 40, height: 14, fontSize: 7, lineHeight: 1.2, color: '#596368' },
  continuation: { position: 'absolute', top: 22, left: 40, right: 40, height: 16, fontSize: 8, lineHeight: 1.2, color: '#596368' },
})
const columnAmount = (ore: number) => money(ore).replace(/ kr$/, '')
const percent = (bps: number) => (bps / 100).toLocaleString('sv-SE', { maximumFractionDigits: 2 }) + ' %'

// Round VAT per rate, just like the totals, and distribute the rounding across the rows.
export function invoiceGrossAmounts(lines: { netOre: number; vatRate: BillingRate }[]) {
  const buckets = new Map<BillingRate, { net: number; vat: number }>()
  return lines.map(({ netOre, vatRate }) => {
    const previous = buckets.get(vatRate) ?? { net: 0, vat: 0 }
    const net = previous.net + netOre
    const vat = billingRound(BigInt(net) * BigInt(vatRate), BigInt(100))
    buckets.set(vatRate, { net, vat })
    return netOre + vat - previous.vat
  })
}

type FeeCell = { rate: string; amount: string }

function renderFeeCell(fee: FeeCell, width: string, header: boolean) {
  const field = { textAlign: 'right' as const, paddingHorizontal: 4, paddingVertical: header ? 3 : 2, fontSize: header ? 8 : 8.5 }
  return h(View, { key: 'fee', style: [s.feeCell, { width }] },
    header ? h(Text, { style: s.feeHeading }, 'Entreprenörsarvode') : null,
    h(View, { style: { flexDirection: 'row', alignItems: 'center' } },
      h(Text, { style: [field, { width: '30%' }] }, fee.rate),
      h(Text, { style: [field, s.feeAmount, { width: '70%' }] }, fee.amount)))
}

export function invoicePriceCells(description: string, net: number, vat: number, details: BillingLineDetails = {}, gross = net + billingRound(BigInt(net) * BigInt(vat), BigInt(100))) {
  const { price, supplierLabel, partial } = details
  const generic = /^leverantörsfaktura från fortnox[.]?$/i.test(description.trim())
  const lines = [supplierLabel?.replace(' · Faktura ', '\nFaktura '), supplierLabel && (generic || description.startsWith(supplierLabel.split(' · Faktura ')[0] + ' / ')) ? '' : description]
  if (partial) lines.push('Delbelopp')
  if (price?.roundingOre) lines.push('Öresutjämning: ' + money(price.roundingOre))
  const discount = price?.discountOre ? (price.discountBps ? percent(price.discountBps) + '\n' : '') + columnAmount(-price.discountOre) : ''
  const fee = price && price.markupBps !== null
    ? { rate: percent(price.markupBps), amount: money(price.feeOre) }
    : { rate: '', amount: '' }
  return [lines.filter(Boolean).join('\n'), '1 post', columnAmount(price?.baseOre ?? net), discount, fee, vat + ' %', columnAmount(gross)]
}

export async function renderInvoiceBasisPdf(record: InvoiceBasisRecord, projectTitle: string, vatByRate = false, details: BillingLineDetails[] = []): Promise<Buffer> {
  if (!registered) {
    Font.register({ family: 'InvoiceManrope', fonts: [400, 600, 700].map(fontWeight => ({ src: join(process.cwd(), 'public/uppdrag/brand/pdf', `Manrope-${fontWeight}.ttf`), fontWeight })) })
    registered = true
  }
  const b = record.body, totals = invoiceBasisTotals(b)
  // Only the new billing workflow opts in; historical manual bases retain their calculation.
  if (!totals.complete) throw new Error('PROJECT_ADMIN_PDF_INCOMPLETE')
  const amounts = totals.lines.map(l => ({ netOre: l.netOre!, vatRate: l.vatRate as BillingRate }))
  if (vatByRate) Object.assign(totals, billingTotals(amounts))
  const gross = vatByRate ? invoiceGrossAmounts(amounts) : totals.lines.map(l => l.netOre! + l.vatOre!)
  const detailed = details.some(d => d.price || d.supplierLabel || d.partial)
  const hasDiscount = totals.lines.some((_, i) => (details[i]?.price?.discountOre ?? 0) !== 0)
  const widths = !detailed ? ['39%', '10%', '9%', '17%', '7%', '18%']
    : hasDiscount ? ['24.5%', '7%', '12%', '12%', '25%', '6.5%', '13%']
    : ['27%', '8%', '14%', null, '27%', '8%', '16%']
  const row = (cells: (string | FeeCell)[], key: string, header = false) => h(View, {
    key, style: header ? [s.row, s.header] : s.row, wrap: false, ...(header ? { minPresenceAhead: 32 } : {}),
  }, ...cells.map((value, i) => {
    const width = widths[i]
    if (!width) return null
    if (typeof value !== 'string') return renderFeeCell(value, width, header)
    const textAlign = i > 0 ? 'right' : 'left'
    if (!detailed) return h(Text, { key: i, style: [s.cell, { width, textAlign }] }, value)
    return h(View, { key: i, style: [s.priceCell, { width }] }, h(Text, { style: { textAlign } }, value))
  }))
  const document = h(Document, { title: b.title, author: b.issuer.split('\n')[0], language: 'sv-SE' } as DocumentProps,
    h(Page, { size: 'A4', style: s.page },
      h(Text, { style: s.continuation, fixed: true }, `${b.title} / ${b.date}`),
      h(View, { style: s.top }, h(Text, { style: s.title }, b.title), h(Text, { style: s.meta }, `${projectTitle} / ${b.date}`), b.period ? h(Text, { style: s.meta }, `Period: ${b.period}`) : null),
      h(View, { style: s.parties }, h(View, { style: s.party }, h(Text, { style: s.label }, 'Avsändare'), h(Text, {}, b.issuer)), h(View, { style: s.party }, h(Text, { style: s.label }, 'Fakturakund'), h(Text, {}, b.recipient))),
      detailed ? h(Text, { style: s.label }, 'Belopp i kronor') : null,
      row(detailed ? ['Beskrivning', 'Antal', 'À-pris\nexkl. moms', 'Rabatt\nexkl. moms', { rate: 'Sats', amount: 'Belopp exkl. moms' }, 'Moms', 'Kundpris\ninkl. moms']
        : ['Beskrivning', 'Antal', 'Enhet', 'À-pris\nexkl. moms', 'Moms', 'Kundpris\ninkl. moms'], 'head', true),
      ...totals.lines.map((l, i) => row(detailed ? invoicePriceCells(l.description, l.netOre!, l.vatRate, details[i], gross[i])
        : [l.description, l.quantity!.toLocaleString('sv-SE'), l.unit, money(l.unitPriceOre!), `${l.vatRate} %`, money(gross[i])], l.id)),
      h(View, { style: s.summary, wrap: false }, ...[['Summa exklusive moms', totals.netOre], ['Moms', totals.vatOre], ['Summa inklusive moms', totals.grossOre]].map(([label, amount]) =>
        h(View, { style: s.total, key: String(label) }, h(Text, {}, String(label)), h(Text, { style: s.label }, money(Number(amount)))))),
      b.note ? h(Text, { style: s.note }, b.note) : null,
      h(Text, { style: s.footer, fixed: true }, `Underlag ${record.id} / version ${record.revision}`)))
  const pdf = await PDFDocument.load(await renderPdfDocument(document))
  const font = await pdf.embedFont(StandardFonts.Helvetica), pages = pdf.getPages()
  pages.forEach((page, i) => page.drawText(`Sida ${i + 1} av ${pages.length}`, { x: page.getWidth() - 94, y: 26, size: 8, font, color: rgb(0.35, 0.39, 0.41) }))
  return Buffer.from(await pdf.save())
}

function watermarkAttachment(page: PDFPage, font: PDFFont) {
  const label = 'BILAGA - BILAGA - BILAGA - BILAGA'
  const crop = page.getCropBox(), media = page.getMediaBox()
  const left = Math.max(crop.x, media.x), bottom = Math.max(crop.y, media.y)
  const width = Math.min(crop.x + crop.width, media.x + media.width) - left
  const height = Math.min(crop.y + crop.height, media.y + media.height) - bottom
  if (!(width > 0 && height > 0)) throw new Error('BILLING_ORIGINAL_INVALID')

  // PDF viewers rotate the page clockwise. Fit the mark in the visible area, including scanned landscape pages.
  const rotation = page.getRotation().angle
  const slope = rotation % 180 === 0 ? Math.atan2(height, width) : Math.atan2(width, height)
  const angle = rotation * Math.PI / 180 + slope * 0.65
  const cos = Math.cos(angle), sin = Math.sin(angle)
  const w = font.widthOfTextAtSize(label, 1), h = font.heightAtSize(1, { descender: false })
  const size = 0.92 * Math.min(width / (w * Math.abs(cos) + h * Math.abs(sin)), height / (w * Math.abs(sin) + h * Math.abs(cos)))
  page.drawText(label, {
    font, size, rotate: radians(angle), color: rgb(0.72, 0.08, 0.09), opacity: 0.3,
    x: left + (width - size * (w * cos - h * sin)) / 2,
    y: bottom + (height - size * (w * sin + h * cos)) / 2,
  })
}

export async function appendInvoiceOriginals(basis: Buffer, files: { download: () => Promise<{ bytes: Uint8Array; contentType: string }> }[]) {
  const pdf = await PDFDocument.load(basis)
  const basisPages = pdf.getPageCount()
  const seen = new Set<string>()
  let pages = 0
  for (const file of files) {
    try {
      const { bytes, contentType } = await file.download()
      const digest = createHash('sha256').update(bytes).digest('hex')
      if (seen.has(digest)) continue
      seen.add(digest)
      if (contentType === 'application/pdf') {
        const source = await PDFDocument.load(bytes)
        if (!source.getPageCount()) throw new Error('Empty PDF')
        pages += source.getPageCount()
        if (pages > 250) throw new Error('BILLING_ORIGINAL_LIMIT')
        const copies = await pdf.copyPages(source, source.getPageIndices())
        for (const page of copies) pdf.addPage(page)
      } else {
        if (++pages > 250) throw new Error('BILLING_ORIGINAL_LIMIT')
        const jpeg = await sharp(bytes, { limitInputPixels: 50_000_000 }).rotate().resize(2400, 2400, { fit: 'inside', withoutEnlargement: true })
          .flatten({ background: 'white' }).jpeg({ quality: 92 }).toBuffer()
        const image = await pdf.embedJpg(jpeg)
        const page = pdf.addPage(image.width > image.height ? [842, 595] : [595, 842])
        const { width, height } = image.scaleToFit(page.getWidth(), page.getHeight())
        page.drawImage(image, { x: (page.getWidth() - width) / 2, y: (page.getHeight() - height) / 2, width, height })
      }
    } catch (error) {
      if (error instanceof Error && error.message === 'BILLING_ORIGINAL_LIMIT') throw error
      throw new Error('BILLING_ORIGINAL_INVALID')
    }
  }
  if (pages) {
    const font = await pdf.embedFont(StandardFonts.HelveticaBold)
    for (const page of pdf.getPages().slice(basisPages)) watermarkAttachment(page, font)
  }
  return Buffer.from(await pdf.save())
}
