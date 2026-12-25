import 'server-only'
import { createHash } from 'node:crypto'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { getProjectSupplierInvoiceContext } from '../supplier-invoices/projectServer'
import { downloadInvoiceArchive, readInvoiceArchive } from '../supplier-invoices/fortnoxOriginalArchive'
import { downloadSupplierInvoiceAttachment, getSupplierInvoiceWorkspace } from '../supplier-invoices/server'
import { billingBasisSuppliers, billingFail, billingSameSource, type BillingBasis, type BillingWorkspace } from './billingFlow'

export type OriginalOption = {
  invoiceId: string
  title: string
  warning: string
  files: { key: string; name: string; href: string; supported: boolean; contentType?: string }[]
}
type Context = { orgId: string; userId: string; isOrgAdmin: boolean }
type FileSource = { size: number; download: () => Promise<{ bytes: Uint8Array; contentType: string }> }

// Rebuild the allowlist from the actual basis on every export. Client keys never
// identify a storage path, and expire if the invoice or the set of files changes.
export async function billingOriginals(ctx: Context, caseId: string, data: BillingWorkspace, basis: BillingBasis) {
  if (!data.canManage) billingFail('FORBIDDEN')
  const sources = billingBasisSuppliers(data.flow, basis)
  const { invoices } = await getSupplierInvoiceWorkspace(ctx, [...sources.keys()])
  const imports = ctx.isOrgAdmin && invoices.some(i => i.source === 'fortnox')
    ? (await getProjectSupplierInvoiceContext(ctx, caseId)).invoiceImports : undefined
  const files = new Map<string, FileSource>()
  const options: OriginalOption[] = []
  for (const [invoiceId, rows] of sources) {
    const invoice = invoices.find(i => i.id === invoiceId)
    const option: OriginalOption = { invoiceId, title: rows[0].title, warning: '', files: [] }
    options.push(option)
    if (!invoice || invoice.approvalStatus === 'void' || rows.some(s =>
      !billingSameSource(data.suppliers.find(live => live.key === s.key), s)
      || !invoice.allocations.some(a => a.caseId === caseId && a.id === s.allocationId))) {
      option.warning = 'Kostnadens koppling till originalet behöver kontrolleras.'
      continue
    }
    option.title = invoice.supplierName + ' / ' + invoice.invoiceNumber
    const shared = invoice.allocations.some(a => a.caseId !== caseId || !rows.some(s => s.allocationId === a.id))
      || !!invoice.projectExclusions?.length
      || invoice.allocations.reduce((sum, a) => sum + a.amountOre, 0) !== invoice.netAmountOre
    if (shared) option.warning = 'Hela originalet visar även kostnader utanför underlaget. Kontrollera innehållet före bifogning.'
    const add = (identity: string, name: string, href: string, type: string, source: FileSource) => {
      const key = createHash('sha256').update(JSON.stringify([ctx.orgId, basis.id, invoiceId, invoice.revision, shared, identity])).digest('base64url')
      const supported = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'].includes(type)
      if (supported) files.set(key, source)
      option.files.push({ key, name, href, supported, contentType: type })
    }
    const imported = imports?.[invoiceId]
    if (imported?.original) {
      const db = createSupabaseAdminClient()
      const archive = await readInvoiceArchive(db, imported.id)
      if (archive.complete) {
        const seen = new Set<string>()
        for (const file of archive.files) {
          if (seen.has(file.digest)) continue
          seen.add(file.digest)
          add(imported.id + ':' + file.digest, file.name, `/api/supplier-invoices/fortnox/inbox/${imported.id}/originals/${encodeURIComponent(file.id)}`,
            file.contentType, { size: file.size, download: () => downloadInvoiceArchive(db, ctx.orgId, imported.id, file) })
        }
      }
    }
    for (const file of invoice.attachments) {
      add(file.id, file.fileName, `/api/supplier-invoices/${invoiceId}/attachments/${file.id}?inline=1`,
        file.contentType, { size: file.fileSizeBytes, download: () => downloadSupplierInvoiceAttachment(ctx, invoiceId, file) })
    }
    if (!option.files.length && invoice.source === 'fortnox' && !ctx.isOrgAdmin) option.warning = 'Arkivkopian kräver administratörsbehörighet.'
    if (!option.warning && option.files.length > 1) option.warning = 'Flera filer finns. Välj vilka som ska följa med.'
  }
  return { options, files }
}

export function selectBillingOriginals(files: Map<string, FileSource>, keys: string[]) {
  const selected = new Set(keys)
  if (selected.size !== keys.length || keys.some(k => !files.has(k))) billingFail('ORIGINAL_CHANGED')
  const ordered = [...files].filter(([key]) => selected.has(key)).map(([, file]) => file)
  if (ordered.reduce((total, file) => total + file.size, 0) > 32 * 1024 * 1024) billingFail('ORIGINAL_LIMIT')
  return ordered
}
