import 'server-only'
import { createHash, randomUUID } from 'node:crypto'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { CUSTOMER_OFFER_BUCKET, normalizeCustomerOffer, offerId, type ContractSigningVersion, type CustomerOfferDraft, type CustomerOfferSnapshot } from './customerOffers'
import { activeSigningVersion, currentSigningPdfFilename, signingPdfFilename, type SigningExportFormat } from './contractSigning'
import { standardTermsFileId, verifyStandardTermsFile } from './standardContractTermsServer'
import { standardContractForms, standardTermsFor } from './standardContractTerms'

type Context = { orgId: string; userId: string }
type FrozenFile = { id: string; fileName: string; contentType: string; fileSizeBytes: number; path: string; sourcePath: string; sha256: string }
type StoredVersion = { id: string; org_id: string; action_case_id: string; version: number; draft_revision: number; snapshot: CustomerOfferSnapshot;
  files: FrozenFile[]; pdf_path: string; pdf_sha256: string; pdf_size: number; created_at: string; released_at: string | null }
const table = 'action_case_contract_signing_documents'
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
function checked(error: { code?: string; message?: string } | null) {
  if (!error) return
  if (['42P01', '42883', 'PGRST202', 'PGRST205'].includes(error.code || '')) throw new Error('CUSTOMER_OFFER_SIGNING_SCHEMA')
  throw new Error(error.message?.match(/CUSTOMER_OFFER_[A-Z_]+/)?.[0] || 'CUSTOMER_OFFER_PDF_FAILED')
}
async function requireProject(ctx: Context, caseId: string) {
  const result = await createSupabaseAdminClient().from('action_cases').select('id,title,property_address').eq('org_id', ctx.orgId).eq('id', offerId(caseId)).maybeSingle()
  checked(result.error)
  if (!result.data) throw new Error('CUSTOMER_OFFER_NOT_FOUND')
  return result.data
}
function contractSnapshot(draft: CustomerOfferDraft, project: { title: string; property_address: string }): CustomerOfferSnapshot {
  const parties = draft.contractParties
  return { ...draft, projectTitle: project.title, propertyAddress: project.property_address,
    customerName: parties?.customers[0]?.name ?? '', customerEmail: parties?.email ?? '',
    issuerName: parties?.contractor.companyName ?? '', replyEmail: parties?.contractor.email ?? '' }
}
export async function getContractSigningVersions(ctx: Context, caseId: string): Promise<{ signingAvailable: boolean; deliveryAvailable?: boolean; signingVersions: ContractSigningVersion[] }> {
  const result = await createSupabaseAdminClient().from(table).select('*').eq('org_id', ctx.orgId).eq('action_case_id', caseId).order('version', { ascending: false }).limit(100)
  if (result.error && ['42P01', 'PGRST205'].includes(result.error.code)) return { signingAvailable: false, signingVersions: [] }
  checked(result.error)
  const deliveries = await createSupabaseAdminClient().from('action_case_contract_signing_delivery').select('document_id,participant_id,shared_at,withdrawn_at,signed_copy,signed_at').eq('org_id', ctx.orgId).eq('action_case_id', caseId)
  const deliveryAvailable = !deliveries.error
  if (deliveries.error && !['42P01', 'PGRST205'].includes(deliveries.error.code)) checked(deliveries.error)
  const db = createSupabaseAdminClient()
  const tasks = await db.from('action_case_contract_upload_tasks').select('document_id,task_id').eq('org_id', ctx.orgId).eq('action_case_id', caseId)
  if (tasks.error && !['42P01', 'PGRST205'].includes(tasks.error.code)) checked(tasks.error)
  const ids = (tasks.data || []).map(t => t.task_id)
  const taskStates = ids.length ? await db.from('operational_tasks').select('id,status,due_at,assignee_profile_id').eq('org_id', ctx.orgId).in('id', ids) : { data: [], error: null }
  checked(taskStates.error)
  return { signingAvailable: true, deliveryAvailable, signingVersions: ((result.data || []) as StoredVersion[]).map((row) => ({
    id: row.id, version: row.version, revision: row.draft_revision, createdAt: row.created_at, releasedAt: row.released_at,
    ...(() => { const task = tasks.data?.find(t => t.document_id === row.id); const state = taskStates.data?.find(t => t.id === task?.task_id); return task && state ? { signedCopyTask: { id: state.id, status: state.status, dueAt: state.due_at, assigneeProfileId: state.assignee_profile_id } } : {} })(),
    snapshot: row.snapshot, pdfSha256: row.pdf_sha256, fileSizeBytes: Number(row.pdf_size),
    files: row.files.map(({ id, fileName, contentType, fileSizeBytes }) => ({ id, fileName, contentType, fileSizeBytes })),
    ...((deliveries.data || []).some((d) => d.document_id === row.id) ? { delivery: (() => {
      const d = deliveries.data!.find((d) => d.document_id === row.id)!
      return { participantId: d.participant_id, sharedAt: d.shared_at, withdrawnAt: d.withdrawn_at,
        signedCopy: d.signed_copy ? { fileName: d.signed_copy.fileName, fileSizeBytes: Number(d.signed_copy.fileSizeBytes), registeredAt: d.signed_at } : null }
    })() } : {}) })) }
}
export async function freezeContractForSigning(ctx: Context, caseId: string, payload: Record<string, unknown>) {
  if (payload.confirmed !== true) throw new Error('CUSTOMER_OFFER_CONFIRM')
  if (!Number.isSafeInteger(payload.revision) || Number(payload.revision) < 1) throw new Error('CUSTOMER_OFFER_INVALID')
  const project = await requireProject(ctx, caseId), db = createSupabaseAdminClient()
  const versions = await getContractSigningVersions(ctx, caseId)
  if (!versions.signingAvailable) throw new Error('CUSTOMER_OFFER_SIGNING_SCHEMA')
  const prior = versions.signingVersions.find((s) => s.revision === payload.revision)
  if (prior) { if (prior.releasedAt) throw new Error('CUSTOMER_OFFER_STALE'); return }
  const result = await db.from('action_case_customer_contract_drafts').select('body,revision').eq('org_id', ctx.orgId).eq('action_case_id', caseId).maybeSingle()
  checked(result.error)
  if (!result.data || result.data.revision !== payload.revision) throw new Error('CUSTOMER_OFFER_STALE')
  const draft = normalizeCustomerOffer(result.data.body)
  if (draft.signingMethod === 'email_code') throw new Error('CUSTOMER_OFFER_SIGNING_METHOD')
  for (const form of standardContractForms) if (draft.attachmentIds.includes(standardTermsFileId(ctx.orgId, caseId, form)))
    await verifyStandardTermsFile(ctx.orgId, caseId, form)
  const state = await db.from('action_case_customer_offers').select('status').eq('org_id', ctx.orgId).eq('action_case_id', caseId).in('status', ['accepted', 'published'])
  checked(state.error)
  if (state.data?.some((s) => s.status === 'accepted')) throw new Error('CUSTOMER_OFFER_ACCEPTED')
  if (state.data?.length) throw new Error('CUSTOMER_OFFER_WITHDRAW_FIRST')
  if (versions.signingVersions.some((s) => !s.releasedAt)) throw new Error('CUSTOMER_OFFER_LOCKED')
  const id = randomUUID(), version = (versions.signingVersions[0]?.version || 0) + 1, createdAt = new Date().toISOString()
  const snapshot = contractSnapshot(draft, project)
  const selected = draft.attachmentIds.length ? await db.from('action_case_attachments').select('id,file_name,content_type,file_size_bytes,storage_bucket,file_path')
    .eq('org_id', ctx.orgId).eq('action_case_id', caseId).in('id', draft.attachmentIds) : { data: [], error: null }
  checked(selected.error)
  if (selected.data?.length !== draft.attachmentIds.length) throw new Error('CUSTOMER_OFFER_SIGNING_FILES_MISSING')
  const sources = draft.attachmentIds.map((id) => selected.data!.find((f) => f.id === id)!)
  if (sources.reduce((sum, f) => sum + Number(f.file_size_bytes), 0) > 100_000_000) throw new Error('CUSTOMER_OFFER_PDF_LIMIT')
  const prefix = `${ctx.orgId}/${caseId}/signing/${id}`, files: FrozenFile[] = [], paths: string[] = []
  let attempted = false
  try {
    for (const file of sources) {
      if (file.storage_bucket !== 'action-case-files' || !file.file_path.startsWith(`${ctx.orgId}/${caseId}/`) || file.file_path.includes('..')) throw new Error('CUSTOMER_OFFER_FILES')
      const path = `${prefix}/${file.id}`
      const copy = await db.storage.from(file.storage_bucket).copy(file.file_path, path, { destinationBucket: CUSTOMER_OFFER_BUCKET })
      checked(copy.error); paths.push(path)
      const downloaded = await db.storage.from(CUSTOMER_OFFER_BUCKET).download(path)
      checked(downloaded.error)
      if (!downloaded.data || downloaded.data.size !== Number(file.file_size_bytes)) throw new Error('CUSTOMER_OFFER_FILES')
      files.push({ id: file.id, fileName: file.file_name, contentType: file.content_type, fileSizeBytes: Number(file.file_size_bytes), path, sourcePath: file.file_path, sha256: hash(Buffer.from(await downloaded.data.arrayBuffer())) })
    }
    const { renderContractSigningPdf } = await import('./contractSigningPdf')
    const pdf = await renderContractSigningPdf({ id, version, createdAt, snapshot, files })
    if (pdf.length > 50_000_000 || pdf.length < 100) throw new Error('CUSTOMER_OFFER_PDF_LIMIT')
    const pdfPath = `${prefix}/contract.pdf`
    const uploaded = await db.storage.from(CUSTOMER_OFFER_BUCKET).upload(pdfPath, pdf, { contentType: 'application/pdf', upsert: false })
    checked(uploaded.error); paths.push(pdfPath)
    attempted = true
    const written = await db.rpc('write_contract_signing_document', { p_org_id: ctx.orgId, p_case_id: caseId, p_user_id: ctx.userId, p_operation: 'freeze',
      p_data: { id, version, revision: payload.revision, confirmed: true, createdAt, snapshot, files, pdfPath, pdfSha256: hash(pdf), pdfSize: pdf.length } })
    checked(written.error)
    if (written.data?.id !== id) { await db.storage.from(CUSTOMER_OFFER_BUCKET).remove(paths); paths.length = 0 }
  } catch (error) {
    // After an uncertain response, only remove our random-path copies if absence is confirmed.
    const persisted = attempted ? await db.from(table).select('id').eq('org_id', ctx.orgId).eq('action_case_id', caseId).eq('id', id).maybeSingle() : null
    if ((!attempted || (persisted && !persisted.error && !persisted.data)) && paths.length) await db.storage.from(CUSTOMER_OFFER_BUCKET).remove(paths)
    throw error
  }
}
export async function createNewContractDraft(ctx: Context, caseId: string, payload: Record<string, unknown>) {
  await requireProject(ctx, caseId)
  if (payload.unsignedConfirmed !== true) throw new Error('CUSTOMER_OFFER_UNSIGNED_CONFIRM')
  if (payload.confirmed !== true || !Number.isSafeInteger(payload.revision) || Number(payload.revision) < 1) throw new Error('CUSTOMER_OFFER_INVALID')
  const result = await createSupabaseAdminClient().rpc('write_contract_signing_document', { p_org_id: ctx.orgId, p_case_id: caseId, p_user_id: ctx.userId,
    p_operation: 'new_draft', p_data: { id: offerId(payload.id), revision: payload.revision, confirmed: true, unsignedConfirmed: true } })
  checked(result.error)
}
export async function downloadCurrentContractPdf(ctx: Context, caseId: string, revision: number, format?: SigningExportFormat) {
  if (!Number.isSafeInteger(revision) || revision < 1) throw new Error('CUSTOMER_OFFER_INVALID')
  const project = await requireProject(ctx, caseId), db = createSupabaseAdminClient()
  const active = activeSigningVersion((await getContractSigningVersions(ctx, caseId)).signingVersions)
  if (active) {
    if (active.revision !== revision) throw new Error('CUSTOMER_OFFER_STALE')
    return downloadContractSigningFile(ctx, caseId, active.id, 'pdf', format)
  }
  const accepted = await db.from('action_case_customer_offers').select('status').eq('org_id', ctx.orgId).eq('action_case_id', caseId).in('status', ['accepted'])
  checked(accepted.error)
  if (accepted.data?.some((s) => s.status === 'accepted')) throw new Error('CUSTOMER_OFFER_ACCEPTED')
  const result = await db.from('action_case_customer_contract_drafts').select('body,revision').eq('org_id', ctx.orgId).eq('action_case_id', caseId).maybeSingle()
  checked(result.error)
  if (!result.data || result.data.revision !== revision) throw new Error('CUSTOMER_OFFER_STALE')
  const draft = normalizeCustomerOffer(result.data.body)
  const selected = draft.attachmentIds.length ? await db.from('action_case_attachments').select('id,file_name,content_type,file_size_bytes,storage_bucket,file_path,question_id')
    .eq('org_id', ctx.orgId).eq('action_case_id', caseId).in('id', draft.attachmentIds) : { data: [], error: null }
  checked(selected.error)
  const unavailableAttachments: string[] = []
  const selectedFiles = draft.attachmentIds.flatMap((id) => {
    const f = selected.data?.find((f) => f.id === id)
    if (!f) {
      const reference = draft.contractDetails?.assignment?.documents.find((doc) => doc.fileId === id)
      unavailableAttachments.push(reference?.name || 'Handling utan namn')
      return []
    }
    return [{ id: f.id, fileName: f.file_name, contentType: f.content_type, fileSizeBytes: Number(f.file_size_bytes), source: f }]
  })
  if (format && unavailableAttachments.length) throw new Error('CUSTOMER_OFFER_EXPORT_FILES')
  const terms = standardTermsFor(draft.contractForm)
  if (format && (draft.contractForm === 'abs18' || draft.contractForm === 'hf17') &&
      draft.termsAttachmentId !== standardTermsFileId(ctx.orgId, caseId, draft.contractForm))
    throw new Error('CUSTOMER_OFFER_EXPORT_TERMS')
  const snapshot = contractSnapshot(draft, project)
  const { renderContractSigningPdf } = await import('./contractSigningPdf')
  const bytes = await renderContractSigningPdf({ id: caseId, version: 0, draftRevision: revision, createdAt: new Date().toISOString(),
    snapshot, files: selectedFiles.map(({ source: _source, ...file }) => file), unavailableAttachments })
  if (bytes.length > 50_000_000 || bytes.length < 100) throw new Error('CUSTOMER_OFFER_PDF_LIMIT')
  const base = { bytes, fileName: currentSigningPdfFilename(draft.title, revision) }
  if (!format) return { ...base, contentType: 'application/pdf' }
  const { buildSigningExport } = await import('./contractSigningExport')
  const output = await buildSigningExport(base, snapshot, selectedFiles, async ({ source }) => {
    if (source.question_id || source.storage_bucket !== 'action-case-files' || typeof source.file_path !== 'string' ||
        !source.file_path.startsWith(`${ctx.orgId}/${caseId}/`) || source.file_path.includes('..'))
      throw new Error('CUSTOMER_OFFER_EXPORT_FILES')
    const stored = await db.storage.from(source.storage_bucket).download(source.file_path)
    if (stored.error || !stored.data) throw new Error('CUSTOMER_OFFER_EXPORT_FILES')
    const bytes = Buffer.from(await stored.data.arrayBuffer())
    if (terms && source.id === draft.termsAttachmentId && hash(bytes) !== terms.sha256)
      throw new Error('CUSTOMER_OFFER_EXPORT_TERMS')
    return bytes
  }, format)
  const current = await db.from('action_case_customer_contract_drafts').select('revision').eq('org_id', ctx.orgId).eq('action_case_id', caseId).maybeSingle()
  checked(current.error)
  if (current.data?.revision !== revision) throw new Error('CUSTOMER_OFFER_STALE')
  return output
}
export async function downloadContractSigningFile(ctx: Context, caseId: string, documentId: string, fileId: string, format?: SigningExportFormat) {
  await requireProject(ctx, caseId)
  const db = createSupabaseAdminClient(), result = await db.from(table).select('*').eq('org_id', ctx.orgId).eq('action_case_id', caseId).eq('id', offerId(documentId)).maybeSingle()
  checked(result.error)
  if (!result.data) throw new Error('CUSTOMER_OFFER_NOT_FOUND')
  const row = result.data as StoredVersion, file = fileId === 'pdf' ? null : row.files.find((f) => f.id === offerId(fileId)) ?? null
  if (fileId !== 'pdf' && !file) throw new Error('CUSTOMER_OFFER_NOT_FOUND')
  const prefix = `${ctx.orgId}/${caseId}/signing/${row.id}/`
  const readFrozen = async (target: FrozenFile | null) => {
    const path = target?.path ?? row.pdf_path
    if (!path.startsWith(prefix) || path.includes('..')) throw new Error('CUSTOMER_OFFER_FILES')
    const downloaded = await db.storage.from(CUSTOMER_OFFER_BUCKET).download(path)
    checked(downloaded.error)
    if (!downloaded.data) throw new Error('CUSTOMER_OFFER_FILES')
    const bytes = Buffer.from(await downloaded.data.arrayBuffer())
    if (bytes.length !== Number(target?.fileSizeBytes ?? row.pdf_size) || hash(bytes) !== (target?.sha256 ?? row.pdf_sha256)) throw new Error('CUSTOMER_OFFER_FILES')
    return bytes
  }
  const base = { bytes: await readFrozen(file), fileName: file?.fileName ?? signingPdfFilename(row) }
  if (!file && format) {
    if (row.files.length !== row.snapshot.attachmentIds.length || row.files.some((f, index) => f.id !== row.snapshot.attachmentIds[index]))
      throw new Error('CUSTOMER_OFFER_EXPORT_FILES')
    const { buildSigningExport } = await import('./contractSigningExport')
    return buildSigningExport(base, row.snapshot, row.files, readFrozen, format)
  }
  return { ...base, contentType: file?.contentType ?? 'application/pdf' }
}
