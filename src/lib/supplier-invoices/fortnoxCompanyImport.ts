import 'server-only'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { getFortnoxSupplierInvoiceAccess } from '@/lib/fortnox/server'
import { getFortnoxConfiguration, listFortnoxSupplierInvoices } from '@/lib/fortnox/provider'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { isInvoiceDate } from './domain'
import { FORTNOX_COMPANY_IMPORT_START_DATE } from './fortnoxImportContracts'
import type { FortnoxCompanyImportBatch } from './fortnoxImportContracts'
import { fortnoxCompanyInboxSnapshot, fortnoxInboxDbError } from './fortnoxInboxStorage'
import { readFortnoxInvoice } from './fortnoxImportDomain'

type Context = { orgId: string; userId: string }
type Position = { fromDate: string; page: number; totalPages: number; totalResources: number; seen: number }
const orgIdPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

function parseRequest(body: Record<string, unknown>) {
  const { organizationId, connectionVersion, fromDate, toDate, cursor } = body
  if (Object.keys(body).some((key) => !['organizationId', 'connectionVersion', 'fromDate', 'toDate', 'cursor'].includes(key)) ||
      typeof organizationId !== 'string' || !orgIdPattern.test(organizationId) ||
      typeof connectionVersion !== 'number' || !Number.isSafeInteger(connectionVersion) || connectionVersion < 1 ||
      (cursor !== undefined && (typeof cursor !== 'string' || !/^[\w-]{1,256}\.[\w-]{43}$/.test(cursor)))) {
    throw new Error('FORTNOX_IMPORT_REQUEST_INVALID')
  }
  if (!isInvoiceDate(fromDate) || !isInvoiceDate(toDate) || fromDate < FORTNOX_COMPANY_IMPORT_START_DATE || fromDate > toDate) {
    throw new Error('FORTNOX_COMPANY_IMPORT_PERIOD_INVALID')
  }
  return { organizationId: organizationId.toLowerCase(), connectionVersion, fromDate, toDate, cursor }
}

function cursorCodec(scope: readonly (string | number)[]) {
  const { clientSecret } = getFortnoxConfiguration()
  const sign = (encoded: string) => createHmac('sha256', clientSecret)
    .update(JSON.stringify(['gizmo-fortnox-company-booked-v2', scope, encoded])).digest('base64url')
  return {
    read(cursor: string): Position {
      const [encoded, signature] = cursor.split('.')
      if (!timingSafeEqual(Buffer.from(signature), Buffer.from(sign(encoded)))) {
        throw new Error('FORTNOX_COMPANY_CURSOR_INVALID')
      }
      return JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as Position
    },
    write(position: Position) {
      const encoded = Buffer.from(JSON.stringify(position)).toString('base64url')
      return `${encoded}.${sign(encoded)}`
    },
  }
}

export function companyInvoicePage(rows: Record<string, unknown>[], fromDate: string, toDate: string) {
  const invoices = rows.map(readFortnoxInvoice)
  if (new Set(invoices.map((row) => row.givenNumber)).size !== invoices.length ||
      invoices.some(({ invoiceDate }) => isInvoiceDate(invoiceDate) && (invoiceDate < fromDate || invoiceDate > toDate))) {
    throw new Error('FORTNOX_IMPORT_SEARCH_CHANGED')
  }
  return invoices
}

export function companyInvoiceSnapshots(invoices: ReturnType<typeof companyInvoicePage>) {
  return invoices.map((invoice) => ({ givenNumber: invoice.givenNumber, snapshot: fortnoxCompanyInboxSnapshot(invoice) }))
}

export async function importFortnoxCompanyInvoiceBatch(ctx: Context, body: Record<string, unknown>): Promise<FortnoxCompanyImportBatch> {
  const request = parseRequest(body)
  if (request.organizationId !== ctx.orgId) throw new Error('FORTNOX_IMPORT_CONNECTION_STALE')
  const access = await getFortnoxSupplierInvoiceAccess(ctx.orgId)
  if (access.profileId !== ctx.userId) throw new Error('INVOICE_FORBIDDEN')
  if (access.connectionVersion !== request.connectionVersion) throw new Error('FORTNOX_IMPORT_CONNECTION_STALE')

  const codec = cursorCodec([ctx.orgId, ctx.userId, access.tenantId, access.connectionVersion, request.fromDate, request.toDate])
  const position = request.cursor ? codec.read(request.cursor) : {
    fromDate: request.fromDate, page: 1, totalPages: 0, totalResources: 0, seen: 0,
  }
  const year = position.fromDate.slice(0, 4)
  const yearEnd = `${year}-12-31`
  const toDate = request.toDate < yearEnd ? request.toDate : yearEnd
  const page = await readCompanyInvoicePage(access.accessToken, position.fromDate, toDate, position.page)
  const invoices = companyInvoicePage(page.rows, position.fromDate, toDate)
  const seen = position.seen + invoices.length
  const morePages = position.page < page.totalPages
  if ((position.page > 1 && (position.totalPages !== page.totalPages || position.totalResources !== page.totalResources)) ||
      (morePages ? seen >= page.totalResources : seen !== page.totalResources)) {
    throw new Error('FORTNOX_IMPORT_SEARCH_CHANGED')
  }

  const result: FortnoxCompanyImportBatch = { scanned: invoices.length, savedForReview: 0, updated: 0, existing: 0, nextCursor: null }
  const bookedInvoices = invoices.filter((invoice) => invoice.booked === true && isInvoiceDate(invoice.invoiceDate))
  if (bookedInvoices.length) {
    const db = createSupabaseAdminClient()
    const { data, error } = await db.rpc('queue_fortnox_supplier_invoices', {
      p_org_id: ctx.orgId, p_user_id: ctx.userId, p_tenant_id: access.tenantId, p_connection_version: access.connectionVersion,
      p_invoices: companyInvoiceSnapshots(bookedInvoices),
    })
    if (error) throw new Error(fortnoxInboxDbError(error))
    if (!Array.isArray(data) || data.length !== bookedInvoices.length) throw new Error('FORTNOX_IMPORT_WRITE_FAILED')
    for (const [index, item] of data.entries()) {
      if (item?.givenNumber !== bookedInvoices[index].givenNumber) throw new Error('FORTNOX_IMPORT_WRITE_FAILED')
      switch (item.outcome) {
        case 'queued': result.savedForReview++; break
        case 'updated': result.updated++; break
        case 'unchanged':
        case 'existing': result.existing++; break
        default: throw new Error('FORTNOX_IMPORT_WRITE_FAILED')
      }
    }
  }

  if (morePages) {
    result.nextCursor = codec.write({ ...position, page: position.page + 1, totalPages: page.totalPages, totalResources: page.totalResources, seen })
  } else if (toDate < request.toDate) {
    result.nextCursor = codec.write({ fromDate: `${Number(year) + 1}-01-01`, page: 1, totalPages: 0, totalResources: 0, seen: 0 })
  }
  return result
}

export async function readCompanyInvoicePage(accessToken: string, fromDate: string, toDate: string, page: number) {
  try {
    return await listFortnoxSupplierInvoices(accessToken, { fromDate, toDate, page })
  } catch (error) {
    if (page > 1 && error instanceof Error && ['FORTNOX_INVALID_PROVIDER_RESPONSE', 'FORTNOX_PROVIDER_REQUEST_FAILED'].includes(error.message)) {
      throw new Error('FORTNOX_IMPORT_SEARCH_CHANGED')
    }
    throw error
  }
}
