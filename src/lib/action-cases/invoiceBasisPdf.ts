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
import { billingRound, billingTotals, type BillingPdfLineDetails, type BillingRate } from './billingFlow.ts'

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
  priceTotal: { flexDirection: 'row', fontWeight: 700, backgroundColor: '#F2F5F5' },
  caption: { fontSize: 8.5, marginBottom: 8, color: '#46555B' },
  footnote: { fontSize: 8.5, marginTop: 6, color: '#46555B' },
  summary: { marginTop: 14, padding: 10, backgroundColor: '#FCF7E8' },
  priceSummary: { width: 265, alignSelf: 'flex-end', marginTop: 18, padding: 13 },
  finalPrice: { fontWeight: 700, fontSize: 11, paddingTop: 8, marginTop: 3, marginBottom: 0, borderTopColor: '#DECEA0', borderTopWidth: 0.7 },
  total: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 },
  note: { marginTop: 16 }, footer: { position: 'absolute', bottom: 23, left: 40, right: 40, height: 14, fontSize: 7, lineHeight: 1.2, color: '#596368' },
  continuation: { position: 'absolute', top: 22, left: 40, right: 40, height: 16, fontSize: 8, lineHeight: 1.2, color: '#596368' },
})
const columnAmount = (ore: number) => money(ore).replace(/ kr$/, '')

// Round VAT per rate, just like the totals, and distribute the rounding across the rows.
export function invoiceGrossAmounts(lines: { netOre: number; vatRate: BillingRate }[]) {
  const buckets = new Map<BillingRate, { net: number; vat: number; rowVat: number }>()
  const individual: number[] = []
  const cumulative = lines.map(({ netOre, vatRate }) => {
    const previous = buckets.get(vatRate) ?? { net: 0, vat: 0, rowVat: 0 }
    const net = previous.net + netOre
    const vat = billingRound(BigInt(net) * BigInt(vatRate), BigInt(100))
    const rowVat = billingRound(BigInt(netOre) * BigInt(vatRate), BigInt(100))
    individual.push(netOre + rowVat)
    buckets.set(vatRate, { net, vat, rowVat: previous.rowVat + rowVat })
    return netOre + vat - previous.vat
  })
  // Don't move öre between purchases when their individual prices already add up.
  return lines.map(({ vatRate }, i) => {
    const bucket = buckets.get(vatRate)!
    return bucket.rowVat === bucket.vat ? individual[i] : cumulative[i]
  })
}

type PriceRow = {
  label: string; number: string; invoice: number; excluded: number; discount: number; fee: number; gross: number
}

export function invoicePriceRows(lines: { description: string; netOre: number }[], details: BillingPdfLineDetails[], gross: number[]) {
  const rows: PriceRow[] = []
  const purchases = new Map<string, PriceRow>()
  // A part payment doesn't tell us how much of the original will ultimately
  // be charged. Don't label outstanding amounts as excluded from the invoice.
  const incomplete = new Set(details.filter(d => d.partial || d.price?.markupBps == null || d.invoiceNetOre == null).map(d => d.invoiceId))
  lines.forEach((line, i) => {
    const { supplierLabel, price, partial, invoiceId, invoiceNetOre } = details[i] ?? {}
    const [name, number = ''] = supplierLabel?.split(' · Faktura ') ?? [line.description]
    const base = price?.baseOre ?? line.netOre
    const group = invoiceId && !incomplete.has(invoiceId) ? invoiceId : null
    let row = group ? purchases.get(group) : undefined
    if (!row) {
      const invoice = group ? invoiceNetOre! : base
      row = { label: partial ? name + ' (delbelopp)' : name, number, invoice, excluded: -invoice, discount: 0, fee: 0, gross: 0 }
      rows.push(row)
      if (group) purchases.set(group, row)
    }
    row.excluded += base
    row.discount -= price?.discountOre ?? 0
    row.fee += price?.feeOre ?? 0
    row.gross += gross[i]
  })
  return rows
}

function priceTable(rows: PriceRow[], purchasesOnly: boolean) {
  const showExcluded = rows.some(r => r.excluded !== 0)
  const showDiscount = rows.some(r => r.discount !== 0)
  const showNumber = rows.some(r => r.number)
  const spare = (showExcluded ? 0 : 11) + (showDiscount ? 0 : 11) + (showNumber ? 0 : 15)
  const widths = [22 + spare * 0.6, showNumber ? 15 : 0, 15 + spare * 0.2, showExcluded ? 11 : 0, showDiscount ? 11 : 0, 11, 15 + spare * 0.2]
  const row = (cells: string[], key: string, header = false, total = false) => h(View, {
    key, style: header ? [s.row, s.header] : total ? s.priceTotal : s.row, wrap: false,
    ...(header ? { fixed: true, minPresenceAhead: 32 } : {}),
  }, ...cells.map((value, i) => {
    if (!widths[i]) return null
    const numeric = i >= 2
    const fontSize = !header && numeric ? Math.min(8.5, (widths[i] * 5.15 - 6) / (Math.max(1, value.length) * 0.61)) : 8.5
    return h(View, { key: i, style: [s.priceCell, { width: widths[i] + '%' }] },
      h(Text, { style: { fontSize, textAlign: numeric ? 'right' : 'left', ...(i === 6 ? { fontWeight: 700 } : {}) } }, value))
  }))
  const amounts = (r: PriceRow, total = false) => [r.label, r.number, columnAmount(r.invoice),
    r.excluded || total ? columnAmount(r.excluded) : '', r.discount || total ? columnAmount(r.discount) : '',
    columnAmount(r.fee), columnAmount(r.gross)]
  const sum = (field: keyof Omit<PriceRow, 'label' | 'number'>) => rows.reduce((n, r) => n + r[field], 0)
  const totals = { label: 'Summa', number: '', invoice: sum('invoice'), excluded: sum('excluded'), discount: sum('discount'), fee: sum('fee'), gross: sum('gross') }
  return h(View, {},
    h(Text, { style: s.caption }, 'Belopp i kronor exklusive moms, utom kundpriset som visas inklusive moms.'),
    row([purchasesOnly ? 'Leverantör' : 'Beskrivning', 'Fakturanr', purchasesOnly ? 'Fakturabelopp' : 'Belopp', 'Avgår', 'Rabatt', 'EA*', 'Kundpris\ninkl. moms'], 'head', true),
    ...rows.map((r, i) => row(amounts(r), String(i))),
    h(View, { wrap: false }, row(amounts(totals, true), 'sum', false, true),
      h(Text, { style: s.footnote }, '* EA = Entreprenörsarvode')))
}

export async function renderInvoiceBasisPdf(record: InvoiceBasisRecord, projectTitle: string, vatByRate = false, details: BillingPdfLineDetails[] = []): Promise<Buffer> {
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
  const widths = ['39%', '10%', '9%', '17%', '7%', '18%']
  const row = (cells: string[], key: string, header = false) => h(View, {
    key, style: header ? [s.row, s.header] : s.row, wrap: false, ...(header ? { minPresenceAhead: 32 } : {}),
  }, ...cells.map((value, i) => h(Text, { key: i, style: [s.cell, { width: widths[i], textAlign: i > 0 ? 'right' : 'left' }] }, value)))
  const rounding = details.reduce((sum, d) => sum + (d.price?.roundingOre ?? 0), 0)
  const summary: [string, number][] = []
  if (rounding) summary.push(['Öresutjämning', rounding])
  summary.push(['Summa exklusive moms', totals.netOre])
  if (detailed && vatByRate) {
    for (const rate of new Set(amounts.map(l => l.vatRate))) {
      summary.push([`Moms ${rate} %`, billingTotals(amounts.filter(l => l.vatRate === rate)).vatOre])
    }
  } else summary.push(['Moms', totals.vatOre])
  summary.push(['Summa inklusive moms', totals.grossOre])
  const document = h(Document, { title: b.title, author: b.issuer.split('\n')[0], language: 'sv-SE' } as DocumentProps,
    h(Page, { size: 'A4', style: s.page },
      h(Text, { style: s.continuation, fixed: true }, `${b.title} / ${b.date}`),
      h(View, { style: s.top }, h(Text, { style: s.title }, b.title), h(Text, { style: s.meta }, `${projectTitle} / ${b.date}`), b.period ? h(Text, { style: s.meta }, `Period: ${b.period}`) : null),
      h(View, { style: s.parties }, h(View, { style: s.party }, h(Text, { style: s.label }, 'Avsändare'), h(Text, {}, b.issuer)), h(View, { style: s.party }, h(Text, { style: s.label }, 'Fakturakund'), h(Text, {}, b.recipient))),
      detailed ? priceTable(invoicePriceRows(totals.lines.map(l => ({ description: l.description, netOre: l.netOre! })), details, gross),
        totals.lines.every((_, i) => details[i]?.supplierLabel && !details[i].partial && details[i].invoiceNetOre != null && details[i].price?.markupBps != null))
        : [row(['Beskrivning', 'Antal', 'Enhet', 'À-pris\nexkl. moms', 'Moms', 'Kundpris\ninkl. moms'], 'head', true),
          ...totals.lines.map((l, i) => row([l.description, l.quantity!.toLocaleString('sv-SE'), l.unit, money(l.unitPriceOre!), `${l.vatRate} %`, money(gross[i])], l.id))],
      h(View, { style: detailed ? [s.summary, s.priceSummary] : s.summary, wrap: false }, ...summary.map(([label, amount], i) =>
        h(View, { style: detailed && i === summary.length - 1 ? [s.total, s.finalPrice] : s.total, key: label },
          h(Text, {}, label), h(Text, { style: detailed ? { fontWeight: 700 } : s.label }, money(amount))))),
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
