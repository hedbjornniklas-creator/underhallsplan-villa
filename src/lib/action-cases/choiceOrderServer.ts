import 'server-only'
import { choiceDocumentIssuer } from './choiceDocumentIssuerServer'
import { customerOptionDecision } from './customerPlanning'
import { randomUUID } from 'node:crypto'
import { PDFDocument } from 'pdf-lib'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { CUSTOMER_OFFER_BUCKET, offerId } from './customerOffers'
import { getCustomerPlanning } from './customerOffersServer'
import { billingSourceContext } from './billingFlowSources'
import { renderChoiceOfferPdf } from './choiceOfferPdf'
import { additionCustomerLabel, additionIssues, additionPrice, normalizeAdditionTerms, type AdditionCustomer, type AdditionRecord, type AdditionTerms } from './choiceOrder'
import { prepareSignedUpload, readUploadTicket } from './contractSigningDeliveryServer'

type Actor = { orgId: string; userId: string }
type Row = AdditionRecord & { document_path: string | null; signed_path: string | null }
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' })
const fail = (code: string): never => { throw new Error('ORDER_' + code) }

async function contractCustomers(db: ReturnType<typeof createSupabaseAdminClient>, orgId: string, caseId: string): Promise<AdditionCustomer[] | undefined> {
  const { data, error } = await db.from('action_case_contract_signing_documents')
    .select('customers:snapshot->contractParties->customers,signatory:snapshot->contractParties->business->>signatoryName,primaryName:snapshot->>customerName')
    .eq('org_id', orgId).eq('action_case_id', caseId).is('released_at', null).maybeSingle()
  if (error) return fail('UNAVAILABLE')
  if (!data) return undefined
  // Older contracts only have customerName. Never copy personal numbers into an order.
  const customers = Array.isArray(data.customers) && data.customers.length ? data.customers : [{ name: data.primaryName }]
  return customers.map(row => {
    if (!row || typeof row !== 'object' || !('name' in row) || typeof row.name !== 'string' || !row.name.trim()) return fail('CUSTOMER')
    return { name: row.name.trim(), ...(data.signatory?.trim() ? { signatoryName: data.signatory.trim() } : {}) }
  })
}

async function workspace(ctx: Actor, caseId: string, categoryId: string) {
  const db = createSupabaseAdminClient()
  const project = await db.from('action_cases').select('manager_profile_id,title,customer_name,property_address,status')
    .eq('org_id', ctx.orgId).eq('id', offerId(caseId)).maybeSingle()
  if (!project.data || project.data.manager_profile_id !== ctx.userId || project.data.status === 'cancelled') return fail('FORBIDDEN')
  const rows = await db.from('action_case_choice_orders')
    .select('order_id,version,revision,status,snapshot,document_path,signed_path,approved_by,approved_on')
    .eq('org_id', ctx.orgId).eq('action_case_id', caseId).eq('order_id', offerId(categoryId))
    .order('version', { ascending: false })
  if (rows.error) return fail('UNAVAILABLE')
  const history = rows.data as Row[]
  const current: Row | undefined = history[0]
  return { db, project: project.data, history, current }
}

export async function readChoiceOrder(ctx: Actor, caseId: string, order: string, params: URLSearchParams) {
  const { db, project, history } = await workspace(ctx,caseId,order)
  if (params.has('file')) {
    const row = history.find(r => r.version === Number(params.get('version')))
    const path = params.get('file') === 'signed' ? row?.signed_path : row?.document_path
    if (!row || !path || !path.startsWith([ctx.orgId,caseId,'additions',order,row.version,''].join('/'))) return fail('INVALID')
    const result = await db.storage.from(CUSTOMER_OFFER_BUCKET).createSignedUrl(path, 300,
      params.has('download') ? { download: 'Tillagg-v' + row.version + '.pdf' } : undefined)
    if (!result.data) return fail('FILES')
    return Response.redirect(result.data.signedUrl, 302)
  }
  const parties = history[0]?.status === 'locked' ? history[0].snapshot
    : { customer: project.customer_name, customers: await contractCustomers(db, ctx.orgId, caseId) }
  return Response.json({ customer: additionCustomerLabel(parties),
    history: history.map(({order_id,version,revision,status,snapshot,approved_on,approved_by,document_path}) =>
      ({order_id,version,revision,status,snapshot,approved_on,approved_by,
        withdrawnFromLock:status === 'withdrawn' && !!document_path})) }, { headers: { 'Cache-Control': 'private, no-store' } })
}

export async function changeChoiceOrder(ctx: Actor, caseId: string, order: string, body: Record<string, unknown>) {
  const { db, project, current } = await workspace(ctx,caseId,order)
  const { operation, revision, version } = body
  if (version !== (current?.version ?? 0) || revision !== (current?.revision ?? 0)) return fail('STALE')
  const store = db.storage.from(CUSTOMER_OFFER_BUCKET)
  async function write(action: string, data: Record<string, unknown>) {
    const result = await db.rpc('write_choice_order', { p_org:ctx.orgId, p_case:caseId, p_actor:ctx.userId, p_order:order,
      p_version:version, p_revision:revision, p_action:action, p_data:data })
    if (result.error) {
      const code = result.error.message.match(/ORDER_[A-Z_]+/)?.[0]
      throw new Error(code || (result.error.code === '23505' ? 'ORDER_OVERLAP' : 'ORDER_SAVE'))
    }
    return { saved:true }
  }
  if (operation === 'withdraw') return write('withdraw',{})
  if (operation === 'prepare' || operation === 'complete') {
    if (current?.status !== 'locked' || body.confirmed !== true) return fail('STALE')
    const folder = 'additions/' + order + '/' + current.version
    if (operation === 'prepare') return { upload:await prepareSignedUpload(ctx,caseId,body,order,current.revision,folder) }
    const ticket = readUploadTicket(ctx,caseId,order,body.ticket,folder)
    if (ticket.revision !== current.revision || typeof body.name !== 'string' || !body.name.trim() ||
        body.name.length > 200 || typeof body.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(body.date) ||
        body.date > today() || !Number.isFinite(Date.parse(body.date)) || new Date(body.date).toISOString().slice(0,10) !== body.date)
      return fail('INVALID')
    const copy = await store.download(ticket.path)
    if (!copy.data || copy.data.size !== ticket.fileSizeBytes || copy.data.size > 20_000_000) return fail('FILES')
    const bytes = await copy.data.arrayBuffer()
    try {
      if (!(await PDFDocument.load(bytes)).getPageCount()) return fail('FILES')
    } catch { return fail('FILES') }
    // Fingerprints must be derived from the locked snapshot, never the submitted form.
    const { candidates } = billingSourceContext({ additions:[{orderId:order,version,snapshot:current.snapshot}] },ctx.userId)
    const parts = Object.fromEntries(candidates.map(part=>[part.key,part.fingerprint]))
    return write('approve',{ path:ticket.path,name:body.name,date:body.date,parts })
  }
  if (!['save','preview','lock'].includes(String(operation)) || current?.status === 'locked' || !body.terms) return fail('INVALID')
  const optionId = offerId(body.optionId)
  if (current?.status === 'draft' && current.snapshot.optionId !== optionId) return fail('STALE')
  const planning = await getCustomerPlanning(ctx,caseId)
  if (!planning.available || planning.revision !== body.planningRevision) return fail('STALE')
  const item = planning.items.find(i => i.id === optionId)
  const category = planning.categories?.find(c => c.id === order && c.optionIds.includes(optionId))
  if (!item || !category) return fail('INVALID')
  // A customer can switch alternatives without changing the internal planning revision.
  const approved = planning.orders?.some(row => row.orderId === order && row.optionId === optionId && row.status === 'approved')
  if (!approved && (current?.status !== 'draft' || operation === 'lock') &&
      customerOptionDecision(planning.sharedChoices, category, optionId) === 'declined') return fail('STALE')
  const totalOre = additionPrice(item)
  if (!totalOre) return fail('INVALID')
  const terms = normalizeAdditionTerms(body.terms as AdditionTerms)
  const allowed = new Set((planning.optionFiles ?? []).filter(f => f.optionId === optionId).map(f => f.fileId))
  if (terms.fileIds.some(id => !allowed.has(id))) return fail('FILES')
  const [billing, customers] = await Promise.all([
    db.from('action_case_billing').select('customer_id').eq('org_id',ctx.orgId).eq('action_case_id',caseId).maybeSingle(),
    contractCustomers(db, ctx.orgId, caseId),
  ])
  if (billing.error) return fail('UNAVAILABLE')
  const snapshot = { ...terms, optionId, category:category.title, title:item.title, planningRevision:planning.revision,
    project:project.title, customer:project.customer_name, customers, totalOre, customerId:billing.data?.customer_id ?? null }
  if (operation === 'save') {
    await write('save',{ snapshot })
    // write_choice_order inserts a new draft at revision 1, then increments once per save.
    const same = current?.status === 'draft'
    return { saved:true, draft:{ order_id:order, status:'draft', snapshot,
      version:same ? current.version : Number(version)+1, revision:same ? current.revision+1 : 2 } }
  }
  const preview = operation === 'preview'
  if (!preview && (!additionCustomerLabel(snapshot).trim() || additionIssues(item,terms).length)) return fail('INVALID')
  const next = current?.status === 'draft' ? current.version : Number(version)+1
  const issuer = await choiceDocumentIssuer(ctx.orgId, caseId, 'order')
  const attachments = terms.fileIds.length ? await db.from('action_case_attachments')
    .select('id,file_name,file_path,storage_bucket,content_type,file_size_bytes')
    .eq('org_id',ctx.orgId).eq('action_case_id',caseId).in('id',terms.fileIds) : {data:[]}
  const files = terms.fileIds.map(id => {
    const f = attachments.data?.find(a => a.id === id)
    if (!f || f.content_type !== 'application/pdf' || f.storage_bucket !== 'action-case-files' ||
        !f.file_path.startsWith(ctx.orgId + '/' + caseId + '/') || f.file_path.includes('..')) return fail('FILES')
    return f
  })
  if (files.reduce((sum,f) => sum + f.file_size_bytes,0) > 20_000_000) return fail('FILES')
  const bytes = await renderChoiceOfferPdf({item, category:category.title, specification:category.specification,
    propertyAddress:project.property_address ?? '', issuer, date:today(),
    files:files.map(f=>f.file_name), reference:order.slice(0,8) + '-v' + next, order:snapshot })
  // Archive a single immutable customer PDF. Project originals can change independently.
  const pdf = await PDFDocument.load(bytes)
  for (const f of files) {
    const file = await db.storage.from(f.storage_bucket).download(f.file_path)
    if (!file.data || file.data.size !== f.file_size_bytes) return fail('FILES')
    const original = await PDFDocument.load(await file.data.arrayBuffer()).catch(()=>fail('FILES'))
    for (const page of await pdf.copyPages(original,original.getPageIndices())) pdf.addPage(page)
  }
  const combined = files.length ? Buffer.from(await pdf.save()) : bytes
  if (combined.length > 20_000_000) return fail('FILES')
  if (preview) return new Response(new Uint8Array(combined), { headers:{'Content-Type':'application/pdf','Cache-Control':'private, no-store'} })
  const path = [ctx.orgId,caseId,'additions',order,next,'document',randomUUID()+'.pdf'].join('/')
  const saved = await store.upload(path, combined, { contentType:'application/pdf', upsert:false })
  if (saved.error) return fail('FILES')
  try { return await write('lock',{snapshot,path}) }
  catch (error) {
    // Do not discard the only copy when the commit outcome is unknown.
    const existing = await workspace(ctx,caseId,order).catch(()=>null)
    if (existing && !existing.history.some(r=>r.document_path===path)) await store.remove([path])
    throw error
  }
}
