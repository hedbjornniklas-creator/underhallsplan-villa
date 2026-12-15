import type { EbInspectionReport, EbReportProjectSnapshot } from '@/lib/eb/server'

export type EbReportDeliveryDocument = {
  id: string
  storageBucket: string
  filePath: string
  fileName: string | null
  title: string | null
  contentType: string | null
  fileSizeBytes: number | null
  createdAt: string | null
}

export type EbReportSnapshotPayloadV1 = {
  schema: 'eb_report_snapshot_v1'
  module: 'EB'
  inspectionId: string
  createdAt: string
  report: EbInspectionReport
  deliveryDocuments?: EbReportDeliveryDocument[]
  meta: {
    projectId: string
    reportDate: string | null
    inspectionDate: string | null
    assignmentNumber: string | null
    propertyAddress: string | null
  }
}

type LegacyEbReportSnapshotPayload = {
  schemaVersion: 'eb_v1'
  createdAt?: string
  project: EbInspectionReport['project']
  inspection: EbInspectionReport['inspection']
  participants?: EbInspectionReport['participants']
  inspectionDocuments?: EbInspectionReport['inspectionDocuments']
  reportDraft: EbInspectionReport['reportDraft']
  disciplines?: EbInspectionReport['disciplines']
  markers?: EbInspectionReport['markers']
  statuses?: EbInspectionReport['statuses']
  notes?: EbInspectionReport['notes']
  images?: EbInspectionReport['images']
  branding: EbInspectionReport['branding']
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function sanitizeEbProjectForDelivery<T extends EbReportProjectSnapshot>(project: T): T {
  return {
    ...project,
    clientEmail: null,
    clientPhone: null,
    contractorEmail: null,
    contractorPhone: null,
    invoiceRecipientMatchesClient: true,
    invoiceName: null,
    invoiceOrgNo: null,
    invoiceReference: null,
    invoiceEmailMatchesClient: true,
    invoiceEmail: null,
    invoiceAddressMatchesClient: true,
    invoiceAddress: null,
    invoicePostalCode: null,
    invoiceCity: null,
    agreementItems: [],
  } as T
}

function sanitizeEbInspectionForDelivery(
  inspection: EbInspectionReport['inspection']
): EbInspectionReport['inspection'] {
  const publicInspection = { ...inspection }
  delete publicInspection.billing
  return {
    ...publicInspection,
    invoiceRecipientMatchesClient: true,
    invoiceName: null,
    invoiceOrgNo: null,
    invoiceReference: null,
    invoiceEmailMatchesClient: true,
    invoiceEmail: null,
    invoiceAddressMatchesClient: true,
    invoiceAddress: null,
    invoicePostalCode: null,
    invoiceCity: null,
  }
}

/**
 * Keep only the contact data that is part of the signed report itself. This is
 * also applied when old snapshots are opened so internal billing/contact data
 * is never serialized into the public report page.
 */
export function sanitizeEbReportForPublicDelivery(
  report: EbInspectionReport
): EbInspectionReport {
  const inspection = sanitizeEbInspectionForDelivery(report.inspection)
  const project = sanitizeEbProjectForDelivery(report.project)
  const participants = report.participants.map((participant) => ({
    ...participant,
    email: participant.receivesReport ? participant.email : null,
    phone: null,
  }))

  return {
    ...report,
    inspection,
    project: {
      ...project,
      inspections: report.project.inspections.map(sanitizeEbInspectionForDelivery),
    },
    participants,
    remediationAssignees: [],
    reportDraft: {
      ...report.reportDraft,
      sections: report.reportDraft.sections.map((section) =>
        section.key === 'distribution_list'
          ? {
              ...section,
              text: '',
            }
          : section
      ),
      sourceSnapshot: report.reportDraft.sourceSnapshot
        ? {
            ...report.reportDraft.sourceSnapshot,
            project: sanitizeEbProjectForDelivery(report.reportDraft.sourceSnapshot.project),
          }
        : null,
    },
    projectAttachments: [],
    suggestions: [],
  }
}

export function createEbReportSnapshotPayloadV1(
  report: EbInspectionReport
): EbReportSnapshotPayloadV1 {
  const deliveryDocuments = report.projectAttachments
    .filter(
      (attachment) =>
        attachment.attachmentType === 'document' &&
        (attachment.includeInReport ||
          attachment.agreementLinks.some((link) => link.includeInReport))
    )
    .map((attachment) => ({
      id: attachment.id,
      storageBucket: attachment.storageBucket,
      filePath: attachment.filePath,
      fileName: attachment.fileName,
      title: attachment.title,
      contentType: attachment.contentType,
      fileSizeBytes: attachment.fileSizeBytes,
      createdAt: attachment.createdAt,
    }))
  const sanitizedReport = sanitizeEbReportForPublicDelivery(report)
  const snapshotReport: EbInspectionReport = {
    ...sanitizedReport,
    project: {
      ...sanitizedReport.project,
      inspections: [sanitizedReport.inspection],
    },
  }
  const payload: EbReportSnapshotPayloadV1 = {
    schema: 'eb_report_snapshot_v1',
    module: 'EB',
    inspectionId: report.inspection.inspectionId,
    createdAt: new Date().toISOString(),
    report: snapshotReport,
    deliveryDocuments,
    meta: {
      projectId: report.project.id,
      reportDate: report.inspection.reportDistributionDate,
      inspectionDate: report.inspection.date,
      assignmentNumber: report.inspection.assignmentNumber,
      propertyAddress: report.project.address,
    },
  }

  return JSON.parse(JSON.stringify(payload)) as EbReportSnapshotPayloadV1
}

export function isEbReportSnapshotPayloadV1(value: unknown): value is EbReportSnapshotPayloadV1 {
  if (!isRecord(value)) return false
  if (value.schema !== 'eb_report_snapshot_v1' || value.module !== 'EB') return false
  if (typeof value.inspectionId !== 'string' || !isRecord(value.report)) return false
  const report = value.report
  return isRecord(report.project) && isRecord(report.inspection) && isRecord(report.reportDraft)
}

function stockholmDate(value: string) {
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return value.slice(0, 10)
  const parts = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Stockholm',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(parsed)
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')}`
}

/** Add confirmed publication metadata without rebuilding the frozen report. */
export function withEbReportLockTimestamp(snapshot: unknown, lockedAt: string) {
  if (!isEbReportSnapshotPayloadV1(snapshot) || !Number.isFinite(Date.parse(lockedAt))) {
    return snapshot
  }

  const inspectionId = snapshot.report.inspection.inspectionId
  return {
    ...snapshot,
    report: {
      ...snapshot.report,
      inspection: {
        ...snapshot.report.inspection,
        reportLockedAt: lockedAt,
      },
      project: {
        ...snapshot.report.project,
        inspections: snapshot.report.project.inspections.map((inspection) =>
          inspection.inspectionId === inspectionId
            ? { ...inspection, reportLockedAt: lockedAt }
            : inspection
        ),
      },
    },
  } satisfies EbReportSnapshotPayloadV1
}

/** Date a new report once, before its frozen PDF and public version are published. */
export function withEbReportIssueDate(snapshot: unknown, issuedAt: string) {
  if (!isEbReportSnapshotPayloadV1(snapshot) || !Number.isFinite(Date.parse(issuedAt))) return snapshot

  const reportDistributionDate = stockholmDate(issuedAt)
  const signature = snapshot.report.branding.signature
  const location = signature?.locationAndDate.match(/^(.*?),\s*den\s+/i)?.[1]?.trim()
  const longDate = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Stockholm', day: 'numeric', month: 'long', year: 'numeric',
  }).format(new Date(issuedAt))
  const inspection = {
    ...snapshot.report.inspection,
    reportDistributionDate,
  }

  return {
    ...snapshot,
    report: {
      ...snapshot.report,
      inspection,
      branding: signature ? {
        ...snapshot.report.branding,
        signature: {
          ...signature,
          locationAndDate: location ? `${location}, den ${longDate}` : `Den ${longDate}`,
        },
      } : snapshot.report.branding,
      project: {
        ...snapshot.report.project,
        inspections: snapshot.report.project.inspections.map((item) =>
          item.inspectionId === inspection.inspectionId ? inspection : item
        ),
      },
    },
    meta: {
      ...snapshot.meta,
      reportDate: reportDistributionDate,
    },
  } satisfies EbReportSnapshotPayloadV1
}

/** Sending a frozen report again must not re-date the signed document. */
export function withEbReportDeliveryTimestamp(snapshot: unknown, sentAt: string) {
  if (!isEbReportSnapshotPayloadV1(snapshot) || !Number.isFinite(Date.parse(sentAt))) return snapshot
  const inspection = {
    ...snapshot.report.inspection,
    reportDeliveryStatus: 'sent' as const,
    reportLastSentAt: sentAt,
  }
  return {
    ...snapshot,
    report: {
      ...snapshot.report,
      inspection,
      project: {
        ...snapshot.report.project,
        inspections: snapshot.report.project.inspections.map((item) =>
          item.inspectionId === inspection.inspectionId ? inspection : item
        ),
      },
    },
  } satisfies EbReportSnapshotPayloadV1
}

export function getEbInspectionReportFromSnapshot(value: unknown): EbInspectionReport | null {
  if (isEbReportSnapshotPayloadV1(value)) return value.report
  if (!isRecord(value) || value.schemaVersion !== 'eb_v1') return null
  if (
    !isRecord(value.project) ||
    !isRecord(value.inspection) ||
    !isRecord(value.reportDraft) ||
    !isRecord(value.branding)
  ) {
    return null
  }

  const legacy = value as unknown as LegacyEbReportSnapshotPayload
  return {
    project: legacy.project,
    inspection: legacy.inspection,
    participants: legacy.participants ?? [],
    inspectionDocuments: legacy.inspectionDocuments ?? [],
    reportDraft: legacy.reportDraft,
    disciplines: legacy.disciplines ?? [],
    markers: legacy.markers ?? [],
    statuses: legacy.statuses ?? [],
    remediationAssignees: [],
    notes: legacy.notes ?? [],
    images: legacy.images ?? [],
    branding: legacy.branding,
    projectAttachments: [],
    suggestions: [],
    checkpoints: [],
  }
}
