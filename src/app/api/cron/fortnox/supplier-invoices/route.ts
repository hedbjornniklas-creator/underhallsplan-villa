import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { runFortnoxAutomaticBatch } from '@/lib/supplier-invoices/fortnoxAutomaticServer'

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
    const batch = await runFortnoxAutomaticBatch()
    return NextResponse.json({ ok: batch.failed === 0, ...batch }, { status: batch.failed ? 503 : 200, headers })
  } catch {
    return NextResponse.json({ ok: false, error: 'FORTNOX_SYNC_UNAVAILABLE' }, { status: 503, headers })
  }
}
