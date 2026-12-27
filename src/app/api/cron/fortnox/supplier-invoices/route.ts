import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { runFortnoxCompanySyncBatch } from '@/lib/supplier-invoices/fortnoxCompanySync'
import { runFortnoxArchiveBatch } from '@/lib/supplier-invoices/fortnoxOriginalArchive'
import { runInvoiceStatusBatch } from '@/lib/action-cases/invoiceStatusSync'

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
    const [imports, invoiceStatus] = await Promise.all([
      runFortnoxCompanySyncBatch().then(async batch => ({
        ...batch, archive: await runFortnoxArchiveBatch(stopAt).catch(() => ({ unavailable: true })),
      })),
      runInvoiceStatusBatch(stopAt).catch(() => ({ unavailable: true })),
    ])
    return NextResponse.json({ ok: imports.failed === 0, ...imports, invoiceStatus }, { status: imports.failed ? 503 : 200, headers })
  } catch {
    return NextResponse.json({ ok: false, error: 'FORTNOX_SYNC_UNAVAILABLE' }, { status: 503, headers })
  }
}
