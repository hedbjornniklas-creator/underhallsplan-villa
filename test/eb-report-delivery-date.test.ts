import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import type { EbInspectionReport } from '../src/lib/eb/server'
import type * as Snapshots from '../src/lib/eb/reportSnapshot'

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

// Execute the actual form initializer rather than imitating its fallback logic.
function reportDateInitializer(path: string, functionName: string) {
  const source = ts.createSourceFile(path, read(path), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const declaration = source.statements.find((node): node is ts.FunctionDeclaration =>
    ts.isFunctionDeclaration(node) && node.name?.text === functionName)
  assert.ok(declaration, `Missing form builder ${functionName}`)
  let initializer: ts.Expression | undefined
  const visit = (node: ts.Node) => {
    if (ts.isPropertyAssignment(node) && node.name.getText(source) === 'reportDistributionDate') {
      initializer = node.initializer
    }
    ts.forEachChild(node, visit)
  }
  visit(declaration)
  assert.ok(initializer, 'Missing real report date field initializer')
  const evaluate = new Function('inspection', 'todayInputValue', `return (${initializer.getText(source)});`)
  return (inspection: { reportDistributionDate?: string | null }) =>
    evaluate(inspection, () => '2026-12-05') as string
}

for (const [label, path, builder] of [
  ['review', 'src/components/eb/EbInspectionRoundClient.tsx', 'buildInspectionDetailsForm'],
  ['project', 'src/components/eb/EbProjectDetailClient.tsx', 'buildInspectionDetailsForm'],
  ['draft', 'src/components/eb/EbInspectionReportDraftClient.tsx', 'buildStructuredReportForm'],
]) {
  test(`${label}: opening the form cannot persist the preparation day as a report date`, () => {
    const initialize = reportDateInitializer(path, builder)
    assert.equal(initialize({ reportDistributionDate: null }), '')
    assert.equal(initialize({}), '')
    assert.equal(initialize({ reportDistributionDate: '2026-12-15' }), '2026-12-15')
  })
}

// Compile only the production snapshot module with I/O dependencies forbidden.
function loadSnapshots(): typeof Snapshots {
  const source = ts.transpileModule(read('src/lib/eb/reportSnapshot.ts'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText
  const compiled = { exports: {} }
  new Function('require', 'module', 'exports', source)((name: string) => {
    throw new Error(`Unexpected report date dependency: ${name}`)
  }, compiled, compiled.exports)
  return compiled.exports as typeof Snapshots
}

function reportFixture(): EbInspectionReport {
  const inspection = {
    inspectionId: 'inspection', reportLockedAt: null, reportDistributionDate: '2026-12-05',
    reportDeliveryStatus: 'not_sent', reportLastSentAt: null, date: '2026-12-11',
    assignmentNumber: 'EB-TEST-1',
  }
  return {
    project: { id: 'project', address: 'Testgatan 1', inspections: [inspection], agreementItems: [] },
    inspection, participants: [], projectAttachments: [],
    reportDraft: { sections: [{ key: 'scope', text: 'Frozen scope.' }], sourceSnapshot: null },
    notes: [{ id: 'note', noteText: 'Frozen note.' }], images: [{ id: 'image', filePath: 'frozen.jpg' }],
    branding: { signature: { locationAndDate: 'Stockholm, den 5 december 2026', inspectorName: 'Test Inspector',
      avatarUrl: null, signatureUrl: 'signature.png', credentialLines: ['Test credential'] } },
    inspectionDocuments: [], checkpoints: [], disciplines: [], markers: [], statuses: [],
    remediationAssignees: [], suggestions: [],
  } as unknown as EbInspectionReport
}

const snapshots = loadSnapshots()
function snapshot(value: unknown) {
  assert.ok(snapshots.isEbReportSnapshotPayloadV1(value))
  return value
}

test('publication replaces a stale preparation date everywhere before the report can be delivered', () => {
  const report = reportFixture()
  const payload = snapshots.createEbReportSnapshotPayloadV1(report)
  const otherInspection = { ...payload.report.inspection, inspectionId: 'other', reportDistributionDate: '2026-11-30' }
  payload.report.project.inspections.push(otherInspection)
  const original = structuredClone(payload)
  const issued = snapshot(snapshots.withEbReportIssueDate(payload, '2026-12-15T08:26:40.243Z'))

  assert.equal(issued.meta.reportDate, '2026-12-15')
  assert.equal(issued.report.inspection.reportDistributionDate, '2026-12-15')
  assert.equal(issued.report.project.inspections[0].reportDistributionDate, '2026-12-15')
  assert.equal(issued.report.branding.signature?.locationAndDate, 'Stockholm, den 15 december 2026')
  assert.equal(issued.report.inspection.date, '2026-12-11', 'The inspection day is a different fact')
  assert.equal(issued.report.project.inspections[1], otherInspection, 'Only the current inspection is stamped')
  assert.equal(issued.report.notes, payload.report.notes)
  assert.equal(issued.report.images, payload.report.images)
  assert.equal(issued.report.reportDraft, payload.report.reportDraft)
  assert.equal(issued.deliveryDocuments, payload.deliveryDocuments)
  assert.equal(issued.report.branding.signature?.signatureUrl, 'signature.png')
  assert.deepEqual(issued.report.branding.signature?.credentialLines, ['Test credential'])
  assert.deepEqual(payload, original, 'The frozen input must never be mutated in place')
  assert.equal(report.inspection.reportDistributionDate, '2026-12-05')
})

for (const [timestamp, expectedDate, expectedLongDate] of [
  ['2026-12-14T23:30:00.000Z', '2026-12-15', '15 december 2026'],
  ['2026-06-01T22:30:00.000Z', '2026-06-02', '2 juni 2026'],
]) {
  test(`publication date uses Stockholm local day for ${timestamp}`, () => {
    const payload = snapshots.createEbReportSnapshotPayloadV1(reportFixture())
    const issued = snapshot(snapshots.withEbReportIssueDate(payload, timestamp))
    assert.equal(issued.meta.reportDate, expectedDate)
    assert.equal(issued.report.inspection.reportDistributionDate, expectedDate)
    assert.equal(issued.report.branding.signature?.locationAndDate, `Stockholm, den ${expectedLongDate}`)
  })
}

test('publication preserves city spelling and does not invent a signature or location', () => {
  for (const [previous, expected] of [
    ['Göteborg, den 5 december 2026', 'Göteborg, den 15 december 2026'],
    ['Den 5 december 2026', 'Den 15 december 2026'],
  ]) {
    const report = reportFixture()
    report.branding.signature!.locationAndDate = previous
    const issued = snapshot(snapshots.withEbReportIssueDate(snapshots.createEbReportSnapshotPayloadV1(report), '2026-12-15T08:00:00Z'))
    assert.equal(issued.report.branding.signature?.locationAndDate, expected)
  }
  for (const branding of [{}, { signature: null }]) {
    const report = reportFixture()
    report.branding = branding as EbInspectionReport['branding']
    const issued = snapshot(snapshots.withEbReportIssueDate(snapshots.createEbReportSnapshotPayloadV1(report), '2026-12-15T08:00:00Z'))
    assert.equal(issued.meta.reportDate, '2026-12-15')
    assert.deepEqual(issued.report.branding, branding)
  }
})

test('invalid issue and delivery timestamps or unrecognized snapshots cannot invent report dates', () => {
  const payload = snapshots.createEbReportSnapshotPayloadV1(reportFixture())
  for (const timestamp of ['', 'not-a-timestamp', '2026-99-99T25:00:00Z']) {
    assert.equal(snapshots.withEbReportIssueDate(payload, timestamp), payload)
    assert.equal(snapshots.withEbReportDeliveryTimestamp(payload, timestamp), payload)
  }
  for (const value of [null, {}, { schemaVersion: 'eb_v1' }]) {
    assert.equal(snapshots.withEbReportIssueDate(value, '2026-12-15T08:00:00Z'), value)
    assert.equal(snapshots.withEbReportDeliveryTimestamp(value, '2026-12-15T08:00:00Z'), value)
  }
})

test('first send and subsequent resend retain the issued date and identical PDF/digital report source', () => {
  const payload = snapshots.createEbReportSnapshotPayloadV1(reportFixture())
  const locked = snapshots.withEbReportLockTimestamp(payload, '2026-12-15T08:26:40.243Z')
  const issued = snapshot(snapshots.withEbReportIssueDate(locked, '2026-12-15T08:26:40.243Z'))
  const beforeDelivery = structuredClone(issued)
  const firstSend = snapshot(snapshots.withEbReportDeliveryTimestamp(issued, '2026-12-15T08:30:00Z'))
  const resend = snapshot(snapshots.withEbReportDeliveryTimestamp(firstSend, '2026-12-19T23:30:00Z'))

  for (const delivered of [firstSend, resend]) {
    const pdfAndDigitalSource = snapshots.getEbInspectionReportFromSnapshot(delivered)
    assert.ok(pdfAndDigitalSource)
    assert.equal(pdfAndDigitalSource.inspection.reportDistributionDate, '2026-12-15')
    assert.equal(pdfAndDigitalSource.branding.signature?.locationAndDate, 'Stockholm, den 15 december 2026')
    assert.equal(pdfAndDigitalSource.inspection.reportLockedAt, '2026-12-15T08:26:40.243Z')
    assert.equal(delivered.meta.reportDate, '2026-12-15')
    assert.equal(delivered.report.inspection.date, '2026-12-11')
    assert.equal(delivered.report.inspection.reportDeliveryStatus, 'sent')
    assert.equal(delivered.report.branding, issued.report.branding)
    assert.equal(delivered.meta, issued.meta)
  }
  assert.equal(resend.report.inspection.reportLastSentAt, '2026-12-19T23:30:00Z')
  assert.equal(resend.report.project.inspections[0].reportLastSentAt, '2026-12-19T23:30:00Z')
  assert.deepEqual(issued, beforeDelivery)
})

test('resending a historical frozen report never silently repairs or redates its signed content', () => {
  const payload = snapshots.createEbReportSnapshotPayloadV1(reportFixture())
  payload.report.inspection.reportLockedAt = '2026-12-15T08:26:40.243Z'
  const original = structuredClone(payload)
  const delivered = snapshot(snapshots.withEbReportDeliveryTimestamp(payload, '2026-12-19T12:00:00Z'))
  assert.equal(delivered.meta.reportDate, '2026-12-05')
  assert.equal(delivered.report.inspection.reportDistributionDate, '2026-12-05')
  assert.equal(delivered.report.branding.signature?.locationAndDate, 'Stockholm, den 5 december 2026')
  assert.equal(delivered.report.inspection.reportLastSentAt, '2026-12-19T12:00:00Z')
  assert.deepEqual(payload, original)
})

test('only a new finalization stamps its report date, before publishing a PDF-eligible link', () => {
  const path = 'src/app/api/eb/projects/[projectId]/inspections/[inspectionId]/report-delivery/route.ts'
  const source = ts.createSourceFile(path, read(path), ts.ScriptTarget.Latest, true)
  let issueCall: ts.CallExpression | undefined
  let branch: ts.IfStatement | undefined
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && node.expression.getText(source) === 'withEbReportIssueDate') {
      assert.equal(issueCall, undefined, 'Issuance must not also run on the frozen resend path')
      issueCall = node
      for (let parent = node.parent; parent; parent = parent.parent) {
        if (ts.isIfStatement(parent) && parent.expression.getText(source) === '!sendingFrozenRevision') {
          branch = parent
          break
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  assert.ok(issueCall, 'The route must actually stamp the report, not only expose an unused helper')
  assert.ok(branch, 'Existing frozen publications must retain their original report content')
  const lockPosition = branch.getText(source).indexOf('withEbReportLockTimestamp')
  assert.ok(lockPosition >= 0)
  assert.ok(branch.getText(source).indexOf('withEbReportIssueDate') > lockPosition)
  const publication = read(path).indexOf('await publishReportLink', issueCall.getStart(source))
  assert.ok(publication > issueCall.getStart(source), 'Both digital and PDF readers must receive the stamped snapshot')
})
