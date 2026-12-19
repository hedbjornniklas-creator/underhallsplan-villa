import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { runFortnoxCompanySyncBatch } from '@/lib/supplier-invoices/fortnoxCompanySync'
import { runFortnoxArchiveBatch } from '@/lib/supplier-invoices/fortnoxOriginalArchive'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 120

const headers = { 'Cache-Control': 'private, no-store' }

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET?.trim()
  if (!secret) return NextResponse.json({ ok: false, error: 'CRON_UNAVAILABLE' }, { status: 503, headers })
  const expected = Buffer.from(`Bearer ${secret}`)
  const provided = Buffer.from(request.headers.get('authorization') ?? '')
  if (expected.length !== provided.length || !timingSafeEqual(expected, provided)) {
    return NextResponse.json({ ok: false, error: 'UNAUTHORIZED' }, { status: 401, headers })
  }
  try {
    const stopAt = Date.now() + 70_000
    const batch = await runFortnoxCompanySyncBatch()
    const archive = await runFortnoxArchiveBatch(stopAt).catch(() => ({ unavailable: true }))
    return NextResponse.json({ ok: batch.failed === 0, ...batch, archive }, { status: batch.failed ? 503 : 200, headers })
  } catch {
    return NextResponse.json({ ok: false, error: 'FORTNOX_SYNC_UNAVAILABLE' }, { status: 503, headers })
  }
}
