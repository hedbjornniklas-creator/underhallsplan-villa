import 'server-only'
import { FORTNOX_API_BASE_URL } from './domain'
import { boundedJson } from './provider'

type Invoice = {
  number: string; customerNumber: string; description: string; reference: string; fileId: string
  netOre: number; vatOre: number; vatRate: number
}
const files = new URL('/api/fileattachments/attachments-v1', FORTNOX_API_BASE_URL).href
const fail = (code: string): never => { throw new Error('BILLING_DRAFT_' + code) }
const object = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {}
function ore(n: unknown) {
  if (typeof n !== 'number' && (typeof n !== 'string' || !/^-?\d+(\.\d+)?$/.test(n))) return NaN
  const cents = Number(n) * 100
  return Math.abs(cents - Math.round(cents)) < 0.0001 ? Math.round(cents) : NaN
}

// Deliberately no generic action endpoint, retries, delivery or bookkeeping operations.
export function fortnoxInvoiceDraft(token: string, send: typeof fetch = fetch) {
  if (!token || /[\r\n]/.test(token)) fail('FAILED')
  async function request(url: string, code: string, body?: FormData | object) {
    try {
      const multipart = body instanceof FormData
      const response = await send(url, {
        method: body ? 'POST' : 'GET', cache: 'no-store', redirect: 'error',
        signal: AbortSignal.timeout(15_000),
        headers: { Accept: 'application/json', Authorization: 'Bearer ' + token,
          ...(!multipart && body && { 'Content-Type': 'application/json' }) },
        body: multipart ? body : body ? JSON.stringify(body) : undefined,
      })
      if (!response.ok) return fail(code)
      const json = await boundedJson(response, 512 * 1024)
      if (json == null) return fail(code)
      return json
    } catch { return fail(code) }
  }
  return {
    async upload(pdf: Uint8Array, basisId: string) {
      const form = new FormData()
      form.append('file', new Blob([new Uint8Array(pdf)], { type: 'application/pdf' }),
        'Fakturaunderlag-' + basisId.slice(0, 8) + '.pdf')
      const result = await request(FORTNOX_API_BASE_URL + '/inbox?path=Inbox_kf', 'UPLOAD', form)
      const id = object(object(result).File).Id
      return typeof id === 'string' && /^[a-zA-Z0-9._-]{1,200}$/.test(id) ? id : fail('UPLOAD')
    },
    async create(d: Invoice) {
      // Address and delivery settings belong to Fortnox, not the local customer mirror.
      const result = await request(FORTNOX_API_BASE_URL + '/invoices', 'UNKNOWN', { Invoice: {
        CustomerNumber: d.customerNumber, ExternalInvoiceReference1: d.reference,
        Currency: 'SEK', VATIncluded: false, InvoiceType: 'INVOICE',
        InvoiceRows: [{ Description: d.description, DeliveredQuantity: '1', Price: d.netOre / 100, VAT: d.vatRate }],
      } })
      const number = String(object(object(result).Invoice).DocumentNumber)
      return /^[1-9]\d{0,14}$/.test(number) ? number : fail('UNKNOWN')
    },
    async find(d: Invoice) {
      const filter = new URLSearchParams({ externalinvoicereference1: d.reference, customernumber: d.customerNumber, limit: '2' })
      const response = await request(FORTNOX_API_BASE_URL + '/invoices?' + filter, 'UNKNOWN')
      const rows = object(response).Invoices
      if (!Array.isArray(rows) || rows.length !== 1) return fail('UNKNOWN')
      const invoice = object(rows[0]), number = String(invoice.DocumentNumber)
      if (invoice.ExternalInvoiceReference1 !== d.reference || invoice.CustomerNumber !== d.customerNumber ||
        !/^[1-9]\d{0,14}$/.test(number)) return fail('UNKNOWN')
      return number
    },
    async attach(d: Invoice) {
      if (!/^[1-9]\d{0,14}$/.test(d.number)) return fail('MISMATCH')
      const result = await request(FORTNOX_API_BASE_URL + '/invoices/' + d.number, 'ATTACHMENT')
      const invoice = object(object(result).Invoice)
      const rows = invoice.InvoiceRows
      const line = object(Array.isArray(rows) && rows.length === 1 ? rows[0] : null)
      if (String(invoice.DocumentNumber) !== d.number || invoice.CustomerNumber !== d.customerNumber ||
          invoice.ExternalInvoiceReference1 !== d.reference || invoice.Booked !== false || invoice.Sent !== false ||
          invoice.Cancelled !== false || invoice.Currency !== 'SEK' || invoice.VATIncluded !== false ||
          invoice.InvoiceType !== 'INVOICE' || line.Description !== d.description || Number(line.VAT) !== d.vatRate ||
          Number(line.DeliveredQuantity) !== 1 || ore(line.Price) !== d.netOre ||
          ore(invoice.Net) !== d.netOre || ore(invoice.TotalVAT) !== d.vatOre ||
          ore(invoice.Total) !== d.netOre + d.vatOre) return fail('MISMATCH')

      const link = { entityId: Number(d.number), entityType: 'F', fileId: d.fileId, includeOnSend: true }
      async function linked() {
        const list = await request(files + '?entitytype=F&entityid=' + d.number, 'ATTACHMENT')
        const items = Array.isArray(list) ? list : [list]
        if (!items.length) return false
        const first = object(items[0])
        if (items.length !== 1 || first.entityType !== link.entityType || first.entityId !== link.entityId ||
            first.fileId !== link.fileId || first.includeOnSend !== true) return fail('MISMATCH')
        return true
      }
      if (!await linked()) {
        await request(files, 'ATTACHMENT', [link])
        if (!await linked()) fail('ATTACHMENT')
      }
    },
  }
}
