import 'server-only'

import { administrationUuid } from '@/lib/action-cases/projectCompletion'
import { fetchFortnoxSupplierInvoiceOriginal, listFortnoxSupplierInvoiceFiles } from '@/lib/fortnox/provider'
import { getFortnoxSupplierInvoiceAccess } from '@/lib/fortnox/server'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { fortnoxInboxDbError } from './fortnoxInboxStorage'

async function loadOriginals(orgId: string, entryId: string) {
  if (!administrationUuid(entryId)) throw new Error('FORTNOX_INBOX_NOT_FOUND')

  const db = createSupabaseAdminClient()
  const result = await db.from('fortnox_supplier_invoice_inbox').select('tenant_id,given_number')
    .eq('org_id', orgId).eq('id', entryId).maybeSingle()
  if (result.error) throw new Error(fortnoxInboxDbError(result.error))
  if (!result.data) throw new Error('FORTNOX_INBOX_NOT_FOUND')

  const access = await getFortnoxSupplierInvoiceAccess(orgId, true)
  if (result.data.tenant_id !== access.tenantId) throw new Error('FORTNOX_INBOX_NOT_FOUND')

  return {
    accessToken: access.accessToken,
    files: await listFortnoxSupplierInvoiceFiles(access.accessToken, String(result.data.given_number)),
  }
}

export async function listSupplierInvoiceOriginals(orgId: string, entryId: string) {
  const { files } = await loadOriginals(orgId, entryId)
  return { files }
}

export async function getSupplierInvoiceOriginal(orgId: string, entryId: string, fileId: string) {
  const { accessToken, files } = await loadOriginals(orgId, entryId)
  const file = files.find((item) => item.id === fileId)
  if (!file) throw new Error('FORTNOX_SUPPLIER_INVOICE_ORIGINAL_NOT_FOUND')
  return { ...file, ...await fetchFortnoxSupplierInvoiceOriginal(accessToken, file.id) }
}
