import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import type { EbInspectionReport } from '../src/lib/eb/server'
import type * as Snapshots from '../src/lib/eb/reportSnapshot'
import type * as DeliveryRoute from '../src/app/api/eb/projects/[projectId]/inspections/[inspectionId]/report-delivery/route'
import type * as Customer from '../src/lib/eb/followUpCustomer'
import type * as EmailTemplates from '../src/lib/inspections/reportEmailTemplates'
import type * as ReportFamily from '../src/lib/inspections/reportFamily'

// Execute the production helper and POST flow with all I/O replaced. An
// unexpected dependency fails closed; no database, PDF worker or mail is used.
function load<T>(path: string, dependencies: Record<string, unknown>): T {
  const source = readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
  const output = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
  } }).outputText
  const compiledModule = { exports: {} }
  new Function('require', 'module', 'exports', output)((name: string) => {
    if (name in dependencies) return dependencies[name]
    throw new Error(`Unexpected publication test dependency: ${name}`)
  }, compiledModule, compiledModule.exports)
  return compiledModule.exports as T
}

const snapshots = load<typeof Snapshots>('src/lib/eb/reportSnapshot.ts', {})
const customer = load<typeof Customer>('src/lib/eb/followUpCustomer.ts', { 'server-only': {} })
const emailTemplates = load<typeof EmailTemplates>('src/lib/inspections/reportEmailTemplates.ts', { 'server-only': {} })
const reportFamily = load<typeof ReportFamily>('src/lib/inspections/reportFamily.ts', { 'server-only': {} })
const lockedAt = '2026-09-08T09:12:34.567+00:00'
const previousLockedAt = '2026-09-01T08:00:00.000+00:00'

function reportFixture(): EbInspectionReport {
  const inspection = {
    inspectionId: 'inspection', status: 'draft', reportLockedAt: null,
    reportLockedBy: null, reportDistributionDate: null, reportDeliveryStatus: 'not_sent',
    reportLastSentAt: null, date: '2026-09-07', assignmentNumber: 'EB-2026-01',
  }
  return {
    project: { id: 'project', title: 'Frozen project', address: 'Testvägen 1',
      ownerProfileId: 'inspector', clientName: 'Beställare', clientEmail: 'buyer@example.test',
      inspections: [inspection], agreementItems: [] },
    inspection, participants: [], projectAttachments: [], remediationAssignees: [],
    reportDraft: { sections: [{ key: 'scope', text: 'FROZEN REPORT TEXT' }], sourceSnapshot: null },
    notes: [{ id: 'note', noteText: 'FROZEN NOTE' }], images: [{ id: 'image', filePath: 'frozen.jpg' }],
    inspectionDocuments: [], checkpoints: [], markers: [], disciplines: [], statuses: [],
    suggestions: [], branding: { signature: {
      locationAndDate: 'Teststad, den 1 september 2026', inspectorName: 'Test Inspector',
      avatarUrl: null, signatureUrl: null, credentialLines: [],
    } },
  } as unknown as EbInspectionReport
}

function snapshotReport(value: unknown) {
  assert.ok(snapshots.isEbReportSnapshotPayloadV1(value))
  return value
}

test('publication timestamp updates both inspection copies without replacing frozen content or mutating the source', () => {
  const payload = snapshots.createEbReportSnapshotPayloadV1(reportFixture())
  const otherInspection = { ...payload.report.inspection, inspectionId: 'other', reportLockedAt: previousLockedAt }
  payload.report.project.inspections.push(otherInspection)
  const original = structuredClone(payload)
  const published = snapshotReport(snapshots.withEbReportLockTimestamp(payload, lockedAt))

  const expected = structuredClone(original)
  expected.report.inspection.reportLockedAt = lockedAt
  expected.report.project.inspections[0].reportLockedAt = lockedAt
  assert.deepEqual(published, expected)
  assert.deepEqual(payload, original)
  assert.equal(published.report.project.inspections[1], otherInspection)
  assert.equal(published.report.notes, payload.report.notes)
  assert.equal(published.report.reportDraft, payload.report.reportDraft)
  assert.equal(published.deliveryDocuments, payload.deliveryDocuments)
})

test('missing/invalid timestamps and unknown snapshot schemas cannot invent publication metadata', () => {
  const payload = snapshots.createEbReportSnapshotPayloadV1(reportFixture())
  for (const timestamp of ['', 'not-a-timestamp']) {
    assert.equal(snapshots.withEbReportLockTimestamp(payload, timestamp), payload)
  }
  for (const payload of [null, {}, { schemaVersion: 'eb_v1' }]) {
    assert.equal(snapshots.withEbReportLockTimestamp(payload, lockedAt), payload)
  }
})

test('recording subsequent delivery metadata retains the confirmed publication timestamp', () => {
  const payload = snapshots.createEbReportSnapshotPayloadV1(reportFixture())
  const published = snapshots.withEbReportIssueDate(snapshots.withEbReportLockTimestamp(payload, lockedAt), lockedAt)
  const delivered = snapshotReport(snapshots.withEbReportDeliveryTimestamp(published, '2026-09-08T22:30:00.000Z'))
  assert.equal(delivered.report.inspection.reportLockedAt, lockedAt)
  assert.equal(delivered.report.project.inspections[0].reportLockedAt, lockedAt)
  assert.equal(delivered.report.inspection.reportDistributionDate, '2026-09-08')
  assert.equal(delivered.meta.reportDate, '2026-09-08')
  assert.equal(delivered.report.branding.signature?.locationAndDate, 'Teststad, den 8 september 2026')
  assert.equal(delivered.report.inspection.reportLastSentAt, '2026-09-08T22:30:00.000Z')
  assert.equal(delivered.report.notes[0].noteText, 'FROZEN NOTE')
})

type Row = Record<string, unknown>
type QueryResult = { data: Row | Row[] | null; error: { message: string } | null }
type FixtureOptions = {
  parentFamily?: string | null
  parentType?: string | null
  parentMissing?: boolean
  parentReadError?: boolean
  obBinding?: boolean
  bindingReadError?: boolean
  frozen?: boolean
  frozenLockedAt?: string | null
  lockError?: boolean
  lockResult?: unknown
  publicationError?: boolean
  missingPublicationRow?: boolean
  sendError?: boolean
  unlockAfterSnapshot?: boolean
  unlockHistoryError?: boolean
  frozenCreatedAt?: string
  deliveryCustomer?: string | null
  establishedCustomer?: boolean
  purchased?: boolean
  concurrentCustomer?: string
  customerError?: string
  initializeError?: string
  issueDateError?: boolean
  projectEmail?: string | null
  primaryRecipient?: string | null
  participantEmails?: string[]
  extraRecipients?: string[]
}

function routeFixture(options: FixtureOptions = {}) {
  const live = reportFixture()
  if ('projectEmail' in options) live.project.clientEmail = options.projectEmail ?? null
  let deliveryCustomer = {
    email: 'deliveryCustomer' in options ? options.deliveryCustomer ?? null : live.project.clientEmail,
    established: options.establishedCustomer ?? false,
    purchased: options.purchased ?? false,
  }
  if (options.frozen) {
    live.inspection.reportLockedAt = lockedAt
    live.inspection.status = 'completed'
  }
  const frozen = snapshots.createEbReportSnapshotPayloadV1(live)
  frozen.createdAt = options.frozenCreatedAt ?? '2026-09-01T07:00:00.000Z'
  frozen.report.inspection.reportLockedAt = options.frozenLockedAt ?? null
  frozen.report.project.inspections[0].reportLockedAt = options.frozenLockedAt ?? null
  const frozenOriginal = structuredClone(frozen)
  if (options.frozen) {
    live.notes[0].noteText = 'CHANGED LIVE NOTE'
    live.reportDraft.sections[0].text = 'CHANGED LIVE REPORT'
  }
  const previousLink: Row = {
    id: 'previous-link', org_id: 'org', inspection_id: 'inspection', token_hash: 'old-hash',
    snapshot_payload: frozen, snapshot_schema_version: 'eb_v1',
    created_at: '2026-09-01T07:00:00.000Z', revoked_at: null, pdf_status: 'ready',
    pdf_storage_bucket: 'reports', pdf_storage_path: 'frozen.pdf',
  }
  const links: Row[] = [previousLink]
  const outbound: Row[] = []
  const sentMessages: Row[] = []
  const events: string[] = []
  const scheduled: Array<() => Promise<void>> = []
  const insertedSnapshots: unknown[] = []
  const issueDateWrites: Array<{ date: unknown; succeeded: boolean }> = []
  let reportReads = 0
  const expectedPublishedLockedAt = options.frozenLockedAt || (
    options.frozen && (options.unlockAfterSnapshot || options.unlockHistoryError ||
      !Number.isFinite(Date.parse(frozen.createdAt)) || Date.parse(frozen.createdAt) > Date.parse(lockedAt))
      ? null : lockedAt
  )

  const admin = {
    rpc: async (name: string, input: Record<string, unknown>) => {
      assert.equal(name, 'lock_eb_inspection_report')
      assert.deepEqual(input, { p_org_id: 'org', p_project_id: 'project',
        p_inspection_id: 'inspection', p_performed_by: 'inspector' })
      events.push('lock')
      if (options.lockError) return { data: null, error: { message: 'LOCK_FAILED' } }
      const result = 'lockResult' in options ? options.lockResult : lockedAt
      if (typeof result === 'string' && Number.isFinite(Date.parse(result))) {
        live.inspection.reportLockedAt = result
        live.inspection.status = 'completed'
      }
      return { data: result, error: null }
    },
    from: (table: string) => {
      let operation = 'select'
      let patch: Row = {}
      let single = false
      let lockHistoryCheck = false
      let rowLimit = Infinity
      const filters: Array<(row: Row) => boolean> = []
      const execute = (): QueryResult => {
        if (table === 'ob_organization_bindings') {
          assert.equal(operation, 'select')
          assert.equal(single, true)
          assert.ok(filters.every(filter => filter({ inspection_id: 'inspection' })))
          assert.ok(filters.some(filter => !filter({ inspection_id: 'other-inspection' })))
          return { data: options.obBinding ? { inspection_id: 'inspection' } : null,
            error: options.bindingReadError ? { message: 'DATABASE_UNAVAILABLE' } : null }
        }
        if (table === 'inspections') {
          assert.equal(operation, 'select')
          assert.equal(single, true)
          const row = { id: 'inspection', inspection_family: 'parentFamily' in options ? options.parentFamily : 'EB',
            type: 'parentType' in options ? options.parentType : 'SLB' }
          assert.ok(filters.every(filter => filter(row)))
          assert.ok(filters.some(filter => !filter({ ...row, id: 'other-inspection' })))
          return { data: options.parentMissing ? null : row,
            error: options.parentReadError ? { message: 'DATABASE_UNAVAILABLE' } : null }
        }
        if (table === 'inspection_report_links') {
          if (operation === 'insert') {
            assert.ok(patch.revoked_at, 'The inserted link must be inactive until publication is confirmed')
            events.push('stage')
            insertedSnapshots.push(structuredClone(patch.snapshot_payload))
            const row = { ...structuredClone(patch), id: 'new-link', created_at: '2026-09-08T09:12:34.500Z' }
            links.push(row)
            return { data: row, error: null }
          }
          const matches = links.filter(row => filters.every(filter => filter(row)))
          if (operation === 'update') {
            if ('revoked_at' in patch && patch.revoked_at === null) {
              events.push('publish')
              const payload = snapshotReport(patch.snapshot_payload)
              assert.equal(payload.report.inspection.reportLockedAt, expectedPublishedLockedAt)
              if (options.frozen) {
                assert.equal(payload.meta.reportDate, frozenOriginal.meta.reportDate,
                  'A resend cannot change the original report date')
                assert.deepEqual(payload.report.branding, frozenOriginal.report.branding,
                  'A resend cannot silently rewrite the signed report content')
              } else {
                assert.equal(payload.meta.reportDate, '2026-09-08', 'The confirmed lock day dates a new publication')
                assert.equal(payload.report.inspection.reportDistributionDate, '2026-09-08')
                assert.equal(payload.report.branding.signature?.locationAndDate, 'Teststad, den 8 september 2026',
                  'The signature is correct before the PDF-eligible link is published')
              }
              if (options.publicationError) return { data: null, error: { message: 'PUBLICATION_FAILED' } }
              if (options.missingPublicationRow) return { data: null, error: null }
            } else if ('revoked_at' in patch) {
              events.push(matches.some(row => row.id === 'previous-link') ? 'revoke-previous' : 'revoke-new')
            } else if ('snapshot_payload' in patch) {
              events.push('delivery-metadata')
            }
            for (const row of matches) Object.assign(row, structuredClone(patch))
          }
          const rows = matches.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, rowLimit)
          return { data: single ? rows[0] ?? null : rows, error: null }
        }
        if (table === 'outbound_messages') {
          if (operation === 'insert') {
            events.push('outbound')
            const row = { ...patch, id: `message-${outbound.length}`, created_at: '2026-09-08T09:12:35.000Z' }
            outbound.push(row)
            return { data: row, error: null }
          }
          const rows = outbound.filter(row => filters.every(filter => filter(row)))
          if (operation === 'update') for (const row of rows) Object.assign(row, patch)
          return { data: single ? rows[0] ?? null : rows, error: null }
        }
        if (table === 'eb_inspection_details') {
          assert.equal(operation, 'update')
          issueDateWrites.push({ date: patch.report_distribution_date, succeeded: !options.issueDateError })
          if (options.issueDateError) return { data: null, error: { message: 'ISSUE_DATE_STORAGE_FAILED' } }
          live.inspection.reportDistributionDate = patch.report_distribution_date as string
          return { data: null, error: null }
        }
        if (table === 'profiles') return { data: { email: 'inspector@example.test' }, error: null }
        if (table === 'inspection_lock_events' && lockHistoryCheck) {
          events.push('check-lock-history')
          assert.equal(single, true)
          const currentUnlock = { org_id: 'org', inspection_id: 'inspection', action: 'unlock' }
          assert.ok(filters.every(filter => filter(currentUnlock)))
          for (const changed of [{ org_id: 'other' }, { inspection_id: 'other' }, { action: 'lock' }]) {
            assert.equal(filters.every(filter => filter({ ...currentUnlock, ...changed })), false)
          }
          if (options.unlockHistoryError) return { data: null, error: { message: 'AUDIT_UNAVAILABLE' } }
          return { data: options.unlockAfterSnapshot ? { id: 'unlock' } : null, error: null }
        }
        if (table === 'eb_participants') return { data: (options.participantEmails ?? []).map(email => ({
          email, receives_report: true, role_label: 'Entreprenör',
        })), error: null }
        if (table === 'inspection_lock_events') return { data: [], error: null }
        throw new Error(`Unexpected publication test table ${table}`)
      }
      const query = {
        select: () => query,
        insert: (value: Row) => { operation = 'insert'; patch = value; return query },
        update: (value: Row) => { operation = 'update'; patch = value; return query },
        eq: (key: string, value: unknown) => { filters.push(row => row[key] === value); return query },
        neq: (key: string, value: unknown) => { filters.push(row => row[key] !== value); return query },
        is: (key: string, value: unknown) => { filters.push(row => (row[key] ?? null) === value); return query },
        gte: (key: string, value: unknown) => {
          assert.equal(table, 'inspection_lock_events')
          assert.equal(key, 'performed_at')
          assert.equal(value, frozen.createdAt, 'History must use the original snapshot time, not the resend time')
          lockHistoryCheck = true
          return query
        },
        order: () => query,
        limit: (limit: number) => { rowLimit = limit; return query },
        single: () => { single = true; return Promise.resolve(execute()) },
        maybeSingle: () => { single = true; return Promise.resolve(execute()) },
        then: (resolve: (result: QueryResult) => unknown) => Promise.resolve(execute()).then(resolve),
      }
      return query
    },
  }

  const route = load<typeof DeliveryRoute>(
    'src/app/api/eb/projects/[projectId]/inspections/[inspectionId]/report-delivery/route.ts', {
      'next/server': { NextResponse: { json: (body: unknown, init?: ResponseInit) => Response.json(body, init) },
        after: (callback: () => Promise<void>) => {
          const active = links.find(row => row.id === 'new-link' && row.revoked_at === null)
          assert.ok(active, 'PDF work cannot be scheduled for an unpublished link')
          assert.equal(snapshotReport(active.snapshot_payload).report.inspection.reportLockedAt, expectedPublishedLockedAt)
          events.push('schedule-pdf'); scheduled.push(callback)
        } },
      '@/lib/access/server': { requireModuleAccess: async () => undefined },
      '@/lib/assignments/server': { requireOrgContext: async () => ({ orgId: 'org', userId: 'inspector', orgName: 'Test' }) },
      '@/lib/assignments/tokens': { generateAssignmentToken: () => 'new-public-token', hashAssignmentToken: () => 'new-hash' },
      '@/lib/eb/reportSnapshot': snapshots,
      '@/lib/eb/followUpCustomer': {
        getEbFollowUpDeliveryCustomerDefaults: async (input: Row) => {
          assert.equal(input.orgId, 'org')
          assert.equal(input.projectId, 'project')
          assert.equal(input.inspectionId, 'inspection')
          if (options.customerError) throw new Error(options.customerError)
          return { ...deliveryCustomer }
        },
        initializeEbFollowUpDeliveryCustomer: async (input: Row) => {
          assert.equal(input.orgId, 'org')
          assert.equal(input.projectId, 'project')
          assert.equal(input.inspectionId, 'inspection')
          assert.equal(input.userId, 'inspector')
          const active = links.find(row => row.id === 'new-link' && row.revoked_at === null)
          assert.ok(active, 'Only an actual delivery of a published report registers the customer')
          events.push('register-customer')
          if (options.initializeError) throw new Error(options.initializeError)
          if (options.concurrentCustomer) {
            deliveryCustomer = { email: options.concurrentCustomer, established: true, purchased: false }
          } else if (!deliveryCustomer.established) {
            deliveryCustomer = { email: String(input.email), established: true, purchased: false }
          }
          return { ...deliveryCustomer }
        },
        ebFollowUpCustomerEntryUrl: customer.ebFollowUpCustomerEntryUrl,
      },
      '@/lib/eb/customerLinks': { issueEbCustomerLink: async (input: Row) => {
        assert.equal(input.publicToken, 'new-public-token')
        assert.equal(input.email, deliveryCustomer.email)
        return 'https://hushub.test/rapport/bestallare/private-buyer-secret'
      } },
      '@/lib/eb/server': {
        getEbProjectById: async () => structuredClone(live.project),
        getEbInspectionReport: async () => { reportReads++; return structuredClone(live) },
      },
      '@/lib/inspections/reportEmailTemplates': emailTemplates,
      '@/lib/inspections/reportFamily': reportFamily,
      '@/lib/assignments/mailer': { sendAssignmentEmail: async (input: Row) => {
        sentMessages.push(input)
        events.push('send')
        const active = links.find(row => row.id === 'new-link' && row.revoked_at === null)
        assert.ok(active, 'No delivery is allowed before publication metadata is saved')
        assert.equal(snapshotReport(active.snapshot_payload).report.inspection.reportLockedAt, expectedPublishedLockedAt)
        if ('issueDateError' in options) {
          assert.equal(live.inspection.reportDistributionDate, snapshotReport(active.snapshot_payload).meta.reportDate,
            'Retry must recover the known frozen issue date before sending any mail')
          assert.equal(live.inspection.reportDistributionDate, '2026-09-08')
        }
        if (options.sendError) throw new Error('SEND_FAILED')
        return { provider: 'mock', providerMessageId: 'mock-message' }
      } },
      '@/lib/report/pdfJobs': { runInspectionReportPdfBatch: async () => { events.push('run-pdf') } },
      '@/lib/supabase/admin': { createSupabaseAdminClient: () => admin },
    }
  )
  return {
    links, previousLink, frozenOriginal, events, insertedSnapshots, issueDateWrites, scheduled, live, sentMessages, outbound,
    reportReads: () => reportReads,
    customer: () => ({ ...deliveryCustomer }),
    get: () => route.GET(new Request('https://example.test/api/delivery'), {
      params: Promise.resolve({ projectId: 'project', inspectionId: 'inspection' }),
    }),
    created: () => { const link = links.find(row => row.id === 'new-link'); assert.ok(link); return link },
    post: async (action: 'lock_only' | 'send_and_lock' | 'resend' | 'regenerate_pdf') => {
      const previousFrom = process.env.ASSIGNMENTS_MAIL_FROM
      process.env.ASSIGNMENTS_MAIL_FROM = 'test@example.test'
      try {
        return await route.POST(new Request('https://example.test/api/delivery', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action,
            primary_recipient: 'primaryRecipient' in options ? options.primaryRecipient : 'buyer@example.test',
            extra_recipients: options.extraRecipients }),
        }), { params: Promise.resolve({ projectId: 'project', inspectionId: 'inspection' }) })
      } finally {
        if (previousFrom === undefined) delete process.env.ASSIGNMENTS_MAIL_FROM
        else process.env.ASSIGNMENTS_MAIL_FROM = previousFrom
      }
    },
  }
}

test('EB delivery rejects foreign or ambiguous parent families before links, locks, mail, or PDF work', async () => {
  for (const options of [
    { parentFamily: 'OB', parentType: 'EB' }, { parentFamily: 'OB', parentType: 'STATUS' },
    { parentFamily: 'TU' }, { parentFamily: 'UHP' }, { parentFamily: 'UNKNOWN' },
    { parentFamily: '', parentType: 'EB' }, { parentFamily: null, parentType: 'OB' },
    { parentFamily: null, parentType: 'STATUS' }, { parentFamily: null, parentType: 'SB' },
    { parentFamily: null, parentType: null }, { parentMissing: true }, { obBinding: true },
  ]) {
    const f = routeFixture(options)
    assert.equal((await f.get()).status, 404)
    for (const action of ['lock_only', 'send_and_lock', 'resend', 'regenerate_pdf'] as const) {
      assert.equal((await f.post(action)).status, 404, `${JSON.stringify(options)} ${action}`)
    }
    assert.deepEqual(f.events, [])
    assert.equal(f.links.length, 1)
    assert.equal(f.previousLink.revoked_at, null)
    assert.equal(f.sentMessages.length, 0)
    assert.equal(f.scheduled.length, 0)
    assert.equal(f.reportReads(), 0)
  }
})

test('unavailable parent family fails closed without changing report publication', async () => {
  for (const options of [{ parentReadError: true }, { bindingReadError: true }]) {
    const f = routeFixture(options)
    assert.equal((await f.get()).status, 503)
    assert.equal((await f.post('send_and_lock')).status, 503)
    assert.deepEqual(f.events, [])
    assert.equal(f.links.length, 1)
  }
})

test('canonical EB overrides old OB/SB types and known legacy EB types still publish normally', async () => {
  for (const options of [
    { parentFamily: 'EB', parentType: 'OB' }, { parentFamily: 'EB', parentType: 'SB' },
    ...['EB', 'SLB', 'FB', 'GB', 'KSB', 'SAB'].map(parentType => ({ parentFamily: null, parentType })),
  ]) {
    const f = routeFixture(options)
    assert.equal((await f.post('lock_only')).status, 200, JSON.stringify(options))
    assert.deepEqual(f.events, ['stage', 'lock', 'publish', 'revoke-previous', 'schedule-pdf'])
    assert.equal(snapshotReport(f.created().snapshot_payload).report.inspection.reportLockedAt, lockedAt)
  }
})

test('delivery dialog reports partial recipient failures, pending attempts and successful retries consistently', async () => {
  const f = routeFixture({ frozen: true })
  const row = (recipient: string, status: string, id: string) => ({ id, org_id: 'org', eb_project_id: 'project', inspection_id: 'inspection', template_key: 'eb_report_delivery',
    recipient_email: recipient, status, created_at: '2026-10-15T10:00:00Z', sent_at: status === 'sent' ? '2026-10-15T10:00:00Z' : null })
  f.outbound.push(row('buyer@example.test', 'sent', 'a'), row('contractor@example.test', 'failed', 'b'))
  assert.equal((await (await f.get()).json()).deliveryStatus, 'failed')
  f.outbound.unshift(row('CONTRACTOR@example.test', 'pending', 'c'))
  assert.equal((await (await f.get()).json()).deliveryStatus, 'sending')
  f.outbound.unshift(row('contractor@example.test', 'sent', 'd'))
  assert.equal((await (await f.get()).json()).deliveryStatus, 'sent')
  assert.equal(f.sentMessages.length, 0)
})

test('lock-only publication stages privately, persists the RPC timestamp, then revokes the previous version and queues PDF', async () => {
  const f = routeFixture()
  const response = await f.post('lock_only')
  assert.equal(response.status, 200)
  assert.equal((await response.json()).reportLockedAt, lockedAt)
  assert.deepEqual(f.events, ['stage', 'lock', 'publish', 'revoke-previous', 'schedule-pdf'])
  assert.equal(snapshotReport(f.insertedSnapshots[0]).report.inspection.reportLockedAt, null)
  const persisted = snapshotReport(f.created().snapshot_payload)
  assert.equal(persisted.report.inspection.reportLockedAt, lockedAt)
  assert.equal(persisted.report.project.inspections[0].reportLockedAt, lockedAt)
  assert.equal(f.created().revoked_at, null)
  assert.ok(f.previousLink.revoked_at)
  assert.equal(f.reportReads(), 1)
})

test('send-and-lock persists publication before mail and later delivery metadata cannot overwrite its timestamp', async () => {
  const f = routeFixture()
  assert.equal((await f.post('send_and_lock')).status, 200)
  const persisted = snapshotReport(f.created().snapshot_payload)
  assert.equal(persisted.report.inspection.reportLockedAt, lockedAt)
  assert.equal(persisted.report.project.inspections[0].reportLockedAt, lockedAt)
  assert.equal(persisted.report.inspection.reportDeliveryStatus, 'sent')
  assert.ok(persisted.report.inspection.reportLastSentAt)
  assert.equal(persisted.report.notes[0].noteText, 'FROZEN NOTE')
  assert.deepEqual(f.events, ['stage', 'lock', 'publish', 'register-customer', 'revoke-previous', 'outbound', 'send', 'delivery-metadata', 'schedule-pdf'])
})

test('EB delivers one report link per recipient: private for the buyer, read-only for all other parties', async () => {
  for (const deliveryCustomer of ['buyer@example.test', 'extra-customer@example.test']) {
    const f = routeFixture({ deliveryCustomer, primaryRecipient: deliveryCustomer, establishedCustomer: true,
      extraRecipients: ['contractor@example.test', 'other-recipient@example.test'] })
    const response = await f.post('send_and_lock')
    assert.equal(response.status, 200)
    const body = await response.json()
    assert.equal(f.sentMessages.length, 3)
    assert.doesNotMatch(body.publicLink, /customer=/, 'Shared/public API output must remain a plain report URL')
    for (const message of f.sentMessages) {
      const content = String(message.html) + String(message.text)
      assert.equal((String(message.html).match(/<a href=/g) ?? []).length, 1)
      assert.equal((String(message.text).match(/https:\/\//g) ?? []).length, 1)
      assert.match(content, /Öppna utlåtandet/)
      assert.doesNotMatch(content, /Hantera din besiktning/)
      if (message.to === deliveryCustomer) {
        assert.match(content, /\/rapport\/bestallare\/private-buyer-secret/)
        assert.doesNotMatch(content, /\/rapport\/new-public-token/)
        assert.match(content, /personliga länk/)
      } else {
        assert.doesNotMatch(content, /Hantera din besiktning|customer=|private-buyer-secret/)
        assert.match(content, /\/rapport\/new-public-token/)
      }
    }
  }
})

test('resending an old snapshot backfills missing lock metadata without fetching live report content', async () => {
  const f = routeFixture({ frozen: true })
  assert.equal((await f.post('resend')).status, 200)
  const persisted = snapshotReport(f.created().snapshot_payload)
  assert.equal(persisted.report.inspection.reportLockedAt, lockedAt)
  assert.equal(persisted.report.project.inspections[0].reportLockedAt, lockedAt)
  assert.equal(persisted.report.notes[0].noteText, 'FROZEN NOTE')
  assert.equal(persisted.report.reportDraft.sections[0].text, 'FROZEN REPORT TEXT')
  assert.equal(persisted.createdAt, f.frozenOriginal.createdAt)
  assert.deepEqual(f.previousLink.snapshot_payload, f.frozenOriginal)
  assert.equal(f.previousLink.revoked_at, null)
  assert.equal(f.reportReads(), 0)
  assert.equal(f.events.includes('lock'), false)
})

test('resending a timestamped frozen report preserves its original publication timestamp', async () => {
  const f = routeFixture({ frozen: true, frozenLockedAt: previousLockedAt })
  assert.equal((await f.post('resend')).status, 200)
  const persisted = snapshotReport(f.created().snapshot_payload)
  assert.equal(persisted.report.inspection.reportLockedAt, previousLockedAt)
  assert.equal(persisted.report.project.inspections[0].reportLockedAt, previousLockedAt)
  assert.deepEqual(f.previousLink.snapshot_payload, f.frozenOriginal)
  assert.equal(f.reportReads(), 0)
})

test('resending a legacy snapshot cannot attach a newer lock after unlock/relock or unverifiable history', async () => {
  for (const options of [
    { unlockAfterSnapshot: true }, { unlockHistoryError: true },
    { frozenCreatedAt: '' }, { frozenCreatedAt: 'invalid' },
    { frozenCreatedAt: '2026-09-08T09:13:00.000Z' },
  ]) {
    const f = routeFixture({ frozen: true, ...options })
    assert.equal((await f.post('resend')).status, 200)
    const persisted = snapshotReport(f.created().snapshot_payload)
    assert.equal(persisted.report.inspection.reportLockedAt, null)
    assert.equal(persisted.report.project.inspections[0].reportLockedAt, null)
    assert.equal(persisted.report.notes[0].noteText, 'FROZEN NOTE')
    assert.equal(persisted.createdAt, f.frozenOriginal.createdAt)
    assert.deepEqual(f.previousLink.snapshot_payload, f.frozenOriginal)
    assert.equal(f.reportReads(), 0)
    assert.equal(f.events.includes('lock'), false)
  }
})

test('failed locks never stamp or activate a new link, revoke the previous version, send mail or queue PDF', async () => {
  const f = routeFixture({ lockError: true })
  assert.equal((await f.post('send_and_lock')).status, 500)
  assert.equal(snapshotReport(f.created().snapshot_payload).report.inspection.reportLockedAt, null)
  assert.ok(f.created().revoked_at)
  assert.equal(f.previousLink.revoked_at, null)
  assert.deepEqual(f.events, ['stage', 'lock', 'revoke-new'])
  assert.equal(f.scheduled.length, 0)
})

test('missing or invalid RPC timestamps fail closed instead of fabricating a successful lock time', async () => {
  for (const lockResult of [null, undefined, '', 'invalid', { lockedAt }]) {
    const f = routeFixture({ lockResult })
    assert.equal((await f.post('lock_only')).status, 500)
    assert.equal(snapshotReport(f.created().snapshot_payload).report.inspection.reportLockedAt, null)
    assert.ok(f.created().revoked_at)
    assert.equal(f.previousLink.revoked_at, null)
    assert.equal(f.events.includes('publish'), false)
    assert.equal(f.scheduled.length, 0)
  }
})

test('failed or missing publication persistence keeps the staged link revoked with no mail or PDF work', async () => {
  for (const options of [{ publicationError: true }, { missingPublicationRow: true }]) {
    const f = routeFixture(options)
    assert.equal((await f.post('send_and_lock')).status, 500)
    assert.equal(f.live.inspection.reportLockedAt, lockedAt, 'The successful database lock is not undone or invented')
    assert.ok(f.created().revoked_at)
    assert.equal(f.previousLink.revoked_at, null)
    assert.equal(snapshotReport(f.created().snapshot_payload).report.inspection.reportLockedAt, null)
    assert.deepEqual(f.events, ['stage', 'lock', 'publish', 'revoke-new'])
    assert.equal(f.scheduled.length, 0)
  }
})

test('a failed resend revokes only its new copy and does not queue PDF work', async () => {
  const f = routeFixture({ frozen: true, sendError: true })
  const response = await f.post('resend')
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.publicLink, null)
  assert.equal(body.failedRecipients.length, 1)
  assert.ok(f.created().revoked_at)
  assert.equal(f.previousLink.revoked_at, null)
  assert.deepEqual(f.previousLink.snapshot_payload, f.frozenOriginal)
  assert.equal(f.scheduled.length, 0)
})

test('failed first delivery retains the confirmed locked version for retry and PDF generation', async () => {
  const f = routeFixture({ sendError: true })
  const response = await f.post('send_and_lock')
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.ok(body.publicLink)
  assert.equal(body.failedRecipients.length, 1)
  assert.equal(f.created().revoked_at, null)
  assert.equal(snapshotReport(f.created().snapshot_payload).report.inspection.reportLockedAt, lockedAt)
  assert.equal(f.scheduled.length, 1)
})

test('first delivery uses the explicitly entered customer without any assignment or project email', async () => {
  const f = routeFixture({ projectEmail: null, deliveryCustomer: null,
    primaryRecipient: '  New.Customer@Example.test  ', participantEmails: ['contractor@example.test'],
    extraRecipients: ['contractor@example.test'] })
  const before = await (await f.get()).json()
  assert.equal(before.defaultRecipientEmail, null, 'A contractor must never become the default customer')
  assert.deepEqual(before.defaultExtraRecipients, ['contractor@example.test'])
  assert.equal((await f.post('send_and_lock')).status, 200)
  assert.deepEqual(f.customer(), { email: 'new.customer@example.test', established: true, purchased: false })
  assert.equal(f.sentMessages[0].to, 'new.customer@example.test')
  assert.match(String(f.sentMessages[0].text), /personliga länk/)
  assert.doesNotMatch(String(f.sentMessages[1].text), /Hantera din besiktning|customer=/)
  assert.equal(snapshotReport(f.created().snapshot_payload).report.project.clientEmail, null,
    'Registering the delivery customer must not modify the frozen report facts')
})

test('delivery defaults use the chosen accepted-assignment/customer contact rather than the old project address', async () => {
  const f = routeFixture({ projectEmail: 'old-project@example.test', deliveryCustomer: 'accepted@example.test' })
  const body = await (await f.get()).json()
  assert.equal(body.defaultRecipientEmail, 'accepted@example.test')
  assert.equal(body.ordererEmail, 'accepted@example.test')
  assert.deepEqual(body.deliveryCustomer, { email: 'accepted@example.test', established: false, purchased: false })
})

test('blank/invalid explicit customer or contractor-only recipient list cannot silently choose a customer', async () => {
  for (const primaryRecipient of ['', 'not-an-email', null]) {
    const f = routeFixture({ primaryRecipient, participantEmails: ['contractor@example.test'] })
    assert.equal((await f.post('send_and_lock')).status, 400)
    assert.deepEqual(f.events, [])
    assert.equal(f.sentMessages.length, 0)
  }
  const contractorOnly = routeFixture({ projectEmail: null, deliveryCustomer: null,
    primaryRecipient: undefined, participantEmails: ['contractor@example.test'] })
  assert.equal((await contractorOnly.post('send_and_lock')).status, 400)
  assert.equal(contractorOnly.sentMessages.length, 0)
})

test('established and purchased customers cannot be replaced during resend, but ordinary extra recipients still work', async () => {
  for (const purchased of [false, true]) {
    const f = routeFixture({ frozen: true, deliveryCustomer: 'owner@example.test', establishedCustomer: true,
      purchased, primaryRecipient: 'contractor@example.test' })
    const response = await f.post('resend')
    assert.equal(response.status, 409)
    assert.match((await response.json()).error, /Övriga mottagare/)
    assert.deepEqual(f.events, [], 'Reject customer changes before creating or publishing any new link')
    assert.equal(f.sentMessages.length, 0)
    assert.equal(f.customer().email, 'owner@example.test')
  }
  const extra = routeFixture({ frozen: true, deliveryCustomer: 'owner@example.test', establishedCustomer: true,
    purchased: true, primaryRecipient: 'owner@example.test', extraRecipients: ['contractor@example.test'] })
  assert.equal((await extra.post('resend')).status, 200)
  assert.match(String(extra.sentMessages[0].text), /personliga länk/)
  assert.doesNotMatch(String(extra.sentMessages[1].text), /Hantera din besiktning|customer=/)
  assert.equal(extra.customer().purchased, true)
})

test('missing customer migration preserves status and lock-only but blocks mail before publication', async () => {
  for (const customerError of ['EB_FOLLOW_UP_CONFIGURATION', 'EB_FOLLOW_UP_UNAVAILABLE']) {
    const f = routeFixture({ customerError })
    const metaResponse = await f.get()
    assert.equal(metaResponse.status, 200)
    const meta = await metaResponse.json()
    assert.equal(meta.customerContactUnavailable, true)
    assert.equal(meta.defaultRecipientEmail, null)
    assert.equal(meta.deliveryCustomer, null)
    assert.equal((await f.post('send_and_lock')).status, 503)
    assert.equal(f.events.length, 0)
    assert.equal((await f.post('lock_only')).status, 200)
    assert.equal(f.events.includes('register-customer'), false)
    assert.equal(f.sentMessages.length, 0)
  }
})

test('concurrent customer registration or failed storage never sends mail to the losing address or revokes the old publication', async () => {
  for (const options of [{ concurrentCustomer: 'other@example.test' }, { initializeError: 'EB_FOLLOW_UP_UNAVAILABLE' }]) {
    const f = routeFixture({ frozen: true, ...options })
    const response = await f.post('resend')
    assert.equal(response.status, options.concurrentCustomer ? 409 : 503)
    assert.equal(f.sentMessages.length, 0)
    assert.equal(f.previousLink.revoked_at, null)
    assert.ok(f.created().revoked_at)
    assert.deepEqual(f.previousLink.snapshot_payload, f.frozenOriginal)
    assert.equal(f.scheduled.length, 0)
  }
})

test('customer storage failure after a first successful publication keeps the frozen report recoverable for retry', async () => {
  const options: FixtureOptions = { initializeError: 'EB_FOLLOW_UP_UNAVAILABLE' }
  const f = routeFixture(options)
  assert.equal((await f.post('send_and_lock')).status, 503)
  assert.equal(f.sentMessages.length, 0)
  assert.equal(f.live.inspection.reportLockedAt, lockedAt)
  assert.equal(f.created().revoked_at, null)
  assert.equal(f.previousLink.revoked_at, null)
  assert.equal(snapshotReport(f.created().snapshot_payload).report.inspection.reportLockedAt, lockedAt)
  assert.equal(f.scheduled.length, 1)
  const meta = await (await f.get()).json()
  assert.equal(meta.reportLockedAt, lockedAt)
  assert.equal(meta.hasActiveLink, true)
  assert.equal(meta.hasBeenSent, false)
  // Retry uses the retained frozen snapshot without unlocking or reading live content.
  options.initializeError = undefined
  const readsBeforeRetry = f.reportReads()
  assert.equal((await f.post('send_and_lock')).status, 200)
  assert.equal(f.reportReads(), readsBeforeRetry)
  assert.equal(f.sentMessages.length, 1)
})

test('issue-date storage failure preserves the published revision and a frozen resend recovers metadata before mail', async () => {
  for (const action of ['lock_only', 'send_and_lock'] as const) {
    const options: FixtureOptions = { issueDateError: true }
    const f = routeFixture(options)
    const response = await f.post(action)
    assert.equal(response.status, 500, action)
    assert.equal((await response.json()).error, 'ISSUE_DATE_STORAGE_FAILED')
    assert.equal(f.sentMessages.length, 0, 'No mail is sent before the issue date is saved')
    assert.equal(f.outbound.length, 0)
    assert.equal(f.live.inspection.reportDistributionDate, null)
    assert.equal(f.live.inspection.reportLockedAt, lockedAt)
    assert.equal(f.created().revoked_at, null, 'The successful publication remains available for recovery')
    assert.equal(f.previousLink.revoked_at, null)
    assert.equal(f.scheduled.length, 1, 'The correctly dated active revision remains eligible for PDF generation')
    const retained = snapshotReport(f.created().snapshot_payload)
    const beforeRetry = structuredClone(retained)
    assert.equal(retained.meta.reportDate, '2026-09-08')
    assert.equal(retained.report.branding.signature?.locationAndDate, 'Teststad, den 8 september 2026')
    assert.deepEqual(f.issueDateWrites, [{ date: '2026-09-08', succeeded: false }])

    options.issueDateError = false
    const readsBeforeRetry = f.reportReads()
    assert.equal((await f.post('resend')).status, 200)
    assert.equal(f.reportReads(), readsBeforeRetry, 'Retry must use the retained frozen report, not current live content')
    assert.equal(f.sentMessages.length, 1)
    assert.equal(f.live.inspection.reportDistributionDate, '2026-09-08')
    assert.ok(f.issueDateWrites.some(write => write.date === '2026-09-08' && write.succeeded))
    assert.deepEqual(retained, beforeRetry, 'Recovering metadata cannot rewrite the already frozen report')
    assert.equal(snapshotReport(f.created().snapshot_payload).meta.reportDate, '2026-09-08')
    assert.equal(snapshotReport(f.created().snapshot_payload).report.branding.signature?.locationAndDate,
      'Teststad, den 8 september 2026')
  }
})
