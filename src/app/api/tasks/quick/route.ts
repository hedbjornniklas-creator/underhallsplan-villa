import { after, NextResponse } from 'next/server'
import { customerOfferContext, customerOfferError, offerRequestBody } from '@/lib/action-cases/customerOffersHttp'
import { questionUuid } from '@/lib/action-cases/projectQuestions'
import { getQuestionDialogue, getQuickQuestionDialogue, requireQuestionParticipant } from '@/lib/action-cases/questionDialogueServer'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { markTaskConversationRead } from '@/lib/tasks/conversation'
import { runTaskFollowupBatch } from '@/lib/tasks/automation'

export const dynamic = 'force-dynamic'

type Context = Awaited<ReturnType<typeof customerOfferContext>>
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status })
const stale = () => fail('Uppgiften har ändrats eller behöver hanteras i detaljvyn. Uppdatera listan och kontrollera igen.', 409)
const validVersion = (n: unknown) => Number.isSafeInteger(n) && Number(n) > 0

async function taskMember(ctx: Context, id: string) {
  const { data, error } = await createSupabaseAdminClient().from('operational_tasks')
    .select('issuer_profile_id,assignee_profile_id,status').eq('id', id).eq('org_id', ctx.orgId).is('archived_at', null).maybeSingle()
  if (error || !data || ![data.issuer_profile_id, data.assignee_profile_id].includes(ctx.userId)) return null
  return data
}

// Fetch notes only for the open conversation, never as part of the list or recipient payload.
export async function GET(request: Request) {
  try {
    const ctx = await customerOfferContext()
    const params = new URL(request.url).searchParams
    const id = params.get('id'), caseId = params.get('caseId')
    if (!questionUuid(id) || (caseId !== null && !questionUuid(caseId))) return fail('Ogiltigt val.')
    if (caseId && params.get('view') === 'latest') {
      const unreadId = params.get('unreadId')
      if (unreadId !== null && !questionUuid(unreadId)) return fail('Ogiltigt meddelande.')
      const dialogue = await getQuickQuestionDialogue(ctx, caseId, id, unreadId)
      return NextResponse.json({ dialogue }, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    const db = createSupabaseAdminClient()
    if (caseId) {
      const dialogue = await getQuestionDialogue(ctx, caseId, id)
      const notes = await db.from('action_case_question_events').select('id,actor_name,message,created_at')
        .eq('org_id', ctx.orgId).eq('action_case_id', caseId).eq('question_id', id).eq('operation','note')
        .order('created_at', { ascending: false }).limit(50)
      if (notes.error) return fail('Kunde inte hämta anteckningarna.', 503)
      return NextResponse.json({ dialogue, notes: notes.data }, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (!await taskMember(ctx, id)) return fail('Uppgiften är inte tillgänglig.', 403)
    const notes = await db.from('task_inbox_notes').select('id,message,created_at')
      .eq('org_id', ctx.orgId).eq('task_id', id).eq('author_id', ctx.userId)
      .order('created_at', { ascending: false }).limit(50)
    if (notes.error) return fail('Kunde inte hämta anteckningarna.', 503)
    return NextResponse.json({ notes: notes.data }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) { return customerOfferError(error) }
}

export async function POST(request: Request) {
  try {
    if (request.headers.get('origin') !== new URL(request.url).origin) return fail('Felaktigt ursprung.', 403)
    const ctx = await customerOfferContext()
    const body = await offerRequestBody(request)
    const { action, items, id, caseId, requestId, messageIds, throughEventId, recipientId, version } = body
    const db = createSupabaseAdminClient()
    if (action === 'complete') {
      if (!Array.isArray(items) || !items.length || items.length > 100 || new Set(items.map(i => i?.id)).size !== items.length
        || items.some(i => !questionUuid(i?.id) || (i.caseId === undefined ? !validVersion(i.taskVersion)
          : !questionUuid(i.caseId) || !validVersion(i.revision) || (i.taskId != null && (!questionUuid(i.taskId) || !validVersion(i.taskVersion)))))) {
        return fail('Välj 1 till 100 uppgifter på sidan.')
      }
      const result = await db.rpc('complete_gizmo_inbox', {
        p_org: ctx.orgId, p_actor: ctx.userId, p_items: items, p_notify: body.confirmNotifications === true,
      })
      if (result.error || result.data !== items.length) return stale()
      return NextResponse.json({ completed: result.data })
    }
    if (!questionUuid(id)) return fail('Ogiltigt val.')
    if (action === 'read_dialogue' && questionUuid(caseId)) {
      if (!Array.isArray(messageIds) || !messageIds.length || messageIds.length > 80 || !messageIds.every(questionUuid)) return fail('Ogiltiga meddelanden.')
      await requireQuestionParticipant(ctx, caseId, id)
      const shown = await db.from('action_case_question_messages').select('id').eq('question_id', id).eq('operation','reply').in('id', messageIds)
      if (shown.error || shown.data.length !== messageIds.length) return stale()
      const receipts = await db.from('question_inbox_reads').upsert(shown.data.map(m => ({
        question_id: id, message_id: m.id, profile_id: ctx.userId,
      })), { ignoreDuplicates: true })
      if (receipts.error) return fail('Läsmarkeringen kunde inte sparas.', 503)
      return NextResponse.json({ read: true })
    }
    const task = await taskMember(ctx, id)
    if (!task) return fail('Uppgiften är inte tillgänglig.', 403)
    if (action === 'read_task' && questionUuid(throughEventId)) {
      await markTaskConversationRead({ taskId: id, throughEventId, reader: { kind: 'profile', profileId: ctx.userId } })
      return NextResponse.json({ read: true })
    }
    const message = typeof body.message === 'string' ? body.message.trim() : ''
    if (!questionUuid(requestId) || !message || message.length > 4000) return fail('Skriv en text på högst 4 000 tecken.')
    if (action === 'note') {
      if (['approved', 'cancelled'].includes(task.status)) return stale()
      const result = await db.from('task_inbox_notes').insert({
        id: requestId, org_id: ctx.orgId, task_id: id, author_id: ctx.userId, message,
      })
      if (result.error) {
        if (result.error.code !== '23505') return fail('Kommentaren kunde inte sparas.', 503)
        const prior = await db.from('task_inbox_notes').select('message').eq('id',requestId).eq('task_id',id)
          .eq('org_id',ctx.orgId).eq('author_id',ctx.userId).maybeSingle()
        if (prior.data?.message !== message) return stale()
      }
      return NextResponse.json({ saved: requestId })
    }
    if (action === 'reply' && questionUuid(recipientId) && validVersion(version)) {
      const result = await db.rpc('reply_gizmo_task', {
        p_org: ctx.orgId, p_actor: ctx.userId, p_task: id, p_version: version,
        p_recipient: recipientId, p_request: requestId, p_text: message,
      })
      if (result.error || result.data !== requestId) return stale()
      after(async () => {
        try { await runTaskFollowupBatch({ limit: 5 }) } catch { console.error('TASK_QUICK_REPLY_DELIVERY_FAILED') }
      })
      return NextResponse.json({ saved: requestId })
    }
    return fail('Ogiltig åtgärd.')
  } catch (error) { return customerOfferError(error) }
}
