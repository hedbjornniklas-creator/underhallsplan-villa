import { NextResponse } from 'next/server'
import { customerOfferContext, customerOfferError, offerRequestBody } from '@/lib/action-cases/customerOffersHttp'
import { offerId } from '@/lib/action-cases/customerOffers'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { timeCommand, timeHundredths, type TimeEntry } from '@/lib/action-cases/projectTime'

export const dynamic = 'force-dynamic'
type Params = { params: Promise<{ caseId: string }> }
const invalid = (error: unknown) => {
  const message = error instanceof Error ? error.message : ''
  switch (message) {
    case 'TIME_FORBIDDEN': return NextResponse.json({ error: 'Du saknar behörighet för den här tidraden.' }, { status: 403 })
    case 'TIME_CLOSED': return NextResponse.json({ error: 'Projektet är avslutat.' }, { status: 409 })
    case 'TIME_STALE': return NextResponse.json({ error: 'Tidraden har ändrats av någon annan. Din ändring har inte sparats.' }, { status: 409 })
    case 'TIME_INVALID': return NextResponse.json({ error: 'Kontrollera moment, datum och antal timmar.' }, { status: 400 })
    case 'TIME_FAILED': return NextResponse.json({ error: 'Tidrapporteringen är inte tillgänglig just nu.' }, { status: 503 })
    default: return customerOfferError(error)
  }
}

export async function GET(_request: Request, { params }: Params) {
  try {
    const ctx = await customerOfferContext(), caseId = offerId((await params).caseId)
    const db = createSupabaseAdminClient()
    const project = await db.from('action_cases').select('manager_profile_id,status')
      .eq('org_id', ctx.orgId).eq('id', caseId).maybeSingle()
    if (project.error) throw Error('TIME_FAILED')
    if (!project.data) throw Error('TIME_FORBIDDEN')
    const closed = ['completed','cancelled'].includes(project.data.status)
    const manager = project.data.manager_profile_id === ctx.userId
    const rows: TimeEntry[] = []
    const size = 500
    if (new URL(_request.url).searchParams.get('view') === 'overview') {
      let hundredths = 0, updatedAt: string | null = null
      for (let offset = 0; ; offset += size) {
        const { data, error } = await db.from('action_case_time_entries')
          .select('hundredths,updated_at,removed').eq('org_id', ctx.orgId).eq('action_case_id', caseId)
          .order('updated_at', { ascending: false }).order('id').range(offset, offset + size - 1)
        if (error) throw Error('TIME_FAILED')
        updatedAt ??= data[0]?.updated_at ?? null
        for (const row of data) if (!row.removed) hundredths += row.hundredths
        if (data.length < size) break
      }
      return NextResponse.json({ hundredths, updatedAt, closed }, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    for (let offset = 0; ; offset += size) {
      const { data, error } = await db.from('action_case_time_entries')
        .select('id,revision,work_date,target,target_title,note,hundredths,created_by')
        .eq('org_id', ctx.orgId).eq('action_case_id', caseId).eq('removed', false)
        .order('work_date').order('created_at').order('id').range(offset, offset + size - 1)
      if (error) throw Error('TIME_FAILED')
      for (const r of data) rows.push({
        id: r.id, revision: r.revision, target: r.target, title: r.target_title, date: r.work_date, note: r.note,
        hours: String(r.hundredths / 100).replace('.', ','), editable: !closed && (manager || r.created_by === ctx.userId),
      })
      if (data.length < size) break
    }
    return NextResponse.json({ closed, rows }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) { return invalid(error) }
}

export async function POST(request: Request, { params }: Params) {
  try {
    const ctx = await customerOfferContext(), caseId = offerId((await params).caseId)
    const row = timeCommand(await offerRequestBody(request))
    const result = await createSupabaseAdminClient().rpc('write_action_case_time_entry', {
      p_org: ctx.orgId, p_case: caseId, p_actor: ctx.userId, p_id: row.id, p_revision: row.revision, p_remove: row.remove,
      p_date: row.remove ? null : row.date, p_target: row.remove ? null : row.target,
      p_note: row.remove ? null : row.note, p_hundredths: row.remove ? null : timeHundredths(row.hours),
    })
    if (result.error) throw Error(result.error.message.match(/TIME_(FORBIDDEN|CLOSED|STALE|INVALID)/)?.[0] ?? 'TIME_FAILED')
    return NextResponse.json({ revision: result.data })
  } catch (error) { return invalid(error) }
}
