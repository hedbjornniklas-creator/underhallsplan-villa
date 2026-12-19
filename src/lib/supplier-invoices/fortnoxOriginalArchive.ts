import 'server-only'
import { createHash } from 'node:crypto'
import { getLeasedFortnoxSupplierInvoiceToken } from '@/lib/fortnox/server'
import { fetchFortnoxSupplierInvoice, fetchFortnoxSupplierInvoiceOriginal, listFortnoxSupplierInvoiceFiles } from '@/lib/fortnox/provider'
import { readFortnoxCostDetail } from './fortnoxImportDomain'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'

const bucket = 'fortnox-invoice-originals'
type Db = ReturnType<typeof createSupabaseAdminClient>
type StoredFile = { id: string; name: string; digest: string; size: number; contentType: string }
type Job = {
  org_id: string; tenant_id: string; inbox_id: string; given_number: string; connection_version: number
  lease_id: string; files: StoredFile[]; needs_detail: boolean; needs_files: boolean
}
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const path = (org: string, entry: string, file: StoredFile) => org + '/' + entry + '/' + file.digest

// Only call after resolving the inbox ID against the authenticated organization.
export async function readInvoiceArchive(db: Db, entryId: string) {
  const result = await db.from('fortnox_invoice_archive').select('files,completed_at').eq('inbox_id', entryId).maybeSingle()
  if (result.error && !['42P01', 'PGRST205'].includes(result.error.code)) throw new Error('FORTNOX_ARCHIVE_UNAVAILABLE')
  return { files: (result.data?.files ?? []) as StoredFile[], managed: Boolean(result.data), complete: Boolean(result.data?.completed_at) }
}

export async function downloadInvoiceArchive(db: Db, org: string, entry: string, file: StoredFile) {
  const { data, error } = await db.storage.from(bucket).download(path(org, entry, file))
  if (error || !data || data.size !== file.size) throw new Error('FORTNOX_SUPPLIER_INVOICE_ORIGINAL_UNREADABLE')
  const bytes = new Uint8Array(await data.arrayBuffer())
  if (digest(bytes) !== file.digest) throw new Error('FORTNOX_SUPPLIER_INVOICE_ORIGINAL_UNREADABLE')
  return { bytes, contentType: file.contentType }
}

async function archiveJob(db: Db, job: Job, stopAt: number, tokens: Map<string, string>) {
  async function access(originals: boolean) {
    const key = [job.org_id, job.tenant_id, job.connection_version, originals].join(':')
    const token = tokens.get(key) ?? await getLeasedFortnoxSupplierInvoiceToken(job.org_id, job.tenant_id, Number(job.connection_version), originals)
    tokens.set(key, token)
    return token
  }
  let detailReady = !job.needs_detail
  if (!detailReady) {
    try {
      const detail = readFortnoxCostDetail(await fetchFortnoxSupplierInvoice(await access(false), job.given_number))
      if (detail.vatAmountOre !== null && detail.totalAmountOre !== null && detail.booked === true) {
        const { error } = await db.rpc('store_fortnox_invoice_detail', {
          p_lease_id: job.lease_id, p_connection_version: job.connection_version, p_detail: detail,
        })
        detailReady = !error
      }
    } catch {
      // The independent file copy can still succeed. The queue retains the unverified detail.
    }
  }
  const added: StoredFile[] = []
  let complete = !job.needs_files
  if (job.needs_files && Date.now() < stopAt) try {
    const token = await access(true)
    const files = await listFortnoxSupplierInvoiceFiles(token, job.given_number)
    const saved = new Set(job.files.map(f => f.id))
    for (const file of files) {
      if (saved.has(file.id)) continue
      if (Date.now() >= stopAt || added.length >= 5) break
      try {
        const { bytes, contentType } = await fetchFortnoxSupplierInvoiceOriginal(token, file.id)
        const stored = { ...file, contentType, size: bytes.length, digest: digest(bytes) }
        const { error } = await db.storage.from(bucket).upload(path(job.org_id, job.inbox_id, stored), bytes, {
          contentType, upsert: false, cacheControl: '0',
        })
        // A previous attempt can have uploaded the bytes but lost the commit response.
        if (error) await downloadInvoiceArchive(db, job.org_id, job.inbox_id, stored)
        added.push(stored)
        saved.add(file.id)
      } catch {
        // Keep sibling attachments available even if one of them must be retried.
      }
    }
    complete = files.length > 0 && files.every(file => saved.has(file.id))
  } catch {
    // No original yet, missing consent or provider downtime: back off without changing the invoice.
  }
  const { error } = await db.rpc('finish_fortnox_invoice_archive', {
    p_lease_id: job.lease_id, p_connection_version: job.connection_version, p_new_files: added, p_complete: complete,
  })
  if (error) throw new Error('FORTNOX_ARCHIVE_UNAVAILABLE')
  return complete && detailReady
}

export async function runFortnoxArchiveBatch(stopAt: number) {
  const db = createSupabaseAdminClient()
  const counts = { claimed: 0, completed: 0 }
  const tokens = new Map<string, string>()
  while (Date.now() < stopAt && counts.claimed < 6) {
    const { data, error } = await db.rpc('claim_fortnox_invoice_archive')
    if (error) throw new Error('FORTNOX_ARCHIVE_UNAVAILABLE')
    const job = data?.[0] as Job | undefined
    if (!job) break
    counts.claimed++
    if (await archiveJob(db, job, stopAt, tokens)) counts.completed++
  }
  return counts
}
