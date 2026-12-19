import 'server-only'

import { administrationUuid } from '@/lib/action-cases/projectCompletion'
import { fetchFortnoxSupplierInvoiceOriginal, listFortnoxSupplierInvoiceFiles } from '@/lib/fortnox/provider'
import { getFortnoxSupplierInvoiceAccess } from '@/lib/fortnox/server'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { fortnoxInboxDbError } from './fortnoxInboxStorage'
import { downloadInvoiceArchive, readInvoiceArchive } from './fortnoxOriginalArchive'

async function loadOriginals(orgId: string, entryId: string) {
  if (!administrationUuid(entryId)) throw new Error('FORTNOX_INBOX_NOT_FOUND')

  const db = createSupabaseAdminClient()
  const result = await db.from('fortnox_supplier_invoice_inbox').select('tenant_id,given_number')
    .eq('org_id', orgId).eq('id', entryId).maybeSingle()
  if (result.error) throw new Error(fortnoxInboxDbError(result.error))
  if (!result.data) throw new Error('FORTNOX_INBOX_NOT_FOUND')

  const { tenant_id, given_number } = result.data
  const archive = await readInvoiceArchive(db, entryId)
  async function live() {
    const access = await getFortnoxSupplierInvoiceAccess(orgId, true)
    if (tenant_id !== access.tenantId) throw new Error('FORTNOX_INBOX_NOT_FOUND')
    return {
      accessToken: access.accessToken,
      files: await listFortnoxSupplierInvoiceFiles(access.accessToken, String(given_number)),
    }
  }
  return { db, archive, live }
}

export async function listSupplierInvoiceOriginals(orgId: string, entryId: string) {
  const { archive, live } = await loadOriginals(orgId, entryId)
  const saved = archive.files.map(({ id, name }) => ({ id, name, archived: true }))
  if (archive.managed) return { files: saved, pending: !archive.complete }
  try {
    const { files } = await live()
    return { files: [...saved, ...files.filter(f => !saved.some(s => s.id === f.id))] }
  } catch (error) {
    if (!saved.length) throw error
    return { files: saved }
  }
}

export async function getSupplierInvoiceOriginal(orgId: string, entryId: string, fileId: string) {
  const { db, archive, live } = await loadOriginals(orgId, entryId)
  const saved = archive.files.find(f => f.id === fileId)
  if (saved) return { id: saved.id, name: saved.name, ...await downloadInvoiceArchive(db, orgId, entryId, saved) }
  if (archive.managed) throw new Error('FORTNOX_SUPPLIER_INVOICE_ORIGINAL_NOT_FOUND')
  const { accessToken, files } = await live()
  const file = files.find((item) => item.id === fileId)
  if (!file) throw new Error('FORTNOX_SUPPLIER_INVOICE_ORIGINAL_NOT_FOUND')
  return { ...file, ...await fetchFortnoxSupplierInvoiceOriginal(accessToken, file.id) }
}
