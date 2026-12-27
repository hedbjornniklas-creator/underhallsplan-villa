import 'server-only'
import { FORTNOX_API_BASE_URL } from './domain'
import { boundedBytes, boundedJson } from './provider'
import type { DraftCheck } from '../action-cases/billingFlow'

type Invoice = {
  number: string; customerNumber: string; description: string; reference: string; archiveFileId?: string
  netOre: number; vatOre: number; vatRate: number; projectNumber?: string
}
const files = new URL('/api/fileattachments/attachments-v1', FORTNOX_API_BASE_URL).href
const pdfName = (basisId: string) => 'Fakturaunderlag-' + basisId.slice(0, 8) + '.pdf'
const isFileId = (id: unknown): id is string => typeof id === 'string' && /^[a-zA-Z0-9._-]{1,200}$/.test(id)
const fail = (code: string): never => { throw new Error('BILLING_DRAFT_' + code) }
const object = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {}
function ore(n: unknown) {
  if (typeof n !== 'number' && (typeof n !== 'string' || !/^-?\d+(\.\d+)?$/.test(n))) return NaN
  const cents = Number(n) * 100
  return Math.abs(cents - Math.round(cents)) < 0.0001 ? Math.round(cents) : NaN
}

// Never log the provider's raw response: it can contain customer and invoice data.
async function reportRejection(response: Response, stage: string) {
  const bytes = await boundedBytes(response, 16 * 1024).catch(() => undefined)
  const raw = new TextDecoder().decode(bytes).trim()
  let body: Record<string, unknown> = {}
  let format = !bytes ? 'unreadable' : !raw ? 'empty' : /<html|<!doctype html/i.test(raw) ? 'html'
    : raw.startsWith('<') ? 'xml' : 'text'
  if (raw.startsWith('{') || raw.startsWith('[')) {
    try { body = object(JSON.parse(raw)); format = 'json' } catch { format = 'invalid-json' }
  }
  const info = object(body.ErrorInformation ?? body.errorInformation ?? body.error ?? body)
  const code = String(info.Code ?? info.code ?? info.errorCode ?? raw.match(/<Code>(-?\d+)<\/Code>/i)?.[1] ?? '')
  const message = (format === 'json' ? String(info.Message ?? info.message ?? info.detail ?? info.error ?? '') : raw)
    .toLowerCase().replace(/_/g, ' ')
  const reason = code === '2000588' ? 'invalid-parameter'
    : /räkenskapsår|financial year|fiscal year/.test(message) ? 'financial-year'
    : /behörighet|licens|permission|scope|access denied|unauthorized/.test(message) ? 'permission'
    : /mapp|folder|sökväg|path|location/.test(message) ? 'folder'
    : /ingen fil|no file|multipart|file missing|boundary|bifoga/.test(message) ? 'missing-file'
    : /storlek|för stor|too large|size|too big/.test(message) ? 'size'
    : /filtyp|file type|filformat|\bformat\b|pdf|mime/.test(message) ? 'file-type'
    : /already exists|finns redan|duplicate/.test(message) ? 'duplicate'
    : /missing|saknas|required|parameter|obligatorisk/.test(message) ? 'missing-field'
    : /header|content.length|transfer.encoding/.test(message) ? 'headers' : 'other'
  console.warn('Fortnox draft rejected', { stage, status: response.status,
    providerCode: /^-?\d{1,10}$/.test(code) ? code : null, reason, format })
  return String(object(body.ErrorInformation).Code ?? '')
}

// Deliberately no generic action endpoint, retries, delivery or bookkeeping operations.
export function fortnoxInvoiceDraft(token: string, send: typeof fetch = fetch) {
  if (!token || /[\r\n]/.test(token)) fail('FAILED')
  async function request(url: string, code: string, body?: object, multipartType?: string) {
    let response: Response
    try {
      const upload = body instanceof ArrayBuffer
      if (upload && !multipartType) return fail(code)
      response = await send(url, {
        method: body ? 'POST' : 'GET', cache: 'no-store', redirect: 'error',
        signal: AbortSignal.timeout(15_000),
        headers: { Accept: 'application/json', Authorization: 'Bearer ' + token,
          ...(upload && multipartType ? { 'Content-Type': multipartType, 'Content-Length': String(body.byteLength) }
            : body && { 'Content-Type': 'application/json' }) },
        body: upload ? body : body ? JSON.stringify(body) : undefined,
      })
    } catch { return fail(code) }
    if (!response.ok) {
      const errorCode = await reportRejection(response, code)
      if (url === FORTNOX_API_BASE_URL + '/invoices' && body && response.status === 400) {
        if (errorCode === '2001358') return fail('YEAR')
        if (errorCode === '2002378') return fail('REJECTED')
      }
      return fail(code)
    }
    try {
      const json = await boundedJson(response, 512 * 1024)
      if (json == null) return fail(code)
      return json
    } catch { return fail(code) }
  }
  async function customerInbox(code: string) {
    const inbox = object(await request(FORTNOX_API_BASE_URL + '/inbox', code))
    const folders = object(inbox.Folder).Folders
    const matches = Array.isArray(folders) ? folders.map(object).filter(folder =>
      typeof folder.Name === 'string' && /^(Inbox_kf|Kundfakturor|Customer invoices)$/i.test(folder.Name.trim())) : []
    const folderId = matches.length === 1 ? matches[0].Id : null
    if (!isFileId(folderId) || folderId === '.' || folderId === '..') return fail(code)
    return { folderId, files: matches[0].Files }
  }
  // Older uploads only stored Inbox Id. The attachments endpoint uses ArchiveFileId.
  async function resolveArchiveFileId(fileId: string, basisId: string, code = 'ATTACHMENT') {
    const folder = await customerInbox(code)
    const lookup = (items: unknown) => Array.isArray(items) ? items.map(object).filter(f => f.Id === fileId) : []
    let matches = lookup(folder.files)
    if (!matches.length || !matches[0].ArchiveFileId) {
      const result = await request(FORTNOX_API_BASE_URL + '/inbox/' + folder.folderId, code)
      const details = object(object(result).Folder)
      if (details.Id !== folder.folderId) return fail(code)
      matches = lookup(details.Files)
    }
    if (matches.length !== 1 || matches[0].Name !== pdfName(basisId) || !isFileId(matches[0].ArchiveFileId)) return fail(code)
    return matches[0].ArchiveFileId
  }
  async function readInvoice(d: Invoice) {
    if (!/^[1-9]\d{0,14}$/.test(d.number)) return fail('MISMATCH')
    const result = await request(FORTNOX_API_BASE_URL + '/invoices/' + d.number, 'ATTACHMENT')
    const invoice = object(object(result).Invoice)
    if (String(invoice.DocumentNumber) !== d.number || invoice.CustomerNumber !== d.customerNumber ||
        invoice.ExternalInvoiceReference1 !== d.reference || invoice.InvoiceType !== 'INVOICE' ||
        typeof invoice.Booked !== 'boolean' || typeof invoice.Sent !== 'boolean' ||
        typeof invoice.Cancelled !== 'boolean') return fail('MISMATCH')
    return invoice
  }
  function sameAmounts(invoice: Record<string, unknown>, d: Invoice) {
    if (invoice.Currency !== 'SEK' || typeof invoice.VATIncluded !== 'boolean' ||
        ore(invoice.Net) !== d.netOre || ore(invoice.TotalVAT) !== d.vatOre) return false
    const gross = d.netOre + d.vatOre
    const total = ore(invoice.Total)
    const rounding = invoice.RoundOff == null ? 0 : ore(invoice.RoundOff)
    // Only reconcile explicit rounding to whole SEK. Never tolerate a different net or VAT.
    return total === gross + rounding && (rounding === 0 || total === Math.round(gross / 100) * 100)
  }
  async function readLinks(number: string) {
    const list = await request(files + '?entitytype=F&entityid=' + number, 'ATTACHMENT')
    const items = (Array.isArray(list) ? list : [list]).map(object)
    if (items.some(item => item.entityType !== 'F' || item.entityId !== Number(number) ||
        !isFileId(item.fileId) || typeof item.includeOnSend !== 'boolean')) return fail('MISMATCH')
    return items
  }
  return {
    resolveArchiveFileId,
    // The list is a change hint, never proof of delivery, booking or customer identity.
    async changedNumbers(customer: string, since: string) {
      const numbers = new Set<string>()
      for (let page = 1; page <= 10; page++) {
        const query = new URLSearchParams({ lastmodified: since, customernumber: customer, limit: '100', page: String(page) })
        const data = object(await request(FORTNOX_API_BASE_URL + '/invoices?' + query, 'UNKNOWN'))
        const pages = Number(object(data.MetaInformation)['@TotalPages'])
        if (!Array.isArray(data.Invoices) || !Number.isSafeInteger(pages) || pages < 0) return fail('UNKNOWN')
        for (const row of data.Invoices) {
          const item = object(row)
          if (item.CustomerNumber !== customer || !/^[1-9]\d{0,14}$/.test(String(item.DocumentNumber))) return fail('MISMATCH')
          numbers.add(String(item.DocumentNumber))
        }
        if (page >= pages) return numbers
      }
      return fail('UNKNOWN')
    },
    async upload(pdf: Uint8Array, basisId: string) {
      if (!/^[0-9a-f]{8}-/i.test(basisId) || !pdf.length) return fail('UPLOAD')
      const { folderId } = await customerInbox('UPLOAD')
      const form = new FormData()
      form.append('file', new Blob([new Uint8Array(pdf)], { type: 'application/pdf' }), pdfName(basisId))
      // Freeze the multipart boundary and byte count before Next's fetch forwards the upload.
      const encoded = new Response(form)
      const type = encoded.headers.get('content-type')
      if (!type?.startsWith('multipart/form-data; boundary=')) return fail('UPLOAD')
      const bytes = new Uint8Array(await encoded.arrayBuffer())
      const data = bytes.at(-1) === 10 ? bytes : new Uint8Array(bytes.length + 2)
      if (data !== bytes) { data.set(bytes); data.set([13, 10], bytes.length) }
      // The Inbox endpoint rejects the camel-case query key with Fortnox error 2000588.
      const result = await request(FORTNOX_API_BASE_URL + '/inbox?folderid=' + folderId, 'UPLOAD', data.buffer, type)
      const file = object(object(result).File)
      if (!isFileId(file.Id)) return fail('UPLOAD')
      const archiveFileId = isFileId(file.ArchiveFileId) ? file.ArchiveFileId : await resolveArchiveFileId(file.Id, basisId, 'UPLOAD')
      return { fileId: file.Id, archiveFileId }
    },
    async create(d: Invoice) {
      // Address and delivery settings belong to Fortnox, not the local customer mirror.
      const result = await request(FORTNOX_API_BASE_URL + '/invoices', 'UNKNOWN', { Invoice: {
        CustomerNumber: d.customerNumber, ExternalInvoiceReference1: d.reference,
        Currency: 'SEK', VATIncluded: false, InvoiceType: 'INVOICE',
        InvoiceRows: [{ Description: d.description, DeliveredQuantity: '1', Price: d.netOre / 100, VAT: d.vatRate,
          ...(d.projectNumber && { Project: d.projectNumber }) }],
      } })
      const number = String(object(object(result).Invoice).DocumentNumber)
      return /^[1-9]\d{0,14}$/.test(number) ? number : fail('UNKNOWN')
    },
    async find(d: Invoice, allowEmpty = false) {
      const filter = new URLSearchParams({ externalinvoicereference1: d.reference, customernumber: d.customerNumber, limit: '2' })
      const response = await request(FORTNOX_API_BASE_URL + '/invoices?' + filter, 'UNKNOWN')
      const rows = object(response).Invoices
      const count = object(object(response).MetaInformation)['@TotalResources']
      if (allowEmpty && Array.isArray(rows) && rows.length === 0 && (count === 0 || count === '0')) return ''
      if (!Array.isArray(rows) || rows.length !== 1 || (count != null && count !== 1 && count !== '1')) return fail('UNKNOWN')
      const invoice = object(rows[0]), number = String(invoice.DocumentNumber)
      if (invoice.ExternalInvoiceReference1 !== d.reference || invoice.CustomerNumber !== d.customerNumber ||
        !/^[1-9]\d{0,14}$/.test(number)) return fail('UNKNOWN')
      return number
    },
    async completed(d: Invoice) {
      const invoice = await readInvoice(d)
      return invoice.Booked === true && invoice.Sent === true && invoice.Cancelled === false
    },
    // A user may have edited the text or replaced the PDF in Fortnox. Never repair it on read.
    async inspect(d: Invoice): Promise<DraftCheck> {
      const invoice = await readInvoice(d)
      const links = await readLinks(d.number)
      const included = links.filter(item => item.includeOnSend)
      const netOre = ore(invoice.Net)
      return {
        number: d.number, amountChanged: !sameAmounts(invoice, d),
        booked: invoice.Booked === true, sent: invoice.Sent === true,
        ...(invoice.Currency === 'SEK' && Number.isSafeInteger(netOre) && netOre !== d.netOre && { netOre }),
        state: invoice.Cancelled ? 'cancelled' : invoice.Sent ? 'sent' : invoice.Booked ? 'booked' : 'draft',
        attachment: !links.length ? 'missing' : !included.length ? 'excluded'
          : included.length === 1 && included[0].fileId === d.archiveFileId ? 'original' : 'external',
      }
    },
    async attach(d: Invoice) {
      const invoice = await readInvoice(d)
      const rows = invoice.InvoiceRows
      const line = object(Array.isArray(rows) && rows.length === 1 ? rows[0] : null)
      if (invoice.Booked || invoice.Sent || invoice.Cancelled || !sameAmounts(invoice, d) ||
          (d.projectNumber && line.Project !== d.projectNumber) ||
          line.Description !== d.description || Number(line.VAT) !== d.vatRate ||
          Number(line.DeliveredQuantity) !== 1 ||
          ore(line.Price) !== (invoice.VATIncluded ? d.netOre + d.vatOre : d.netOre)) return fail('MISMATCH')

      if (!isFileId(d.archiveFileId)) return fail('ATTACHMENT')
      const link = { entityId: Number(d.number), entityType: 'F', fileId: d.archiveFileId, includeOnSend: true }
      async function linked() {
        const items = await readLinks(d.number)
        if (!items.length) return false
        if (items.length !== 1 || items[0].fileId !== link.fileId || !items[0].includeOnSend) return fail('MISMATCH')
        return true
      }
      if (!await linked()) {
        await request(files, 'ATTACHMENT', [link])
        if (!await linked()) fail('ATTACHMENT')
      }
    },
  }
}
