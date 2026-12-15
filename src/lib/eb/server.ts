import 'server-only'

import { randomUUID } from 'node:crypto'

import { loadStandardText } from '@/content/standardtexts/loadStandardText'
import type { StandardTextId } from '@/content/standardtexts/registry'
import { sendAssignmentEmail } from '@/lib/assignments/mailer'
import { formatCertificationDisplayLines } from '@/lib/certifications/display'
import { resolveInspectorCertificationSummary } from '@/lib/certifications/profileResolver'
import {
  isEbPreliminaryInspection,
  isEbReportSectionApplicable,
} from '@/lib/eb/reportSectionRules'
import { EB_PHOTO_APPENDIX_LABEL, EB_REPORT_VALUE_NOT_PROVIDED } from '@/lib/eb/reportText'
import {
  EB_SECTION_59_RECLAMATION_TEXT,
  EB_SECTION_59_SCOPE_TEXT,
  ebSection59NoteMarkers,
  ebSection59PreviousInspectionDefaults,
  isEbSection59Inspection,
} from '@/lib/eb/section59'
import {
  ebApprovalStatusLabel,
  normalizeEbApprovalStatus,
  toEbApprovalStatusStorageValue,
  type EbApprovalStatus,
} from '@/lib/eb/approvalStatus'
import { classifyEbAgreement, resolveEbAgreementVocabulary } from '@/lib/eb/vocabulary'
import type { EbInspectionBilling } from '@/lib/eb/billing'
import { unavailableEbInspectionBilling } from '@/lib/eb/billing'
import { loadEbInspectionBillingForProjects } from '@/lib/eb/billingServer'
import {
  applyEbInspectionReusePlan,
  assertEbInspectionReuseEligible,
  assertEbInspectionReuseReport,
  buildEbInspectionReusePlan,
  parseEbInspectionReuseSource,
  type EbInspectionReusePlan,
  type EbInspectionReuseSource,
} from '@/lib/eb/inspectionReuse'
import { getEbInspectionReportFromSnapshot } from '@/lib/eb/reportSnapshot'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'

export type EbInspectionVariant = 'SLB' | 'FB' | 'EB' | 'GB' | 'P59' | 'KSB' | 'SAB'
export type EbInspectorAppointedBy = 'client' | 'parties_jointly' | 'contractor'
export type { EbApprovalStatus } from '@/lib/eb/approvalStatus'
export type EbPartyKey = 'client' | 'contractor' | 'other'
export type EbAfterInspectionRequestedBy = 'client' | 'contractor'
export type EbPreviousInspectionStatus = 'performed' | 'not_performed' | 'not_applicable'
export type EbInspectionDocumentStatus = 'present' | 'missing' | 'na'
export type EbProjectAgreementItemKind = 'change_order' | 'other'
export const EB_STANDARD_AGREEMENT_KEY = 'standard'
export type EbDefectNoErrorPartsPolicy = 'not_listed' | 'listed_with_dash'
export type EbReportPdfStatus = 'pending' | 'processing' | 'ready' | 'failed'
export type EbProjectTemplateKey = 'drainage_foundation'
export type EbDrainageSystem = 'generic' | 'isodran' | 'pordran' | 'other'
export type EbDrainageInspectionStage = 'before_backfill' | 'after_backfill' | 'partial' | 'final'
export type EbInspectionCheckpointStatus =
  | 'not_checked'
  | 'ok'
  | 'deviation'
  | 'not_applicable'
  | 'not_accessible'
  | 'not_verifiable'

export type EbPreviousInspectionItem = {
  key: string
  label: string
  status: EbPreviousInspectionStatus | null
  date: string | null
}

export type EbInspectionDocument = {
  id: string | null
  documentTypeId: string
  code: string
  title: string
  category: string | null
  resultLabel: string | null
  resultUnit: string | null
  status: EbInspectionDocumentStatus
  documentDate: string | null
  note: string | null
  sortOrder: number
}

export type EbProjectAgreementItem = {
  id: string
  kind: EbProjectAgreementItemKind
  title: string
  documentDate: string | null
  note: string | null
  includeInReport: boolean
  sortOrder: number
}

export type EbInspectionSummary = {
  inspectionId: string
  /** Internal accounting reminder; never part of the published report. */
  billing?: EbInspectionBilling
  projectId: string
  variant: EbInspectionVariant
  variantLabel: string
  sequenceNo: number
  parentInspectionId: string | null
  status: string | null
  date: string | null
  inspectionTime: string | null
  meetingPlace: string | null
  startMeetingTime: string | null
  finalMeetingTime: string | null
  clientName: string | null
  assignmentNumber: string | null
  invitationSentAt: string | null
  inspectorAppointedBy: EbInspectorAppointedBy | null
  invitationMethod: string | null
  invitationDate: string | null
  approvalStatus: EbApprovalStatus | null
  approvalNote: string | null
  requiresContinuedFinalInspection: boolean | null
  continuedFinalInspectionDate: string | null
  continuedFinalInspectionTime: string | null
  warrantyPeriodYears: number | null
  warrantyEndDate: string | null
  warrantyScope: string | null
  defaultRemedyDeadline: string | null
  afterInspectionRequested: boolean | null
  afterInspectionRequestedBy: EbAfterInspectionRequestedBy | null
  afterInspectionDueDate: string | null
  afterInspectionNoticeInReport: boolean
  inspectionCostDistribution: string | null
  reportDistributionDate: string | null
  previousInspections: EbPreviousInspectionItem[]
  defectNumberingExplanation: string | null
  defectNoErrorPartsPolicy: EbDefectNoErrorPartsPolicy | null
  invoiceRecipientMatchesClient: boolean
  invoiceName: string | null
  invoiceOrgNo: string | null
  invoiceReference: string | null
  invoiceEmailMatchesClient: boolean
  invoiceEmail: string | null
  invoiceAddressMatchesClient: boolean
  invoiceAddress: string | null
  invoicePostalCode: string | null
  invoiceCity: string | null
  reportLockedAt: string | null
  reportLockedBy: string | null
  reportReopenedAt?: string | null
  reportPdfStatus: EbReportPdfStatus | null
  reportPdfError: string | null
  reportPdfDownloadUrl: string | null
  reportPdfCreatedAt: string | null
  reportDeliveryStatus: 'not_sent' | 'sending' | 'sent' | 'failed'
  reportLastSentAt: string | null
  createdAt: string | null
}

export type EbProjectListItem = {
  id: string
  orgId: string
  ownerProfileId: string
  propertyId: string | null
  projectTemplateKey: EbProjectTemplateKey | null
  drainageSystem: EbDrainageSystem | null
  drainageInspectionStage: EbDrainageInspectionStage | null
  drainageGuidanceVersion: string | null
  title: string
  contractName: string | null
  objectDescription: string | null
  propertyDesignation: string | null
  brfApartmentNumber: string | null
  address: string | null
  postalCode: string | null
  city: string | null
  municipality: string | null
  standardAgreement: string | null
  contractForm: string | null
  procurementForm: string | null
  contractDate: string | null
  agreementNote: string | null
  notePrefix: string
  clientName: string | null
  clientOrgNo: string | null
  clientEmail: string | null
  clientPhone: string | null
  clientAddressMatchesObject: boolean
  clientAddress: string | null
  clientPostalCode: string | null
  clientCity: string | null
  clientIsPropertyOwner: boolean
  propertyOwnerName: string | null
  contractorName: string | null
  contractorOrgNo: string | null
  contractorEmail: string | null
  contractorPhone: string | null
  contractorAddress: string | null
  contractorPostalCode: string | null
  contractorCity: string | null
  invoiceRecipientMatchesClient: boolean
  invoiceName: string | null
  invoiceOrgNo: string | null
  invoiceReference: string | null
  invoiceEmailMatchesClient: boolean
  invoiceEmail: string | null
  invoiceAddressMatchesClient: boolean
  invoiceAddress: string | null
  invoicePostalCode: string | null
  invoiceCity: string | null
  agreementItems: EbProjectAgreementItem[]
  status: string
  createdAt: string | null
  updatedAt: string | null
  inspections: EbInspectionSummary[]
}

export type EbDiscipline = {
  id: string
  key: string
  label: string
  littera: string | null
  sortOrder: number
  isActive: boolean
}

export type EbNoteMarker = {
  key: string
  label: string
  colorToken: string
  sortOrder: number
}

export type EbNoteStatus = {
  key: string
  label: string
  colorToken: string
  sortOrder: number
  isDefault: boolean
}

export type EbRemediationAssigneeOption = {
  id: string
  name: string
  companyName: string | null
  contactName: string | null
  email: string | null
  phone: string | null
  isActive: boolean
}

export type EbNote = {
  id: string
  projectId: string
  inspectionId: string
  disciplineId: string | null
  noteNumber: number | null
  location: string | null
  room: string | null
  placeDetail: string | null
  markerKey: string | null
  statusKey: string
  noteText: string
  remediationAssigneeId: string | null
  remediationAssigneeName: string | null
  responsibleParty: string | null
  tradeGroup: string | null
  investigationResponsibleParty: EbPartyKey | null
  investigationResponsibleNote: string | null
  investigationCostParty: Exclude<EbPartyKey, 'other'> | null
  investigationDueDate: string | null
  deductionAmount: string | null
  sortOrder: number
  createdAt: string | null
  updatedAt: string | null
  disciplineLabel: string | null
  disciplineLittera: string | null
  markerLabel: string | null
  statusLabel: string | null
  reusedFrom?: EbInspectionReuseSource | null
}

export type EbNoteImage = {
  id: string
  noteId: string | null
  inspectionId: string
  sourceAttachmentId: string | null
  filePath: string
  thumbnailFilePath: string | null
  label: string | null
  sortOrder: number
  publicUrl: string
  thumbnailUrl: string | null
  createdAt: string | null
  reusedFrom?: EbInspectionReuseSource | null
}

export type EbNoteSuggestion = {
  id: string
  phrase: string
  normalizedPrefix: string
  useCount: number
  lastUsedAt: string | null
}

export type EbAttachmentType = 'document' | 'image'

export type EbProjectAgreementAttachmentReference = {
  agreementKey: string
  includeInReport: boolean
  sortOrder: number
}

export type EbProjectAttachment = {
  id: string
  projectId: string
  attachmentType: EbAttachmentType
  title: string | null
  storageBucket: string
  filePath: string
  fileName: string | null
  contentType: string | null
  fileSizeBytes: number | null
  includeInReport: boolean
  littera: string | null
  documentDate: string | null
  documentNumber: string | null
  documentNote: string | null
  signedUrl: string | null
  signedThumbnailUrl: string | null
  uploadedBy: string | null
  createdAt: string | null
  /**
   * Agreement rows that reference this document. This is intentionally
   * independent of includeInReport, which remains a property of each link.
   */
  agreementLinks: EbProjectAgreementAttachmentReference[]
}

export type EbProjectAgreementAttachmentLink = {
  id: string
  projectId: string
  agreementKey: string
  attachmentId: string
  includeInReport: boolean
  sortOrder: number
  createdAt: string | null
  attachment: EbProjectAttachment
}

export type EbProjectAgreementAttachmentLinkInput = {
  agreementKey: string
  attachmentId: string
  includeInReport?: boolean
  sortOrder?: number
}

export type EbInspectionCheckpoint = {
  id: string
  projectId: string
  inspectionId: string
  checkpointKey: string
  templateKey: string
  systemKey: EbDrainageSystem
  groupKey: string
  groupLabel: string
  title: string
  guidance: string | null
  verificationMethod: string | null
  sourceUrl: string | null
  photoRequired: boolean
  status: EbInspectionCheckpointStatus
  comment: string | null
  noteId: string | null
  sortOrder: number
  updatedAt: string | null
}

export type EbInspectionRound = {
  project: EbProjectListItem
  inspection: EbInspectionSummary
  disciplines: EbDiscipline[]
  markers: EbNoteMarker[]
  statuses: EbNoteStatus[]
  remediationAssignees: EbRemediationAssigneeOption[]
  notes: EbNote[]
  images: EbNoteImage[]
  projectAttachments: EbProjectAttachment[]
  suggestions: EbNoteSuggestion[]
  checkpoints: EbInspectionCheckpoint[]
}

export type EbReportSectionStatus = 'draft' | 'complete' | 'missing' | 'not_applicable'

export type EbReportSectionSource =
  | 'project'
  | 'inspection'
  | 'participants'
  | 'notes'
  | 'checkpoints'
  | 'standard_text'
  | 'manual'

export type EbReportSectionContentMode = 'editable' | 'mixed' | 'structured'

export const EB_REPORT_DRAFT_SCHEMA_VERSION = 2 as const
export const EB_REPORT_TEMPLATE_KEY = 'eb_default'
export const EB_REPORT_TEMPLATE_TITLE = 'EB-utlåtande'
export const EB_REPORT_TEMPLATE_VERSION = 2

const EB_EDITABLE_REPORT_SECTION_KEYS = new Set([
  'scope',
  'summons',
  'conflict_of_interest',
  'not_accessible',
  'documentation_only',
  'remedy_deadline',
  'remedy_cost',
  'inspection_cost_distribution',
  'other_notes',
])

const EB_MIXED_REPORT_SECTION_KEYS = new Set([
  'participants',
  'testing_documentation',
  'defects_appendices',
  'marker_legend',
  'continued_final_inspection',
  'reclamation_notice',
])

// Drafts created before content modes existed contained generated field text
// for these sections. Seed their editable prose once during the mode upgrade.
const EB_LEGACY_STRUCTURED_REPORT_SECTION_KEYS = new Set([
  'summons',
  'not_accessible',
  'remedy_deadline',
  'inspection_cost_distribution',
  ...EB_MIXED_REPORT_SECTION_KEYS,
])

function ebReportSectionContentMode(key: string): EbReportSectionContentMode {
  if (EB_EDITABLE_REPORT_SECTION_KEYS.has(key)) return 'editable'
  if (EB_MIXED_REPORT_SECTION_KEYS.has(key)) return 'mixed'
  return 'structured'
}

function isEbReportSectionContentMode(value: unknown): value is EbReportSectionContentMode {
  return value === 'editable' || value === 'mixed' || value === 'structured'
}

export type EbReportDraftSection = {
  key: string
  title: string
  sbrPoint: string | null
  source: EbReportSectionSource
  status: EbReportSectionStatus
  isRelevant: boolean
  relevanceOverridden?: boolean
  text: string
  updatedAt: string | null
  contentMode: EbReportSectionContentMode
}

export type EbReportNoteHeading = {
  id: string
  title: string
  beforeNoteId: string | null
  sortOrder: number
  updatedAt: string | null
}

function mergeEbStructuredReportSection(
  current: EbReportDraftSection,
  existing: EbReportDraftSection,
  fallbackUpdatedAt: string
): EbReportDraftSection {
  const relevanceOverridden = existing.relevanceOverridden === true
  const isRelevant = relevanceOverridden ? existing.isRelevant : current.isRelevant

  return {
    ...current,
    title: current.title,
    sbrPoint: existing.sbrPoint,
    source: existing.source,
    contentMode: current.contentMode,
    status:
      !isRelevant
        ? 'not_applicable'
        : relevanceOverridden && current.status === 'not_applicable'
          ? 'draft'
          : current.status,
    isRelevant,
    relevanceOverridden,
    text:
      current.contentMode === 'mixed' && existing.contentMode === 'structured'
        ? migrateEbMixedReportSectionText(current, existing)
        : current.text,
    updatedAt: existing.updatedAt ?? fallbackUpdatedAt,
  }
}

function mergeEbMixedReportSection(
  current: EbReportDraftSection,
  existing: EbReportDraftSection,
  fallbackUpdatedAt: string
) {
  return {
    ...mergeEbStructuredReportSection(current, existing, fallbackUpdatedAt),
    // The saved prose belongs to this report, including an intentionally empty
    // text. Changes to fields or standard texts must never rewrite it.
    text: existing.text,
  }
}

function reportTextBlocks(value: string) {
  return value
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
}

function isLegacyTestingDocumentationList(block: string) {
  const lines = block
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  if (lines.length === 0) return false
  if (block.startsWith('Inga dokument har markerats')) return true
  return lines.every(
    (line) =>
      line.startsWith('•') &&
      (/\bDatum:\s*/i.test(line) || /överlämnas\.?$/i.test(line))
  )
}

function migrateEbMixedReportSectionText(
  current: EbReportDraftSection,
  existing: EbReportDraftSection
) {
  const blocks = reportTextBlocks(existing.text)
  if (current.key === 'testing_documentation') {
    const prose = blocks.filter((block) => !isLegacyTestingDocumentationList(block)).join('\n\n')
    return prose || current.text
  }
  if (current.key === 'continued_final_inspection') {
    const prose = blocks
      .filter((block) => !block.startsWith('Enligt överenskommelse verkställs ny slutbesiktning'))
      .join('\n\n')
    return prose || current.text
  }
  if (current.key === 'reclamation_notice') {
    const prose = blocks
      .map((block) =>
        block.startsWith('Särskild varugaranti enligt nedan gäller till och med:')
          ? block.split('\n')[0]
          : block
      )
      .join('\n\n')
    return prose || current.text
  }
  if (current.key === 'defects_appendices') return current.text
  if (current.key === 'participants') return current.text
  if (current.key === 'marker_legend') {
    const prose = blocks
      .filter((block) => {
        const lines = block.split('\n').map((line) => line.trim()).filter(Boolean)
        return !(
          lines.length > 0 &&
          lines.every((line) => /^[A-ZÅÄÖ0-9]{1,4}:\s+/.test(line))
        )
      })
      .filter((block) => !block.startsWith('Inga särskilda beteckningar'))
      .join('\n\n')
    return prose || current.text
  }
  return existing.text || current.text
}

export type EbReportProjectSnapshot = Omit<EbProjectListItem, 'inspections'>

export type EbReportBrandingSnapshot = {
  inspectorLogoUrl: string | null
  inspectorAvatarUrl: string | null
  inspectorSignatureUrl: string | null
  besiktAppLogoUrl: string
  footer: {
    companyLines: string[]
    contactLines: string[]
  }
  signature: {
    locationAndDate: string
    inspectorName: string
    avatarUrl: string | null
    signatureUrl: string | null
    credentialLines: string[]
  } | null
}

export type EbReportSourceSnapshot = {
  capturedAt: string
  project: EbReportProjectSnapshot
  inspectorText: string
  branding: EbReportBrandingSnapshot
}

export type EbReportDraft = {
  schemaVersion: 2
  templateKey: string
  templateTitle: string
  templateVersion: number
  initializedAt: string | null
  sourceSnapshot: EbReportSourceSnapshot | null
  /**
   * The revision that preceded an uninterrupted sequence of automatic
   * project-source refreshes. It is intentionally cleared by every ordinary
   * editor save, so a stale editor can only be rebased across that sequence.
   */
  projectSourceRefreshBaseUpdatedAt: string | null
  sections: EbReportDraftSection[]
  noteHeadings: EbReportNoteHeading[]
  updatedAt: string | null
}

export type EbProjectReportSourceRefreshResult = {
  refreshedInspectionIds: string[]
  skippedInspectionIds: string[]
  failedInspectionIds: string[]
}

export type EbInspectionReport = EbInspectionRound & {
  participants: EbInvitationParticipant[]
  inspectionDocuments: EbInspectionDocument[]
  reportDraft: EbReportDraft
  branding: EbReportBrandingSnapshot
}

export type EbInvitationParticipant = {
  id: string | null
  roleLabel: string | null
  companyName: string | null
  personName: string | null
  email: string | null
  phone: string | null
  receivesInvitation: boolean
  attended: boolean
  receivesReport: boolean
  representsPartyKey: EbPartyKey | null
  canRepresentParty: boolean
  sortOrder: number
}

export type EbInvitationContext = {
  project: EbProjectListItem
  inspection: EbInspectionSummary
  participants: EbInvitationParticipant[]
  subject: string
  body: string
}

export type EbInvitationParticipantInput = Omit<EbInvitationParticipant, 'id' | 'sortOrder'> & {
  id?: string | null
  sortOrder?: number | null
}

export type SendEbInvitationInput = {
  orgId: string
  requestedByUserId: string
  projectId: string
  inspectionId: string
  subject: string
  body: string
  participants: EbInvitationParticipantInput[]
}

export type SaveEbInvitationDraftInput = Omit<SendEbInvitationInput, 'subject' | 'body'> & {
  subject?: string | null
  body?: string | null
}

export type SendEbInvitationResult = {
  sentCount: number
  project: EbProjectListItem
}

export type SaveEbReportDraftInput = {
  orgId: string
  requestedByUserId: string
  projectId: string
  inspectionId: string
  sections?: EbReportDraftSection[]
  noteHeadings?: EbReportNoteHeading[]
  expectedUpdatedAt?: string | null
}

export type SaveEbInspectionDocumentsInput = {
  orgId: string
  requestedByUserId: string
  projectId: string
  inspectionId: string
  documents: EbInspectionDocument[]
}

export type SaveEbInspectionCheckpointsInput = {
  orgId: string
  requestedByUserId: string
  projectId: string
  inspectionId: string
  checkpoints: Array<{
    id?: string | null
    checkpointKey?: string | null
    status?: EbInspectionCheckpointStatus | null
    comment?: string | null
    noteId?: string | null
  }>
}

type EbProjectRow = {
  id: string
  org_id: string
  owner_profile_id: string
  property_id: string | null
  project_template_key?: string | null
  drainage_system?: string | null
  drainage_inspection_stage?: string | null
  drainage_guidance_version?: string | null
  title: string
  contract_name: string | null
  object_description: string | null
  property_designation: string | null
  brf_apartment_number?: string | null
  address: string | null
  postal_code: string | null
  city: string | null
  municipality: string | null
  standard_agreement: string | null
  contract_form: string | null
  procurement_form: string | null
  contract_date: string | null
  agreement_note?: string | null
  note_prefix: string | null
  client_name: string | null
  client_org_no: string | null
  client_email?: string | null
  client_phone?: string | null
  client_address_matches_object?: boolean | null
  client_address: string | null
  client_postal_code: string | null
  client_city: string | null
  client_is_property_owner?: boolean | null
  property_owner_name?: string | null
  contractor_name: string | null
  contractor_org_no: string | null
  contractor_email?: string | null
  contractor_phone?: string | null
  contractor_address: string | null
  contractor_postal_code: string | null
  contractor_city: string | null
  invoice_recipient_matches_client?: boolean | null
  invoice_name?: string | null
  invoice_org_no?: string | null
  invoice_reference?: string | null
  invoice_email_matches_client?: boolean | null
  invoice_email?: string | null
  invoice_address_matches_client?: boolean | null
  invoice_address?: string | null
  invoice_postal_code?: string | null
  invoice_city?: string | null
  agreement_items?: unknown
  status: string | null
  created_at: string | null
  updated_at: string | null
}

type EbInspectionDetailRow = {
  inspection_id: string
  org_id: string
  eb_project_id: string
  parent_inspection_id: string | null
  inspection_variant: string | null
  sequence_no: number | null
  meeting_place: string | null
  start_meeting_time: string | null
  final_meeting_time: string | null
  invitation_sent_at: string | null
  inspector_appointed_by: string | null
  invitation_method: string | null
  invitation_date: string | null
  approval_status: string | null
  approval_note: string | null
  requires_continued_final_inspection: boolean | null
  continued_final_inspection_date?: string | null
  continued_final_inspection_time?: string | null
  warranty_period_years: number | null
  warranty_end_date: string | null
  warranty_scope?: string | null
  default_remedy_deadline: string | null
  after_inspection_requested: boolean | null
  after_inspection_requested_by?: string | null
  after_inspection_due_date: string | null
  after_inspection_notice_in_report: boolean | null
  inspection_cost_distribution?: string | null
  report_distribution_date: string | null
  previous_inspections?: unknown
  defect_numbering_explanation?: string | null
  defect_no_error_parts_policy?: string | null
  invoice_recipient_matches_client?: boolean | null
  invoice_name?: string | null
  invoice_org_no?: string | null
  invoice_reference?: string | null
  invoice_email_matches_client?: boolean | null
  invoice_email?: string | null
  invoice_address_matches_client?: boolean | null
  invoice_address?: string | null
  invoice_postal_code?: string | null
  invoice_city?: string | null
  invitation_subject?: string | null
  invitation_body?: string | null
  report_locked_at: string | null
  report_locked_by?: string | null
  report_draft?: unknown
  report_draft_updated_at?: string | null
  report_draft_initialized_at?: string | null
  report_template_key?: string | null
  report_template_title?: string | null
  report_template_version?: number | null
  created_at: string | null
}

type InspectionRow = {
  id: string
  property_id: string
  status: string | null
  locked_at?: string | null
  date: string | null
  inspection_time: string | null
  client_name: string | null
  assignment_number: string | null
  created_at: string | null
}

type EbReportLinkRow = {
  inspection_id: string
  created_at: string | null
  pdf_status: string | null
  pdf_error: string | null
}

type EbReportDeliveryRow = {
  inspection_id: string
  recipient_email?: string | null
  status: string | null
  sent_at: string | null
  created_at: string | null
}

type EbReportDeliverySummary = {
  status: 'not_sent' | 'sending' | 'sent' | 'failed'
  lastSentAt: string | null
}

type EbDisciplineSettingRow = {
  key: string
  label: string
  littera_prefix: string | null
  sort_order: number | null
}

type EbInvitationDetailRow = {
  inspection_id: string
  eb_project_id: string
  inspection_variant: string | null
  meeting_place: string | null
  start_meeting_time: string | null
  final_meeting_time: string | null
  invitation_sent_at: string | null
  invitation_method: string | null
  invitation_date: string | null
  invitation_subject: string | null
  invitation_body: string | null
}

type EbParticipantRow = {
  id: string
  role_label: string | null
  company_name: string | null
  person_name: string | null
  email: string | null
  phone: string | null
  receives_invitation: boolean | null
  attended: boolean | null
  receives_report: boolean | null
  represents_party_key: string | null
  can_represent_party: boolean | null
  sort_order: number | null
}

type EbDisciplineRow = {
  id: string
  discipline_key: string
  label: string
  littera: string | null
  sort_order: number | null
  is_active: boolean | null
}

type EbNoteRow = {
  id: string
  eb_project_id: string
  inspection_id: string
  discipline_id: string | null
  note_number: number | null
  location: string | null
  room: string | null
  place_detail: string | null
  marker_key: string | null
  status_key: string | null
  note_text: string | null
  remediation_assignee_id?: string | null
  responsible_party: string | null
  trade_group: string | null
  investigation_responsible_party: string | null
  investigation_responsible_note: string | null
  investigation_cost_party: string | null
  investigation_due_date: string | null
  deduction_amount: string | null
  sort_order: number | null
  created_at: string | null
  updated_at: string | null
  reuse_source?: unknown
}

type EbMarkerRow = {
  key: string
  label: string
  color_token: string | null
  sort_order: number | null
}

type EbStatusRow = EbMarkerRow & {
  is_default: boolean | null
}

type EbNoteSuggestionRow = {
  id: string
  phrase: string
  normalized_prefix: string
  use_count: number | null
  last_used_at: string | null
}

type EbNoteImageRow = {
  id: string
  inspection_id: string
  eb_note_id: string | null
  source_attachment_id?: string | null
  file_path: string
  thumbnail_file_path?: string | null
  label: string | null
  sort_order: number | null
  created_at: string | null
  reuse_source?: unknown
}

type EbNoteImageLinkRow = {
  eb_note_id: string
  inspection_image_id: string
  sort_order: number | null
}

type EbProjectAttachmentRow = {
  id: string
  eb_project_id: string
  attachment_type: string | null
  title: string | null
  storage_bucket: string | null
  file_path: string
  thumbnail_file_path?: string | null
  file_name: string | null
  content_type: string | null
  file_size_bytes: number | null
  include_in_report: boolean | null
  littera: string | null
  document_date: string | null
  document_number: string | null
  document_note: string | null
  uploaded_by: string | null
  created_at: string | null
}

type EbProjectAgreementAttachmentLinkRow = {
  id: string
  eb_project_id: string
  agreement_key: string
  attachment_id: string
  include_in_report: boolean | null
  sort_order: number | null
  created_at: string | null
}

type EbTemplateCheckpointRow = {
  id: string
  template_key: string
  key: string
  system_key: string | null
  group_key: string
  group_label: string
  title: string
  guidance: string | null
  verification_method: string | null
  source_url: string | null
  photo_required: boolean | null
  sort_order: number | null
}

type EbInspectionCheckpointRow = {
  id: string
  eb_project_id: string
  inspection_id: string
  checkpoint_key: string
  template_key: string
  system_key: string | null
  group_key: string
  group_label: string
  title: string
  guidance: string | null
  verification_method: string | null
  source_url: string | null
  photo_required: boolean | null
  status: string | null
  comment: string | null
  note_id: string | null
  sort_order: number | null
  updated_at: string | null
}

type DocumentTypeRow = {
  id: string
  code: string
  label: string
  category: string | null
  applicable_modules: string | null
  description: string | null
  result_label: string | null
  result_unit: string | null
  is_active: boolean | null
}

type InspectionDocumentRow = {
  id: string
  inspection_id: string
  document_type_id: string | null
  title: string
  status: string | null
  document_date: string | null
  note: string | null
  created_at: string | null
}

type EbAutoSourceNoteRow = {
  id: string
  source_record_id: string | null
  note_text: string | null
}

type ProfileContactRow = {
  id: string
  full_name: string | null
  email: string | null
  phone: string | null
  company_name: string | null
  company_orgno: string | null
  company_address: string | null
  company_postal_code: string | null
  company_city: string | null
  certification_number: string | null
  avatar_path: string | null
  logo_path: string | null
  logo_url: string | null
  signature_path: string | null
  signature_url: string | null
}

export type CreateEbProjectInput = {
  orgId: string
  requestedByUserId: string
  title: string
  projectTemplateKey?: EbProjectTemplateKey | null
  drainageSystem?: EbDrainageSystem | null
  drainageInspectionStage?: EbDrainageInspectionStage | null
  drainageGuidanceVersion?: string | null
  contractName?: string | null
  objectDescription?: string | null
  propertyDesignation?: string | null
  brfApartmentNumber?: string | null
  address?: string | null
  postalCode?: string | null
  city?: string | null
  municipality?: string | null
  standardAgreement?: string | null
  contractForm?: string | null
  procurementForm?: string | null
  contractDate?: string | null
  agreementNote?: string | null
  clientName?: string | null
  clientOrgNo?: string | null
  clientEmail?: string | null
  clientPhone?: string | null
  clientAddressMatchesObject?: boolean | null
  clientAddress?: string | null
  clientPostalCode?: string | null
  clientCity?: string | null
  clientIsPropertyOwner?: boolean | null
  propertyOwnerName?: string | null
  contractorName?: string | null
  contractorOrgNo?: string | null
  contractorEmail?: string | null
  contractorPhone?: string | null
  contractorAddress?: string | null
  contractorPostalCode?: string | null
  contractorCity?: string | null
  invoiceRecipientMatchesClient?: boolean | null
  invoiceName?: string | null
  invoiceOrgNo?: string | null
  invoiceReference?: string | null
  invoiceEmailMatchesClient?: boolean | null
  invoiceEmail?: string | null
  invoiceAddressMatchesClient?: boolean | null
  invoiceAddress?: string | null
  invoicePostalCode?: string | null
  invoiceCity?: string | null
  agreementItems?: EbProjectAgreementItem[] | null
}

export type UpdateEbProjectInput = Omit<
  CreateEbProjectInput,
  'requestedByUserId'
> & {
  projectId: string
  notePrefix?: string | null
  expectedUpdatedAt?: string | null
}

export type UpdateEbProjectResult = {
  project: EbProjectListItem
  reportSourceChanged: boolean
}

export type CreateEbInspectionInput = {
  orgId: string
  requestedByUserId: string
  projectId: string
  variant: EbInspectionVariant
  parentInspectionId?: string | null
  inspectionDate?: string | null
  inspectionTime?: string | null
  meetingPlace?: string | null
  startMeetingTime?: string | null
  finalMeetingTime?: string | null
  reusePreviousInspection?: boolean
  includePreviousNotes?: boolean
}

export type UpdateEbInspectionInput = {
  orgId: string
  requestedByUserId: string
  projectId: string
  inspectionId: string
  inspectionDate?: string | null
  inspectionTime?: string | null
  meetingPlace?: string | null
  startMeetingTime?: string | null
  finalMeetingTime?: string | null
  inspectorAppointedBy?: EbInspectorAppointedBy | null
  invitationMethod?: string | null
  invitationDate?: string | null
  approvalStatus?: EbApprovalStatus | null
  approvalNote?: string | null
  requiresContinuedFinalInspection?: boolean | null
  continuedFinalInspectionDate?: string | null
  continuedFinalInspectionTime?: string | null
  warrantyPeriodYears?: number | null
  warrantyEndDate?: string | null
  warrantyScope?: string | null
  defaultRemedyDeadline?: string | null
  afterInspectionRequested?: boolean | null
  afterInspectionRequestedBy?: EbAfterInspectionRequestedBy | null
  afterInspectionDueDate?: string | null
  afterInspectionNoticeInReport?: boolean
  inspectionCostDistribution?: string | null
  reportDistributionDate?: string | null
  previousInspections?: EbPreviousInspectionItem[] | null
  defectNumberingExplanation?: string | null
  defectNoErrorPartsPolicy?: EbDefectNoErrorPartsPolicy | null
  invoiceRecipientMatchesClient?: boolean
  invoiceName?: string | null
  invoiceOrgNo?: string | null
  invoiceReference?: string | null
  invoiceEmailMatchesClient?: boolean
  invoiceEmail?: string | null
  invoiceAddressMatchesClient?: boolean
  invoiceAddress?: string | null
  invoicePostalCode?: string | null
  invoiceCity?: string | null
}

export type SaveEbNoteInput = {
  orgId: string
  requestedByUserId: string
  projectId: string
  inspectionId: string
  noteId?: string | null
  disciplineId?: string | null
  location?: string | null
  room?: string | null
  placeDetail?: string | null
  markerKey?: string | null
  statusKey?: string | null
  noteText?: string | null
  remediationAssigneeId?: string | null
  remediationAssigneeName?: string | null
  remediationAssigneeCommit?: boolean
  responsibleParty?: string | null
  tradeGroup?: string | null
  investigationResponsibleParty?: EbPartyKey | null
  investigationResponsibleNote?: string | null
  investigationCostParty?: Exclude<EbPartyKey, 'other'> | null
  investigationDueDate?: string | null
  deductionAmount?: string | null
}

export type DeleteEbNoteInput = {
  orgId: string
  projectId: string
  inspectionId: string
  noteId: string
}

export type ReorderEbNoteInput = DeleteEbNoteInput & {
  direction: 'up' | 'down'
}

export type ReorderEbNotesInput = Omit<DeleteEbNoteInput, 'noteId'> & {
  orderedNoteIds: string[]
}

const VARIANT_LABELS: Record<EbInspectionVariant, string> = {
  SLB: 'Slutbesiktning',
  FB: 'Förbesiktning',
  EB: 'Efterbesiktning',
  GB: 'Garantibesiktning',
  P59: 'Tvåårsbesiktning (§ 59)',
  KSB: 'Kompletterande slutbesiktning',
  SAB: 'Särskild besiktning',
}

const EB_VARIANTS = Object.keys(VARIANT_LABELS) as EbInspectionVariant[]
const INSPECTOR_APPOINTED_BY_VALUES = ['client', 'parties_jointly', 'contractor'] as const
const PARTY_KEY_VALUES = ['client', 'contractor', 'other'] as const
const AFTER_INSPECTION_REQUESTED_BY_VALUES = ['client', 'contractor'] as const
const PREVIOUS_INSPECTION_STATUS_VALUES = ['performed', 'not_performed', 'not_applicable'] as const
const DEFECT_NO_ERROR_PARTS_POLICY_VALUES = ['not_listed', 'listed_with_dash'] as const
const PROJECT_TEMPLATE_KEY_VALUES = ['drainage_foundation'] as const
const DRAINAGE_SYSTEM_VALUES = ['generic', 'isodran', 'pordran', 'other'] as const
const DRAINAGE_INSPECTION_STAGE_VALUES = ['before_backfill', 'after_backfill', 'partial', 'final'] as const
const CHECKPOINT_STATUS_VALUES = [
  'not_checked',
  'ok',
  'deviation',
  'not_applicable',
  'not_accessible',
  'not_verifiable',
] as const
const EB_MISSING_DOCUMENT_NOTE_SOURCE = 'eb_missing_document'
const INSPECTION_DOCUMENT_STATUS_VALUES = ['present', 'missing', 'na'] as const
const EB_DOCUMENT_TYPE_CODE_ORDER = [
  'EB_DOC_TATSKIKT_YTTERTAK_TERRASSBJALKLAG',
  'EB_DOC_TATSKIKT_VATRUM',
  'EB_DOC_GOLVLUTNINGAR_VATRUM',
  'EB_DOC_KVALITETSDOKUMENT_BBV',
  'EB_DOC_VATRUMSINTYG_GVK',
  'EB_DOC_ISOLATIONSPROVNING_EL',
  'EB_DOC_JORDFELSBRYTARTEST',
  'EB_DOC_SKYDDSLEDARE_KONTINUITET',
  'EB_DOC_SAKER_VATTEN',
  'EB_DOC_PROVTRYCKNING_ROR',
  'EB_DOC_INJUSTERING_VARME',
  'EB_DOC_INJUSTERING_VENTILATION_OVK',
  'EB_DOC_UTVANDIG_PUTS',
  'EB_DOC_GLASSAKERHET',
  'EB_DOC_IMKANALER_SAKKUNNIG',
  'EB_DOC_RELATIONSHANDLINGAR',
  'EB_DOC_DRIFT_SKOTSELINSTRUKTION',
  'EB_DOC_DRAINAGE_CONTRACT',
  'EB_DOC_DRAINAGE_DRAWING',
  'EB_DOC_DRAINAGE_STORMWATER_DRAWING',
  'EB_DOC_DRAINAGE_PHOTO_DOCUMENTATION',
  'EB_DOC_DRAINAGE_SELF_CHECK',
  'EB_DOC_DRAINAGE_RELATION_DRAWING',
  'EB_DOC_DRAINAGE_ISOCERT',
] as const
const EB_DOCUMENT_TYPE_ORDER: ReadonlyMap<string, number> = new Map(
  EB_DOCUMENT_TYPE_CODE_ORDER.map((code, index) => [code, (index + 1) * 10])
)
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
export const EB_PROJECT_ATTACHMENTS_BUCKET = 'eb-project-attachments'
export const EB_NOTE_IMAGE_BUCKET = 'inspection-images'
const PROFILE_MEDIA_BUCKET = 'property-media'
const BESIKTAPP_REPORT_LOGO_SRC = '/report-assets/BesiktApp.png'
const EB_ATTACHMENT_SIGNED_URL_SECONDS = 60 * 60
export const DEFAULT_EB_DEFECT_NUMBERING_EXPLANATION =
  'Fönster, dörrar, väggar etc numreras från vänster till höger. Vägg 1 = vägg till vänster om entrévägg. Vägg 2 = nästa vägg till höger om vägg 1 osv.'

function normalizeText(value: string | null | undefined) {
  const trimmed = String(value ?? '').trim()
  return trimmed.length > 0 ? trimmed : null
}

function resolvePublicMediaUrl(path: string | null | undefined) {
  const trimmed = normalizeText(path)
  if (!trimmed) return null
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return trimmed
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL
  if (trimmed.startsWith('/storage/')) return base ? `${base}${trimmed}` : trimmed
  if (trimmed.startsWith('storage/')) return base ? `${base}/${trimmed}` : `/${trimmed}`
  if (trimmed.startsWith('/')) return trimmed

  return createSupabaseAdminClient().storage.from(PROFILE_MEDIA_BUCKET).getPublicUrl(trimmed).data.publicUrl
}

function resolveProfileLogoUrl(profile: ProfileContactRow | null | undefined) {
  return resolvePublicMediaUrl(profile?.logo_path ?? profile?.logo_url)
}

function resolveProfileAvatarUrl(profile: ProfileContactRow | null | undefined) {
  return resolvePublicMediaUrl(profile?.avatar_path)
}

function resolveProfileSignatureUrl(profile: ProfileContactRow | null | undefined) {
  return resolvePublicMediaUrl(profile?.signature_path ?? profile?.signature_url)
}

function buildProfileFooter(profile: ProfileContactRow | null | undefined) {
  const postalCity = [profile?.company_postal_code, profile?.company_city]
    .map((part) => normalizeText(part))
    .filter(Boolean)
    .join(' ')
  const companyLines = [
    normalizeText(profile?.company_name),
    profile?.company_orgno ? `Org.nr ${profile.company_orgno}` : null,
    normalizeText(profile?.company_address),
    postalCity || null,
  ].filter((line): line is string => Boolean(line))
  const contactLines = [
    normalizeText(profile?.phone),
    normalizeText(profile?.email),
  ].filter((line): line is string => Boolean(line))

  return { companyLines, contactLines }
}

function formatLongSwedishDate(value: string | null | undefined) {
  const normalized = normalizeDate(value) ?? normalizeText(value)
  if (!normalized) return ''
  const parsed = new Date(`${normalized.slice(0, 10)}T00:00:00`)
  if (Number.isNaN(parsed.getTime())) return normalized
  return parsed.toLocaleDateString('sv-SE', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })
}

type InspectorCertificationItems = Awaited<
  ReturnType<typeof resolveInspectorCertificationSummary>
>['summary']['all_selected_items']

function ebRelevantCertificationItems(items: InspectorCertificationItems) {
  return items.filter(
    (item) => !isObCertificationText(item.key) && !isObCertificationText(item.name)
  )
}

function formatTuStyleCredentialLines(items: InspectorCertificationItems) {
  return items
    .map((item) => {
      const name = normalizeText(item.name)
      if (!name) return null
      const number = normalizeText(item.number_value)
      return number ? `${name} ${number}` : name
    })
    .filter((line): line is string => Boolean(line))
}

async function buildInspectorSignatureCard(input: {
  orgId: string
  profileId: string
  inspector: ProfileContactRow | null
  reportDate: string | null | undefined
}) {
  if (!input.inspector) return null

  const admin = createSupabaseAdminClient()
  const { summary } = await resolveInspectorCertificationSummary(admin, {
    orgId: input.orgId,
    profileId: input.profileId,
    legacy: {
      certification_number: input.inspector.certification_number ?? null,
    },
  })
  const credentialLines = formatTuStyleCredentialLines(
    ebRelevantCertificationItems(summary.all_selected_items)
  )
  const inspectorName = normalizeText(input.inspector.full_name)
  const avatarUrl = resolveProfileAvatarUrl(input.inspector)
  const signatureUrl = resolveProfileSignatureUrl(input.inspector)
  const hasSignatureData = Boolean(inspectorName || avatarUrl || signatureUrl || credentialLines.length > 0)
  if (!hasSignatureData) return null

  const longDate = formatLongSwedishDate(input.reportDate) || formatLongSwedishDate(new Date().toISOString())
  const location = normalizeText(input.inspector.company_city)

  return {
    locationAndDate: location ? `${location}, den ${longDate}` : `Den ${longDate}`,
    inspectorName: inspectorName || 'Besiktningsman',
    avatarUrl,
    signatureUrl,
    credentialLines,
  }
}

function normalizeDate(value: string | null | undefined) {
  const trimmed = normalizeText(value)
  if (!trimmed) return null
  return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : null
}

function normalizeTime(value: string | null | undefined) {
  const trimmed = normalizeText(value)
  if (!trimmed) return null
  return /^\d{2}:\d{2}(:\d{2})?$/.test(trimmed) ? trimmed : null
}

function normalizeInspectorAppointedBy(value: string | null | undefined): EbInspectorAppointedBy | null {
  const normalized = normalizeText(value)
  return INSPECTOR_APPOINTED_BY_VALUES.includes(normalized as EbInspectorAppointedBy)
    ? (normalized as EbInspectorAppointedBy)
    : null
}

function normalizeApprovalStatus(value: string | null | undefined): EbApprovalStatus | null {
  return normalizeEbApprovalStatus(value)
}

function normalizeAfterInspectionRequestedBy(
  value: string | null | undefined
): EbAfterInspectionRequestedBy | null {
  const normalized = normalizeText(value)
  return AFTER_INSPECTION_REQUESTED_BY_VALUES.includes(normalized as EbAfterInspectionRequestedBy)
    ? (normalized as EbAfterInspectionRequestedBy)
    : null
}

function normalizeDefectNoErrorPartsPolicy(
  value: string | null | undefined
): EbDefectNoErrorPartsPolicy | null {
  const normalized = normalizeText(value)
  return DEFECT_NO_ERROR_PARTS_POLICY_VALUES.includes(normalized as EbDefectNoErrorPartsPolicy)
    ? (normalized as EbDefectNoErrorPartsPolicy)
    : null
}

function normalizeProjectTemplateKey(value: string | null | undefined): EbProjectTemplateKey | null {
  const normalized = normalizeText(value)
  return PROJECT_TEMPLATE_KEY_VALUES.includes(normalized as EbProjectTemplateKey)
    ? (normalized as EbProjectTemplateKey)
    : null
}

function normalizeDrainageSystem(value: string | null | undefined): EbDrainageSystem | null {
  const normalized = normalizeText(value)
  return DRAINAGE_SYSTEM_VALUES.includes(normalized as EbDrainageSystem)
    ? (normalized as EbDrainageSystem)
    : null
}

function normalizeDrainageInspectionStage(
  value: string | null | undefined
): EbDrainageInspectionStage | null {
  const normalized = normalizeText(value)
  return DRAINAGE_INSPECTION_STAGE_VALUES.includes(normalized as EbDrainageInspectionStage)
    ? (normalized as EbDrainageInspectionStage)
    : null
}

function normalizeCheckpointStatus(value: string | null | undefined): EbInspectionCheckpointStatus {
  const normalized = normalizeText(value)
  return CHECKPOINT_STATUS_VALUES.includes(normalized as EbInspectionCheckpointStatus)
    ? (normalized as EbInspectionCheckpointStatus)
    : 'not_checked'
}

function normalizePartyKey(value: string | null | undefined): EbPartyKey | null {
  const normalized = normalizeText(value)
  return PARTY_KEY_VALUES.includes(normalized as EbPartyKey) ? (normalized as EbPartyKey) : null
}

function normalizePreviousInspectionStatus(
  value: string | null | undefined
): EbPreviousInspectionStatus | null {
  const normalized = normalizeText(value)
  return PREVIOUS_INSPECTION_STATUS_VALUES.includes(normalized as EbPreviousInspectionStatus)
    ? (normalized as EbPreviousInspectionStatus)
    : null
}

function normalizeInspectionDocumentStatus(
  value: string | null | undefined
): EbInspectionDocumentStatus {
  const normalized = normalizeText(value)
  return INSPECTION_DOCUMENT_STATUS_VALUES.includes(normalized as EbInspectionDocumentStatus)
    ? (normalized as EbInspectionDocumentStatus)
    : 'na'
}

function normalizeAgreementItemKind(value: string | null | undefined): EbProjectAgreementItemKind {
  return value === 'change_order' || value === 'other' ? value : 'other'
}

function normalizePreviousInspections(value: unknown): EbPreviousInspectionItem[] {
  const rows = Array.isArray(value) ? value : []

  return rows
    .map((row, index) => {
      if (!row || typeof row !== 'object') return null
      const record = row as Record<string, unknown>
      const key = normalizeText(typeof record.key === 'string' ? record.key : null) ?? `custom_${index + 1}`
      const label = normalizeText(typeof record.label === 'string' ? record.label : null)
      const status = normalizePreviousInspectionStatus(typeof record.status === 'string' ? record.status : null)
      const date = normalizeDate(typeof record.date === 'string' ? record.date : null)

      if (!label && !status && !date) return null

      return {
        key,
        label: label ?? '',
        status,
        date,
      }
    })
    .filter((row): row is EbPreviousInspectionItem => Boolean(row))
}

function normalizeAgreementItems(value: unknown): EbProjectAgreementItem[] {
  const rows = Array.isArray(value) ? value : []

  return rows
    .map((row, index) => {
      if (!row || typeof row !== 'object') return null
      const record = row as Record<string, unknown>
      const kind = normalizeAgreementItemKind(typeof record.kind === 'string' ? record.kind : null)
      const title = normalizeText(typeof record.title === 'string' ? record.title : null)
      const note = normalizeText(typeof record.note === 'string' ? record.note : null)
      const documentDate = normalizeDate(typeof record.documentDate === 'string' ? record.documentDate : null)

      if (!title && !note && !documentDate) return null

      const requestedId = normalizeText(typeof record.id === 'string' ? record.id : null)

      return {
        // `standard` belongs exclusively to the main agreement. A legacy or
        // malformed JSON row must not be able to share that document key.
        id: requestedId && requestedId !== EB_STANDARD_AGREEMENT_KEY
          ? requestedId
          : `${kind}_${index + 1}`,
        kind,
        title: title ?? '',
        documentDate,
        note,
        includeInReport: typeof record.includeInReport === 'boolean' ? record.includeInReport : true,
        sortOrder: typeof record.sortOrder === 'number' && Number.isFinite(record.sortOrder)
          ? record.sortOrder
          : (index + 1) * 100,
      }
    })
    .filter((row): row is EbProjectAgreementItem => Boolean(row))
    .sort((left, right) => left.sortOrder - right.sortOrder)
}

function hasPreviousInspectionValue(row: EbPreviousInspectionItem) {
  return Boolean(row.status || row.date)
}

function resolvePreviousInspectionsForProject(
  inspection: EbInspectionSummary,
  inspections: EbInspectionSummary[]
): EbPreviousInspectionItem[] {
  const rows = normalizePreviousInspections(inspection.previousInspections)
  if (isEbSection59Inspection(inspection.variant)) {
    return rows.length > 0 ? rows : ebSection59PreviousInspectionDefaults()
  }
  // Upgrade only the old generated label. A manually named history row must
  // remain verbatim, including an edited row that retains its generated key.
  const resolvedRows = rows.map((row) => {
    if (row.label !== 'Förbesiktning') return row
    const source = inspections.find((item) =>
      item.inspectionId !== inspection.inspectionId &&
      item.variant === 'FB' &&
      row.key === `auto_pre_inspection_${item.inspectionId}`
    )
    return source ? { ...row, label: `${source.variantLabel} ${source.sequenceNo}` } : row
  })
  if (resolvedRows.some(hasPreviousInspectionValue)) return resolvedRows
  const inspectionDate = inspection.date
  if (!inspectionDate) return resolvedRows

  const preInspection = inspections
    .filter((item) =>
      item.inspectionId !== inspection.inspectionId &&
      item.variant === 'FB' &&
      item.date && item.date <= inspectionDate &&
      (inspection.variant !== 'FB' || item.sequenceNo < inspection.sequenceNo)
    )
    .sort((left, right) =>
      String(left.date).localeCompare(String(right.date)) || left.sequenceNo - right.sequenceNo
    )
    .at(-1)

  if (!preInspection?.date) return resolvedRows

  return [
    ...resolvedRows,
    {
      key: `auto_pre_inspection_${preInspection.inspectionId}`,
      label: `${preInspection.variantLabel} ${preInspection.sequenceNo}`,
      status: 'performed',
      date: preInspection.date,
    },
  ]
}

function normalizeBoolean(value: boolean | null | undefined) {
  return typeof value === 'boolean' ? value : null
}

function normalizeWarrantyYears(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isInteger(value)) return null
  return value >= 1 && value <= 10 ? value : null
}

function getMailFromAddress() {
  const value = process.env.ASSIGNMENTS_MAIL_FROM
  if (!value || value.trim() === '') {
    throw new Error('MISSING_ENV:ASSIGNMENTS_MAIL_FROM')
  }
  return value.trim()
}

function normalizeEmail(value: string | null | undefined) {
  const email = normalizeText(value)?.toLowerCase() ?? null
  return email && EMAIL_REGEX.test(email) ? email : null
}

function normalizeSuggestionPrefix(value: string | null | undefined) {
  const normalized = normalizeText(value)?.toLocaleLowerCase('sv-SE') ?? null
  return normalized ? normalized.slice(0, 1) : null
}

function formatSwedishDate(value: string | null) {
  if (!value) return 'Ej satt'
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return value
  return parsed.toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' })
}

function formatTime(value: string | null) {
  if (!value) return 'Ej satt'
  return value.slice(0, 5)
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function textToHtml(value: string) {
  const paragraphs = value
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)

  if (paragraphs.length === 0) return '<p></p>'

  return paragraphs
    .map((paragraph) => `<p>${escapeHtml(paragraph).replace(/\n/g, '<br/>')}</p>`)
    .join('\n')
}

export function isEbInspectionVariant(value: string): value is EbInspectionVariant {
  return EB_VARIANTS.includes(value as EbInspectionVariant)
}

export function getEbInspectionVariantLabel(variant: EbInspectionVariant) {
  return VARIANT_LABELS[variant]
}

function toVariant(value: string | null | undefined): EbInspectionVariant {
  const normalized = String(value ?? '').trim().toUpperCase()
  return isEbInspectionVariant(normalized) ? normalized : 'SLB'
}

function toProjectTitle(input: {
  title?: string | null
  contractName?: string | null
  address?: string | null
}) {
  return (
    normalizeText(input.title) ??
    normalizeText(input.contractName) ??
    normalizeText(input.address) ??
    `Entreprenad ${new Date().toISOString().slice(0, 10)}`
  )
}

function isMissingColumnError(error: { code?: string | null; message?: string | null; details?: string | null }) {
  const text = [error.code, error.message, error.details].filter(Boolean).join(' ').toLowerCase()
  return (
    text.includes('42703') ||
    text.includes('column') && text.includes('does not exist') ||
    text.includes('could not find') && text.includes('column') ||
    text.includes('schema cache') && text.includes('column')
  )
}

function isMissingRelationError(error: { code?: string | null; message?: string | null; details?: string | null }) {
  const text = [error.code, error.message, error.details].filter(Boolean).join(' ').toLowerCase()
  return (
    text.includes('42p01') ||
    text.includes('relation') && text.includes('does not exist') ||
    text.includes('could not find') && text.includes('table') ||
    text.includes('schema cache') && text.includes('table')
  )
}

function toPropertyName(input: {
  address?: string | null
  propertyDesignation?: string | null
  brfApartmentNumber?: string | null
}, title: string) {
  return (
    normalizeText(input.address) ??
    normalizeText(input.propertyDesignation) ??
    normalizeText(input.brfApartmentNumber) ??
    title
  )
}

function normalizeEbReportPdfStatus(value: unknown): EbReportPdfStatus {
  const normalized = String(value ?? '').trim().toLowerCase()
  if (normalized === 'processing') return 'processing'
  if (normalized === 'ready') return 'ready'
  if (normalized === 'failed') return 'failed'
  return 'pending'
}

function getEbReportPdfDownloadUrl(inspectionId: string, link: EbReportLinkRow | undefined) {
  if (!link) return null
  if (normalizeEbReportPdfStatus(link.pdf_status) !== 'ready') return null
  return `/api/report-v2/${encodeURIComponent(inspectionId)}/pdf`
}

function mapInspectionSummary(
  detail: EbInspectionDetailRow,
  inspection: InspectionRow | undefined,
  project: EbProjectRow,
  reportLink?: EbReportLinkRow,
  reportDelivery?: EbReportDeliverySummary,
  reportReopenedAt?: string | null
): EbInspectionSummary {
  const variant = toVariant(detail.inspection_variant)
  const reportPdfStatus = reportLink ? normalizeEbReportPdfStatus(reportLink.pdf_status) : null

  return {
    inspectionId: detail.inspection_id,
    projectId: detail.eb_project_id,
    variant,
    variantLabel: getEbInspectionVariantLabel(variant),
    sequenceNo: detail.sequence_no ?? 1,
    parentInspectionId: detail.parent_inspection_id ?? null,
    status: inspection?.status ?? null,
    date: inspection?.date ?? null,
    inspectionTime: inspection?.inspection_time ?? null,
    meetingPlace: detail.meeting_place ?? null,
    startMeetingTime: detail.start_meeting_time ?? null,
    finalMeetingTime: detail.final_meeting_time ?? null,
    clientName: inspection?.client_name ?? null,
    assignmentNumber: inspection?.assignment_number ?? null,
    invitationSentAt: detail.invitation_sent_at ?? null,
    inspectorAppointedBy: normalizeInspectorAppointedBy(detail.inspector_appointed_by),
    invitationMethod: detail.invitation_method ?? null,
    invitationDate: detail.invitation_date ?? null,
    approvalStatus: normalizeApprovalStatus(detail.approval_status),
    approvalNote: detail.approval_note ?? null,
    requiresContinuedFinalInspection: detail.requires_continued_final_inspection ?? null,
    continuedFinalInspectionDate: detail.continued_final_inspection_date ?? null,
    continuedFinalInspectionTime: detail.continued_final_inspection_time ?? null,
    warrantyPeriodYears: detail.warranty_period_years ?? null,
    warrantyEndDate: detail.warranty_end_date ?? null,
    warrantyScope: detail.warranty_scope ?? null,
    defaultRemedyDeadline: detail.default_remedy_deadline ?? null,
    afterInspectionRequested: detail.after_inspection_requested ?? null,
    afterInspectionRequestedBy: normalizeAfterInspectionRequestedBy(detail.after_inspection_requested_by),
    afterInspectionDueDate: detail.after_inspection_due_date ?? null,
    afterInspectionNoticeInReport: detail.after_inspection_notice_in_report ?? false,
    inspectionCostDistribution: detail.inspection_cost_distribution ?? null,
    reportDistributionDate: detail.report_distribution_date ?? null,
    previousInspections: normalizePreviousInspections(detail.previous_inspections),
    defectNumberingExplanation: detail.defect_numbering_explanation ?? null,
    defectNoErrorPartsPolicy: normalizeDefectNoErrorPartsPolicy(detail.defect_no_error_parts_policy),
    invoiceRecipientMatchesClient:
      detail.invoice_recipient_matches_client ?? project.invoice_recipient_matches_client !== false,
    invoiceName: detail.invoice_name ?? project.invoice_name ?? project.client_name ?? null,
    invoiceOrgNo: detail.invoice_org_no ?? project.invoice_org_no ?? project.client_org_no ?? null,
    invoiceReference: detail.invoice_reference ?? project.invoice_reference ?? null,
    invoiceEmailMatchesClient:
      detail.invoice_email_matches_client ?? project.invoice_email_matches_client !== false,
    invoiceEmail: detail.invoice_email ?? project.invoice_email ?? project.client_email ?? null,
    invoiceAddressMatchesClient:
      detail.invoice_address_matches_client ?? project.invoice_address_matches_client !== false,
    invoiceAddress: detail.invoice_address ?? project.invoice_address ?? project.client_address ?? null,
    invoicePostalCode:
      detail.invoice_postal_code ?? project.invoice_postal_code ?? project.client_postal_code ?? null,
    invoiceCity: detail.invoice_city ?? project.invoice_city ?? project.client_city ?? null,
    reportLockedAt: detail.report_locked_at ?? null,
    reportLockedBy: detail.report_locked_by ?? null,
    reportReopenedAt: detail.report_locked_at || inspection?.locked_at ? null : reportReopenedAt ?? null,
    reportPdfStatus,
    reportPdfError: reportLink?.pdf_error ?? null,
    reportPdfDownloadUrl: getEbReportPdfDownloadUrl(detail.inspection_id, reportLink),
    reportPdfCreatedAt: reportLink?.created_at ?? null,
    reportDeliveryStatus: reportDelivery?.status ?? 'not_sent',
    reportLastSentAt: reportDelivery?.lastSentAt ?? null,
    createdAt: inspection?.created_at ?? detail.created_at ?? null,
  }
}

function mapProject(
  project: EbProjectRow,
  detailsByProjectId: Map<string, EbInspectionDetailRow[]>,
  inspectionsById: Map<string, InspectionRow>,
  reportLinksByInspectionId: Map<string, EbReportLinkRow>,
  reportDeliveriesByInspectionId: Map<string, EbReportDeliverySummary>,
  reopenedAtByInspectionId: Map<string, string>
): EbProjectListItem {
  const inspections = (detailsByProjectId.get(project.id) ?? [])
    .map((detail) =>
      mapInspectionSummary(
        detail,
        inspectionsById.get(detail.inspection_id),
        project,
        reportLinksByInspectionId.get(detail.inspection_id),
        reportDeliveriesByInspectionId.get(detail.inspection_id),
        reopenedAtByInspectionId.get(detail.inspection_id)
      )
    )
    .sort((left, right) => {
      if (left.sequenceNo !== right.sequenceNo) return left.sequenceNo - right.sequenceNo
      return String(left.createdAt ?? '').localeCompare(String(right.createdAt ?? ''))
    })
  const inspectionsWithPreviousRows = inspections.map((inspection) => ({
    ...inspection,
    previousInspections: resolvePreviousInspectionsForProject(inspection, inspections),
  }))

  return {
    id: project.id,
    orgId: project.org_id,
    ownerProfileId: project.owner_profile_id,
    propertyId: project.property_id ?? null,
    projectTemplateKey: normalizeProjectTemplateKey(project.project_template_key),
    drainageSystem: normalizeDrainageSystem(project.drainage_system),
    drainageInspectionStage: normalizeDrainageInspectionStage(project.drainage_inspection_stage),
    drainageGuidanceVersion: project.drainage_guidance_version ?? null,
    title: project.title,
    contractName: project.contract_name ?? null,
    objectDescription: project.object_description ?? null,
    propertyDesignation: project.property_designation ?? null,
    brfApartmentNumber: project.brf_apartment_number ?? null,
    address: project.address ?? null,
    postalCode: project.postal_code ?? null,
    city: project.city ?? null,
    municipality: project.municipality ?? null,
    standardAgreement: project.standard_agreement ?? null,
    contractForm: project.contract_form ?? null,
    procurementForm: project.procurement_form ?? null,
    contractDate: project.contract_date ?? null,
    agreementNote: project.agreement_note ?? null,
    notePrefix: project.note_prefix ?? 'BES',
    clientName: project.client_name ?? null,
    clientOrgNo: project.client_org_no ?? null,
    clientEmail: project.client_email ?? null,
    clientPhone: project.client_phone ?? null,
    clientAddressMatchesObject: project.client_address_matches_object === true,
    clientAddress: project.client_address ?? null,
    clientPostalCode: project.client_postal_code ?? null,
    clientCity: project.client_city ?? null,
    clientIsPropertyOwner: project.client_is_property_owner !== false,
    propertyOwnerName: project.property_owner_name ?? project.client_name ?? null,
    contractorName: project.contractor_name ?? null,
    contractorOrgNo: project.contractor_org_no ?? null,
    contractorEmail: project.contractor_email ?? null,
    contractorPhone: project.contractor_phone ?? null,
    contractorAddress: project.contractor_address ?? null,
    contractorPostalCode: project.contractor_postal_code ?? null,
    contractorCity: project.contractor_city ?? null,
    invoiceRecipientMatchesClient: project.invoice_recipient_matches_client !== false,
    invoiceName: project.invoice_name ?? project.client_name ?? null,
    invoiceOrgNo: project.invoice_org_no ?? project.client_org_no ?? null,
    invoiceReference: project.invoice_reference ?? null,
    invoiceEmailMatchesClient: project.invoice_email_matches_client !== false,
    invoiceEmail: project.invoice_email ?? project.client_email ?? null,
    invoiceAddressMatchesClient: project.invoice_address_matches_client !== false,
    invoiceAddress: project.invoice_address ?? project.client_address ?? null,
    invoicePostalCode: project.invoice_postal_code ?? project.client_postal_code ?? null,
    invoiceCity: project.invoice_city ?? project.client_city ?? null,
    agreementItems: normalizeAgreementItems(project.agreement_items),
    status: project.status ?? 'draft',
    createdAt: project.created_at ?? null,
    updatedAt: project.updated_at ?? null,
    inspections: inspectionsWithPreviousRows,
  }
}

async function fetchProjectsByOrg(orgId: string, projectId?: string) {
  const admin = createSupabaseAdminClient()
  const withTemplateSelect =
    'id,org_id,owner_profile_id,property_id,project_template_key,drainage_system,drainage_inspection_stage,drainage_guidance_version,title,contract_name,object_description,property_designation,brf_apartment_number,address,postal_code,city,municipality,standard_agreement,contract_form,procurement_form,contract_date,note_prefix,client_name,client_org_no,client_email,client_address,client_postal_code,client_city,contractor_name,contractor_org_no,contractor_email,contractor_address,contractor_postal_code,contractor_city,status,created_at,updated_at'
  const legacyWithTemplateSelect =
    'id,org_id,owner_profile_id,property_id,project_template_key,drainage_system,drainage_inspection_stage,drainage_guidance_version,title,contract_name,object_description,property_designation,brf_apartment_number,address,postal_code,city,municipality,standard_agreement,contract_form,procurement_form,contract_date,note_prefix,client_name,client_org_no,client_address,client_postal_code,client_city,contractor_name,contractor_org_no,contractor_address,contractor_postal_code,contractor_city,status,created_at,updated_at'
  const withAgreementItemsSelect = `${withTemplateSelect},agreement_items`
  const withAgreementNoteSelect = `${withAgreementItemsSelect},agreement_note`
  const withPartyRelationsAndBillingSelect = `${withAgreementNoteSelect},client_phone,client_address_matches_object,client_is_property_owner,property_owner_name,contractor_phone,invoice_recipient_matches_client,invoice_name,invoice_org_no,invoice_reference,invoice_email_matches_client,invoice_email,invoice_address_matches_client,invoice_address,invoice_postal_code,invoice_city`
  const legacyWithAgreementItemsSelect = `${legacyWithTemplateSelect},agreement_items`
  let query = admin
    .from('eb_projects')
    .select(withPartyRelationsAndBillingSelect)
    .eq('org_id', orgId)
    .order('updated_at', { ascending: false })

  if (projectId) {
    query = query.eq('id', projectId)
  }

  const { data, error } = await query

  if (error) {
    if (isMissingColumnError(error)) {
      let fallbackQuery = admin
        .from('eb_projects')
        .select(withAgreementNoteSelect)
        .eq('org_id', orgId)
        .order('updated_at', { ascending: false })

      if (projectId) {
        fallbackQuery = fallbackQuery.eq('id', projectId)
      }

      const fallback = await fallbackQuery
      if (!fallback.error) {
        return (fallback.data ?? []) as EbProjectRow[]
      }
      if (!isMissingColumnError(fallback.error)) {
        throw new Error(fallback.error.message ?? 'Kunde inte hämta EB-projekt.')
      }

      let agreementItemsQuery = admin
        .from('eb_projects')
        .select(withAgreementItemsSelect)
        .eq('org_id', orgId)
        .order('updated_at', { ascending: false })

      if (projectId) {
        agreementItemsQuery = agreementItemsQuery.eq('id', projectId)
      }

      const agreementItemsFallback = await agreementItemsQuery
      if (!agreementItemsFallback.error) {
        return (agreementItemsFallback.data ?? []) as EbProjectRow[]
      }
      if (!isMissingColumnError(agreementItemsFallback.error)) {
        throw new Error(agreementItemsFallback.error.message ?? 'Kunde inte hÃ¤mta EB-projekt.')
      }

      let legacyQuery = admin
        .from('eb_projects')
        .select(legacyWithAgreementItemsSelect)
        .eq('org_id', orgId)
        .order('updated_at', { ascending: false })

      if (projectId) {
        legacyQuery = legacyQuery.eq('id', projectId)
      }

      const legacy = await legacyQuery
      if (legacy.error) {
        throw new Error(legacy.error.message ?? 'Kunde inte hämta EB-projekt.')
      }
      return (legacy.data ?? []) as EbProjectRow[]
    }
    throw new Error(error.message ?? 'Kunde inte hämta EB-projekt.')
  }

  return (data ?? []) as EbProjectRow[]
}

async function fetchDetailsForProjects(orgId: string, projectIds: string[]) {
  if (projectIds.length === 0) return []

  const admin = createSupabaseAdminClient()
  const baseSelect =
    'inspection_id,org_id,eb_project_id,parent_inspection_id,inspection_variant,sequence_no,meeting_place,start_meeting_time,final_meeting_time,invitation_sent_at,report_locked_at,created_at'
  const withStructuredReportSelect =
    'inspection_id,org_id,eb_project_id,parent_inspection_id,inspection_variant,sequence_no,meeting_place,start_meeting_time,final_meeting_time,invitation_sent_at,inspector_appointed_by,invitation_method,invitation_date,approval_status,approval_note,requires_continued_final_inspection,continued_final_inspection_date,continued_final_inspection_time,warranty_period_years,warranty_end_date,warranty_scope,default_remedy_deadline,after_inspection_requested,after_inspection_requested_by,after_inspection_due_date,after_inspection_notice_in_report,inspection_cost_distribution,report_distribution_date,previous_inspections,defect_numbering_explanation,defect_no_error_parts_policy,report_locked_at,report_locked_by,created_at'
  const withInspectionBillingSelect = `${withStructuredReportSelect},invoice_recipient_matches_client,invoice_name,invoice_org_no,invoice_reference,invoice_email_matches_client,invoice_email,invoice_address_matches_client,invoice_address,invoice_postal_code,invoice_city`
  const { data, error } = await admin
    .from('eb_inspection_details')
    .select(withInspectionBillingSelect)
    .eq('org_id', orgId)
    .in('eb_project_id', projectIds)
    .order('sequence_no', { ascending: true })
    .order('created_at', { ascending: true })

  if (error) {
    if (isMissingColumnError(error)) {
      const structuredFallback = await admin
        .from('eb_inspection_details')
        .select(withStructuredReportSelect)
        .eq('org_id', orgId)
        .in('eb_project_id', projectIds)
        .order('sequence_no', { ascending: true })
        .order('created_at', { ascending: true })

      if (!structuredFallback.error) {
        return (structuredFallback.data ?? []) as EbInspectionDetailRow[]
      }
      if (!isMissingColumnError(structuredFallback.error)) {
        throw new Error(structuredFallback.error.message ?? 'Kunde inte hämta EB-besiktningar.')
      }

      const baseFallback = await admin
        .from('eb_inspection_details')
        .select(baseSelect)
        .eq('org_id', orgId)
        .in('eb_project_id', projectIds)
        .order('sequence_no', { ascending: true })
        .order('created_at', { ascending: true })

      if (baseFallback.error) {
        throw new Error(baseFallback.error.message ?? 'Kunde inte hämta EB-besiktningar.')
      }
      return (baseFallback.data ?? []) as EbInspectionDetailRow[]
    }
    throw new Error(error.message ?? 'Kunde inte hämta EB-besiktningar.')
  }

  return (data ?? []) as EbInspectionDetailRow[]
}

async function fetchInspectionsByIds(inspectionIds: string[]) {
  if (inspectionIds.length === 0) return new Map<string, InspectionRow>()

  const admin = createSupabaseAdminClient()
  const { data, error } = await admin
    .from('inspections')
    .select('id,property_id,status,locked_at,date,inspection_time,client_name,assignment_number,created_at')
    .in('id', inspectionIds)

  if (error) {
    throw new Error(error.message ?? 'Kunde inte hämta inspections.')
  }

  return new Map(((data ?? []) as InspectionRow[]).map((inspection) => [inspection.id, inspection]))
}

async function fetchLatestReportLinksByInspectionIds(inspectionIds: string[]) {
  if (inspectionIds.length === 0) return new Map<string, EbReportLinkRow>()

  const admin = createSupabaseAdminClient()
  const { data, error } = await admin
    .from('inspection_report_links')
    .select('inspection_id,created_at,pdf_status,pdf_error')
    .in('inspection_id', inspectionIds)
    .is('revoked_at', null)
    .order('created_at', { ascending: false })

  if (error) {
    throw new Error(error.message ?? 'Kunde inte hämta sparade EB-PDF:er.')
  }

  const linksByInspectionId = new Map<string, EbReportLinkRow>()
  for (const row of (data ?? []) as EbReportLinkRow[]) {
    if (!linksByInspectionId.has(row.inspection_id)) {
      linksByInspectionId.set(row.inspection_id, row)
    }
  }
  return linksByInspectionId
}

async function fetchReportDeliveriesByInspectionIds(
  inspectionIds: string[],
  reportLinksByInspectionId: Map<string, EbReportLinkRow>
) {
  if (inspectionIds.length === 0) return new Map<string, EbReportDeliverySummary>()

  const admin = createSupabaseAdminClient()
  const { data, error } = await admin
    .from('outbound_messages')
    .select('inspection_id,recipient_email,status,sent_at,created_at')
    .in('inspection_id', inspectionIds)
    .eq('template_key', 'eb_report_delivery')
    .order('created_at', { ascending: false })

  if (error) {
    throw new Error(error.message ?? 'Kunde inte hämta leveransstatus för EB-utlåtanden.')
  }

  const rowsByInspectionId = new Map<string, EbReportDeliveryRow[]>()
  for (const row of (data ?? []) as EbReportDeliveryRow[]) {
    const rows = rowsByInspectionId.get(row.inspection_id) ?? []
    rows.push(row)
    rowsByInspectionId.set(row.inspection_id, rows)
  }

  const deliveries = new Map<string, EbReportDeliverySummary>()
  for (const inspectionId of inspectionIds) {
    const activeLinkCreatedAt = reportLinksByInspectionId.get(inspectionId)?.created_at
    const activeLinkTimestamp = activeLinkCreatedAt ? Date.parse(activeLinkCreatedAt) : Number.NaN
    const currentRows = (rowsByInspectionId.get(inspectionId) ?? []).filter((row) => {
      if (!Number.isFinite(activeLinkTimestamp)) return false
      const rowTimestamp = row.created_at ? Date.parse(row.created_at) : Number.NaN
      return Number.isFinite(rowTimestamp) && rowTimestamp >= activeLinkTimestamp
    })
    // A later resend replaces the recipient's earlier attempt, but one
    // successful recipient must not hide another recipient's failed delivery.
    const latestByRecipient = new Map<string, EbReportDeliveryRow>()
    for (const row of currentRows) {
      const recipient = row.recipient_email?.trim().toLowerCase() || ''
      if (!latestByRecipient.has(recipient)) latestByRecipient.set(recipient, row)
    }
    const latestRows = [...latestByRecipient.values()]
    const sentRow = latestRows.find((row) => row.status === 'sent')
    deliveries.set(inspectionId, {
      status: latestRows.some((row) => row.status === 'failed') ? 'failed'
        : latestRows.some((row) => row.status === 'pending') ? 'sending'
        : latestRows.length > 0 && latestRows.every((row) => row.status === 'sent') ? 'sent' : 'not_sent',
      lastSentAt: sentRow?.sent_at ?? null,
    })
  }

  return deliveries
}

async function fetchLatestEbUnlocks(orgId: string, inspectionIds: string[]) {
  const unlocks = new Map<string, string>()
  if (!inspectionIds.length) return unlocks
  const admin = createSupabaseAdminClient()
  const { data, error } = await admin.from('inspection_lock_events')
    .select('inspection_id,performed_at')
    .eq('org_id', orgId)
    .in('inspection_id', inspectionIds)
    .eq('action', 'unlock')
    .order('performed_at', { ascending: false })
  if (error) {
    if (isMissingRelationError(error)) return unlocks
    throw new Error(error.message ?? 'Kunde inte hämta besiktningarnas upplåsningsstatus.')
  }
  for (const row of (data ?? []) as Array<{ inspection_id: string; performed_at: string | null }>) {
    if (row.performed_at && !unlocks.has(row.inspection_id)) unlocks.set(row.inspection_id, row.performed_at)
  }
  return unlocks
}

async function buildProjectItems(projectRows: EbProjectRow[]) {
  const projectIds = projectRows.map((project) => project.id)
  const details = await fetchDetailsForProjects(projectRows[0]?.org_id ?? '', projectIds)
  const inspectionIds = details.map((detail) => detail.inspection_id)
  const [inspectionsById, reportLinksByInspectionId, reopenedAtByInspectionId] = await Promise.all([
    fetchInspectionsByIds(inspectionIds),
    fetchLatestReportLinksByInspectionIds(inspectionIds),
    fetchLatestEbUnlocks(projectRows[0]?.org_id ?? '', inspectionIds),
  ])
  // Published links survive unlock. Once a new lock is made, the old cycle's
  // PDF/mail must not make the new version appear already delivered.
  for (const detail of details) {
    const link = reportLinksByInspectionId.get(detail.inspection_id)
    const unlockedAt = reopenedAtByInspectionId.get(detail.inspection_id)
    if (detail.report_locked_at && unlockedAt && link?.created_at
      && Date.parse(link.created_at) <= Date.parse(unlockedAt)) {
      reportLinksByInspectionId.delete(detail.inspection_id)
    }
  }
  const reportDeliveriesByInspectionId = await fetchReportDeliveriesByInspectionIds(
    inspectionIds,
    reportLinksByInspectionId
  )
  const detailsByProjectId = new Map<string, EbInspectionDetailRow[]>()

  for (const detail of details) {
    const rows = detailsByProjectId.get(detail.eb_project_id) ?? []
    rows.push(detail)
    detailsByProjectId.set(detail.eb_project_id, rows)
  }

  const projects = projectRows.map((project) =>
    mapProject(
      project,
      detailsByProjectId,
      inspectionsById,
      reportLinksByInspectionId,
      reportDeliveriesByInspectionId,
      reopenedAtByInspectionId
    )
  )
  const billingByInspectionId = await loadEbInspectionBillingForProjects({
    orgId: projectRows[0]?.org_id ?? '',
    projects,
  })
  return projects.map((project) => ({
    ...project,
    inspections: project.inspections.map((inspection) => ({
      ...inspection,
      billing: billingByInspectionId.get(inspection.inspectionId) ?? unavailableEbInspectionBilling(),
    })),
  }))
}

export async function listEbProjects(orgId: string): Promise<EbProjectListItem[]> {
  const projects = await fetchProjectsByOrg(orgId)
  if (projects.length === 0) return []
  return buildProjectItems(projects)
}

export async function getEbProjectById(input: {
  orgId: string
  projectId: string
}): Promise<EbProjectListItem | null> {
  const projects = await fetchProjectsByOrg(input.orgId, input.projectId)
  if (projects.length === 0) return null
  const [project] = await buildProjectItems(projects)
  return project ?? null
}

function toAttachmentType(value: string | null | undefined): EbAttachmentType {
  return value === 'image' ? 'image' : 'document'
}

function normalizeAgreementAttachmentKey(value: unknown) {
  return normalizeText(typeof value === 'string' ? value : null)
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_POSTGRES_INTEGER = 2_147_483_647

function normalizeAgreementAttachmentLinkInputs(
  value: readonly EbProjectAgreementAttachmentLinkInput[]
): Array<Required<EbProjectAgreementAttachmentLinkInput>> {
  const linksByPair = new Map<string, Required<EbProjectAgreementAttachmentLinkInput>>()

  value.forEach((link, index) => {
    const agreementKey = normalizeAgreementAttachmentKey(link?.agreementKey)
    const attachmentId = normalizeText(typeof link?.attachmentId === 'string' ? link.attachmentId : null)
    if (!agreementKey || !attachmentId || !UUID_PATTERN.test(attachmentId)) {
      throw new Error('EB_AGREEMENT_ATTACHMENT_INVALID')
    }

    const requestedSortOrder = typeof link?.sortOrder === 'number' && Number.isFinite(link.sortOrder)
      ? Math.round(link.sortOrder)
      : null
    if (
      requestedSortOrder !== null &&
      (requestedSortOrder < 0 || requestedSortOrder > MAX_POSTGRES_INTEGER)
    ) {
      throw new Error('EB_AGREEMENT_ATTACHMENT_INVALID')
    }
    const sortOrder = requestedSortOrder ?? (index + 1) * 100
    const normalized = {
      agreementKey,
      attachmentId,
      includeInReport: typeof link?.includeInReport === 'boolean' ? link.includeInReport : true,
      sortOrder,
    }

    // Full-replacement requests are idempotent even if a client happens to
    // submit the same file twice for one agreement row.
    linksByPair.set(`${agreementKey}\u0000${attachmentId}`, normalized)
  })

  return Array.from(linksByPair.values())
}

async function listEbProjectAgreementAttachmentLinkRows(input: {
  orgId: string
  projectId: string
}): Promise<EbProjectAgreementAttachmentLinkRow[] | null> {
  const admin = createSupabaseAdminClient()
  const { data, error } = await admin
    .from('eb_project_agreement_attachment_links')
    .select('id,eb_project_id,agreement_key,attachment_id,include_in_report,sort_order,created_at')
    .eq('org_id', input.orgId)
    .eq('eb_project_id', input.projectId)
    .order('agreement_key', { ascending: true })
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true })

  if (error) {
    // The code remains compatible while a deployment is waiting for its SQL
    // migration. Reads simply expose no agreement links until then.
    if (isMissingRelationError(error)) return null
    throw new Error(error.message ?? 'Kunde inte hämta avtalskopplingar.')
  }

  return (data ?? []) as EbProjectAgreementAttachmentLinkRow[]
}

/**
 * Lets the client keep agreement upload controls unavailable until the
 * relation table from the accompanying migration exists. Treating a missing
 * table as an empty list would otherwise allow an orphaned PDF upload.
 */
export async function isEbProjectAgreementAttachmentLinksAvailable(input: {
  orgId: string
  projectId: string
}) {
  if ((await listEbProjectAgreementAttachmentLinkRows(input)) === null) return false

  const admin = createSupabaseAdminClient()
  const { data, error } = await admin.rpc('eb_project_agreement_attachment_links_available')
  if (error) {
    const errorText = [error.code, error.message, error.details].filter(Boolean).join(' ').toLowerCase()
    if (errorText.includes('pgrst202') || errorText.includes('could not find the function')) {
      return false
    }
    throw new Error(error.message ?? 'Kunde inte kontrollera avtalsfilernas databasstöd.')
  }

  return data === true
}

function agreementAttachmentReferenceFromRow(
  row: EbProjectAgreementAttachmentLinkRow
): EbProjectAgreementAttachmentReference {
  return {
    agreementKey: row.agreement_key,
    includeInReport: row.include_in_report !== false,
    sortOrder: row.sort_order ?? 100,
  }
}

function decorateProjectAttachmentsWithAgreementLinks(
  attachments: EbProjectAttachment[],
  links: EbProjectAgreementAttachmentLinkRow[] | null
) {
  if (!links || links.length === 0) return attachments

  const linksByAttachmentId = new Map<string, EbProjectAgreementAttachmentReference[]>()
  for (const link of links) {
    const references = linksByAttachmentId.get(link.attachment_id) ?? []
    references.push(agreementAttachmentReferenceFromRow(link))
    linksByAttachmentId.set(link.attachment_id, references)
  }

  return attachments.map((attachment) => {
    if (attachment.attachmentType !== 'document') return attachment
    const agreementLinks = linksByAttachmentId.get(attachment.id) ?? []
    return agreementLinks.length > 0 ? { ...attachment, agreementLinks } : attachment
  })
}

async function mapProjectAttachment(row: EbProjectAttachmentRow): Promise<EbProjectAttachment> {
  const admin = createSupabaseAdminClient()
  const storageBucket = row.storage_bucket ?? EB_PROJECT_ATTACHMENTS_BUCKET
  let signedUrl: string | null = null
  let signedThumbnailUrl: string | null = null

  if (row.file_path) {
    const { data, error } = await admin.storage
      .from(storageBucket)
      .createSignedUrl(row.file_path, EB_ATTACHMENT_SIGNED_URL_SECONDS)

    if (!error) {
      signedUrl = data?.signedUrl ?? null
    }
  }

  if (row.thumbnail_file_path) {
    const { data, error } = await admin.storage
      .from(storageBucket)
      .createSignedUrl(row.thumbnail_file_path, EB_ATTACHMENT_SIGNED_URL_SECONDS)

    if (!error) {
      signedThumbnailUrl = data?.signedUrl ?? null
    }
  }

  return {
    id: row.id,
    projectId: row.eb_project_id,
    attachmentType: toAttachmentType(row.attachment_type),
    title: row.title ?? null,
    storageBucket,
    filePath: row.file_path,
    fileName: row.file_name ?? null,
    contentType: row.content_type ?? null,
    fileSizeBytes: row.file_size_bytes ?? null,
    includeInReport: row.include_in_report ?? true,
    littera: row.littera ?? null,
    documentDate: row.document_date ?? null,
    documentNumber: row.document_number ?? null,
    documentNote: row.document_note ?? null,
    signedUrl,
    signedThumbnailUrl,
    uploadedBy: row.uploaded_by ?? null,
    createdAt: row.created_at ?? null,
    agreementLinks: [],
  }
}

export async function listEbProjectAttachments(input: {
  orgId: string
  projectId: string
}): Promise<EbProjectAttachment[]> {
  const project = await getEbProjectById({ orgId: input.orgId, projectId: input.projectId })
  if (!project) {
    throw new Error('EB_PROJECT_NOT_FOUND')
  }

  const admin = createSupabaseAdminClient()
  const baseSelect =
    'id,eb_project_id,attachment_type,title,storage_bucket,file_path,file_name,content_type,file_size_bytes,uploaded_by,created_at'
  const withReportMetadataSelect =
    'id,eb_project_id,attachment_type,title,storage_bucket,file_path,thumbnail_file_path,file_name,content_type,file_size_bytes,include_in_report,littera,document_date,document_number,document_note,uploaded_by,created_at'
  const { data, error } = await admin
    .from('eb_project_attachments')
    .select(withReportMetadataSelect)
    .eq('org_id', input.orgId)
    .eq('eb_project_id', input.projectId)
    .order('created_at', { ascending: false })

  if (error) {
    if (isMissingColumnError(error)) {
      const fallback = await admin
        .from('eb_project_attachments')
        .select(baseSelect)
        .eq('org_id', input.orgId)
        .eq('eb_project_id', input.projectId)
        .order('created_at', { ascending: false })

      if (fallback.error) {
        throw new Error(fallback.error.message ?? 'Kunde inte hämta EB-bilagor.')
      }
      const rows = (fallback.data ?? []) as EbProjectAttachmentRow[]
      const [attachments, agreementLinks] = await Promise.all([
        Promise.all(rows.map(mapProjectAttachment)),
        listEbProjectAgreementAttachmentLinkRows(input),
      ])
      return decorateProjectAttachmentsWithAgreementLinks(attachments, agreementLinks)
    }
    throw new Error(error.message ?? 'Kunde inte hämta EB-bilagor.')
  }

  const rows = (data ?? []) as EbProjectAttachmentRow[]
  const [attachments, agreementLinks] = await Promise.all([
    Promise.all(rows.map(mapProjectAttachment)),
    listEbProjectAgreementAttachmentLinkRows(input),
  ])
  return decorateProjectAttachmentsWithAgreementLinks(attachments, agreementLinks)
}

export async function listEbProjectAgreementAttachmentLinks(input: {
  orgId: string
  projectId: string
}): Promise<EbProjectAgreementAttachmentLink[]> {
  const project = await getEbProjectById({ orgId: input.orgId, projectId: input.projectId })
  if (!project) {
    throw new Error('EB_PROJECT_NOT_FOUND')
  }

  const [attachments, rows] = await Promise.all([
    listEbProjectAttachments(input),
    listEbProjectAgreementAttachmentLinkRows(input),
  ])
  if (!rows || rows.length === 0) return []

  const attachmentsById = new Map(
    attachments
      .filter((attachment) => attachment.attachmentType === 'document')
      .map((attachment) => [attachment.id, attachment])
  )

  return rows
    .map((row) => {
      const attachment = attachmentsById.get(row.attachment_id)
      if (!attachment) return null
      return {
        id: row.id,
        projectId: row.eb_project_id,
        agreementKey: row.agreement_key,
        attachmentId: row.attachment_id,
        includeInReport: row.include_in_report !== false,
        sortOrder: row.sort_order ?? 100,
        createdAt: row.created_at ?? null,
        attachment,
      }
    })
    .filter((link): link is EbProjectAgreementAttachmentLink => Boolean(link))
}

async function pruneInvalidEbProjectAgreementAttachmentLinks(input: {
  orgId: string
  projectId: string
  validAgreementKeys: ReadonlySet<string>
}) {
  const currentRows = await listEbProjectAgreementAttachmentLinkRows(input)
  if (!currentRows) return

  const staleIds = currentRows
    .filter((row) => !input.validAgreementKeys.has(row.agreement_key))
    .map((row) => row.id)
  if (staleIds.length === 0) return

  const admin = createSupabaseAdminClient()
  const { error } = await admin
    .from('eb_project_agreement_attachment_links')
    .delete()
    .eq('org_id', input.orgId)
    .eq('eb_project_id', input.projectId)
    .in('id', staleIds)

  if (error) {
    if (isMissingRelationError(error)) return
    throw new Error(error.message ?? 'Kunde inte rensa inaktuella avtalskopplingar.')
  }
}

export async function replaceEbProjectAgreementAttachmentLinks(input: {
  orgId: string
  projectId: string
  links: readonly EbProjectAgreementAttachmentLinkInput[]
  expectedUpdatedAt: string | null
}): Promise<EbProjectAgreementAttachmentLink[]> {
  const links = normalizeAgreementAttachmentLinkInputs(input.links)
  if (!(await isEbProjectAgreementAttachmentLinksAvailable(input))) {
    throw new Error('EB_AGREEMENT_ATTACHMENT_LINKS_UNAVAILABLE')
  }

  const admin = createSupabaseAdminClient()
  const { error } = await admin.rpc('replace_eb_project_agreement_attachment_links', {
    p_org_id: input.orgId,
    p_project_id: input.projectId,
    p_expected_updated_at: input.expectedUpdatedAt,
    p_links: links,
  })

  if (error) {
    const errorText = [error.code, error.message, error.details].filter(Boolean).join(' ').toLowerCase()
    if (
      isMissingRelationError(error) ||
      errorText.includes('pgrst202') ||
      errorText.includes('could not find the function')
    ) {
      throw new Error('EB_AGREEMENT_ATTACHMENT_LINKS_UNAVAILABLE')
    }
    throw new Error(error.message ?? 'Kunde inte spara avtalskopplingar.')
  }

  return listEbProjectAgreementAttachmentLinks(input)
}

function parseApplicableModules(value: string | null | undefined) {
  return String(value ?? '')
    .split(/[,;|]/g)
    .map((module) => module.trim().toLowerCase())
    .filter(Boolean)
}

function documentTypeAppliesToEb(row: DocumentTypeRow) {
  return parseApplicableModules(row.applicable_modules).includes('eb')
}

function documentTypeSortOrder(row: DocumentTypeRow) {
  return EB_DOCUMENT_TYPE_ORDER.get(row.code) ?? 1000
}

function isHandoverDocumentResultLabel(value: string | null | undefined) {
  return normalizeText(value)?.toLocaleLowerCase('sv-SE').includes('överlämnas') ?? false
}

function mapInspectionDocument(
  documentType: DocumentTypeRow,
  document: InspectionDocumentRow | null
): EbInspectionDocument {
  return {
    id: document?.id ?? null,
    documentTypeId: documentType.id,
    code: documentType.code,
    title: documentType.label,
    category: documentType.category ?? null,
    resultLabel: documentType.result_label ?? null,
    resultUnit: documentType.result_unit ?? null,
    status: normalizeInspectionDocumentStatus(document?.status ?? null),
    documentDate: document?.document_date ?? null,
    note: document?.note ?? null,
    sortOrder: documentTypeSortOrder(documentType),
  }
}

async function listEbDocumentTypes() {
  const admin = createSupabaseAdminClient()
  const { data, error } = await admin
    .from('document_types')
    .select('id,code,label,category,applicable_modules,description,result_label,result_unit,is_active')
    .eq('is_active', true)

  if (error) {
    throw new Error(error.message ?? 'Kunde inte hämta EB-dokumenttyper.')
  }

  return ((data ?? []) as DocumentTypeRow[])
    .filter(documentTypeAppliesToEb)
    .sort((left, right) => {
      const orderDiff = documentTypeSortOrder(left) - documentTypeSortOrder(right)
      if (orderDiff !== 0) return orderDiff
      return left.label.localeCompare(right.label, 'sv')
    })
}

async function listInspectionDocumentsForTypes(input: {
  inspectionId: string
  documentTypeIds: string[]
}) {
  if (input.documentTypeIds.length === 0) return []

  const admin = createSupabaseAdminClient()
  const { data, error } = await admin
    .from('inspection_documents')
    .select('id,inspection_id,document_type_id,title,status,document_date,note,created_at')
    .eq('inspection_id', input.inspectionId)
    .in('document_type_id', input.documentTypeIds)
    .order('created_at', { ascending: false })

  if (error) {
    throw new Error(error.message ?? 'Kunde inte hämta granskade handlingar.')
  }

  return (data ?? []) as InspectionDocumentRow[]
}

export async function listEbInspectionDocuments(input: {
  orgId: string
  projectId: string
  inspectionId: string
}): Promise<EbInspectionDocument[]> {
  await getEbInspectionRoundBase(input)

  const documentTypes = await listEbDocumentTypes()
  const documents = await listInspectionDocumentsForTypes({
    inspectionId: input.inspectionId,
    documentTypeIds: documentTypes.map((documentType) => documentType.id),
  })
  const documentsByTypeId = new Map<string, InspectionDocumentRow>()
  for (const document of documents) {
    const typeId = document.document_type_id
    if (!typeId || documentsByTypeId.has(typeId)) continue
    documentsByTypeId.set(typeId, document)
  }

  return documentTypes.map((documentType) =>
    mapInspectionDocument(documentType, documentsByTypeId.get(documentType.id) ?? null)
  )
}

function normalizeInspectionDocumentInput(
  document: EbInspectionDocument,
  documentType: DocumentTypeRow
) {
  return {
    document_type_id: documentType.id,
    title: documentType.label,
    status: normalizeInspectionDocumentStatus(document.status),
    document_date: normalizeDate(document.documentDate),
    document_value: null,
    note: normalizeText(document.note),
  }
}

function ebMissingDocumentNoteText(
  documentType: DocumentTypeRow,
  document: ReturnType<typeof normalizeInspectionDocumentInput>
) {
  const baseText = isHandoverDocumentResultLabel(documentType.result_label)
    ? `${documentType.label} har inte överlämnats vid besiktningen.`
    : `${documentType.label} har inte redovisats vid besiktningen.`

  return document.note ? `${baseText} Kommentar: ${document.note}` : baseText
}

function normalizeLegacyMissingDocumentNoteText(value: string) {
  return value.replace(
    /^Avtalad dokumentation saknas:\s*(.+?) har inte (redovisats|överlämnats)\.(.*)$/,
    '$1 har inte $2 vid besiktningen.$3'
  )
}

async function syncMissingDocumentNotes(input: {
  orgId: string
  requestedByUserId: string
  projectId: string
  inspectionId: string
  contractorName: string | null
  documents: Array<{
    documentType: DocumentTypeRow
    document: ReturnType<typeof normalizeInspectionDocumentInput>
  }>
}) {
  const admin = createSupabaseAdminClient()
  const missingDocuments = input.documents.filter(({ document }) => document.status === 'missing')
  const missingTypeIds = new Set(missingDocuments.map(({ documentType }) => documentType.id))

  const { data, error } = await admin
    .from('eb_notes')
    .select('id,source_record_id,note_text')
    .eq('org_id', input.orgId)
    .eq('eb_project_id', input.projectId)
    .eq('inspection_id', input.inspectionId)
    .eq('source_system', EB_MISSING_DOCUMENT_NOTE_SOURCE)

  if (error) {
    if (isMissingColumnError(error)) return
    throw new Error(error.message ?? 'Kunde inte läsa automatiska dokumentnoteringar.')
  }

  const existingNotes = (data ?? []) as EbAutoSourceNoteRow[]
  const existingByTypeId = new Map<string, EbAutoSourceNoteRow>()
  const obsoleteNoteIds: string[] = []

  for (const note of existingNotes) {
    const sourceRecordId = normalizeText(note.source_record_id)
    if (!sourceRecordId || !missingTypeIds.has(sourceRecordId)) {
      obsoleteNoteIds.push(note.id)
      continue
    }
    if (existingByTypeId.has(sourceRecordId)) {
      obsoleteNoteIds.push(note.id)
      continue
    }
    existingByTypeId.set(sourceRecordId, note)
  }

  if (obsoleteNoteIds.length > 0) {
    const { error: imageDetachError } = await admin
      .from('inspection_images')
      .update({ eb_note_id: null })
      .eq('inspection_id', input.inspectionId)
      .in('eb_note_id', obsoleteNoteIds)

    if (imageDetachError) {
      throw new Error(imageDetachError.message ?? 'Kunde inte koppla loss bilder från dokumentnoteringar.')
    }

    const { error: deleteError } = await admin
      .from('eb_notes')
      .delete()
      .eq('org_id', input.orgId)
      .eq('eb_project_id', input.projectId)
      .eq('inspection_id', input.inspectionId)
      .eq('source_system', EB_MISSING_DOCUMENT_NOTE_SOURCE)
      .in('id', obsoleteNoteIds)

    if (deleteError) {
      throw new Error(deleteError.message ?? 'Kunde inte ta bort automatiska dokumentnoteringar.')
    }
  }

  const updateResults = await Promise.all(
    missingDocuments.map(({ documentType, document }) => {
      const existingNote = existingByTypeId.get(documentType.id)
      if (!existingNote) return Promise.resolve({ error: null })

      const noteText = ebMissingDocumentNoteText(documentType, document)
      if (existingNote.note_text === noteText) return Promise.resolve({ error: null })

      return admin
        .from('eb_notes')
        .update({
          note_text: noteText,
          location: 'Dokumentation',
          marker_key: 'E',
          status_key: 'open',
          responsible_party: input.contractorName,
          trade_group: 'Dokumentation',
          updated_by: input.requestedByUserId,
        })
        .eq('org_id', input.orgId)
        .eq('eb_project_id', input.projectId)
        .eq('inspection_id', input.inspectionId)
        .eq('id', existingNote.id)
    })
  )
  const updateError = updateResults.find((result) => result.error)?.error
  if (updateError) {
    throw new Error(updateError.message ?? 'Kunde inte uppdatera automatiska dokumentnoteringar.')
  }

  const documentsToInsert = missingDocuments.filter(({ documentType }) => !existingByTypeId.has(documentType.id))
  if (documentsToInsert.length === 0) return

  let nextNoteNumber = await getNextEbNoteNumber(input)
  const insertRows = documentsToInsert.map(({ documentType, document }) => {
    const noteNumber = nextNoteNumber
    nextNoteNumber += 1

    return {
      org_id: input.orgId,
      eb_project_id: input.projectId,
      inspection_id: input.inspectionId,
      discipline_id: null,
      note_number: noteNumber,
      location: 'Dokumentation',
      room: null,
      place_detail: null,
      marker_key: 'E',
      status_key: 'open',
      note_text: ebMissingDocumentNoteText(documentType, document),
      responsible_party: input.contractorName,
      trade_group: 'Dokumentation',
      sort_order: noteNumber * 100,
      created_by: input.requestedByUserId,
      updated_by: input.requestedByUserId,
      source_system: EB_MISSING_DOCUMENT_NOTE_SOURCE,
      source_record_id: documentType.id,
    }
  })

  const { error: insertError } = await admin.from('eb_notes').insert(insertRows)
  if (insertError) {
    throw new Error(insertError.message ?? 'Kunde inte skapa noteringar för saknade dokument.')
  }
}

export async function saveEbInspectionDocuments(
  input: SaveEbInspectionDocumentsInput
): Promise<EbInspectionDocument[]> {
  await assertEbInspectionEditable(input)
  const roundBase = await getEbInspectionRoundBase(input)

  const documentTypes = await listEbDocumentTypes()
  const typeById = new Map(documentTypes.map((documentType) => [documentType.id, documentType]))
  const knownTypeIds = documentTypes.map((documentType) => documentType.id)
  const admin = createSupabaseAdminClient()

  if (knownTypeIds.length > 0) {
    const { error: deleteError } = await admin
      .from('inspection_documents')
      .delete()
      .eq('inspection_id', input.inspectionId)
      .in('document_type_id', knownTypeIds)

    if (deleteError) {
      throw new Error(deleteError.message ?? 'Kunde inte uppdatera granskade handlingar.')
    }
  }

  const normalizedDocuments = input.documents
    .map((document) => {
      const documentType = typeById.get(document.documentTypeId)
      if (!documentType) return null
      const normalized = normalizeInspectionDocumentInput(document, documentType)
      return { documentType, document: normalized }
    })
    .filter((document): document is NonNullable<typeof document> => Boolean(document))

  const rows = normalizedDocuments
    .map(({ document: normalized }) => {
      if (normalized.status === 'na' && !normalized.document_date && !normalized.note) return null
      return {
        inspection_id: input.inspectionId,
        document_type_id: normalized.document_type_id,
        title: normalized.title,
        status: normalized.status,
        document_date: normalized.document_date,
        document_value: normalized.document_value,
        note: normalized.note,
      }
    })
    .filter((row): row is NonNullable<typeof row> => Boolean(row))

  if (rows.length > 0) {
    const { error: insertError } = await admin.from('inspection_documents').insert(rows)
    if (insertError) {
      throw new Error(insertError.message ?? 'Kunde inte spara granskade handlingar.')
    }
  }

  await syncMissingDocumentNotes({
    orgId: input.orgId,
    requestedByUserId: input.requestedByUserId,
    projectId: input.projectId,
    inspectionId: input.inspectionId,
    contractorName: roundBase.project.contractorName,
    documents: normalizedDocuments,
  })

  return listEbInspectionDocuments(input)
}

function mapDiscipline(row: EbDisciplineRow): EbDiscipline {
  return {
    id: row.id,
    key: row.discipline_key,
    label: row.label,
    littera: row.littera ?? null,
    sortOrder: row.sort_order ?? 100,
    isActive: row.is_active ?? true,
  }
}

function mapMarker(row: EbMarkerRow): EbNoteMarker {
  return {
    key: row.key,
    label: row.label,
    colorToken: row.color_token ?? 'gray',
    sortOrder: row.sort_order ?? 100,
  }
}

function mapStatus(row: EbStatusRow): EbNoteStatus {
  return {
    ...mapMarker(row),
    isDefault: row.is_default ?? false,
  }
}

function mapSuggestion(row: EbNoteSuggestionRow): EbNoteSuggestion {
  return {
    id: row.id,
    phrase: row.phrase,
    normalizedPrefix: row.normalized_prefix,
    useCount: row.use_count ?? 1,
    lastUsedAt: row.last_used_at ?? null,
  }
}

function mapNote(
  row: EbNoteRow,
  disciplinesById: Map<string, EbDiscipline>,
  markersByKey: Map<string, EbNoteMarker>,
  statusesByKey: Map<string, EbNoteStatus>
): EbNote {
  const discipline = row.discipline_id ? disciplinesById.get(row.discipline_id) : null
  const marker = row.marker_key ? markersByKey.get(row.marker_key) : null
  const statusKey = row.status_key ?? 'open'
  const status = statusesByKey.get(statusKey)

  return {
    id: row.id,
    projectId: row.eb_project_id,
    inspectionId: row.inspection_id,
    disciplineId: row.discipline_id ?? null,
    noteNumber: row.note_number ?? null,
    location: row.location ?? null,
    room: row.room ?? null,
    placeDetail: row.place_detail ?? null,
    markerKey: row.marker_key ?? null,
    statusKey,
    noteText: normalizeLegacyMissingDocumentNoteText(row.note_text ?? ''),
    remediationAssigneeId: row.remediation_assignee_id ?? null,
    remediationAssigneeName: row.trade_group ?? row.responsible_party ?? null,
    responsibleParty: row.responsible_party ?? null,
    tradeGroup: row.trade_group ?? null,
    investigationResponsibleParty: normalizePartyKey(row.investigation_responsible_party),
    investigationResponsibleNote: row.investigation_responsible_note ?? null,
    investigationCostParty:
      row.investigation_cost_party === 'contractor' || row.investigation_cost_party === 'client'
        ? row.investigation_cost_party
        : null,
    investigationDueDate: row.investigation_due_date ?? null,
    deductionAmount: row.deduction_amount ?? null,
    sortOrder: row.sort_order ?? 100,
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null,
    disciplineLabel: discipline?.label ?? null,
    disciplineLittera: discipline?.littera ?? null,
    markerLabel: marker?.label ?? null,
    statusLabel: status?.label ?? null,
    reusedFrom: parseEbInspectionReuseSource(row.reuse_source),
  }
}

function mapInspectionCheckpoint(row: EbInspectionCheckpointRow): EbInspectionCheckpoint {
  return {
    id: row.id,
    projectId: row.eb_project_id,
    inspectionId: row.inspection_id,
    checkpointKey: row.checkpoint_key,
    templateKey: row.template_key,
    systemKey: normalizeDrainageSystem(row.system_key) ?? 'generic',
    groupKey: row.group_key,
    groupLabel: row.group_label,
    title: row.title,
    guidance: row.guidance ?? null,
    verificationMethod: row.verification_method ?? null,
    sourceUrl: row.source_url ?? null,
    photoRequired: row.photo_required ?? false,
    status: normalizeCheckpointStatus(row.status),
    comment: row.comment ?? null,
    noteId: row.note_id ?? null,
    sortOrder: row.sort_order ?? 100,
    updatedAt: row.updated_at ?? null,
  }
}

function mapNoteImage(row: EbNoteImageRow, publicUrl: string, thumbnailUrl: string | null): EbNoteImage {
  return {
    id: row.id,
    noteId: row.eb_note_id ?? null,
    inspectionId: row.inspection_id,
    sourceAttachmentId: row.source_attachment_id ?? null,
    filePath: row.file_path,
    thumbnailFilePath: row.thumbnail_file_path ?? null,
    label: row.label ?? null,
    sortOrder: row.sort_order ?? 100,
    publicUrl,
    thumbnailUrl,
    createdAt: row.created_at ?? null,
    reusedFrom: parseEbInspectionReuseSource(row.reuse_source),
  }
}

async function getEbInspectionRoundBase(input: {
  orgId: string
  projectId: string
  inspectionId: string
}) {
  const project = await getEbProjectById({ orgId: input.orgId, projectId: input.projectId })
  if (!project) {
    throw new Error('EB_PROJECT_NOT_FOUND')
  }

  const inspection = project.inspections.find((item) => item.inspectionId === input.inspectionId)
  if (!inspection) {
    throw new Error('EB_INSPECTION_NOT_FOUND')
  }

  return { project, inspection }
}

export async function assertEbInspectionEditable(input: {
  orgId: string
  projectId: string
  inspectionId: string
}) {
  const admin = createSupabaseAdminClient()
  const { data: detail, error: detailError } = await admin
    .from('eb_inspection_details')
    .select('inspection_id,report_locked_at')
    .eq('org_id', input.orgId)
    .eq('eb_project_id', input.projectId)
    .eq('inspection_id', input.inspectionId)
    .maybeSingle()

  if (detailError) {
    throw new Error(detailError.message ?? 'Kunde inte kontrollera EB-låsning.')
  }
  if (!detail) {
    throw new Error('EB_INSPECTION_NOT_FOUND')
  }
  if ((detail as { report_locked_at?: string | null }).report_locked_at) {
    throw new Error('EB_REPORT_LOCKED')
  }

  const { data: inspection, error: inspectionError } = await admin
    .from('inspections')
    .select('id,locked_at')
    .eq('id', input.inspectionId)
    .maybeSingle()

  if (inspectionError) {
    throw new Error(inspectionError.message ?? 'Kunde inte kontrollera besiktningslåsning.')
  }
  if ((inspection as { locked_at?: string | null } | null)?.locked_at) {
    throw new Error('EB_REPORT_LOCKED')
  }
}

async function listEbDisciplines(input: {
  orgId: string
  projectId: string
  inspectionId: string
}) {
  const admin = createSupabaseAdminClient()
  const { data, error } = await admin
    .from('eb_disciplines')
    .select('id,discipline_key,label,littera,sort_order,is_active')
    .eq('org_id', input.orgId)
    .eq('eb_project_id', input.projectId)
    .eq('inspection_id', input.inspectionId)
    .order('sort_order', { ascending: true })

  if (error) {
    throw new Error(error.message ?? 'Kunde inte hämta fack.')
  }

  return ((data ?? []) as EbDisciplineRow[]).map(mapDiscipline)
}

async function listEbNoteMarkers() {
  const admin = createSupabaseAdminClient()
  const { data, error } = await admin
    .from('settings_eb_note_markers')
    .select('key,label,color_token,sort_order')
    .eq('is_active', true)
    .order('sort_order', { ascending: true })

  if (error) {
    throw new Error(error.message ?? 'Kunde inte hämta beteckningar.')
  }

  return ((data ?? []) as EbMarkerRow[]).map(mapMarker)
}

async function listEbNoteStatuses() {
  const admin = createSupabaseAdminClient()
  const { data, error } = await admin
    .from('settings_eb_note_statuses')
    .select('key,label,color_token,sort_order,is_default')
    .eq('is_active', true)
    .order('sort_order', { ascending: true })

  if (error) {
    throw new Error(error.message ?? 'Kunde inte hämta noteringsstatusar.')
  }

  return ((data ?? []) as EbStatusRow[]).map(mapStatus)
}

export async function listEbRemediationAssignees(input: {
  orgId: string
  projectId: string
}): Promise<EbRemediationAssigneeOption[]> {
  const admin = createSupabaseAdminClient()
  const { data, error } = await admin
    .from('eb_remediation_assignees')
    .select('id,name,company_name,contact_name,email,phone,is_active')
    .eq('org_id', input.orgId)
    .eq('eb_project_id', input.projectId)
    .order('is_active', { ascending: false })
    .order('name', { ascending: true })

  if (error) {
    if (isMissingRelationError(error)) return []
    throw new Error(error.message ?? 'Kunde inte hämta listan Åtgärdas av.')
  }

  return ((data ?? []) as Array<{
    id: string
    name: string
    company_name: string | null
    contact_name: string | null
    email: string | null
    phone: string | null
    is_active: boolean | null
  }>).map((row) => ({
    id: row.id,
    name: row.name,
    companyName: row.company_name ?? null,
    contactName: row.contact_name ?? null,
    email: row.email ?? null,
    phone: row.phone ?? null,
    isActive: row.is_active ?? true,
  }))
}

async function listEbNotes(input: {
  orgId: string
  projectId: string
  inspectionId: string
  disciplines: EbDiscipline[]
  markers: EbNoteMarker[]
  statuses: EbNoteStatus[]
}) {
  const admin = createSupabaseAdminClient()
  const baseSelect =
    'id,eb_project_id,inspection_id,discipline_id,note_number,location,room,place_detail,marker_key,status_key,note_text,responsible_party,trade_group,sort_order,created_at,updated_at'
  const withReportMetadataSelect =
    'id,eb_project_id,inspection_id,discipline_id,note_number,location,room,place_detail,marker_key,status_key,note_text,remediation_assignee_id,responsible_party,trade_group,investigation_responsible_party,investigation_responsible_note,investigation_cost_party,investigation_due_date,deduction_amount,sort_order,created_at,updated_at,reuse_source'
  let { data, error } = await admin
    .from('eb_notes')
    .select(withReportMetadataSelect)
    .eq('org_id', input.orgId)
    .eq('eb_project_id', input.projectId)
    .eq('inspection_id', input.inspectionId)
    .order('sort_order', { ascending: true, nullsFirst: false })
    .order('note_number', { ascending: true, nullsFirst: false })
    .order('created_at', { ascending: true })

  if (error && isMissingColumnError(error)) {
    // Deploying the new app must not discard existing rich metadata while its
    // additive provenance migration is still waiting to be run.
    const previousSchema = await admin.from('eb_notes')
      .select(withReportMetadataSelect.replace(',reuse_source', ''))
      .eq('org_id', input.orgId).eq('eb_project_id', input.projectId).eq('inspection_id', input.inspectionId)
      .order('sort_order', { ascending: true, nullsFirst: false })
      .order('note_number', { ascending: true, nullsFirst: false }).order('created_at', { ascending: true })
    data = previousSchema.data as typeof data
    error = previousSchema.error
  }

  if (error) {
    if (isMissingColumnError(error)) {
      const fallback = await admin
        .from('eb_notes')
        .select(baseSelect)
        .eq('org_id', input.orgId)
        .eq('eb_project_id', input.projectId)
        .eq('inspection_id', input.inspectionId)
        .order('sort_order', { ascending: true, nullsFirst: false })
        .order('note_number', { ascending: true, nullsFirst: false })
        .order('created_at', { ascending: true })

      if (fallback.error) {
        throw new Error(fallback.error.message ?? 'Kunde inte hämta EB-noteringar.')
      }

      const disciplinesById = new Map(input.disciplines.map((discipline) => [discipline.id, discipline]))
      const markersByKey = new Map(input.markers.map((marker) => [marker.key, marker]))
      const statusesByKey = new Map(input.statuses.map((status) => [status.key, status]))
      return ((fallback.data ?? []) as EbNoteRow[]).map((row) =>
        mapNote(row, disciplinesById, markersByKey, statusesByKey)
      )
    }
    throw new Error(error.message ?? 'Kunde inte hämta EB-noteringar.')
  }

  const disciplinesById = new Map(input.disciplines.map((discipline) => [discipline.id, discipline]))
  const markersByKey = new Map(input.markers.map((marker) => [marker.key, marker]))
  const statusesByKey = new Map(input.statuses.map((status) => [status.key, status]))
  return ((data ?? []) as EbNoteRow[]).map((row) =>
    mapNote(row, disciplinesById, markersByKey, statusesByKey)
  )
}

async function listEbNoteImagesLegacy(input: { inspectionId: string }) {
  const admin = createSupabaseAdminClient()
  const { data, error } = await admin
    .from('inspection_images')
    .select('id,inspection_id,eb_note_id,file_path,label,sort_order,created_at')
    .eq('inspection_id', input.inspectionId)
    .like('file_path', `${input.inspectionId}/eb-notes/%`)
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true })

  if (error) {
    throw new Error(error.message ?? 'Kunde inte hämta EB-bilder.')
  }

  return ((data ?? []) as EbNoteImageRow[]).map((row) =>
    mapNoteImage(row, admin.storage.from(EB_NOTE_IMAGE_BUCKET).getPublicUrl(row.file_path).data.publicUrl, null)
  )
}

async function listEbNoteImagesWithoutSourceAttachment(input: { inspectionId: string }) {
  const admin = createSupabaseAdminClient()
  const { data, error } = await admin
    .from('inspection_images')
    .select('id,inspection_id,eb_note_id,file_path,thumbnail_file_path,label,sort_order,created_at')
    .eq('inspection_id', input.inspectionId)
    .like('file_path', `${input.inspectionId}/eb-notes/%`)
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true })

  if (error) {
    if (isMissingColumnError(error)) return listEbNoteImagesLegacy(input)
    throw new Error(error.message ?? 'Kunde inte hämta EB-bilder.')
  }

  const mappedById = new Map<string, EbNoteImage>()
  for (const row of (data ?? []) as EbNoteImageRow[]) {
    const publicUrl = admin.storage.from(EB_NOTE_IMAGE_BUCKET).getPublicUrl(row.file_path).data.publicUrl
    const thumbnailUrl = row.thumbnail_file_path
      ? admin.storage.from(EB_NOTE_IMAGE_BUCKET).getPublicUrl(row.thumbnail_file_path).data.publicUrl
      : null
    mappedById.set(row.id, mapNoteImage(row, publicUrl, thumbnailUrl))
  }

  const linkResult = await admin
    .from('eb_note_image_links')
    .select('eb_note_id,inspection_image_id,sort_order')
    .eq('inspection_id', input.inspectionId)
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true })

  if (linkResult.error) {
    if (isMissingRelationError(linkResult.error)) return Array.from(mappedById.values())
    throw new Error(linkResult.error.message ?? 'Kunde inte hÃ¤mta EB-bildkopplingar.')
  }

  const linkedImages: EbNoteImage[] = []
  const linkedKeys = new Set<string>()
  const linkedImageIds = new Set<string>()
  for (const link of (linkResult.data ?? []) as EbNoteImageLinkRow[]) {
    const image = mappedById.get(link.inspection_image_id)
    if (!image) continue
    const key = `${link.eb_note_id}:${link.inspection_image_id}`
    if (linkedKeys.has(key)) continue
    linkedKeys.add(key)
    linkedImageIds.add(image.id)
    linkedImages.push({
      ...image,
      noteId: link.eb_note_id,
      sortOrder: link.sort_order ?? image.sortOrder,
    })
  }

  for (const image of mappedById.values()) {
    if (linkedImageIds.has(image.id)) continue
    linkedImages.push({ ...image, noteId: null })
  }

  return linkedImages
}

async function listEbNoteImages(input: { inspectionId: string }) {
  const admin = createSupabaseAdminClient()
  let { data, error } = await admin
    .from('inspection_images')
    .select('id,inspection_id,eb_note_id,source_attachment_id,file_path,thumbnail_file_path,label,sort_order,created_at,reuse_source')
    .eq('inspection_id', input.inspectionId)
    .like('file_path', `${input.inspectionId}/eb-notes/%`)
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true })

  if (error && isMissingColumnError(error)) {
    const previousSchema = await admin.from('inspection_images')
      .select('id,inspection_id,eb_note_id,source_attachment_id,file_path,thumbnail_file_path,label,sort_order,created_at')
      .eq('inspection_id', input.inspectionId).like('file_path', `${input.inspectionId}/eb-notes/%`)
      .order('sort_order', { ascending: true }).order('created_at', { ascending: true })
    data = previousSchema.data as typeof data
    error = previousSchema.error
  }

  if (error) {
    if (isMissingColumnError(error)) return listEbNoteImagesWithoutSourceAttachment(input)
    throw new Error(error.message ?? 'Kunde inte hämta EB-bilder.')
  }

  const mappedById = new Map<string, EbNoteImage>()
  for (const row of (data ?? []) as EbNoteImageRow[]) {
    const publicUrl = admin.storage.from(EB_NOTE_IMAGE_BUCKET).getPublicUrl(row.file_path).data.publicUrl
    const thumbnailUrl = row.thumbnail_file_path
      ? admin.storage.from(EB_NOTE_IMAGE_BUCKET).getPublicUrl(row.thumbnail_file_path).data.publicUrl
      : null
    mappedById.set(row.id, mapNoteImage(row, publicUrl, thumbnailUrl))
  }

  const linkResult = await admin
    .from('eb_note_image_links')
    .select('eb_note_id,inspection_image_id,sort_order')
    .eq('inspection_id', input.inspectionId)
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true })

  if (linkResult.error) {
    if (isMissingRelationError(linkResult.error)) return Array.from(mappedById.values())
    throw new Error(linkResult.error.message ?? 'Kunde inte hämta EB-bildkopplingar.')
  }

  const linkedImages: EbNoteImage[] = []
  const linkedKeys = new Set<string>()
  const linkedImageIds = new Set<string>()
  for (const link of (linkResult.data ?? []) as EbNoteImageLinkRow[]) {
    const image = mappedById.get(link.inspection_image_id)
    if (!image) continue
    const key = `${link.eb_note_id}:${link.inspection_image_id}`
    if (linkedKeys.has(key)) continue
    linkedKeys.add(key)
    linkedImageIds.add(image.id)
    linkedImages.push({
      ...image,
      noteId: link.eb_note_id,
      sortOrder: link.sort_order ?? image.sortOrder,
    })
  }

  for (const image of mappedById.values()) {
    if (linkedImageIds.has(image.id)) continue
    linkedImages.push({ ...image, noteId: null })
  }

  return linkedImages
}

async function listEbNoteSuggestions(input: {
  orgId: string
  profileId: string
}) {
  const admin = createSupabaseAdminClient()
  const { data, error } = await admin
    .from('eb_note_suggestions')
    .select('id,phrase,normalized_prefix,use_count,last_used_at')
    .eq('org_id', input.orgId)
    .or(`profile_id.eq.${input.profileId},profile_id.is.null`)
    .order('use_count', { ascending: false })
    .order('last_used_at', { ascending: false })
    .limit(120)

  if (error) {
    throw new Error(error.message ?? 'Kunde inte hämta textförslag.')
  }

  return ((data ?? []) as EbNoteSuggestionRow[]).map(mapSuggestion)
}

function shouldUseEbTemplateCheckpoints(project: EbProjectListItem) {
  return project.projectTemplateKey === 'drainage_foundation'
}

function checkpointSystemsForProject(project: EbProjectListItem) {
  const system = project.drainageSystem ?? 'generic'
  return system === 'generic' ? ['generic'] : ['generic', system]
}

async function listTemplateCheckpointsForProject(project: EbProjectListItem) {
  if (!shouldUseEbTemplateCheckpoints(project)) return []

  const admin = createSupabaseAdminClient()
  const { data, error } = await admin
    .from('settings_eb_template_checkpoints')
    .select(
      'id,template_key,key,system_key,group_key,group_label,title,guidance,verification_method,source_url,photo_required,sort_order'
    )
    .eq('template_key', project.projectTemplateKey)
    .in('system_key', checkpointSystemsForProject(project))
    .eq('is_active', true)
    .order('sort_order', { ascending: true })

  if (error) {
    if (isMissingRelationError(error)) return []
    throw new Error(error.message ?? 'Kunde inte hämta EB-mallens kontrollpunkter.')
  }

  return (data ?? []) as EbTemplateCheckpointRow[]
}

async function seedEbInspectionCheckpoints(input: {
  orgId: string
  requestedByUserId: string
  project: EbProjectListItem
  inspection: EbInspectionSummary
}) {
  if (!shouldUseEbTemplateCheckpoints(input.project)) return
  if (input.inspection.reportLockedAt) return

  const templateCheckpoints = await listTemplateCheckpointsForProject(input.project)
  if (templateCheckpoints.length === 0) return

  const admin = createSupabaseAdminClient()
  const rows = templateCheckpoints.map((checkpoint) => ({
    org_id: input.orgId,
    eb_project_id: input.project.id,
    inspection_id: input.inspection.inspectionId,
    template_checkpoint_id: checkpoint.id,
    checkpoint_key: checkpoint.key,
    template_key: checkpoint.template_key,
    system_key: normalizeDrainageSystem(checkpoint.system_key) ?? 'generic',
    group_key: checkpoint.group_key,
    group_label: checkpoint.group_label,
    title: checkpoint.title,
    guidance: checkpoint.guidance,
    verification_method: checkpoint.verification_method,
    source_url: checkpoint.source_url,
    photo_required: checkpoint.photo_required ?? false,
    status: 'not_checked',
    sort_order: checkpoint.sort_order ?? 100,
    created_by: input.requestedByUserId,
    updated_by: input.requestedByUserId,
  }))

  const { error } = await admin
    .from('eb_inspection_checkpoints')
    .upsert(rows, {
      onConflict: 'inspection_id,checkpoint_key',
      ignoreDuplicates: true,
    })

  if (error) {
    if (isMissingRelationError(error)) return
    throw new Error(error.message ?? 'Kunde inte skapa EB-kontrollpunkter.')
  }
}

async function listEbInspectionCheckpoints(input: {
  orgId: string
  requestedByUserId: string
  project: EbProjectListItem
  inspection: EbInspectionSummary
  readOnly?: boolean
}) {
  const admin = createSupabaseAdminClient()
  const selectColumns =
    'id,eb_project_id,inspection_id,checkpoint_key,template_key,system_key,group_key,group_label,title,guidance,verification_method,source_url,photo_required,status,comment,note_id,sort_order,updated_at'

  const fetchRows = async () => {
    const result = await admin
      .from('eb_inspection_checkpoints')
      .select(selectColumns)
      .eq('org_id', input.orgId)
      .eq('eb_project_id', input.project.id)
      .eq('inspection_id', input.inspection.inspectionId)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true })

    if (result.error) {
      if (isMissingRelationError(result.error)) return []
      throw new Error(result.error.message ?? 'Kunde inte hämta EB-kontrollpunkter.')
    }

    return (result.data ?? []) as EbInspectionCheckpointRow[]
  }

  let rows = await fetchRows()
  if (rows.length === 0 && shouldUseEbTemplateCheckpoints(input.project) && !input.inspection.reportLockedAt && !input.readOnly) {
    await seedEbInspectionCheckpoints(input)
    rows = await fetchRows()
  }

  return rows.map(mapInspectionCheckpoint)
}

export async function getEbInspectionRound(input: {
  orgId: string
  requestedByUserId: string
  projectId: string
  inspectionId: string
  readOnly?: boolean
}): Promise<EbInspectionRound> {
  const { project, inspection } = await getEbInspectionRoundBase(input)
  const [disciplines, storedMarkers, statuses, remediationAssignees, suggestions, checkpoints] = await Promise.all([
    listEbDisciplines(input),
    listEbNoteMarkers(),
    listEbNoteStatuses(),
    listEbRemediationAssignees({ orgId: input.orgId, projectId: input.projectId }),
    listEbNoteSuggestions({ orgId: input.orgId, profileId: input.requestedByUserId }),
    listEbInspectionCheckpoints({
      orgId: input.orgId,
      requestedByUserId: input.requestedByUserId,
      project,
      inspection,
      readOnly: input.readOnly,
    }),
  ])
  const markers = ebSection59NoteMarkers(storedMarkers, inspection.variant)
  const [notes, images, projectAttachments] = await Promise.all([
    listEbNotes({
      ...input,
      disciplines,
      markers,
      statuses,
    }),
    listEbNoteImages({ inspectionId: input.inspectionId }),
    listEbProjectAttachments({
      orgId: input.orgId,
      projectId: input.projectId,
    }),
  ])

  return {
    project,
    inspection,
    disciplines,
    markers,
    statuses,
    remediationAssignees,
    notes,
    images,
    projectAttachments,
    suggestions,
    checkpoints,
  }
}

export async function saveEbInspectionCheckpoints(
  input: SaveEbInspectionCheckpointsInput
): Promise<EbInspectionCheckpoint[]> {
  await assertEbInspectionEditable(input)
  const { project, inspection } = await getEbInspectionRoundBase(input)
  await seedEbInspectionCheckpoints({
    orgId: input.orgId,
    requestedByUserId: input.requestedByUserId,
    project,
    inspection,
  })

  const currentRows = await listEbInspectionCheckpoints({
    orgId: input.orgId,
    requestedByUserId: input.requestedByUserId,
    project,
    inspection,
  })
  const byId = new Map(currentRows.map((checkpoint) => [checkpoint.id, checkpoint]))
  const byKey = new Map(currentRows.map((checkpoint) => [checkpoint.checkpointKey, checkpoint]))
  const updates = input.checkpoints
    .map((checkpoint) => {
      const existing =
        (checkpoint.id ? byId.get(checkpoint.id) : null) ??
        (checkpoint.checkpointKey ? byKey.get(checkpoint.checkpointKey) : null)
      if (!existing) return null

      return {
        id: existing.id,
        status: normalizeCheckpointStatus(checkpoint.status),
        comment: normalizeText(checkpoint.comment),
        note_id: normalizeText(checkpoint.noteId),
      }
    })
    .filter((checkpoint): checkpoint is NonNullable<typeof checkpoint> => Boolean(checkpoint))

  if (updates.length === 0) {
    return currentRows
  }

  const admin = createSupabaseAdminClient()
  const results = await Promise.all(
    updates.map((checkpoint) =>
      admin
        .from('eb_inspection_checkpoints')
        .update({
          status: checkpoint.status,
          comment: checkpoint.comment,
          note_id: checkpoint.note_id,
          updated_by: input.requestedByUserId,
        })
        .eq('org_id', input.orgId)
        .eq('eb_project_id', input.projectId)
        .eq('inspection_id', input.inspectionId)
        .eq('id', checkpoint.id)
    )
  )

  const error = results.find((result) => result.error)?.error
  if (error) {
    throw new Error(error.message ?? 'Kunde inte spara EB-kontrollpunkter.')
  }

  return listEbInspectionCheckpoints({
    orgId: input.orgId,
    requestedByUserId: input.requestedByUserId,
    project,
    inspection,
  })
}

async function loadEbInspectorReportSource(input: {
  orgId: string
  requestedByUserId: string
  project: EbProjectListItem
  inspection: EbInspectionSummary
}) {
  const inspectorProfileId = input.project.ownerProfileId || input.requestedByUserId
  const inspectorProfile = await getProfileContact(inspectorProfileId)
  const inspectorText = await buildInspectorReportText({
    orgId: input.orgId,
    profileId: inspectorProfileId,
    inspector: inspectorProfile,
  })
  const inspectorLogoUrl = resolveProfileLogoUrl(inspectorProfile)
  const inspectorAvatarUrl = resolveProfileAvatarUrl(inspectorProfile)
  const inspectorSignatureUrl = resolveProfileSignatureUrl(inspectorProfile)
  const inspectorSignature = await buildInspectorSignatureCard({
    orgId: input.orgId,
    profileId: inspectorProfileId,
    inspector: inspectorProfile,
    reportDate: input.inspection.reportDistributionDate ?? input.inspection.date,
  })

  return {
    inspectorText,
    branding: {
      inspectorLogoUrl,
      inspectorAvatarUrl,
      inspectorSignatureUrl,
      besiktAppLogoUrl: BESIKTAPP_REPORT_LOGO_SRC,
      footer: buildProfileFooter(inspectorProfile),
      signature: inspectorSignature,
    } satisfies EbReportBrandingSnapshot,
  }
}

function isIncompleteEbReusedReportDraft(
  round: EbInspectionRound,
  storedDraft: EbReportDraft
) {
  const parentInspectionId = round.inspection.parentInspectionId
  if (
    round.inspection.reportLockedAt ||
    round.inspection.variant !== 'SLB' ||
    !parentInspectionId ||
    storedDraft.sections.length === 0
  ) return false

  // Earlier reuse stored only these prose sections. Its first opening then
  // mistook that partial seed for a complete template. Match that exact shape,
  // plus evidence of reuse, rather than extending every initialized template.
  const reusedSectionKeys = new Set([
    'scope', 'conflict_of_interest', 'not_accessible', 'documentation_only',
    'inspection_cost_distribution', 'other_notes', 'marker_legend',
    'defects_appendices', 'testing_documentation',
  ])
  if (!storedDraft.sections.every((section) => reusedSectionKeys.has(section.key))) return false

  return round.notes.some((note) => note.reusedFrom?.inspectionId === parentInspectionId) ||
    round.inspection.previousInspections.some((previous) =>
      previous.key === `inspection:${parentInspectionId}` &&
      previous.status === 'performed' &&
      previous.label.endsWith('– ej godkänd')
    )
}

export async function getEbInspectionReport(input: {
  orgId: string
  requestedByUserId: string
  projectId: string
  inspectionId: string
  readOnly?: boolean
}, conflictRetryCount = 0): Promise<EbInspectionReport> {
  // Read the persisted source first, then the live project. This makes an
  // intervening project save resolve forward to the newest project data.
  const storedDraft = await fetchEbReportDraft(input)
  const [liveRound, participants, inspectionDocuments] = await Promise.all([
    getEbInspectionRound(input),
    listParticipantsForInspection(input),
    listEbInspectionDocuments(input),
  ])
  const inspectorSource = storedDraft.sourceSnapshot
    ? null
    : await loadEbInspectorReportSource({
      orgId: input.orgId,
      requestedByUserId: input.requestedByUserId,
      project: liveRound.project,
      inspection: liveRound.inspection,
    })
  const initializedAt = storedDraft.initializedAt ?? new Date().toISOString()
  const sourceSnapshot =
    storedDraft.sourceSnapshot ??
    createEbReportSourceSnapshot({
      project: liveRound.project,
      inspectorText: inspectorSource?.inspectorText ?? '',
      branding:
        inspectorSource?.branding ?? {
          inspectorLogoUrl: null,
          inspectorAvatarUrl: null,
          inspectorSignatureUrl: null,
          besiktAppLogoUrl: BESIKTAPP_REPORT_LOGO_SRC,
          footer: { companyLines: [], contactLines: [] },
          signature: null,
      },
      capturedAt: initializedAt,
    })
  // Project fields are the source of truth while the statement is an active
  // work version. A finalized report keeps its own frozen source snapshot.
  const projectSourceNeedsRefresh =
    Boolean(storedDraft.sourceSnapshot) &&
    !liveRound.inspection.reportLockedAt &&
    hasEbReportProjectSourceChanged(sourceSnapshot.project, liveRound.project)
  const sourceRefreshAt = nextEbReportDraftUpdatedAt(storedDraft.updatedAt)
  const projectSourceRefreshBaseUpdatedAt = projectSourceNeedsRefresh
    ? storedDraft.projectSourceRefreshBaseUpdatedAt ?? storedDraft.updatedAt
    : storedDraft.projectSourceRefreshBaseUpdatedAt
  const resolvedSourceSnapshot: EbReportSourceSnapshot = projectSourceNeedsRefresh
    ? {
        ...sourceSnapshot,
        capturedAt: sourceRefreshAt,
        project: createEbReportSourceSnapshot({
          project: liveRound.project,
          inspectorText: sourceSnapshot.inspectorText,
          branding: sourceSnapshot.branding,
          capturedAt: sourceRefreshAt,
        }).project,
      }
    : sourceSnapshot
  const project = applyEbReportProjectSnapshot(liveRound.project, resolvedSourceSnapshot.project)
  const round: EbInspectionRound = { ...liveRound, project }
  const resolvedParticipants = enrichParticipantsForReport(project, participants)
  // Decide from the persisted draft, before adding the initialization metadata
  // below. A reused prose seed is not yet a complete, frozen template copy.
  const needsInitializationWrite =
    !storedDraft.initializedAt ||
    !storedDraft.sourceSnapshot ||
    storedDraft.sections.length === 0
  const needsReusedTemplateRepair = isIncompleteEbReusedReportDraft(round, storedDraft)
  const initializedDraft: EbReportDraft = {
    ...storedDraft,
    schemaVersion: EB_REPORT_DRAFT_SCHEMA_VERSION,
    templateKey: storedDraft.templateKey || EB_REPORT_TEMPLATE_KEY,
    templateTitle: storedDraft.templateTitle || EB_REPORT_TEMPLATE_TITLE,
    templateVersion: storedDraft.templateVersion || EB_REPORT_TEMPLATE_VERSION,
    initializedAt,
    sourceSnapshot: resolvedSourceSnapshot,
    projectSourceRefreshBaseUpdatedAt,
    updatedAt: storedDraft.updatedAt,
  }
  const reportDraft = buildEbReportDraft({
    round,
    participants: resolvedParticipants,
    attachments: round.projectAttachments,
    inspectionDocuments,
    inspectorText: resolvedSourceSnapshot.inspectorText,
    storedDraft: initializedDraft,
    materializeMissingSections: liveRound.inspection.reportLockedAt
      ? undefined
      : needsReusedTemplateRepair
        ? 'reuse'
        : needsInitializationWrite ? 'initialize' : undefined,
  })

  const storedSectionsByKey = new Map(
    storedDraft.sections.map((section) => [section.key, section])
  )
  const needsContentModeWrite = reportDraft.sections.some((section) => {
    const stored = storedSectionsByKey.get(section.key)
    return stored && stored.contentMode !== section.contentMode
  })
  const canRebaseAcrossDraftRefresh =
    projectSourceNeedsRefresh || needsContentModeWrite || needsReusedTemplateRepair
  const needsDraftWrite =
    needsInitializationWrite || projectSourceNeedsRefresh || needsContentModeWrite || needsReusedTemplateRepair
  let resolvedReportDraft = reportDraft
  if (needsDraftWrite && !liveRound.inspection.reportLockedAt && !input.readOnly) {
    try {
      resolvedReportDraft = await writeEbReportDraft(
        input,
        {
          ...reportDraft,
          projectSourceRefreshBaseUpdatedAt: needsReusedTemplateRepair
            ? storedDraft.updatedAt
            : canRebaseAcrossDraftRefresh
              ? reportDraft.projectSourceRefreshBaseUpdatedAt ?? storedDraft.updatedAt
              : reportDraft.projectSourceRefreshBaseUpdatedAt,
          updatedAt: projectSourceNeedsRefresh
            ? sourceRefreshAt
            : nextEbReportDraftUpdatedAt(storedDraft.updatedAt),
        },
        {
          expectedUpdatedAt: storedDraft.updatedAt,
          ...(canRebaseAcrossDraftRefresh ? { preserveProjectSourceRefreshBase: true } : {}),
        }
      )
    } catch (error) {
      if (
        error instanceof Error &&
        error.message === 'EB_REPORT_DRAFT_CONFLICT' &&
        conflictRetryCount < 2
      ) {
        return getEbInspectionReport(input, conflictRetryCount + 1)
      }
      throw error
    }
  }

  return {
    ...round,
    participants: resolvedParticipants,
    inspectionDocuments,
    branding: applyEbReportDateToBranding(
      resolvedSourceSnapshot.branding,
      round.inspection.reportDistributionDate ?? round.inspection.date
    ),
    reportDraft: resolvedReportDraft,
  }
}

function createEbReportSourceSnapshot(input: {
  project: EbProjectListItem
  inspectorText: string
  branding: EbReportBrandingSnapshot
  capturedAt?: string
}): EbReportSourceSnapshot {
  const project = { ...input.project } as Partial<EbProjectListItem>
  delete project.inspections
  return {
    capturedAt: input.capturedAt ?? new Date().toISOString(),
    project: project as EbReportProjectSnapshot,
    inspectorText: input.inspectorText,
    branding: input.branding,
  }
}

function ebReportProjectSourceFingerprint(project: EbReportProjectSnapshot | EbProjectListItem) {
  return JSON.stringify({
    projectTemplateKey: project.projectTemplateKey,
    drainageSystem: project.drainageSystem,
    drainageInspectionStage: project.drainageInspectionStage,
    drainageGuidanceVersion: project.drainageGuidanceVersion,
    title: project.title,
    contractName: project.contractName,
    objectDescription: project.objectDescription,
    propertyDesignation: project.propertyDesignation,
    brfApartmentNumber: project.brfApartmentNumber,
    address: project.address,
    postalCode: project.postalCode,
    city: project.city,
    municipality: project.municipality,
    standardAgreement: project.standardAgreement,
    contractForm: project.contractForm,
    procurementForm: project.procurementForm,
    contractDate: project.contractDate,
    agreementNote: project.agreementNote,
    notePrefix: project.notePrefix,
    clientName: project.clientName,
    clientOrgNo: project.clientOrgNo,
    clientAddressMatchesObject: project.clientAddressMatchesObject,
    clientAddress: project.clientAddress,
    clientPostalCode: project.clientPostalCode,
    clientCity: project.clientCity,
    clientIsPropertyOwner: project.clientIsPropertyOwner,
    propertyOwnerName: project.propertyOwnerName,
    contractorName: project.contractorName,
    contractorOrgNo: project.contractorOrgNo,
    contractorAddress: project.contractorAddress,
    contractorPostalCode: project.contractorPostalCode,
    contractorCity: project.contractorCity,
    agreementItems: (Array.isArray(project.agreementItems) ? project.agreementItems : []).map((item) => ({
      id: item.id,
      kind: item.kind,
      title: item.title,
      documentDate: item.documentDate,
      note: item.note,
      includeInReport: item.includeInReport,
      sortOrder: item.sortOrder,
    })),
  })
}

function hasEbReportProjectSourceChanged(
  sourceProject: EbReportProjectSnapshot | EbProjectListItem,
  liveProject: EbProjectListItem
) {
  return ebReportProjectSourceFingerprint(sourceProject) !== ebReportProjectSourceFingerprint(liveProject)
}

function applyEbReportProjectSnapshot(
  liveProject: EbProjectListItem,
  snapshot: EbReportProjectSnapshot
): EbProjectListItem {
  return {
    ...liveProject,
    ...snapshot,
    inspections: liveProject.inspections,
  }
}

function isSameTimestamp(
  value: string | null | undefined,
  reference: string | null | undefined
) {
  if (value === reference) return true
  if (!value || !reference) return false

  // PostgreSQL/PostgREST can return the same timestamptz with a different
  // offset notation (for example `+00:00` instead of `Z`). The value is the
  // report draft's optimistic-lock token, so compare the instant rather than
  // its string representation before declaring a concurrent edit.
  const valueTime = Date.parse(value)
  const referenceTime = Date.parse(reference)
  return Number.isFinite(valueTime) && Number.isFinite(referenceTime) && valueTime === referenceTime
}

function canRebaseEbReportDraftAcrossSourceRefresh(
  draft: EbReportDraft,
  expectedUpdatedAt: string | null | undefined
) {
  if (!expectedUpdatedAt) return false

  // Source refreshes and one-time content-mode upgrades set this marker;
  // every ordinary editor write clears it. Rebase only when the editor's
  // version preceded that uninterrupted automatic refresh sequence, so
  // another editor's change can never be hidden by a refresh.
  return isSameTimestamp(draft.projectSourceRefreshBaseUpdatedAt, expectedUpdatedAt)
}

function applyEbReportDateToBranding(
  branding: EbReportBrandingSnapshot,
  reportDate: string | null | undefined
): EbReportBrandingSnapshot {
  if (!branding.signature) return branding
  const longDate = formatLongSwedishDate(reportDate) || formatLongSwedishDate(new Date().toISOString())
  const locationMatch = branding.signature.locationAndDate.match(/^(.*?),\s*den\s+/i)
  const location = normalizeText(locationMatch?.[1])
  return {
    ...branding,
    signature: {
      ...branding.signature,
      locationAndDate: location ? `${location}, den ${longDate}` : `Den ${longDate}`,
    },
  }
}

async function fetchEbReportDraft(input: {
  orgId: string
  projectId: string
  inspectionId: string
}) {
  const admin = createSupabaseAdminClient()
  const withMetadataSelect =
    'report_draft,report_draft_updated_at,report_draft_initialized_at,report_template_key,report_template_title,report_template_version'
  const baseSelect = 'report_draft,report_draft_updated_at'
  const initialResult = await admin
    .from('eb_inspection_details')
    .select(withMetadataSelect)
    .eq('org_id', input.orgId)
    .eq('eb_project_id', input.projectId)
    .eq('inspection_id', input.inspectionId)
    .maybeSingle()
  let data: unknown = initialResult.data
  let error = initialResult.error

  if (error && isMissingColumnError(error)) {
    const fallback = await admin
      .from('eb_inspection_details')
      .select(baseSelect)
      .eq('org_id', input.orgId)
      .eq('eb_project_id', input.projectId)
      .eq('inspection_id', input.inspectionId)
      .maybeSingle()
    data = fallback.data
    error = fallback.error
  }

  if (error) {
    if (isMissingColumnError(error)) {
      return normalizeEbReportDraft(null, null)
    }
    throw new Error(error.message ?? 'Kunde inte hämta utlåtandeutkast.')
  }

  const row = (data ?? null) as Pick<
    EbInspectionDetailRow,
    | 'report_draft'
    | 'report_draft_updated_at'
    | 'report_draft_initialized_at'
    | 'report_template_key'
    | 'report_template_title'
    | 'report_template_version'
  > | null
  const draft = normalizeEbReportDraft(row?.report_draft, row?.report_draft_updated_at ?? null)
  const rawDraft =
    row?.report_draft && typeof row.report_draft === 'object'
      ? (row.report_draft as {
          templateKey?: string | null
          templateTitle?: string | null
          templateVersion?: number | null
        })
      : null
  return {
    ...draft,
    updatedAt: row ? row.report_draft_updated_at ?? null : draft.updatedAt,
    initializedAt: draft.initializedAt ?? row?.report_draft_initialized_at ?? null,
    templateKey:
      normalizeText(rawDraft?.templateKey) ??
      normalizeText(row?.report_template_key) ??
      EB_REPORT_TEMPLATE_KEY,
    templateTitle:
      normalizeText(rawDraft?.templateTitle) ??
      normalizeText(row?.report_template_title) ??
      EB_REPORT_TEMPLATE_TITLE,
    templateVersion:
      Number(rawDraft?.templateVersion) ||
      Number(row?.report_template_version) ||
      EB_REPORT_TEMPLATE_VERSION,
  }
}

async function writeEbReportDraft(
  input: { orgId: string; projectId: string; inspectionId: string },
  draft: EbReportDraft,
  options?: {
    expectedUpdatedAt?: string | null
    preserveProjectSourceRefreshBase?: boolean
  }
) {
  const admin = createSupabaseAdminClient()
  const updatedAt = draft.updatedAt ?? new Date().toISOString()
  const reportDraft: EbReportDraft = {
    ...draft,
    projectSourceRefreshBaseUpdatedAt: options?.preserveProjectSourceRefreshBase
      ? draft.projectSourceRefreshBaseUpdatedAt
      : null,
    updatedAt,
  }
  const metadataPayload = {
    report_draft: reportDraft,
    report_draft_updated_at: updatedAt,
    report_draft_initialized_at: draft.initializedAt,
    report_template_key: draft.templateKey,
    report_template_title: draft.templateTitle,
    report_template_version: draft.templateVersion,
  }
  const basePayload = {
    report_draft: reportDraft,
    report_draft_updated_at: updatedAt,
  }
  const hasExpectedUpdatedAt = Boolean(
    options && Object.prototype.hasOwnProperty.call(options, 'expectedUpdatedAt')
  )
  const expectedUpdatedAt = options?.expectedUpdatedAt ?? null

  const updateDraft = async (payload: typeof metadataPayload | typeof basePayload) => {
    let query = admin
      .from('eb_inspection_details')
      .update(payload)
      .eq('org_id', input.orgId)
      .eq('eb_project_id', input.projectId)
      .eq('inspection_id', input.inspectionId)
      .is('report_locked_at', null)
    if (hasExpectedUpdatedAt) {
      query = expectedUpdatedAt
        ? query.eq('report_draft_updated_at', expectedUpdatedAt)
        : query.is('report_draft_updated_at', null)
    }
    return query.select('inspection_id').maybeSingle()
  }

  let { data, error } = await updateDraft(metadataPayload)

  if (error && isMissingColumnError(error)) {
    const fallback = await updateDraft(basePayload)
    data = fallback.data
    error = fallback.error
  }

  if (error) {
    throw new Error(error.message ?? 'Kunde inte spara utlåtandeutkast.')
  }
  if (!data) {
    throw new Error(hasExpectedUpdatedAt ? 'EB_REPORT_DRAFT_CONFLICT' : 'EB_INSPECTION_NOT_FOUND')
  }

  return reportDraft
}

function nextEbReportDraftUpdatedAt(previousUpdatedAt: string | null | undefined) {
  const previousTime = previousUpdatedAt ? Date.parse(previousUpdatedAt) : Number.NaN
  const nextTime = Number.isFinite(previousTime)
    ? Math.max(Date.now(), previousTime + 1)
    : Date.now()
  return new Date(nextTime).toISOString()
}

function normalizeEbReportDraft(value: unknown, updatedAt: string | null): EbReportDraft {
  if (!value || typeof value !== 'object') {
    return {
      schemaVersion: EB_REPORT_DRAFT_SCHEMA_VERSION,
      templateKey: EB_REPORT_TEMPLATE_KEY,
      templateTitle: EB_REPORT_TEMPLATE_TITLE,
      templateVersion: EB_REPORT_TEMPLATE_VERSION,
      initializedAt: null,
      sourceSnapshot: null,
      projectSourceRefreshBaseUpdatedAt: null,
      sections: [],
      noteHeadings: [],
      updatedAt,
    }
  }

  const rawSections = Array.isArray((value as { sections?: unknown }).sections)
    ? (value as { sections: unknown[] }).sections
    : []
  const rawNoteHeadings = (value as { noteHeadings?: unknown }).noteHeadings

  return {
    schemaVersion: EB_REPORT_DRAFT_SCHEMA_VERSION,
    templateKey:
      normalizeText((value as { templateKey?: string | null }).templateKey) ?? EB_REPORT_TEMPLATE_KEY,
    templateTitle:
      normalizeText((value as { templateTitle?: string | null }).templateTitle) ??
      EB_REPORT_TEMPLATE_TITLE,
    templateVersion:
      Number((value as { templateVersion?: number | null }).templateVersion) || EB_REPORT_TEMPLATE_VERSION,
    initializedAt: normalizeText((value as { initializedAt?: string | null }).initializedAt),
    sourceSnapshot: normalizeEbReportSourceSnapshot(
      (value as { sourceSnapshot?: unknown }).sourceSnapshot
    ),
    projectSourceRefreshBaseUpdatedAt: normalizeText(
      (value as { projectSourceRefreshBaseUpdatedAt?: string | null })
        .projectSourceRefreshBaseUpdatedAt
    ),
    updatedAt: typeof (value as { updatedAt?: unknown }).updatedAt === 'string'
      ? (value as { updatedAt: string }).updatedAt
      : updatedAt,
    sections: rawSections.map(normalizeEbReportDraftSection).filter(Boolean) as EbReportDraftSection[],
    noteHeadings: normalizeEbReportNoteHeadings(rawNoteHeadings),
  }
}

function normalizeEbReportNoteHeading(
  value: unknown,
  index: number
): EbReportNoteHeading | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Partial<EbReportNoteHeading>
  const id = typeof raw.id === 'string' ? normalizeText(raw.id) : null
  const title = typeof raw.title === 'string' ? normalizeText(raw.title) : null
  if (!id || !title || id.length > 100 || title.length > 160) return null
  if (raw.beforeNoteId !== null && raw.beforeNoteId !== undefined && typeof raw.beforeNoteId !== 'string') {
    return null
  }
  if (
    raw.sortOrder !== null &&
    raw.sortOrder !== undefined &&
    (typeof raw.sortOrder !== 'number' || !Number.isFinite(raw.sortOrder))
  ) {
    return null
  }

  const requestedSortOrder = raw.sortOrder
  return {
    id,
    title,
    beforeNoteId:
      typeof raw.beforeNoteId === 'string' ? normalizeText(raw.beforeNoteId) : null,
    sortOrder: typeof requestedSortOrder === 'number'
      ? requestedSortOrder
      : (index + 1) * 100,
    updatedAt: typeof raw.updatedAt === 'string' ? normalizeText(raw.updatedAt) : null,
  }
}

function normalizeEbReportNoteHeadings(value: unknown): EbReportNoteHeading[] {
  if (!Array.isArray(value)) return []
  const seenIds = new Set<string>()
  const headings: EbReportNoteHeading[] = []

  value.forEach((item, index) => {
    const heading = normalizeEbReportNoteHeading(item, index)
    if (!heading || seenIds.has(heading.id)) return
    seenIds.add(heading.id)
    headings.push(heading)
  })

  return headings.sort((left, right) => {
    if (left.sortOrder !== right.sortOrder) return left.sortOrder - right.sortOrder
    return left.id.localeCompare(right.id)
  })
}

function reconcileEbReportNoteHeadings(
  headings: EbReportNoteHeading[],
  notes: EbNote[]
): EbReportNoteHeading[] {
  const noteIds = new Set(notes.map((note) => note.id))
  return headings.map((heading) =>
    heading.beforeNoteId && !noteIds.has(heading.beforeNoteId)
      ? { ...heading, beforeNoteId: null }
      : heading
  )
}

function reconcileEbReportNoteHeadingsAfterDeletion(
  headings: EbReportNoteHeading[],
  orderedNoteIds: string[],
  deletedNoteId: string,
  updatedAt: string,
  followingNoteIds: string[] = []
) {
  const sortedHeadings = normalizeEbReportNoteHeadings(headings)
  const noteIdSet = new Set(orderedNoteIds)
  const deletedNoteIndex = orderedNoteIds.indexOf(deletedNoteId)
  const remainingNoteIds = orderedNoteIds.filter((noteId) => noteId !== deletedNoteId)
  const nextNoteId =
    deletedNoteIndex >= 0
      ? remainingNoteIds[deletedNoteIndex] ?? null
      : followingNoteIds.find((noteId) => noteIdSet.has(noteId)) ?? null

  // Flytta bara rubriker som hörde till den raderade noteringen. Övriga
  // ankare måste lämnas orörda eftersom en notering kan ha skapats parallellt.
  return sortedHeadings.map((heading, index) => ({
    ...heading,
    beforeNoteId: heading.beforeNoteId === deletedNoteId ? nextNoteId : heading.beforeNoteId,
    updatedAt: heading.beforeNoteId === deletedNoteId ? updatedAt : heading.updatedAt,
    sortOrder: (index + 1) * 100,
  }))
}

function normalizeEbReportDraftSection(value: unknown): EbReportDraftSection | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Partial<EbReportDraftSection>
  const key = normalizeText(raw.key)
  const title = normalizeText(raw.title)
  const text = typeof raw.text === 'string' ? raw.text : ''
  if (!key || !title) return null

  return {
    key,
    title,
    sbrPoint: normalizeText(raw.sbrPoint),
    source: isEbReportSource(raw.source) ? raw.source : 'manual',
    status: isEbReportStatus(raw.status) ? raw.status : 'draft',
    isRelevant: raw.isRelevant !== false,
    relevanceOverridden: raw.relevanceOverridden === true,
    text,
    updatedAt: normalizeText(raw.updatedAt),
    contentMode: isEbReportSectionContentMode(raw.contentMode)
      ? raw.contentMode
      : EB_LEGACY_STRUCTURED_REPORT_SECTION_KEYS.has(key)
        ? 'structured'
        : ebReportSectionContentMode(key),
  }
}

function normalizeEbReportSourceSnapshot(value: unknown): EbReportSourceSnapshot | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Partial<EbReportSourceSnapshot>
  if (!raw.project || typeof raw.project !== 'object') return null
  if (!normalizeText((raw.project as { id?: string | null }).id)) return null
  if (!raw.branding || typeof raw.branding !== 'object') return null
  const project = raw.project as Partial<EbReportProjectSnapshot>

  return {
    capturedAt: normalizeText(raw.capturedAt) ?? new Date().toISOString(),
    project: {
      ...project,
      agreementNote: typeof project.agreementNote === 'string' ? project.agreementNote : null,
      clientPhone: typeof project.clientPhone === 'string' ? project.clientPhone : null,
      clientAddressMatchesObject: project.clientAddressMatchesObject === true,
      clientIsPropertyOwner: project.clientIsPropertyOwner !== false,
      propertyOwnerName:
        typeof project.propertyOwnerName === 'string'
          ? project.propertyOwnerName
          : typeof project.clientName === 'string'
            ? project.clientName
            : null,
      contractorPhone: typeof project.contractorPhone === 'string' ? project.contractorPhone : null,
      invoiceRecipientMatchesClient: project.invoiceRecipientMatchesClient !== false,
      invoiceName:
        typeof project.invoiceName === 'string'
          ? project.invoiceName
          : typeof project.clientName === 'string'
            ? project.clientName
            : null,
      invoiceOrgNo:
        typeof project.invoiceOrgNo === 'string'
          ? project.invoiceOrgNo
          : typeof project.clientOrgNo === 'string'
            ? project.clientOrgNo
            : null,
      invoiceReference: typeof project.invoiceReference === 'string' ? project.invoiceReference : null,
      invoiceEmailMatchesClient: project.invoiceEmailMatchesClient !== false,
      invoiceEmail:
        typeof project.invoiceEmail === 'string'
          ? project.invoiceEmail
          : typeof project.clientEmail === 'string'
            ? project.clientEmail
            : null,
      invoiceAddressMatchesClient: project.invoiceAddressMatchesClient !== false,
      invoiceAddress:
        typeof project.invoiceAddress === 'string'
          ? project.invoiceAddress
          : typeof project.clientAddress === 'string'
            ? project.clientAddress
            : null,
      invoicePostalCode:
        typeof project.invoicePostalCode === 'string'
          ? project.invoicePostalCode
          : typeof project.clientPostalCode === 'string'
            ? project.clientPostalCode
            : null,
      invoiceCity:
        typeof project.invoiceCity === 'string'
          ? project.invoiceCity
          : typeof project.clientCity === 'string'
            ? project.clientCity
            : null,
    } as EbReportProjectSnapshot,
    inspectorText: typeof raw.inspectorText === 'string' ? raw.inspectorText : '',
    branding: raw.branding as EbReportBrandingSnapshot,
  }
}

function isEbReportStatus(value: unknown): value is EbReportSectionStatus {
  return value === 'draft' || value === 'complete' || value === 'missing' || value === 'not_applicable'
}

function isEbReportSource(value: unknown): value is EbReportSectionSource {
  return (
    value === 'project' ||
    value === 'inspection' ||
    value === 'participants' ||
    value === 'notes' ||
    value === 'checkpoints' ||
    value === 'standard_text' ||
    value === 'manual'
  )
}

async function seedDisciplinesForInspection(input: {
  orgId: string
  projectId: string
  inspectionId: string
  variant: EbInspectionVariant
  sequenceNo: number
}) {
  const admin = createSupabaseAdminClient()
  const { data, error } = await admin
    .from('settings_eb_disciplines')
    .select('key,label,littera_prefix,sort_order')
    .eq('is_active', true)
    .order('sort_order', { ascending: true })

  if (error) {
    throw new Error(error.message ?? 'Kunde inte hämta EB-discipliner.')
  }

  const settings = (data ?? []) as EbDisciplineSettingRow[]
  if (settings.length === 0) return
  const inspectionLitteraSuffix = `${input.variant}${input.sequenceNo}`

  const { error: insertError } = await admin.from('eb_disciplines').insert(
    settings.map((setting) => ({
      org_id: input.orgId,
      eb_project_id: input.projectId,
      inspection_id: input.inspectionId,
      discipline_key: setting.key,
      label: setting.label,
      littera: [normalizeText(setting.littera_prefix), inspectionLitteraSuffix]
        .filter(Boolean)
        .join(' '),
      sort_order: setting.sort_order ?? 100,
      is_active: true,
    }))
  )

  if (insertError) {
    throw new Error(insertError.message ?? 'Kunde inte skapa EB-discipliner.')
  }
}

async function cleanupCreatedRows(input: {
  projectId?: string | null
  propertyId?: string | null
}) {
  const admin = createSupabaseAdminClient()
  if (input.projectId) {
    await admin.from('eb_projects').delete().eq('id', input.projectId)
  }
  if (input.propertyId) {
    await admin.from('properties').delete().eq('id', input.propertyId)
  }
}

export async function createEbProject(
  input: CreateEbProjectInput
): Promise<EbProjectListItem> {
  const admin = createSupabaseAdminClient()
  const title = toProjectTitle(input)
  const normalizedAddress = normalizeText(input.address)
  const normalizedClientName = normalizeText(input.clientName)
  const normalizedClientOrgNo = normalizeText(input.clientOrgNo)
  const normalizedClientEmail = normalizeText(input.clientEmail)
  const normalizedClientPhone = normalizeText(input.clientPhone)
  const clientAddressMatchesObject = input.clientAddressMatchesObject === true
  const normalizedClientAddress = clientAddressMatchesObject
    ? normalizedAddress
    : normalizeText(input.clientAddress)
  const normalizedClientPostalCode = clientAddressMatchesObject
    ? normalizeText(input.postalCode)
    : normalizeText(input.clientPostalCode)
  const normalizedClientCity = clientAddressMatchesObject
    ? normalizeText(input.city)
    : normalizeText(input.clientCity)
  const clientIsPropertyOwner = input.clientIsPropertyOwner !== false
  const normalizedPropertyOwnerName = clientIsPropertyOwner
    ? normalizedClientName
    : normalizeText(input.propertyOwnerName)
  const normalizedContractorName = normalizeText(input.contractorName)
  const normalizedContractorOrgNo = normalizeText(input.contractorOrgNo)
  const normalizedContractorEmail = normalizeText(input.contractorEmail)
  const normalizedContractorPhone = normalizeText(input.contractorPhone)
  const normalizedContractorAddress = normalizeText(input.contractorAddress)
  const normalizedContractorPostalCode = normalizeText(input.contractorPostalCode)
  const normalizedContractorCity = normalizeText(input.contractorCity)
  const invoiceRecipientMatchesClient = input.invoiceRecipientMatchesClient !== false
  const normalizedInvoiceName = invoiceRecipientMatchesClient
    ? normalizedClientName
    : normalizeText(input.invoiceName)
  const normalizedInvoiceOrgNo = invoiceRecipientMatchesClient
    ? normalizedClientOrgNo
    : normalizeText(input.invoiceOrgNo)
  const normalizedInvoiceReference = normalizeText(input.invoiceReference)
  const invoiceEmailMatchesClient = input.invoiceEmailMatchesClient !== false
  const normalizedInvoiceEmail = invoiceEmailMatchesClient
    ? normalizedClientEmail
    : normalizeText(input.invoiceEmail)
  const invoiceAddressMatchesClient = input.invoiceAddressMatchesClient !== false
  const normalizedInvoiceAddress = invoiceAddressMatchesClient
    ? normalizedClientAddress
    : normalizeText(input.invoiceAddress)
  const normalizedInvoicePostalCode = invoiceAddressMatchesClient
    ? normalizedClientPostalCode
    : normalizeText(input.invoicePostalCode)
  const normalizedInvoiceCity = invoiceAddressMatchesClient
    ? normalizedClientCity
    : normalizeText(input.invoiceCity)
  const projectTemplateKey = normalizeProjectTemplateKey(input.projectTemplateKey)
  const drainageSystem = projectTemplateKey === 'drainage_foundation'
    ? normalizeDrainageSystem(input.drainageSystem) ?? 'generic'
    : null
  const drainageInspectionStage = projectTemplateKey === 'drainage_foundation'
    ? normalizeDrainageInspectionStage(input.drainageInspectionStage)
    : null
  const drainageGuidanceVersion = projectTemplateKey === 'drainage_foundation'
    ? normalizeText(input.drainageGuidanceVersion)
    : null
  const agreementItems = normalizeAgreementItems(input.agreementItems)
  let propertyId: string | null = null
  let projectId: string | null = null

  try {
    const { data: property, error: propertyError } = await admin
      .from('properties')
      .insert({
        owner: input.requestedByUserId,
        name: toPropertyName(input, title),
        status: 'Utkast',
        address: normalizedAddress,
        postal_code: normalizeText(input.postalCode),
        city: normalizeText(input.city),
        municipality: normalizeText(input.municipality),
        cadastral_id: normalizeText(input.propertyDesignation),
        client_name: normalizedClientName,
        owner_name: normalizedPropertyOwnerName,
      })
      .select('id')
      .single()

    if (propertyError || !property) {
      throw new Error(propertyError?.message ?? 'Kunde inte skapa fastighet för EB.')
    }

    propertyId = String(property.id)

    const { data: project, error: projectError } = await admin
      .from('eb_projects')
      .insert({
        org_id: input.orgId,
        property_id: propertyId,
        owner_profile_id: input.requestedByUserId,
        created_by: input.requestedByUserId,
        project_template_key: projectTemplateKey,
        drainage_system: drainageSystem,
        drainage_inspection_stage: drainageInspectionStage,
        drainage_guidance_version: drainageGuidanceVersion,
        title,
        contract_name: normalizeText(input.contractName),
        object_description: normalizeText(input.objectDescription),
        property_designation: normalizeText(input.propertyDesignation),
        brf_apartment_number: normalizeText(input.brfApartmentNumber),
        address: normalizedAddress,
        postal_code: normalizeText(input.postalCode),
        city: normalizeText(input.city),
        municipality: normalizeText(input.municipality),
        standard_agreement: normalizeText(input.standardAgreement),
        contract_form: normalizeText(input.contractForm),
        procurement_form: normalizeText(input.procurementForm),
        contract_date: normalizeDate(input.contractDate),
        agreement_note: normalizeText(input.agreementNote),
        note_prefix: projectTemplateKey === 'drainage_foundation' ? 'DRÄN' : 'BES',
        client_name: normalizedClientName,
        client_org_no: normalizedClientOrgNo,
        client_email: normalizedClientEmail,
        client_phone: normalizedClientPhone,
        client_address_matches_object: clientAddressMatchesObject,
        client_address: normalizedClientAddress,
        client_postal_code: normalizedClientPostalCode,
        client_city: normalizedClientCity,
        client_is_property_owner: clientIsPropertyOwner,
        property_owner_name: normalizedPropertyOwnerName,
        contractor_name: normalizedContractorName,
        contractor_org_no: normalizedContractorOrgNo,
        contractor_email: normalizedContractorEmail,
        contractor_phone: normalizedContractorPhone,
        contractor_address: normalizedContractorAddress,
        contractor_postal_code: normalizedContractorPostalCode,
        contractor_city: normalizedContractorCity,
        invoice_recipient_matches_client: invoiceRecipientMatchesClient,
        invoice_name: normalizedInvoiceName,
        invoice_org_no: normalizedInvoiceOrgNo,
        invoice_reference: normalizedInvoiceReference,
        invoice_email_matches_client: invoiceEmailMatchesClient,
        invoice_email: normalizedInvoiceEmail,
        invoice_address_matches_client: invoiceAddressMatchesClient,
        invoice_address: normalizedInvoiceAddress,
        invoice_postal_code: normalizedInvoicePostalCode,
        invoice_city: normalizedInvoiceCity,
        agreement_items: agreementItems,
        status: 'active',
      })
      .select('id')
      .single()

    if (projectError || !project) {
      throw new Error(projectError?.message ?? 'Kunde inte skapa EB-projekt.')
    }

    projectId = String(project.id)

    const created = await getEbProjectById({ orgId: input.orgId, projectId })
    if (!created) {
      throw new Error('EB-projektet skapades men kunde inte läsas tillbaka.')
    }

    return created
  } catch (error) {
    await cleanupCreatedRows({ projectId, propertyId })
    throw error
  }
}

export async function updateEbProject(input: UpdateEbProjectInput): Promise<UpdateEbProjectResult> {
  const hasExpectedUpdatedAt = Object.prototype.hasOwnProperty.call(input, 'expectedUpdatedAt')
  const expectedUpdatedAt = input.expectedUpdatedAt ?? null
  const existing = await getEbProjectById({ orgId: input.orgId, projectId: input.projectId })
  if (!existing) {
    throw new Error('EB_PROJECT_NOT_FOUND')
  }
  if (hasExpectedUpdatedAt && existing.updatedAt !== expectedUpdatedAt) {
    throw new Error('EB_PROJECT_CONFLICT')
  }

  const admin = createSupabaseAdminClient()
  const title = toProjectTitle(input)
  const normalizedAddress = normalizeText(input.address)
  const normalizedClientName = normalizeText(input.clientName)
  const normalizedClientOrgNo = normalizeText(input.clientOrgNo)
  const normalizedClientEmail = normalizeText(input.clientEmail)
  const normalizedClientPhone = normalizeText(input.clientPhone)
  const clientAddressMatchesObject = input.clientAddressMatchesObject === true
  const normalizedClientAddress = clientAddressMatchesObject
    ? normalizedAddress
    : normalizeText(input.clientAddress)
  const normalizedClientPostalCode = clientAddressMatchesObject
    ? normalizeText(input.postalCode)
    : normalizeText(input.clientPostalCode)
  const normalizedClientCity = clientAddressMatchesObject
    ? normalizeText(input.city)
    : normalizeText(input.clientCity)
  const clientIsPropertyOwner = input.clientIsPropertyOwner !== false
  const normalizedPropertyOwnerName = clientIsPropertyOwner
    ? normalizedClientName
    : normalizeText(input.propertyOwnerName)
  const normalizedContractorName = normalizeText(input.contractorName)
  const normalizedContractorOrgNo = normalizeText(input.contractorOrgNo)
  const normalizedContractorEmail = normalizeText(input.contractorEmail)
  const normalizedContractorPhone = normalizeText(input.contractorPhone)
  const normalizedContractorAddress = normalizeText(input.contractorAddress)
  const normalizedContractorPostalCode = normalizeText(input.contractorPostalCode)
  const normalizedContractorCity = normalizeText(input.contractorCity)
  const invoiceRecipientMatchesClient = input.invoiceRecipientMatchesClient !== false
  const normalizedInvoiceName = invoiceRecipientMatchesClient
    ? normalizedClientName
    : normalizeText(input.invoiceName)
  const normalizedInvoiceOrgNo = invoiceRecipientMatchesClient
    ? normalizedClientOrgNo
    : normalizeText(input.invoiceOrgNo)
  const normalizedInvoiceReference = normalizeText(input.invoiceReference)
  const invoiceEmailMatchesClient = input.invoiceEmailMatchesClient !== false
  const normalizedInvoiceEmail = invoiceEmailMatchesClient
    ? normalizedClientEmail
    : normalizeText(input.invoiceEmail)
  const invoiceAddressMatchesClient = input.invoiceAddressMatchesClient !== false
  const normalizedInvoiceAddress = invoiceAddressMatchesClient
    ? normalizedClientAddress
    : normalizeText(input.invoiceAddress)
  const normalizedInvoicePostalCode = invoiceAddressMatchesClient
    ? normalizedClientPostalCode
    : normalizeText(input.invoicePostalCode)
  const normalizedInvoiceCity = invoiceAddressMatchesClient
    ? normalizedClientCity
    : normalizeText(input.invoiceCity)
  const normalizedNotePrefix = normalizeText(input.notePrefix) ?? 'BES'
  const projectTemplateKey = normalizeProjectTemplateKey(input.projectTemplateKey)
  const drainageSystem = projectTemplateKey === 'drainage_foundation'
    ? normalizeDrainageSystem(input.drainageSystem) ?? 'generic'
    : null
  const drainageInspectionStage = projectTemplateKey === 'drainage_foundation'
    ? normalizeDrainageInspectionStage(input.drainageInspectionStage)
    : null
  const drainageGuidanceVersion = projectTemplateKey === 'drainage_foundation'
    ? normalizeText(input.drainageGuidanceVersion)
    : null
  const agreementItems = normalizeAgreementItems(input.agreementItems)

  let projectUpdate = admin
    .from('eb_projects')
    .update({
      project_template_key: projectTemplateKey,
      drainage_system: drainageSystem,
      drainage_inspection_stage: drainageInspectionStage,
      drainage_guidance_version: drainageGuidanceVersion,
      title,
      contract_name: normalizeText(input.contractName),
      object_description: normalizeText(input.objectDescription),
      property_designation: normalizeText(input.propertyDesignation),
      brf_apartment_number: normalizeText(input.brfApartmentNumber),
      address: normalizedAddress,
      postal_code: normalizeText(input.postalCode),
      city: normalizeText(input.city),
      municipality: normalizeText(input.municipality),
      standard_agreement: normalizeText(input.standardAgreement),
      contract_form: normalizeText(input.contractForm),
      procurement_form: normalizeText(input.procurementForm),
      contract_date: normalizeDate(input.contractDate),
      agreement_note: normalizeText(input.agreementNote),
      note_prefix: normalizedNotePrefix,
      client_name: normalizedClientName,
      client_org_no: normalizedClientOrgNo,
      client_email: normalizedClientEmail,
      client_phone: normalizedClientPhone,
      client_address_matches_object: clientAddressMatchesObject,
      client_address: normalizedClientAddress,
      client_postal_code: normalizedClientPostalCode,
      client_city: normalizedClientCity,
      client_is_property_owner: clientIsPropertyOwner,
      property_owner_name: normalizedPropertyOwnerName,
      contractor_name: normalizedContractorName,
      contractor_org_no: normalizedContractorOrgNo,
      contractor_email: normalizedContractorEmail,
      contractor_phone: normalizedContractorPhone,
      contractor_address: normalizedContractorAddress,
      contractor_postal_code: normalizedContractorPostalCode,
      contractor_city: normalizedContractorCity,
      invoice_recipient_matches_client: invoiceRecipientMatchesClient,
      invoice_name: normalizedInvoiceName,
      invoice_org_no: normalizedInvoiceOrgNo,
      invoice_reference: normalizedInvoiceReference,
      invoice_email_matches_client: invoiceEmailMatchesClient,
      invoice_email: normalizedInvoiceEmail,
      invoice_address_matches_client: invoiceAddressMatchesClient,
      invoice_address: normalizedInvoiceAddress,
      invoice_postal_code: normalizedInvoicePostalCode,
      invoice_city: normalizedInvoiceCity,
      agreement_items: agreementItems,
    })
    .eq('org_id', input.orgId)
    .eq('id', input.projectId)

  if (hasExpectedUpdatedAt) {
    projectUpdate = expectedUpdatedAt
      ? projectUpdate.eq('updated_at', expectedUpdatedAt)
      : projectUpdate.is('updated_at', null)
  }

  const { data: updatedProject, error } = await projectUpdate.select('id').maybeSingle()

  if (error) {
    throw new Error(error.message ?? 'Kunde inte uppdatera EB-projekt.')
  }
  if (!updatedProject) {
    throw new Error(hasExpectedUpdatedAt ? 'EB_PROJECT_CONFLICT' : 'EB_PROJECT_NOT_FOUND')
  }

  // agreement_items live in JSON, so the database cannot cascade links when a
  // row is removed. Keep the separate document links aligned after every
  // project update while treating an unapplied migration as an empty feature.
  await pruneInvalidEbProjectAgreementAttachmentLinks({
    orgId: input.orgId,
    projectId: input.projectId,
    validAgreementKeys: new Set([
      EB_STANDARD_AGREEMENT_KEY,
      ...agreementItems.map((item) => item.id),
    ]),
  })

  if (existing.propertyId) {
    const { error: propertyError } = await admin
      .from('properties')
      .update({
        name: toPropertyName(input, title),
        address: normalizedAddress,
        postal_code: normalizeText(input.postalCode),
        city: normalizeText(input.city),
        municipality: normalizeText(input.municipality),
        cadastral_id: normalizeText(input.propertyDesignation),
        client_name: normalizedClientName,
        owner_name: normalizedPropertyOwnerName,
      })
      .eq('id', existing.propertyId)

    if (propertyError) {
      throw new Error(propertyError.message ?? 'Kunde inte uppdatera fastighetsuppgifter.')
    }
  }

  const updated = await getEbProjectById({ orgId: input.orgId, projectId: input.projectId })
  if (!updated) {
    throw new Error('EB_PROJECT_NOT_FOUND')
  }

  return {
    project: updated,
    reportSourceChanged: hasEbReportProjectSourceChanged(existing, updated),
  }
}

async function resolveProjectPropertyId(project: EbProjectListItem) {
  if (project.propertyId) return project.propertyId

  const firstInspectionId = project.inspections[0]?.inspectionId
  if (!firstInspectionId) return null

  const admin = createSupabaseAdminClient()
  const { data, error } = await admin
    .from('inspections')
    .select('property_id')
    .eq('id', firstInspectionId)
    .maybeSingle()

  if (error) {
    throw new Error(error.message ?? 'Kunde inte hämta fastighetskoppling.')
  }

  return typeof data?.property_id === 'string' ? data.property_id : null
}

async function loadEbInspectionReuseSource(input: CreateEbInspectionInput, project: EbProjectListItem) {
  const sourceId = normalizeText(input.parentInspectionId)
  const inspection = project.inspections.find(item => item.inspectionId === sourceId)
  assertEbInspectionReuseEligible({ projectId: project.id, targetVariant: input.variant,
    sourceInspectionId: sourceId, source: inspection })
  if (!inspection) throw new Error('EB_REUSE_SOURCE_NOT_FOUND')
  const admin = createSupabaseAdminClient()
  const scope = { orgId: input.orgId, projectId: project.id, inspectionId: inspection.inspectionId,
    requestedByUserId: input.requestedByUserId }
  const { data: publication, error: publicationError } = await admin.from('inspection_report_links')
    .select('snapshot_payload,created_at').eq('org_id', input.orgId).eq('inspection_id', inspection.inspectionId)
    .is('revoked_at', null).order('created_at', { ascending: false }).limit(1).maybeSingle()
  if (publicationError) throw new Error(publicationError.message ?? 'EB_REUSE_SOURCE_READ_FAILED')
  let currentPublication = publication
  let publicationOriginDate = Number.NaN
  if (publication) {
    const { data: unlock, error: unlockError } = await admin.from('inspection_lock_events')
      .select('performed_at').eq('org_id', input.orgId).eq('inspection_id', inspection.inspectionId)
      .eq('action', 'unlock').order('performed_at', { ascending: false }).limit(1).maybeSingle()
    if (unlockError) throw new Error(unlockError.message ?? 'EB_REUSE_SOURCE_READ_FAILED')
    const payloadDate = typeof publication.snapshot_payload?.createdAt === 'string'
      ? Date.parse(publication.snapshot_payload.createdAt) : Number.NaN
    const linkDate = Date.parse(publication.created_at)
    const originDate = Number.isFinite(payloadDate) ? Math.min(payloadDate, linkDate) : linkDate
    publicationOriginDate = originDate
    // Unlock keeps the old public link alive, but an old lock cycle is not the
    // current finalized source. A later re-send date cannot revive that cycle.
    if (unlock?.performed_at && Number.isFinite(originDate) && Date.parse(unlock.performed_at) >= originDate) {
      currentPublication = null
    }
  }
  // A locked authoring source is supported before its first publication. Once a
  // frozen publication exists it is authoritative: never silently replace it
  // with today's data if the old snapshot is missing or malformed.
  let report = currentPublication
    ? getEbInspectionReportFromSnapshot(currentPublication.snapshot_payload)
    : await getEbInspectionReport({ ...scope, readOnly: true })
  if (!report) throw new Error('EB_REUSE_SOURCE_SNAPSHOT_INVALID')
  if (currentPublication && !report.inspection?.reportLockedAt) {
    // Early frozen exports predated the lock timestamp. Infer it only for a
    // proven same-cycle copy, without writing back into that old publication.
    if (!Number.isFinite(publicationOriginDate) || publicationOriginDate > Date.parse(inspection.reportLockedAt!)) {
      throw new Error('EB_REUSE_SOURCE_SNAPSHOT_INVALID')
    }
    report = { ...report, inspection: { ...report.inspection, reportLockedAt: inspection.reportLockedAt } }
  }
  assertEbInspectionReuseReport({ orgId: input.orgId, projectId: project.id, source: inspection, report })
  const [participantResult, noteResult, imageSchema] = await Promise.all([
    admin.from('eb_participants')
      .select('id,role_label,company_name,org_no,party_key,person_name,email,phone,receives_invitation,attended,receives_report,represents_party_key,can_represent_party,sort_order')
      .eq('org_id', input.orgId).eq('eb_project_id', project.id).eq('inspection_id', inspection.inspectionId)
      .order('sort_order', { ascending: true }),
    admin.from('eb_notes').select('id,source_system,source_record_id,reuse_source')
      .eq('org_id', input.orgId).eq('eb_project_id', project.id).eq('inspection_id', inspection.inspectionId),
    admin.from('inspection_images').select('reuse_source').eq('inspection_id', inspection.inspectionId).limit(1),
  ])
  if ((noteResult.error && isMissingColumnError(noteResult.error)) ||
      (imageSchema.error && isMissingColumnError(imageSchema.error))) {
    throw new Error('EB_REUSE_MIGRATION_REQUIRED')
  }
  const error = participantResult.error ?? noteResult.error ?? imageSchema.error
  if (error) throw new Error(error.message ?? 'EB_REUSE_SOURCE_READ_FAILED')
  const rawParticipants = (participantResult.data ?? []) as Array<EbParticipantRow & {
    org_no?: string | null; party_key?: string | null
  }>
  const privateById = new Map(rawParticipants.map(row => [row.id, row]))
  // The signed participants define the copied roster, augmented only with their
  // private contact fields. Generated project parties are retained as well.
  const participants = report.participants.map(participant => {
    const row = participant.id ? privateById.get(participant.id) : null
    const privateParticipant = row ? mapParticipant(row) : participant
    const projectParty = participant.representsPartyKey === 'client'
      ? { email: project.clientEmail, phone: project.clientPhone }
      : participant.representsPartyKey === 'contractor'
        ? { email: project.contractorEmail, phone: project.contractorPhone } : null
    return { ...participant, email: privateParticipant.email ?? projectParty?.email ?? null,
      phone: privateParticipant.phone ?? projectParty?.phone ?? null,
      orgNo: row?.org_no ?? null, partyKey: row?.party_key ?? participant.representsPartyKey }
  })
  const noteSources = new Map(((noteResult.data ?? []) as Array<{
    id: string; source_system: string | null; source_record_id: string | null
  }>).map(row => [row.id, { sourceSystem: row.source_system, sourceRecordId: row.source_record_id }]))
  return { report, inspection, participants, noteSources }
}

export async function createEbInspectionForProject(
  input: CreateEbInspectionInput
): Promise<EbProjectListItem> {
  const admin = createSupabaseAdminClient()
  const project = await getEbProjectById({
    orgId: input.orgId,
    projectId: input.projectId,
  })

  if (!project) {
    throw new Error('EB_PROJECT_NOT_FOUND')
  }

  if (isEbSection59Inspection(input.variant) && shouldUseEbTemplateCheckpoints(project)) {
    throw new Error('Tvåårsbesiktning (§ 59) använder den vanliga entreprenadmallen, inte dräneringskontrollistan.')
  }

  const propertyId = await resolveProjectPropertyId(project)
  if (['archived', 'arkiverad', 'cancelled', 'canceled', 'avbokad', 'avbruten'].includes(project.status?.trim().toLowerCase() || '')) {
    throw new Error('EB_PROJECT_CLOSED')
  }
  if (!propertyId) {
    throw new Error('EB_PROJECT_PROPERTY_MISSING')
  }

  const reuse = input.reusePreviousInspection ? await loadEbInspectionReuseSource(input, project) : null
  const explicitParentId = normalizeText(input.parentInspectionId)
  if (explicitParentId && !project.inspections.some(item => item.inspectionId === explicitParentId)) {
    throw new Error('EB_REUSE_SOURCE_NOT_FOUND')
  }

  let inspectionId: string | null = null
  let reusePlan: EbInspectionReusePlan | null = null
  const sequenceNo =
    project.inspections.reduce((max, inspection) => Math.max(max, inspection.sequenceNo), 0) + 1
  const parentInspectionId =
    explicitParentId ?? (isEbSection59Inspection(input.variant)
      ? null
      : project.inspections.at(-1)?.inspectionId ?? null)
  const variantLabel = getEbInspectionVariantLabel(input.variant)

  try {
    const { data: inspection, error: inspectionError } = await admin
      .from('inspections')
      .insert({
        property_id: propertyId,
        type: 'EB',
        inspection_family: 'EB',
        inspection_variant: input.variant,
        status: 'draft',
        date: normalizeDate(input.inspectionDate),
        inspection_time: normalizeTime(input.inspectionTime),
        client_name: project.clientName,
        scope: variantLabel,
      })
      .select('id')
      .single()

    if (inspectionError || !inspection) {
      throw new Error(inspectionError?.message ?? `Kunde inte skapa ${variantLabel}.`)
    }

    inspectionId = String(inspection.id)

    const { error: detailError } = await admin.from('eb_inspection_details').insert({
      inspection_id: inspectionId,
      org_id: input.orgId,
      eb_project_id: project.id,
      parent_inspection_id: parentInspectionId,
      inspection_variant: input.variant,
      sequence_no: sequenceNo,
      meeting_place: normalizeText(input.meetingPlace) ?? reuse?.inspection.meetingPlace ?? null,
      start_meeting_time: normalizeTime(input.startMeetingTime),
      final_meeting_time: normalizeTime(input.finalMeetingTime),
      invoice_recipient_matches_client: project.invoiceRecipientMatchesClient,
      invoice_name: project.invoiceName,
      invoice_org_no: project.invoiceOrgNo,
      invoice_reference: project.invoiceReference,
      invoice_email_matches_client: project.invoiceEmailMatchesClient,
      invoice_email: project.invoiceEmail,
      invoice_address_matches_client: project.invoiceAddressMatchesClient,
      invoice_address: project.invoiceAddress,
      invoice_postal_code: project.invoicePostalCode,
      invoice_city: project.invoiceCity,
      report_title: `Utlåtande ${variantLabel}`,
    })

    if (detailError) {
      throw new Error(detailError.message ?? 'Kunde inte koppla besiktningen till EB-projektet.')
    }

    if (reuse) {
      reusePlan = buildEbInspectionReusePlan({ orgId: input.orgId, projectId: project.id,
        userId: input.requestedByUserId, targetInspectionId: inspectionId, targetSequenceNo: sequenceNo,
        source: reuse.report, privateInspection: reuse.inspection, participants: reuse.participants,
        noteSources: reuse.noteSources, includePreviousNotes: input.includePreviousNotes === true,
        now: new Date().toISOString(), newId: randomUUID })
      const targetId = inspectionId
      await applyEbInspectionReusePlan(reusePlan, {
        copyFile: async (from, to) => {
          const { error } = await admin.storage.from(EB_NOTE_IMAGE_BUCKET).copy(from, to)
          if (error) throw new Error(error.message ?? 'EB_REUSE_IMAGE_COPY_FAILED')
        },
        insertRows: async (table, rows) => {
          const { error } = await admin.from(table).insert(rows)
          if (error) throw new Error(error.message ?? 'EB_REUSE_COPY_FAILED')
        },
        updateDetails: async patch => {
          const { error } = await admin.from('eb_inspection_details').update(patch)
            .eq('org_id', input.orgId).eq('eb_project_id', project.id).eq('inspection_id', targetId)
          if (error) throw new Error(error.message ?? 'EB_REUSE_COPY_FAILED')
        },
        finishDraft: async () => {
          // Shared meaningful-content triggers may call this ongoing. It remains
          // an unlocked work draft, never a completed/approved old inspection.
          const { error } = await admin.from('inspections').update({ locked_at: null, locked_by: null })
            .eq('id', targetId).eq('property_id', propertyId)
          if (error) throw new Error(error.message ?? 'EB_REUSE_COPY_FAILED')
        },
      })
    } else {
      await seedDisciplinesForInspection({
        orgId: input.orgId, projectId: project.id, inspectionId, variant: input.variant, sequenceNo,
      })
    }

    const updated = await getEbProjectById({ orgId: input.orgId, projectId: project.id })
    if (!updated) {
      throw new Error('Besiktningen skapades men projektet kunde inte läsas tillbaka.')
    }
    if (reuse) {
      const currentSource = updated.inspections.find(item => item.inspectionId === reuse.inspection.inspectionId)
      assertEbInspectionReuseEligible({ projectId: project.id, targetVariant: input.variant,
        sourceInspectionId: reuse.inspection.inspectionId, source: currentSource })
      if (Date.parse(currentSource!.reportLockedAt!) !== Date.parse(reuse.inspection.reportLockedAt!)) {
        throw new Error('EB_REUSE_SOURCE_NOT_ELIGIBLE')
      }
    }

    return updated
  } catch (error) {
    if (inspectionId) {
      // Only the freshly created target is compensatable. Source rows, source
      // files, project registries, mail and old report links are never touched.
      const rollback = await admin.from('inspections').delete().eq('id', inspectionId).eq('property_id', propertyId)
      const files = reusePlan?.fileCopies.map(file => file.to) ?? []
      const cleanup = files.length ? await admin.storage.from(EB_NOTE_IMAGE_BUCKET).remove(files) : null
      if (rollback.error || cleanup?.error) {
        console.error('EB inspection reuse rollback failed', { inspectionId, database: Boolean(rollback.error), storage: Boolean(cleanup?.error) })
        throw new Error('EB_REUSE_ROLLBACK_FAILED')
      }
    }
    throw error
  }
}

export async function deleteEbInspection(input: {
  orgId: string
  projectId: string
  inspectionId: string
}): Promise<EbProjectListItem> {
  await assertEbInspectionEditable(input)

  const admin = createSupabaseAdminClient()

  const { data: imageRows, error: imageError } = await admin
    .from('inspection_images')
    .select('file_path,thumbnail_file_path')
    .eq('inspection_id', input.inspectionId)
    .like('file_path', `${input.inspectionId}/eb-notes/%`)

  if (imageError) {
    throw new Error(imageError.message ?? 'Kunde inte hämta EB-bilder.')
  }

  const imagePaths = ((imageRows ?? []) as Array<{ file_path?: string | null; thumbnail_file_path?: string | null }>)
    .flatMap((row) => [row.file_path?.trim(), row.thumbnail_file_path?.trim()])
    .filter((path): path is string => Boolean(path))

  if (imagePaths.length > 0) {
    const { error: storageError } = await admin.storage.from(EB_NOTE_IMAGE_BUCKET).remove(imagePaths)
    if (storageError) {
      throw new Error(storageError.message ?? 'Kunde inte radera EB-bilder.')
    }
  }

  const { data: reportLinkRows, error: reportLinkError } = await admin
    .from('inspection_report_links')
    .select('pdf_storage_bucket,pdf_storage_path')
    .eq('org_id', input.orgId)
    .eq('inspection_id', input.inspectionId)

  if (reportLinkError) {
    throw new Error(reportLinkError.message ?? 'Kunde inte hämta sparade PDF:er.')
  }

  const reportPathsByBucket = new Map<string, string[]>()
  for (const row of (reportLinkRows ?? []) as Array<{
    pdf_storage_bucket?: string | null
    pdf_storage_path?: string | null
  }>) {
    const bucket = row.pdf_storage_bucket?.trim()
    const path = row.pdf_storage_path?.trim()
    if (!bucket || !path) continue
    reportPathsByBucket.set(bucket, [...(reportPathsByBucket.get(bucket) ?? []), path])
  }

  for (const [bucket, paths] of reportPathsByBucket) {
    const { error: storageError } = await admin.storage.from(bucket).remove(paths)
    if (storageError) {
      throw new Error(storageError.message ?? 'Kunde inte radera sparade PDF:er.')
    }
  }

  const { error: deleteError, count } = await admin
    .from('inspections')
    .delete({ count: 'exact' })
    .eq('id', input.inspectionId)

  if (deleteError) {
    throw new Error(deleteError.message ?? 'Kunde inte radera besiktningen.')
  }
  if (count === 0) {
    throw new Error('EB_INSPECTION_NOT_FOUND')
  }

  const updated = await getEbProjectById({ orgId: input.orgId, projectId: input.projectId })
  if (!updated) {
    throw new Error('EB_PROJECT_NOT_FOUND')
  }

  return updated
}

export async function updateEbInspection(input: UpdateEbInspectionInput): Promise<EbProjectListItem> {
  const project = await getEbProjectById({
    orgId: input.orgId,
    projectId: input.projectId,
  })

  if (!project) {
    throw new Error('EB_PROJECT_NOT_FOUND')
  }

  const inspection = project.inspections.find((item) => item.inspectionId === input.inspectionId)
  if (!inspection) {
    throw new Error('EB_INSPECTION_NOT_FOUND')
  }

  await assertEbInspectionEditable(input)

  const admin = createSupabaseAdminClient()
  const { error: inspectionError } = await admin
    .from('inspections')
    .update({
      date: normalizeDate(input.inspectionDate),
      inspection_time: normalizeTime(input.inspectionTime),
    })
    .eq('id', input.inspectionId)

  if (inspectionError) {
    throw new Error(inspectionError.message ?? 'Kunde inte uppdatera besiktningen.')
  }

  const invoiceRecipientMatchesClient =
    typeof input.invoiceRecipientMatchesClient === 'boolean'
      ? input.invoiceRecipientMatchesClient
      : inspection.invoiceRecipientMatchesClient
  const invoiceEmailMatchesClient =
    typeof input.invoiceEmailMatchesClient === 'boolean'
      ? input.invoiceEmailMatchesClient
      : inspection.invoiceEmailMatchesClient
  const invoiceAddressMatchesClient =
    typeof input.invoiceAddressMatchesClient === 'boolean'
      ? input.invoiceAddressMatchesClient
      : inspection.invoiceAddressMatchesClient
  const invoiceName =
    typeof input.invoiceName !== 'undefined' || typeof input.invoiceRecipientMatchesClient === 'boolean'
      ? invoiceRecipientMatchesClient
        ? project.clientName
        : normalizeText(input.invoiceName)
      : inspection.invoiceName
  const invoiceOrgNo =
    typeof input.invoiceOrgNo !== 'undefined' || typeof input.invoiceRecipientMatchesClient === 'boolean'
      ? invoiceRecipientMatchesClient
        ? project.clientOrgNo
        : normalizeText(input.invoiceOrgNo)
      : inspection.invoiceOrgNo
  const invoiceEmail =
    typeof input.invoiceEmail !== 'undefined' || typeof input.invoiceEmailMatchesClient === 'boolean'
      ? invoiceEmailMatchesClient
        ? project.clientEmail
        : normalizeText(input.invoiceEmail)
      : inspection.invoiceEmail
  const invoiceAddress =
    typeof input.invoiceAddress !== 'undefined' || typeof input.invoiceAddressMatchesClient === 'boolean'
      ? invoiceAddressMatchesClient
        ? project.clientAddress
        : normalizeText(input.invoiceAddress)
      : inspection.invoiceAddress
  const invoicePostalCode =
    typeof input.invoicePostalCode !== 'undefined' || typeof input.invoiceAddressMatchesClient === 'boolean'
      ? invoiceAddressMatchesClient
        ? project.clientPostalCode
        : normalizeText(input.invoicePostalCode)
      : inspection.invoicePostalCode
  const invoiceCity =
    typeof input.invoiceCity !== 'undefined' || typeof input.invoiceAddressMatchesClient === 'boolean'
      ? invoiceAddressMatchesClient
        ? project.clientCity
        : normalizeText(input.invoiceCity)
      : inspection.invoiceCity

  const { error: detailError } = await admin
    .from('eb_inspection_details')
    .update({
      meeting_place: normalizeText(input.meetingPlace),
      start_meeting_time: normalizeTime(input.startMeetingTime),
      final_meeting_time: normalizeTime(input.finalMeetingTime),
      inspector_appointed_by: normalizeInspectorAppointedBy(input.inspectorAppointedBy),
      invitation_method: normalizeText(input.invitationMethod),
      invitation_date: normalizeDate(input.invitationDate),
      approval_status: toEbApprovalStatusStorageValue(input.approvalStatus),
      approval_note: normalizeText(input.approvalNote),
      requires_continued_final_inspection: normalizeBoolean(input.requiresContinuedFinalInspection),
      continued_final_inspection_date: normalizeDate(input.continuedFinalInspectionDate),
      continued_final_inspection_time: normalizeTime(input.continuedFinalInspectionTime),
      warranty_period_years: normalizeWarrantyYears(input.warrantyPeriodYears),
      warranty_end_date: normalizeDate(input.warrantyEndDate),
      warranty_scope: normalizeText(input.warrantyScope),
      default_remedy_deadline: normalizeDate(input.defaultRemedyDeadline),
      after_inspection_requested: normalizeBoolean(input.afterInspectionRequested),
      after_inspection_requested_by: normalizeAfterInspectionRequestedBy(input.afterInspectionRequestedBy),
      after_inspection_due_date: normalizeDate(input.afterInspectionDueDate),
      after_inspection_notice_in_report: input.afterInspectionNoticeInReport === true,
      inspection_cost_distribution: normalizeText(input.inspectionCostDistribution),
      report_distribution_date: normalizeDate(input.reportDistributionDate),
      previous_inspections: normalizePreviousInspections(input.previousInspections),
      defect_numbering_explanation: normalizeText(input.defectNumberingExplanation),
      defect_no_error_parts_policy: normalizeDefectNoErrorPartsPolicy(input.defectNoErrorPartsPolicy),
      invoice_recipient_matches_client: invoiceRecipientMatchesClient,
      invoice_name: invoiceName,
      invoice_org_no: invoiceOrgNo,
      invoice_reference:
        typeof input.invoiceReference === 'undefined'
          ? inspection.invoiceReference
          : normalizeText(input.invoiceReference),
      invoice_email_matches_client: invoiceEmailMatchesClient,
      invoice_email: invoiceEmail,
      invoice_address_matches_client: invoiceAddressMatchesClient,
      invoice_address: invoiceAddress,
      invoice_postal_code: invoicePostalCode,
      invoice_city: invoiceCity,
    })
    .eq('org_id', input.orgId)
    .eq('eb_project_id', input.projectId)
    .eq('inspection_id', input.inspectionId)

  if (detailError) {
    throw new Error(detailError.message ?? 'Kunde inte uppdatera EB-besiktningsuppgifter.')
  }

  const updated = await getEbProjectById({ orgId: input.orgId, projectId: input.projectId })
  if (!updated) {
    throw new Error('EB_PROJECT_NOT_FOUND')
  }

  return updated
}

async function getNextEbNoteNumber(input: {
  orgId: string
  projectId: string
  inspectionId: string
}) {
  const admin = createSupabaseAdminClient()
  const { data, error } = await admin
    .from('eb_notes')
    .select('note_number')
    .eq('org_id', input.orgId)
    .eq('eb_project_id', input.projectId)
    .eq('inspection_id', input.inspectionId)
    .not('note_number', 'is', null)
    .order('note_number', { ascending: false })
    .limit(1)

  if (error) {
    throw new Error(error.message ?? 'Kunde inte räkna fram nästa noteringsnummer.')
  }

  const current = Number((data?.[0] as { note_number?: unknown } | undefined)?.note_number ?? 0)
  return Number.isFinite(current) ? current + 1 : 1
}

async function saveEbNoteSuggestion(input: {
  orgId: string
  profileId: string
  sourceNoteId: string
  phrase: string | null
}) {
  const phrase = normalizeText(input.phrase)
  const normalizedPrefix = normalizeSuggestionPrefix(phrase)
  if (!phrase || !normalizedPrefix || phrase.length < 3) return

  const admin = createSupabaseAdminClient()
  const { data: existing, error: selectError } = await admin
    .from('eb_note_suggestions')
    .select('id,use_count')
    .eq('org_id', input.orgId)
    .eq('profile_id', input.profileId)
    .eq('phrase', phrase)
    .maybeSingle()

  if (selectError) {
    throw new Error(selectError.message ?? 'Kunde inte läsa textförslag.')
  }

  const now = new Date().toISOString()
  if (existing?.id) {
    const useCount = Number((existing as { use_count?: unknown }).use_count ?? 1)
    const { error: updateError } = await admin
      .from('eb_note_suggestions')
      .update({
        source_note_id: input.sourceNoteId,
        normalized_prefix: normalizedPrefix,
        use_count: Number.isFinite(useCount) ? useCount + 1 : 2,
        last_used_at: now,
      })
      .eq('id', String(existing.id))

    if (updateError) {
      throw new Error(updateError.message ?? 'Kunde inte uppdatera textförslag.')
    }
    return
  }

  const { error: insertError } = await admin.from('eb_note_suggestions').insert({
    org_id: input.orgId,
    profile_id: input.profileId,
    source_note_id: input.sourceNoteId,
    phrase,
    normalized_prefix: normalizedPrefix,
    use_count: 1,
    last_used_at: now,
  })

  if (insertError) {
    throw new Error(insertError.message ?? 'Kunde inte spara textförslag.')
  }
}

function resolveEbNoteOptions(input: {
  disciplineId: string | null
  markerKey: string | null
  statusKey: string | null
  disciplines: EbDiscipline[]
  markers: EbNoteMarker[]
  statuses: EbNoteStatus[]
}) {
  const disciplineId = normalizeText(input.disciplineId)
  if (!disciplineId || !input.disciplines.some((discipline) => discipline.id === disciplineId)) {
    throw new Error('EB_DISCIPLINE_REQUIRED')
  }

  const firstMarker = input.markers[0]?.key ?? null
  const markerKey = input.markers.some((marker) => marker.key === input.markerKey)
    ? input.markerKey
    : firstMarker
  const defaultStatus =
    input.statuses.find((status) => status.isDefault)?.key ?? input.statuses[0]?.key ?? 'open'
  const statusKey = input.statuses.some((status) => status.key === input.statusKey)
    ? input.statusKey
    : defaultStatus

  return {
    disciplineId,
    markerKey,
    statusKey,
  }
}

async function resolveEbNoteRemediationAssignee(input: SaveEbNoteInput) {
  const admin = createSupabaseAdminClient()
  const requestedId = normalizeText(input.remediationAssigneeId)
  const requestedName =
    normalizeText(input.remediationAssigneeName) ??
    normalizeText(input.tradeGroup) ??
    normalizeText(input.responsibleParty)

  if (requestedId) {
    const { data, error } = await admin
      .from('eb_remediation_assignees')
      .select('id,name')
      .eq('id', requestedId)
      .eq('org_id', input.orgId)
      .eq('eb_project_id', input.projectId)
      .eq('is_active', true)
      .maybeSingle()
    if (error) throw new Error(error.message ?? 'Kunde inte verifiera Åtgärdas av.')
    if (!data) throw new Error('EB_REMEDIATION_ASSIGNEE_NOT_FOUND')
    return { id: String(data.id), name: String(data.name) }
  }

  if (!requestedName) return { id: null, name: null }
  if (input.remediationAssigneeCommit !== true) {
    return { id: null, name: requestedName }
  }
  const normalizedName = requestedName.trim().replace(/\s+/g, ' ').toLocaleLowerCase('sv-SE')
  const { data, error } = await admin
    .from('eb_remediation_assignees')
    .upsert(
      {
        org_id: input.orgId,
        eb_project_id: input.projectId,
        name: requestedName,
        normalized_name: normalizedName,
        is_active: true,
        created_by: input.requestedByUserId,
        updated_by: input.requestedByUserId,
      },
      { onConflict: 'eb_project_id,normalized_name' }
    )
    .select('id,name')
    .single()
  if (error || !data) throw new Error(error?.message ?? 'Kunde inte spara Åtgärdas av.')
  return { id: String(data.id), name: String(data.name) }
}

async function buildEbNoteContext(input: {
  orgId: string
  requestedByUserId?: string
  projectId: string
  inspectionId: string
}) {
  const { inspection } = await getEbInspectionRoundBase(input)
  const [disciplines, storedMarkers, statuses] = await Promise.all([
    listEbDisciplines(input),
    listEbNoteMarkers(),
    listEbNoteStatuses(),
  ])
  const markers = ebSection59NoteMarkers(storedMarkers, inspection.variant)
  const disciplinesById = new Map(disciplines.map((discipline) => [discipline.id, discipline]))
  const markersByKey = new Map(markers.map((marker) => [marker.key, marker]))
  const statusesByKey = new Map(statuses.map((status) => [status.key, status]))

  return {
    disciplines,
    markers,
    statuses,
    disciplinesById,
    markersByKey,
    statusesByKey,
  }
}

export async function createEbNote(input: SaveEbNoteInput): Promise<EbNote> {
  await assertEbInspectionEditable(input)
  const admin = createSupabaseAdminClient()

  if (input.noteId) {
    const { data: existing, error: existingError } = await admin
      .from('eb_notes')
      .select('id,org_id,eb_project_id,inspection_id')
      .eq('id', input.noteId)
      .maybeSingle()

    if (existingError) {
      throw new Error(existingError.message ?? 'Kunde inte verifiera EB-noteringen.')
    }
    if (existing) {
      const existingRow = existing as {
        id: string
        org_id: string
        eb_project_id: string
        inspection_id: string
      }
      if (
        existingRow.org_id !== input.orgId ||
        existingRow.eb_project_id !== input.projectId ||
        existingRow.inspection_id !== input.inspectionId
      ) {
        throw new Error('EB_NOTE_ID_CONFLICT')
      }
      return updateEbNote({ ...input, noteId: input.noteId })
    }
  }

  const context = await buildEbNoteContext(input)
  const remediationAssignee = await resolveEbNoteRemediationAssignee(input)
  const noteText = normalizeText(input.noteText)
  if (!noteText) {
    throw new Error('EB_NOTE_TEXT_REQUIRED')
  }

  const options = resolveEbNoteOptions({
    disciplineId: input.disciplineId ?? null,
    markerKey: normalizeText(input.markerKey),
    statusKey: normalizeText(input.statusKey),
    disciplines: context.disciplines,
    markers: context.markers,
    statuses: context.statuses,
  })
  const noteNumber = await getNextEbNoteNumber(input)

  const { data, error } = await admin
    .from('eb_notes')
    .insert({
      ...(input.noteId ? { id: input.noteId } : {}),
      org_id: input.orgId,
      eb_project_id: input.projectId,
      inspection_id: input.inspectionId,
      discipline_id: options.disciplineId,
      note_number: noteNumber,
      location: normalizeText(input.location),
      room: normalizeText(input.room),
      place_detail: normalizeText(input.placeDetail),
      marker_key: options.markerKey,
      status_key: options.statusKey,
      note_text: noteText,
      remediation_assignee_id: remediationAssignee.id,
      responsible_party: null,
      trade_group: remediationAssignee.name,
      investigation_responsible_party: normalizePartyKey(input.investigationResponsibleParty),
      investigation_responsible_note: normalizeText(input.investigationResponsibleNote),
      investigation_cost_party:
        input.investigationCostParty === 'contractor' || input.investigationCostParty === 'client'
          ? input.investigationCostParty
          : null,
      investigation_due_date: normalizeDate(input.investigationDueDate),
      deduction_amount: normalizeText(input.deductionAmount),
      sort_order: noteNumber * 100,
      created_by: input.requestedByUserId,
      updated_by: input.requestedByUserId,
    })
    .select(
      'id,eb_project_id,inspection_id,discipline_id,note_number,location,room,place_detail,marker_key,status_key,note_text,remediation_assignee_id,responsible_party,trade_group,investigation_responsible_party,investigation_responsible_note,investigation_cost_party,investigation_due_date,deduction_amount,sort_order,created_at,updated_at'
    )
    .single()

  if (error || !data) {
    throw new Error(error?.message ?? 'Kunde inte skapa EB-notering.')
  }

  const note = mapNote(
    data as EbNoteRow,
    context.disciplinesById,
    context.markersByKey,
    context.statusesByKey
  )

  await saveEbNoteSuggestion({
    orgId: input.orgId,
    profileId: input.requestedByUserId,
    sourceNoteId: note.id,
    phrase: noteText,
  })

  return note
}

export async function updateEbNote(input: SaveEbNoteInput & { noteId: string }): Promise<EbNote> {
  await assertEbInspectionEditable(input)
  const admin = createSupabaseAdminClient()
  const context = await buildEbNoteContext(input)
  const remediationAssignee = await resolveEbNoteRemediationAssignee(input)
  const noteText = normalizeText(input.noteText)
  if (!noteText) {
    throw new Error('EB_NOTE_TEXT_REQUIRED')
  }

  const options = resolveEbNoteOptions({
    disciplineId: input.disciplineId ?? null,
    markerKey: normalizeText(input.markerKey),
    statusKey: normalizeText(input.statusKey),
    disciplines: context.disciplines,
    markers: context.markers,
    statuses: context.statuses,
  })

  const { data, error } = await admin
    .from('eb_notes')
    .update({
      discipline_id: options.disciplineId,
      location: normalizeText(input.location),
      room: normalizeText(input.room),
      place_detail: normalizeText(input.placeDetail),
      marker_key: options.markerKey,
      status_key: options.statusKey,
      note_text: noteText,
      remediation_assignee_id: remediationAssignee.id,
      responsible_party: null,
      trade_group: remediationAssignee.name,
      investigation_responsible_party: normalizePartyKey(input.investigationResponsibleParty),
      investigation_responsible_note: normalizeText(input.investigationResponsibleNote),
      investigation_cost_party:
        input.investigationCostParty === 'contractor' || input.investigationCostParty === 'client'
          ? input.investigationCostParty
          : null,
      investigation_due_date: normalizeDate(input.investigationDueDate),
      deduction_amount: normalizeText(input.deductionAmount),
      updated_by: input.requestedByUserId,
    })
    .eq('org_id', input.orgId)
    .eq('eb_project_id', input.projectId)
    .eq('inspection_id', input.inspectionId)
    .eq('id', input.noteId)
    .select(
      'id,eb_project_id,inspection_id,discipline_id,note_number,location,room,place_detail,marker_key,status_key,note_text,remediation_assignee_id,responsible_party,trade_group,investigation_responsible_party,investigation_responsible_note,investigation_cost_party,investigation_due_date,deduction_amount,sort_order,created_at,updated_at'
    )
    .maybeSingle()

  if (error) {
    throw new Error(error.message ?? 'Kunde inte uppdatera EB-notering.')
  }
  if (!data) {
    throw new Error('EB_NOTE_NOT_FOUND')
  }

  const note = mapNote(
    data as EbNoteRow,
    context.disciplinesById,
    context.markersByKey,
    context.statusesByKey
  )

  await saveEbNoteSuggestion({
    orgId: input.orgId,
    profileId: input.requestedByUserId,
    sourceNoteId: note.id,
    phrase: noteText,
  })

  return note
}

export async function deleteEbNote(input: DeleteEbNoteInput) {
  await assertEbInspectionEditable(input)
  await getEbInspectionRoundBase(input)
  const admin = createSupabaseAdminClient()
  const readOrderedNoteIds = async () => {
    const notesResult = await admin
      .from('eb_notes')
      .select('id,note_number,sort_order,created_at')
      .eq('org_id', input.orgId)
      .eq('eb_project_id', input.projectId)
      .eq('inspection_id', input.inspectionId)
    if (notesResult.error) {
      throw new Error(notesResult.error.message ?? 'Kunde inte läsa EB-noteringarnas ordning.')
    }
    return (
      (notesResult.data ?? []) as Array<
        Pick<EbNoteRow, 'id' | 'note_number' | 'sort_order' | 'created_at'>
      >
    )
      .sort((left, right) => {
        const leftSort = left.sort_order ?? (left.note_number ?? 0) * 100
        const rightSort = right.sort_order ?? (right.note_number ?? 0) * 100
        if (leftSort !== rightSort) return leftSort - rightSort
        if ((left.note_number ?? 0) !== (right.note_number ?? 0)) {
          return (left.note_number ?? 0) - (right.note_number ?? 0)
        }
        return String(left.created_at ?? '').localeCompare(String(right.created_at ?? ''))
      })
      .map((row) => row.id)
  }
  const orderedNoteIds = await readOrderedNoteIds()
  const deletedNoteIndex = orderedNoteIds.indexOf(input.noteId)
  const followingNoteIds =
    deletedNoteIndex >= 0 ? orderedNoteIds.slice(deletedNoteIndex + 1) : []

  const { error: imageDetachError } = await admin
    .from('inspection_images')
    .update({ eb_note_id: null })
    .eq('inspection_id', input.inspectionId)
    .eq('eb_note_id', input.noteId)
    .like('file_path', `${input.inspectionId}/eb-notes/%`)

  if (imageDetachError) {
    throw new Error(imageDetachError.message ?? 'Kunde inte koppla loss EB-bilder.')
  }

  const { error, count } = await admin
    .from('eb_notes')
    .delete({ count: 'exact' })
    .eq('org_id', input.orgId)
    .eq('eb_project_id', input.projectId)
    .eq('inspection_id', input.inspectionId)
    .eq('id', input.noteId)

  if (error || count === 0) {
    if (error) throw new Error(error.message ?? 'Kunde inte radera EB-notering.')
    throw new Error('EB_NOTE_NOT_FOUND')
  }

  try {
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const [latestDraft, currentOrderedNoteIds] = await Promise.all([
        fetchEbReportDraft(input),
        readOrderedNoteIds(),
      ])
      const updatedAt = nextEbReportDraftUpdatedAt(latestDraft.updatedAt)
      try {
        return await writeEbReportDraft(
          input,
          {
            ...latestDraft,
            noteHeadings: reconcileEbReportNoteHeadingsAfterDeletion(
              latestDraft.noteHeadings,
              currentOrderedNoteIds,
              input.noteId,
              updatedAt,
              followingNoteIds
            ),
            updatedAt,
          },
          { expectedUpdatedAt: latestDraft.updatedAt }
        )
      } catch (reconcileError) {
        if (
          reconcileError instanceof Error &&
          reconcileError.message === 'EB_REPORT_DRAFT_CONFLICT' &&
          attempt < 5
        ) {
          continue
        }
        throw reconcileError
      }
    }
  } catch (reconcileError) {
    console.error('[eb.delete-note] could not verify report headings after delete', {
      projectId: input.projectId,
      inspectionId: input.inspectionId,
      noteId: input.noteId,
      error: reconcileError instanceof Error ? reconcileError.message : reconcileError,
    })
    throw new Error('EB_NOTE_DELETED_REPORT_DRAFT_SYNC_FAILED')
  }
}

export async function reorderEbNote(input: ReorderEbNoteInput) {
  await assertEbInspectionEditable(input)
  await getEbInspectionRoundBase(input)
  const admin = createSupabaseAdminClient()
  const { data, error } = await admin
    .from('eb_notes')
    .select('id,note_number,sort_order,created_at')
    .eq('org_id', input.orgId)
    .eq('eb_project_id', input.projectId)
    .eq('inspection_id', input.inspectionId)
    .order('sort_order', { ascending: true, nullsFirst: false })
    .order('note_number', { ascending: true, nullsFirst: false })
    .order('created_at', { ascending: true })

  if (error) {
    throw new Error(error.message ?? 'Kunde inte läsa EB-noteringar.')
  }

  const rows = ((data ?? []) as Array<Pick<EbNoteRow, 'id' | 'note_number' | 'sort_order' | 'created_at'>>).sort((left, right) => {
    const leftSort = left.sort_order ?? (left.note_number ?? 0) * 100
    const rightSort = right.sort_order ?? (right.note_number ?? 0) * 100
    if (leftSort !== rightSort) return leftSort - rightSort
    if ((left.note_number ?? 0) !== (right.note_number ?? 0)) {
      return (left.note_number ?? 0) - (right.note_number ?? 0)
    }
    return String(left.created_at ?? '').localeCompare(String(right.created_at ?? ''))
  })
  const currentIndex = rows.findIndex((row) => row.id === input.noteId)
  if (currentIndex === -1) {
    throw new Error('EB_NOTE_NOT_FOUND')
  }

  const targetIndex = input.direction === 'up' ? currentIndex - 1 : currentIndex + 1
  if (targetIndex < 0 || targetIndex >= rows.length) {
    return
  }

  const current = rows[currentIndex]
  const target = rows[targetIndex]
  const currentSortOrder = current.sort_order ?? (currentIndex + 1) * 100
  const targetSortOrder = target.sort_order ?? (targetIndex + 1) * 100

  const updateResults = await Promise.all(
    [
      { id: current.id, sortOrder: targetSortOrder },
      { id: target.id, sortOrder: currentSortOrder },
    ].map((row) =>
      admin
        .from('eb_notes')
        .update({ sort_order: row.sortOrder })
        .eq('org_id', input.orgId)
        .eq('eb_project_id', input.projectId)
        .eq('inspection_id', input.inspectionId)
        .eq('id', row.id)
    )
  )
  const updateError = updateResults.find((result) => result.error)?.error
  if (updateError) {
    throw new Error(updateError.message ?? 'Kunde inte uppdatera noteringsordning.')
  }
}

export async function reorderEbNotes(input: ReorderEbNotesInput) {
  await assertEbInspectionEditable(input)
  await getEbInspectionRoundBase(input)
  const orderedNoteIds = Array.from(
    new Set(input.orderedNoteIds.map((id) => normalizeText(id)).filter(Boolean) as string[])
  )
  if (orderedNoteIds.length === 0) {
    throw new Error('EB_NOTE_ORDER_EMPTY')
  }

  const admin = createSupabaseAdminClient()
  const { data, error } = await admin
    .from('eb_notes')
    .select('id')
    .eq('org_id', input.orgId)
    .eq('eb_project_id', input.projectId)
    .eq('inspection_id', input.inspectionId)

  if (error) {
    throw new Error(error.message ?? 'Kunde inte läsa EB-noteringar.')
  }

  const existingIds = new Set(((data ?? []) as Array<Pick<EbNoteRow, 'id'>>).map((row) => row.id))
  const hasEveryExistingNote = existingIds.size === orderedNoteIds.length &&
    orderedNoteIds.every((noteId) => existingIds.has(noteId))
  if (!hasEveryExistingNote) {
    throw new Error('EB_NOTE_ORDER_INVALID')
  }

  const updateResults = await Promise.all(
    orderedNoteIds.map((noteId, index) =>
      admin
        .from('eb_notes')
        .update({ sort_order: (index + 1) * 100 })
        .eq('org_id', input.orgId)
        .eq('eb_project_id', input.projectId)
        .eq('inspection_id', input.inspectionId)
        .eq('id', noteId)
    )
  )
  const updateError = updateResults.find((result) => result.error)?.error
  if (updateError) {
    throw new Error(updateError.message ?? 'Kunde inte uppdatera noteringsordning.')
  }
}

async function getEbInspectionDetail(input: {
  orgId: string
  projectId: string
  inspectionId: string
}) {
  const admin = createSupabaseAdminClient()
  const { data, error } = await admin
    .from('eb_inspection_details')
    .select(
      'inspection_id,eb_project_id,inspection_variant,meeting_place,start_meeting_time,final_meeting_time,invitation_sent_at,invitation_method,invitation_date,invitation_subject,invitation_body'
    )
    .eq('org_id', input.orgId)
    .eq('eb_project_id', input.projectId)
    .eq('inspection_id', input.inspectionId)
    .maybeSingle()

  if (error) {
    throw new Error(error.message ?? 'Kunde inte hämta kallelseunderlag.')
  }

  return (data ?? null) as EbInvitationDetailRow | null
}

function mapParticipant(row: EbParticipantRow): EbInvitationParticipant {
  return {
    id: row.id,
    roleLabel: row.role_label ?? null,
    companyName: row.company_name ?? null,
    personName: row.person_name ?? null,
    email: row.email ?? null,
    phone: row.phone ?? null,
    receivesInvitation: row.receives_invitation ?? true,
    attended: row.attended ?? false,
    receivesReport: row.receives_report ?? true,
    representsPartyKey: normalizePartyKey(row.represents_party_key),
    canRepresentParty: row.can_represent_party ?? false,
    sortOrder: row.sort_order ?? 100,
  }
}

function buildDefaultParticipants(project: EbProjectListItem): EbInvitationParticipant[] {
  const rows: EbInvitationParticipant[] = []

  if (project.clientName || project.clientEmail) {
    rows.push({
      id: null,
      roleLabel: 'Beställare',
      companyName: project.clientName,
      personName: project.clientName,
      email: project.clientEmail,
      phone: project.clientPhone,
      receivesInvitation: true,
      attended: false,
      receivesReport: true,
      representsPartyKey: 'client',
      canRepresentParty: true,
      sortOrder: 100,
    })
  }

  if (project.contractorName || project.contractorEmail) {
    rows.push({
      id: null,
      roleLabel: 'Entreprenör',
      companyName: project.contractorName,
      personName: project.contractorName,
      email: project.contractorEmail,
      phone: project.contractorPhone,
      receivesInvitation: true,
      attended: false,
      receivesReport: true,
      representsPartyKey: 'contractor',
      canRepresentParty: true,
      sortOrder: 200,
    })
  }

  if (rows.length > 0) return rows

  return [
    {
      id: null,
      roleLabel: 'Mottagare',
      companyName: null,
      personName: null,
      email: null,
      phone: null,
      receivesInvitation: true,
      attended: false,
      receivesReport: true,
      representsPartyKey: null,
      canRepresentParty: false,
      sortOrder: 100,
    },
  ]
}

function participantPartyKey(participant: EbInvitationParticipant): EbPartyKey | null {
  if (participant.representsPartyKey) return participant.representsPartyKey
  const role = participant.roleLabel?.toLocaleLowerCase('sv-SE') ?? ''
  if (role.includes('beställ') || role.includes('bestÃ¤ll') || role.includes('konsument')) return 'client'
  if (
    role.includes('hantverk') ||
    role.includes('entrepren') ||
    role.includes('näringsidk') ||
    role.includes('nÃ¤ringsidk')
  ) {
    return 'contractor'
  }
  return null
}

function textEquals(left: string | null | undefined, right: string | null | undefined) {
  const normalizedLeft = normalizeText(left)?.toLocaleLowerCase('sv-SE')
  const normalizedRight = normalizeText(right)?.toLocaleLowerCase('sv-SE')
  return Boolean(normalizedLeft && normalizedRight && normalizedLeft === normalizedRight)
}

function participantProjectPartyKey(
  project: EbProjectListItem,
  participant: EbInvitationParticipant
): EbPartyKey | null {
  if (
    textEquals(participant.companyName, project.clientName) ||
    textEquals(participant.personName, project.clientName) ||
    textEquals(participant.email, project.clientEmail)
  ) {
    return 'client'
  }
  if (
    textEquals(participant.companyName, project.contractorName) ||
    textEquals(participant.personName, project.contractorName) ||
    textEquals(participant.email, project.contractorEmail)
  ) {
    return 'contractor'
  }
  return null
}

function fillParticipantFromDefault(
  participant: EbInvitationParticipant,
  fallback: EbInvitationParticipant | undefined
) {
  if (!fallback) return participant

  return {
    ...participant,
    roleLabel: participant.roleLabel ?? fallback.roleLabel,
    companyName: participant.companyName ?? fallback.companyName,
    personName: participant.personName ?? fallback.personName ?? fallback.companyName,
    email: participant.email ?? fallback.email,
    phone: participant.phone ?? fallback.phone,
    representsPartyKey: participant.representsPartyKey ?? fallback.representsPartyKey,
    canRepresentParty: participant.canRepresentParty || fallback.canRepresentParty,
  }
}

function enrichParticipantsForReport(
  project: EbProjectListItem,
  participants: EbInvitationParticipant[]
): EbInvitationParticipant[] {
  const defaults = buildDefaultParticipants(project)
  if (participants.length === 0) return defaults

  const defaultByParty = new Map(
    defaults
      .map((participant) => [participant.representsPartyKey, participant] as const)
      .filter(([party]) => party === 'client' || party === 'contractor')
  )
  const usedParties = new Set<EbPartyKey>()
  const enriched = participants.map((participant) => {
    const party = participantPartyKey(participant) ?? participantProjectPartyKey(project, participant)
    if (party) usedParties.add(party)
    return fillParticipantFromDefault(participant, party ? defaultByParty.get(party) : undefined)
  })

  for (const fallback of defaults) {
    const party = fallback.representsPartyKey
    if ((party === 'client' || party === 'contractor') && !usedParties.has(party)) {
      enriched.push(fallback)
    }
  }

  return enriched.sort((left, right) => left.sortOrder - right.sortOrder)
}

function reportLine(label: string, value: string | null | undefined) {
  return `${label}: ${normalizeText(value) ?? 'Ej angivet'}`
}

function reportList(values: Array<string | null | undefined>) {
  const lines = values.map(normalizeText).filter(Boolean)
  return lines.length > 0 ? lines.join('\n') : 'Ej angivet'
}

function optionalReportLine(label: string, value: string | null | undefined) {
  const normalized = normalizeText(value)
  return normalized ? `${label}: ${normalized}` : null
}

function appointedByLabel(value: EbInspectorAppointedBy | null) {
  if (value === 'client') return 'Beställare'
  if (value === 'parties_jointly') return 'Parterna gemensamt'
  if (value === 'contractor') return 'Entreprenör'
  return null
}

function approvalStatusLabel(value: EbApprovalStatus | null) {
  return ebApprovalStatusLabel(value)
}

function yesNoLabel(value: boolean | null) {
  if (value === true) return 'Ja'
  if (value === false) return 'Nej'
  return null
}

function partyLabel(value: EbPartyKey | null) {
  if (value === 'client') return 'Beställare'
  if (value === 'contractor') return 'Entreprenör'
  if (value === 'other') return 'Annan'
  return null
}

function afterInspectionRequestedByReportLabel(value: EbAfterInspectionRequestedBy | null) {
  if (value === 'client') return 'beställaren'
  if (value === 'contractor') return 'hantverkaren'
  return 'beställaren / hantverkaren'
}

function drainageSystemLabel(value: EbDrainageSystem | null) {
  if (value === 'isodran') return 'Isodrän'
  if (value === 'pordran') return 'Pordrän'
  if (value === 'other') return 'Annat system'
  if (value === 'generic') return 'Allmän dräneringsmall'
  return null
}

function drainageInspectionStageLabel(value: EbDrainageInspectionStage | null) {
  if (value === 'before_backfill') return 'Före återfyllning'
  if (value === 'after_backfill') return 'Efter återfyllning'
  if (value === 'partial') return 'Delvis återfyllt / delvis åtkomligt'
  if (value === 'final') return 'Slutkontroll'
  return null
}

function checkpointStatusLabel(value: EbInspectionCheckpointStatus) {
  if (value === 'ok') return 'OK'
  if (value === 'deviation') return 'Avvikelse'
  if (value === 'not_applicable') return 'Ej aktuellt'
  if (value === 'not_accessible') return 'Ej åtkomligt'
  if (value === 'not_verifiable') return 'Ej verifierbart'
  return 'Ej kontrollerat'
}

function reportParticipantRow(participant: EbInvitationParticipant) {
  const name = [participant.companyName, participant.personName].map(normalizeText).filter(Boolean).join(', ')
  const contact = [participant.email, participant.phone].map(normalizeText).filter(Boolean).join(', ')
  const representation =
    participant.canRepresentParty && participant.representsPartyKey
      ? `För talan för: ${partyLabel(participant.representsPartyKey)}`
      : null

  return reportList([
    participant.roleLabel ? `${participant.roleLabel}: ${name || 'Ej angivet'}` : name,
    contact,
    representation,
  ])
}

function hasText(value: string | null | undefined) {
  return Boolean(normalizeText(value))
}

function ebScopeReportText(round: EbInspectionRound) {
  if (isEbSection59Inspection(round.inspection.variant)) return EB_SECTION_59_SCOPE_TEXT
  if (shouldUseEbTemplateCheckpoints(round.project)) {
    return [
      'Besiktningen omfattar avtalade dräneringsarbeten och fuktskydd vid grund/källarvägg i den omfattning som varit åtkomlig vid besiktningen.',
      'Delar som är dolda eller inte åtkomliga bedöms med stöd av synliga delar, fotodokumentation, egenkontroller och övrigt redovisat underlag.',
    ].join('\n\n')
  }

  return ebStandardText('EB_REPORT_SCOPE')
}

function ebDrainageChecklistReportText(round: EbInspectionRound) {
  if (round.checkpoints.length === 0) {
    return 'Ingen dräneringskontrollista är registrerad för besiktningen.'
  }

  const statusCounts = new Map<EbInspectionCheckpointStatus, number>()
  for (const checkpoint of round.checkpoints) {
    statusCounts.set(checkpoint.status, (statusCounts.get(checkpoint.status) ?? 0) + 1)
  }

  const statusSummary = CHECKPOINT_STATUS_VALUES
    .map((status) => {
      const count = statusCounts.get(status)
      return count ? `${checkpointStatusLabel(status)}: ${count}` : null
    })
    .filter(Boolean)
    .join(', ')

  const notVerifiableCount =
    (statusCounts.get('not_accessible') ?? 0) + (statusCounts.get('not_verifiable') ?? 0)

  return reportList([
    optionalReportLine('Mall', 'Dränering och fuktskydd grund/källarvägg'),
    optionalReportLine('System', drainageSystemLabel(round.project.drainageSystem)),
    optionalReportLine('Besiktningsläge', drainageInspectionStageLabel(round.project.drainageInspectionStage)),
    optionalReportLine('Anvisning/version', round.project.drainageGuidanceVersion),
    `Kontrollpunkter: ${round.checkpoints.length}`,
    statusSummary ? `Status: ${statusSummary}` : null,
    notVerifiableCount > 0
      ? `${notVerifiableCount} kontrollpunkter är markerade som ej åtkomliga eller ej verifierbara.`
      : null,
  ])
}

function ebStandardText(id: StandardTextId) {
  return loadStandardText(id).trim()
}

function ebAttachmentTitle(attachment: EbProjectAttachment) {
  return attachment.title || attachment.fileName || 'Bilaga'
}

function ebAttachmentReportRow(attachment: EbProjectAttachment) {
  const heading = attachment.littera
    ? `${attachment.littera}. ${ebAttachmentTitle(attachment)}`
    : ebAttachmentTitle(attachment)
  const details = [
    optionalReportLine('Datum', attachment.documentDate),
    optionalReportLine('Nr/revision', attachment.documentNumber),
    attachment.documentNote,
  ].map(normalizeText).filter(Boolean)
  return details.length > 0 ? `${heading}\n${details.join('\n')}` : heading
}

function ebNoteReportReference(round: EbInspectionRound, note: EbNote) {
  return `${round.project.notePrefix} ${note.noteNumber ?? '-'}`
}

function ebSummonsReportText(round: EbInspectionRound) {
  const method = normalizeText(round.inspection.invitationMethod)
  const invitationDate = normalizeText(
    round.inspection.invitationDate ?? round.inspection.invitationSentAt
  )

  if (method && invitationDate) {
    return `Besiktningsmannen har ${invitationDate} kallat parterna per ${method}.`
  }
  if (invitationDate) {
    return `Besiktningsmannen har kallat parterna ${invitationDate}.`
  }
  if (method) {
    return `Besiktningsmannen har kallat parterna per ${method}.`
  }
  return ebStandardText('EB_REPORT_SUMMONS_MISSING')
}

function ebApprovalDecisionReportText(round: EbInspectionRound) {
  const decisionDate = normalizeText(round.inspection.date)
  const decisionLabel = approvalStatusLabel(round.inspection.approvalStatus)
  if (!round.inspection.approvalStatus || !decisionLabel) {
    return ebStandardText('EB_REPORT_APPROVAL_DECISION')
  }

  const dateSuffix = decisionDate ? ` ${decisionDate}` : ''
  const decisionText =
    round.inspection.approvalStatus === 'approved'
      ? `De delar av entreprenaden som omfattas av besiktningen godkänns${dateSuffix}.`
      : round.inspection.approvalStatus === 'not_approved'
        ? `De delar av entreprenaden som omfattas av besiktningen godkänns inte${dateSuffix}.`
        : 'Besiktningen avbryts.'

  return reportList(
    round.inspection.approvalStatus === 'approved'
      ? [
          decisionText,
          round.inspection.approvalNote,
          decisionDate
            ? 'Beslutet meddelades av besiktningsmannen till parterna vid besiktningen.'
            : null,
        ]
      : [decisionText, round.inspection.approvalNote]
  )
}

function ebRemedyDeadlineAgreementReportText(round: EbInspectionRound) {
  const remedyDeadline = normalizeText(round.inspection.defaultRemedyDeadline)
  const remedyAgreement = remedyDeadline
    ? `Parterna har överenskommit att fel skall vara avhjälpta senast till ${remedyDeadline}.`
    : 'Parterna har inte angett någon överenskommelse om när fel skall vara avhjälpta.'

  if (isEbPreliminaryInspection(round.inspection.variant)) {
    return remedyAgreement
  }

  const afterInspectionDate = normalizeText(round.inspection.afterInspectionDueDate)
  const afterInspectionRequestedBy = afterInspectionRequestedByReportLabel(
    round.inspection.afterInspectionRequestedBy
  )

  return reportList([
    remedyAgreement,
    round.inspection.afterInspectionRequested === true
      ? `Efterbesiktning som påkallats av ${afterInspectionRequestedBy} görs ${
          afterInspectionDate ?? 'datum ej angivet'
        }.`
      : round.inspection.afterInspectionRequested === false
        ? 'Efterbesiktning har inte påkallats vid tidpunkten för utlåtandets upprättande.'
        : null,
    round.inspection.afterInspectionRequested === true && round.inspection.afterInspectionNoticeInReport
      ? 'Denna notering gäller som kallelse.'
      : null,
  ])
}

function addressCityLine(postalCode: string | null | undefined, city: string | null | undefined) {
  return [normalizeText(postalCode), normalizeText(city)].filter(Boolean).join(' ') || '-'
}

function ebContractPartiesReportText(round: EbInspectionRound) {
  const vocabulary = resolveEbAgreementVocabulary(round.project.standardAgreement)

  return reportList([
    `Avtalsform: ${normalizeText(round.project.standardAgreement) ? vocabulary.agreementLine : EB_REPORT_VALUE_NOT_PROVIDED}`,
    `Avtalsdatum: ${normalizeText(round.project.contractDate) ?? EB_REPORT_VALUE_NOT_PROVIDED}`,
    'Parter',
    reportList([
      `${vocabulary.clientLabel}: ${normalizeText(round.project.clientName) ?? EB_REPORT_VALUE_NOT_PROVIDED}`,
      `Adress: ${normalizeText(round.project.clientAddress) ?? '-'}`,
      `Adress: ${addressCityLine(round.project.clientPostalCode, round.project.clientCity)}`,
    ]),
    reportList([
      `${vocabulary.contractorLabel}: ${normalizeText(round.project.contractorName) ?? EB_REPORT_VALUE_NOT_PROVIDED}`,
      `Adress: ${normalizeText(round.project.contractorAddress) ?? '-'}`,
      `Adress: ${addressCityLine(round.project.contractorPostalCode, round.project.contractorCity)}`,
      `Org.nr: ${normalizeText(round.project.contractorOrgNo) ?? '-'}`,
    ]),
  ])
}

function sentenceWithPeriod(value: string) {
  const trimmed = value.trim()
  if (!trimmed) return trimmed
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`
}

function agreementReference(standardAgreement: string | null | undefined) {
  const vocabulary = resolveEbAgreementVocabulary(standardAgreement)
  return vocabulary.agreementLine.replace(/^Enligt\s+/i, '')
}

function isOfferAgreement(standardAgreement: string | null | undefined) {
  return String(standardAgreement ?? '')
    .trim()
    .toLocaleLowerCase('sv-SE')
    .includes('offert')
}

function ebAgreementScopeLine(round: EbInspectionRound) {
  const dateText = normalizeText(round.project.contractDate)
  const agreement = normalizeText(round.project.standardAgreement)
  // Missing contract details cannot establish a written or signed agreement.
  if (!agreement || !dateText) {
    return reportList([
      `Avtalsform: ${agreement ? resolveEbAgreementVocabulary(agreement).agreementLine : EB_REPORT_VALUE_NOT_PROVIDED}`,
      `Avtalsdatum: ${dateText ?? EB_REPORT_VALUE_NOT_PROVIDED}`,
    ])
  }
  if (isOfferAgreement(round.project.standardAgreement)) {
    return `Arbetenas omfattning framgår av offert daterad ${dateText}.`
  }

  if (classifyEbAgreement(agreement) === 'unspecified') {
    return `Arbetenas omfattning framgår av parternas skriftliga avtal, ${agreement}, daterat ${dateText}.`
  }
  if (agreement.toLocaleLowerCase('sv-SE').includes('konsumententreprenad')) {
    return `Arbetenas omfattning framgår av parternas skriftliga konsumententreprenadavtal daterat ${dateText}.`
  }

  return `Arbetenas omfattning framgår av skriftligt avtal enligt ${agreementReference(round.project.standardAgreement)} undertecknat av parterna ${dateText}.`
}

function ebReclamationNoticeReportText(round: EbInspectionRound) {
  if (isEbSection59Inspection(round.inspection.variant)) return EB_SECTION_59_RECLAMATION_TEXT
  const agreementCategory = classifyEbAgreement(round.project.standardAgreement)
  if (agreementCategory === 'consumer') {
    return 'För denna konsumententreprenad gäller konsumenttjänstlagens regler om reklamation samt villkoren i det avtal som parterna har ingått. Konsumenten ska reklamera fel till näringsidkaren inom skälig tid efter att felet märkts eller borde ha märkts. En reklamation inom två månader anses alltid ha skett i rätt tid.'
  }
  if (agreementCategory === 'commercial') {
    return `Reklamationsfrister följer av parternas avtal, ${agreementReference(round.project.standardAgreement)}, och tillämplig lagstiftning.`
  }
  return 'Reklamationsfrister följer av parternas avtal och tillämplig lagstiftning.'
}

function ebAgreementChangeOrderLine(item: EbProjectAgreementItem) {
  const title = normalizeText(item.title) ?? 'Bilaga till avtalet enligt formulär Ändring och tilläggsarbeten'
  const dateText = item.documentDate ? ` undertecknat av parterna ${item.documentDate}` : ''
  const noteText = item.note ? ` ${item.note}` : ''
  return `• ${sentenceWithPeriod(`${title}${dateText}${noteText}`)}`
}

function ebAgreementOtherLine(item: EbProjectAgreementItem) {
  const title = normalizeText(item.title) ?? 'Övrig handling eller överenskommelse'
  const note = normalizeText(item.note)
  const dateText = item.documentDate ? `, ${item.documentDate}` : ''
  return `• ${sentenceWithPeriod([title, note].filter(Boolean).join(' - ') + dateText)}`
}

function ebAgreementAttachmentRows(
  attachments: EbProjectAttachment[],
  agreementKey: string
) {
  return attachments
    .filter((attachment) => attachment.attachmentType === 'document')
    .map((attachment) => ({
      attachment,
      link: attachment.agreementLinks.find(
        (link) => link.agreementKey === agreementKey && link.includeInReport
      ),
    }))
    .filter((item): item is { attachment: EbProjectAttachment; link: EbProjectAgreementAttachmentReference } => Boolean(item.link))
    .sort((left, right) => {
      const sortOrder = left.link.sortOrder - right.link.sortOrder
      if (sortOrder !== 0) return sortOrder
      return String(left.attachment.createdAt ?? '').localeCompare(String(right.attachment.createdAt ?? ''))
    })
    .map(({ attachment }) => `• ${ebAttachmentReportRow(attachment)}`)
}

function ebAgreementAttachmentText(attachments: EbProjectAttachment[], agreementKey: string) {
  const rows = ebAgreementAttachmentRows(attachments, agreementKey)
  return rows.length > 0 ? rows.join('\n') : null
}

function isAgreementAttachmentIncludedInReport(
  round: EbInspectionRound,
  attachment: EbProjectAttachment
) {
  return attachment.agreementLinks.some((link) => {
    if (!link.includeInReport) return false
    if (link.agreementKey === EB_STANDARD_AGREEMENT_KEY) return true
    return round.project.agreementItems.some(
      (item) => item.id === link.agreementKey && item.includeInReport
    )
  })
}

function ebContractDocumentsReportText(round: EbInspectionRound, attachments: EbProjectAttachment[]) {
  const reportItems = round.project.agreementItems.filter((item) => item.includeInReport)
  const changeOrders = reportItems.filter((item) => item.kind === 'change_order')
  const otherAgreementItems = reportItems.filter((item) => item.kind === 'other')
  const mainAgreementAttachments = ebAgreementAttachmentText(attachments, EB_STANDARD_AGREEMENT_KEY)
  const changeOrderRows = changeOrders.map((item) =>
    [ebAgreementChangeOrderLine(item), ebAgreementAttachmentText(attachments, item.id)]
      .filter((value): value is string => Boolean(value))
      .join('\n')
  )
  const otherRows = otherAgreementItems.map((item) =>
    [ebAgreementOtherLine(item), ebAgreementAttachmentText(attachments, item.id)]
      .filter((value): value is string => Boolean(value))
      .join('\n')
  )

  const agreementNote = normalizeText(round.project.agreementNote)

  return [
    ebAgreementScopeLine(round),
    agreementNote ? `Kommentar: ${agreementNote}` : null,
    mainAgreementAttachments
      ? ['Avtalshandlingar som utgjort underlag:', mainAgreementAttachments].join('\n')
      : null,
    [
      'Därutöver har skriftligt avtalats om ändringar och tilläggsarbeten enligt följande:',
      changeOrderRows.length > 0
        ? changeOrderRows.join('\n')
        : 'Inga ÄTA-handlingar är registrerade.',
    ].join('\n'),
    [
      'I övrigt har för besiktningen följande handlingar och överenskommelser utgjort underlag:',
      otherRows.length > 0
        ? otherRows.join('\n')
        : '• Inga övriga handlingar eller överenskommelser är registrerade.',
    ].join('\n'),
  ].filter((paragraph): paragraph is string => Boolean(paragraph)).join('\n\n')
}

function previousInspectionStatusLabel(value: EbPreviousInspectionStatus | null) {
  if (value === 'performed') return 'Utförd'
  if (value === 'not_performed') return 'Ej utförd'
  if (value === 'not_applicable') return 'Ej aktuell'
  return 'Ej angivet'
}

function ebPreviousInspectionsReportText(round: EbInspectionRound) {
  const rows = round.inspection.previousInspections.filter(
    (row) => normalizeText(row.label) || row.status || row.date
  )
  if (rows.length === 0) return '-'

  return rows
    .map((row) =>
      reportList([
        row.label || '-',
        previousInspectionStatusLabel(row.status),
        row.status === 'performed'
          ? row.date ?? 'Klicka här - ange datum'
          : row.date,
      ])
    )
    .join('\n\n')
}

function ebSpecialInvestigationReportRow(round: EbInspectionRound, note: EbNote) {
  return reportList([
    `${ebNoteReportReference(round, note)}: ${note.noteText}`,
    optionalReportLine('Ansvarig', partyLabel(note.investigationResponsibleParty)),
    note.investigationResponsibleNote,
    optionalReportLine('Kostnadsansvar', partyLabel(note.investigationCostParty)),
    optionalReportLine('Klar senast', note.investigationDueDate),
  ])
}

function ebDeductionReportRow(round: EbInspectionRound, note: EbNote) {
  return reportList([
    `${ebNoteReportReference(round, note)}: ${note.noteText}`,
    optionalReportLine('Belopp', note.deductionAmount),
  ])
}

function isObCertificationText(value: string | null | undefined) {
  const normalized = normalizeText(value)?.toLocaleLowerCase('sv-SE') ?? ''
  return normalized.includes('överlåtelse') || normalized.includes('overlatelse')
}

function buildEbReportDraft(input: {
  round: EbInspectionRound
  participants: EbInvitationParticipant[]
  attachments: EbProjectAttachment[]
  inspectionDocuments: EbInspectionDocument[]
  inspectorText: string
  storedDraft: EbReportDraft
  materializeMissingSections?: 'initialize' | 'reuse'
}): EbReportDraft {
  const { round, participants, attachments, inspectionDocuments, inspectorText, storedDraft } = input
  const now = new Date().toISOString()
  const today = now.slice(0, 10)
  const existingByKey = new Map(storedDraft.sections.map((section) => [section.key, section]))
  const noteCount = round.notes.length
  const checkpointCount = round.checkpoints.length
  const section59 = isEbSection59Inspection(round.inspection.variant)
  const sectionApplicable = (sectionKey: string) =>
    isEbReportSectionApplicable({
      sectionKey,
      inspectionVariant: round.inspection.variant,
      projectTemplateKey: round.project.projectTemplateKey,
    })
  const hasPreviousInspectionRows = round.inspection.previousInspections.some((row) => row.status || row.date)
  const notAccessibleNotes = round.notes.filter((note) => note.statusKey === 'not_accessible')
  const participantRows = participants.map(reportParticipantRow)
  const presentParticipantRows =
    participants.some((participant) => participant.attended)
      ? participants.filter((participant) => participant.attended).map(reportParticipantRow)
      : participantRows
  const reportRecipientRows =
    participants.filter((participant) => participant.receivesReport).map(reportParticipantRow)
  const conflictOfInterestRelevant = round.inspection.inspectorAppointedBy === 'parties_jointly'
  // A document shown under Avtal belongs there, not in the generic appendix
  // list. If its agreement row is excluded from the statement it remains in
  // the appendix instead, so a user cannot accidentally make it disappear.
  const includedAttachments = attachments.filter(
    (attachment) => attachment.includeInReport && !isAgreementAttachmentIncludedInReport(round, attachment)
  )
  const includedAgreementAttachments = attachments.some((attachment) =>
    isAgreementAttachmentIncludedInReport(round, attachment)
  )
  const contractDocuments = ebContractDocumentsReportText(round, attachments)
  const includedAgreementItems = round.project.agreementItems.filter((item) => item.includeInReport)
  const testingDocumentationText = ebStandardText('EB_REPORT_TESTING_DOCUMENTATION')
  const hasReviewedDocuments = inspectionDocuments.some((document) => document.status === 'present')
  const hasDocumentRemarks = inspectionDocuments.some((document) => document.status !== 'na')
  const testingDocumentationRelevant = sectionApplicable('testing_documentation') &&
    (!section59 || hasReviewedDocuments)
  const hasContractDocumentInput = Boolean(
    normalizeText(round.project.standardAgreement) ||
    round.project.contractDate ||
    includedAgreementItems.length > 0 ||
    includedAgreementAttachments ||
    normalizeText(round.project.agreementNote)
  )
  const contractDocumentsRelevant = sectionApplicable('contract_documents') &&
    (!section59 || hasContractDocumentInput)
  const photoAppendixNoteIds = new Set(
    shouldUseEbTemplateCheckpoints(round.project)
      ? round.checkpoints.map((checkpoint) => checkpoint.noteId).filter((noteId): noteId is string => Boolean(noteId))
      : round.notes.map((note) => note.id)
  )
  const hasPhotoAppendix = round.images.some(
    (image) => Boolean(image.noteId && photoAppendixNoteIds.has(image.noteId))
  )
  const appendixRows = [
    hasPhotoAppendix ? EB_PHOTO_APPENDIX_LABEL : null,
    ...includedAttachments.map(ebAttachmentReportRow),
  ].filter((row): row is string => Boolean(row))
  const appendices = appendixRows.length > 0
    ? appendixRows.join('\n\n')
    : ebStandardText('EB_REPORT_APPENDICES')
  const specialInvestigationNotes = round.notes.filter(
    (note) =>
      note.markerKey === 'S' ||
      Boolean(
        note.investigationResponsibleParty ||
          note.investigationResponsibleNote ||
          note.investigationCostParty ||
          note.investigationDueDate
      )
  )
  const deductionNotes = round.notes.filter(
    (note) => note.markerKey === 'N' || Boolean(note.deductionAmount)
  )

  const defaults: Array<Omit<EbReportDraftSection, 'contentMode'>> = [
    {
      key: 'inspection_type',
      title: 'Typ av besiktning',
      sbrPoint: '1',
      source: 'inspection',
      status: 'complete',
      isRelevant: true,
      text: `${round.inspection.variantLabel} ${round.inspection.sequenceNo}.`,
      updatedAt: null,
    },
    {
      key: 'scope',
      title: 'Besiktningens omfattning',
      sbrPoint: '2',
      source: 'standard_text',
      status: 'complete',
      isRelevant: true,
      text: ebScopeReportText(round),
      updatedAt: null,
    },
    {
      key: 'inspection_time',
      title: 'Tid för besiktningen',
      sbrPoint: '3',
      source: 'inspection',
      status: round.inspection.date ? 'complete' : 'missing',
      isRelevant: true,
      text: reportList([
        optionalReportLine('Datum', round.inspection.date),
        optionalReportLine('Tid', round.inspection.inspectionTime),
      ]),
      updatedAt: null,
    },
    {
      key: 'contract_parties',
      title: 'Entreprenaden samt parter',
      sbrPoint: '4',
      source: 'project',
      status: 'complete',
      isRelevant: true,
      text: ebContractPartiesReportText(round),
      updatedAt: null,
    },
    {
      key: 'inspectors',
      title: 'Besiktningsman',
      sbrPoint: '5',
      source: 'manual',
      status: hasText(inspectorText) ? 'complete' : 'missing',
      isRelevant: true,
      text: reportList([
        inspectorText,
        round.inspection.inspectorAppointedBy
          ? reportLine('Utsedd av', appointedByLabel(round.inspection.inspectorAppointedBy))
          : null,
      ]),
      updatedAt: null,
    },
    {
      key: 'participants',
      title: 'Närvarande',
      sbrPoint: '6',
      source: 'participants',
      status: presentParticipantRows.length > 0 ? 'complete' : 'missing',
      isRelevant: true,
      text: ebStandardText('EB_REPORT_PARTICIPANTS_INTRO'),
      updatedAt: null,
    },
    {
      key: 'summons',
      title: 'Sättet för kallelse',
      sbrPoint: '7',
      source: 'inspection',
      status: round.inspection.invitationDate || round.inspection.invitationSentAt ? 'complete' : 'draft',
      isRelevant: true,
      text: ebSummonsReportText(round),
      updatedAt: null,
    },
    {
      key: 'conflict_of_interest',
      title: 'Fråga om jäv',
      sbrPoint: '8',
      source: 'standard_text',
      status: conflictOfInterestRelevant ? 'draft' : 'not_applicable',
      isRelevant: conflictOfInterestRelevant,
      text: ebStandardText('EB_REPORT_CONFLICT_OF_INTEREST'),
      updatedAt: null,
    },
    {
      key: 'previous_inspections_tests',
      title: 'Tidigare besiktningar och provningar',
      sbrPoint: '9',
      source: 'manual',
      status: hasPreviousInspectionRows ? 'complete' : section59 ? 'missing' : 'not_applicable',
      isRelevant: section59 || hasPreviousInspectionRows,
      text: ebPreviousInspectionsReportText(round),
      updatedAt: null,
    },
    {
      key: 'testing_documentation',
      title: 'Provning, dokumentation',
      sbrPoint: '9',
      source: 'manual',
      status: !testingDocumentationRelevant
        ? 'not_applicable'
        : hasReviewedDocuments || hasDocumentRemarks
          ? 'complete'
          : 'draft',
      isRelevant: testingDocumentationRelevant,
      text: testingDocumentationText,
      updatedAt: null,
    },
    {
      key: 'contract_documents',
      title: 'Avtal, handlingar och andra överenskommelser',
      sbrPoint: '10',
      source: 'project',
      status:
        section59 && !contractDocumentsRelevant
          ? 'not_applicable'
          : round.project.contractDate ||
              includedAgreementItems.length > 0 ||
              includedAgreementAttachments ||
              normalizeText(round.project.agreementNote)
            ? 'complete'
            : 'draft',
      isRelevant: contractDocumentsRelevant,
      text: contractDocuments,
      updatedAt: null,
    },
    {
      key: 'not_accessible',
      title: 'Delar som inte varit åtkomliga',
      sbrPoint: '11',
      source: 'notes',
      status: 'complete',
      isRelevant: true,
      text:
        notAccessibleNotes.length > 0
          ? notAccessibleNotes.map((note) => `${ebNoteReportReference(round, note)}: ${note.noteText}`).join('\n')
          : ebStandardText('EB_REPORT_NOT_ACCESSIBLE_NONE'),
      updatedAt: null,
    },
    {
      key: 'documentation_only',
      title: 'Delar besiktigade endast genom handling',
      sbrPoint: '12',
      source: 'manual',
      status: section59 ? 'not_applicable' : 'complete',
      isRelevant: !section59,
      text: ebStandardText('EB_REPORT_DOCUMENTATION_ONLY'),
      updatedAt: null,
    },
    {
      key: 'appendices',
      title: 'Bilagor och littera',
      sbrPoint: null,
      source: 'project',
      status: appendixRows.length > 0 ? 'complete' : 'draft',
      isRelevant: true,
      text: appendices,
      updatedAt: null,
    },
    {
      key: 'drainage_checklist',
      title: 'Kontrollunderlag dränering',
      sbrPoint: null,
      source: 'checkpoints',
      status: sectionApplicable('drainage_checklist')
        ? checkpointCount > 0
          ? 'complete'
          : 'draft'
        : 'not_applicable',
      isRelevant: sectionApplicable('drainage_checklist'),
      text: ebDrainageChecklistReportText(round),
      updatedAt: null,
    },
    {
      key: 'defects_appendices',
      title: 'Fel och förhållanden',
      sbrPoint: '13-17, 23',
      source: 'notes',
      status: sectionApplicable('defects_appendices')
        ? noteCount > 0
          ? 'complete'
          : 'missing'
        : 'not_applicable',
      isRelevant: sectionApplicable('defects_appendices'),
      text: ebStandardText('EB_REPORT_DEFECTS_APPENDICES_EMPTY'),
      updatedAt: null,
    },
    {
      key: 'marker_legend',
      title: 'Beteckningar för noteringar',
      sbrPoint: '13-17, 23',
      source: 'notes',
      status: sectionApplicable('marker_legend')
        ? round.markers.length > 0
          ? 'complete'
          : 'missing'
        : 'not_applicable',
      isRelevant: sectionApplicable('marker_legend'),
      text: ebStandardText('EB_REPORT_NOTE_LEGEND'),
      updatedAt: null,
    },
    {
      key: 'special_investigation',
      title: 'Särskild utredning',
      sbrPoint: '13-17, 23',
      source: 'notes',
      status: 'not_applicable',
      isRelevant: false,
      text:
        specialInvestigationNotes.length > 0
          ? specialInvestigationNotes.map((note) => ebSpecialInvestigationReportRow(round, note)).join('\n\n')
          : ebStandardText('EB_REPORT_SPECIAL_INVESTIGATION'),
      updatedAt: null,
    },
    {
      key: 'deduction',
      title: 'Nedsättning',
      sbrPoint: '13-17, 23',
      source: 'notes',
      status:
        sectionApplicable('deduction') && deductionNotes.length > 0
          ? 'complete'
          : 'not_applicable',
      isRelevant: sectionApplicable('deduction') && deductionNotes.length > 0,
      text:
        deductionNotes.length > 0
          ? deductionNotes.map((note) => ebDeductionReportRow(round, note)).join('\n\n')
          : ebStandardText('EB_REPORT_DEDUCTION'),
      updatedAt: null,
    },
    {
      key: 'notes',
      title: 'Noteringar',
      sbrPoint: null,
      source: 'notes',
      status: sectionApplicable('notes')
        ? noteCount > 0
          ? 'complete'
          : 'missing'
        : 'not_applicable',
      isRelevant: sectionApplicable('notes'),
      text: noteCount > 0 ? `${noteCount} noteringar finns registrerade i besiktningen.` : ebStandardText('EB_REPORT_NOTES_EMPTY'),
      updatedAt: null,
    },
    {
      key: 'approval_decision',
      title: 'Besked om godkännande',
      sbrPoint: '18',
      source: 'manual',
      status: sectionApplicable('approval_decision')
        ? round.inspection.approvalStatus
          ? 'complete'
          : 'missing'
        : 'not_applicable',
      isRelevant:
        sectionApplicable('approval_decision') && Boolean(round.inspection.approvalStatus),
      text: ebApprovalDecisionReportText(round),
      updatedAt: null,
    },
    {
      key: 'continued_final_inspection',
      title: 'Föreskrift om en ny slutbesiktning',
      sbrPoint: '19',
      source: 'standard_text',
      status:
        sectionApplicable('continued_final_inspection') &&
        round.inspection.requiresContinuedFinalInspection === true
          ? 'complete'
          : 'not_applicable',
      isRelevant:
        sectionApplicable('continued_final_inspection') &&
        round.inspection.requiresContinuedFinalInspection === true,
      text: ebStandardText('EB_REPORT_CONTINUED_FINAL_INSPECTION'),
      updatedAt: null,
    },
    {
      key: 'warranty_end',
      title: 'Garantitidens slut',
      sbrPoint: '20',
      source: 'manual',
      status: sectionApplicable('warranty_end')
        ? round.inspection.warrantyPeriodYears || round.inspection.warrantyEndDate
          ? 'complete'
          : 'missing'
        : 'not_applicable',
      isRelevant:
        sectionApplicable('warranty_end') &&
        Boolean(round.inspection.warrantyPeriodYears || round.inspection.warrantyEndDate),
      text:
        round.inspection.warrantyPeriodYears || round.inspection.warrantyEndDate
          ? reportList([
              round.inspection.warrantyPeriodYears
                ? reportLine('Garantitid', `${round.inspection.warrantyPeriodYears} år`)
                : null,
              optionalReportLine('Garantitidens slut', round.inspection.warrantyEndDate),
            ])
          : ebStandardText('EB_REPORT_WARRANTY_END'),
      updatedAt: null,
    },
    {
      key: 'reclamation_notice',
      title: 'Reklamationsfrister',
      sbrPoint: null,
      source: 'standard_text',
      status: sectionApplicable('reclamation_notice') ? 'complete' : 'not_applicable',
      isRelevant: sectionApplicable('reclamation_notice'),
      text: ebReclamationNoticeReportText(round),
      updatedAt: null,
    },
    {
      key: 'remedy_deadline',
      title: 'Parternas överenskommelse om när fel skall vara avhjälpta',
      sbrPoint: '24',
      source: 'manual',
      status:
        round.inspection.defaultRemedyDeadline ||
        typeof round.inspection.afterInspectionRequested === 'boolean'
          ? 'complete'
          : 'draft',
      isRelevant: true,
      text: ebRemedyDeadlineAgreementReportText(round),
      updatedAt: null,
    },
    {
      key: 'remedy_cost',
      title: 'Kostnad för avhjälpande',
      sbrPoint: '24',
      source: 'standard_text',
      status:
        sectionApplicable('after_inspection') &&
        typeof round.inspection.afterInspectionRequested === 'boolean'
          ? 'complete'
          : 'not_applicable',
      isRelevant:
        sectionApplicable('after_inspection') &&
        typeof round.inspection.afterInspectionRequested === 'boolean',
      text: ebStandardText('EB_REPORT_REMEDY_COST'),
      updatedAt: null,
    },
    {
      key: 'after_inspection',
      title: 'Efterbesiktning',
      sbrPoint: '24',
      source: 'manual',
      status: 'not_applicable',
      isRelevant: false,
      text:
        typeof round.inspection.afterInspectionRequested === 'boolean'
          ? reportList([
              optionalReportLine('Efterbesiktning påkallad', yesNoLabel(round.inspection.afterInspectionRequested)),
              optionalReportLine('Efterbesiktning senast', round.inspection.afterInspectionDueDate),
              round.inspection.afterInspectionNoticeInReport
                ? ebStandardText('EB_REPORT_AFTER_INSPECTION')
                : null,
            ])
          : 'Efterbesiktning har inte påkallats vid tidpunkten för utlåtandets upprättande.',
      updatedAt: null,
    },
    {
      key: 'inspection_cost_distribution',
      title: 'Besiktningskostnadens fördelning',
      sbrPoint: null,
      source: 'manual',
      status: round.inspection.inspectionCostDistribution ? 'complete' : 'draft',
      isRelevant: Boolean(round.inspection.inspectionCostDistribution),
      text: round.inspection.inspectionCostDistribution ?? 'Ej angivet',
      updatedAt: null,
    },
    {
      key: 'other_notes',
      title: 'Övriga noteringar',
      sbrPoint: null,
      source: 'manual',
      status: 'complete',
      isRelevant: true,
      text: ebStandardText('EB_REPORT_OTHER_NOTES'),
      updatedAt: null,
    },
    {
      key: 'distribution_list',
      title: 'Sändlista',
      sbrPoint: '25',
      source: 'participants',
      status: reportRecipientRows.length > 0 ? 'complete' : 'draft',
      isRelevant: true,
      text: reportList([
        optionalReportLine('Utlåtandedatum', round.inspection.reportDistributionDate),
        reportRecipientRows.length > 0
          ? reportRecipientRows.join('\n\n')
          : ebStandardText('EB_REPORT_DISTRIBUTION_LIST_MISSING'),
      ]),
      updatedAt: null,
    },
    {
      key: 'signature_certificate',
      title: 'Underskrift och certifiering',
      sbrPoint: null,
      source: 'manual',
      status: hasText(inspectorText) ? 'complete' : 'draft',
      isRelevant: true,
      text: reportList([
        ebStandardText('EB_REPORT_SIGNATURE_CERTIFICATE'),
        inspectorText,
        optionalReportLine('Datum', round.inspection.reportDistributionDate ?? today),
      ]),
      updatedAt: null,
    },
  ]

  const defaultsWithModes: EbReportDraftSection[] = defaults.map((section) => ({
    ...section,
    contentMode: ebReportSectionContentMode(section.key),
  }))

  const defaultsByKey = new Map(defaultsWithModes.map((section) => [section.key, section]))
  const templateAlreadyCopied = Boolean(
    storedDraft.initializedAt && storedDraft.sourceSnapshot && storedDraft.sections.length > 0
  )
  const copiedTemplateSections = storedDraft.sections.map((existing) => {
    const current = defaultsByKey.get(existing.key)
    if (!current) return existing
    if (round.inspection.reportLockedAt && existing.contentMode !== current.contentMode) {
      return existing
    }
    if (existing.contentMode === current.contentMode) {
      if (current.contentMode === 'editable') return existing
      if (current.contentMode === 'mixed') {
        return mergeEbMixedReportSection(current, existing, storedDraft.updatedAt ?? now)
      }
    }
    return mergeEbStructuredReportSection(current, existing, storedDraft.updatedAt ?? now)
  })
  const initializedSections = defaultsWithModes.map((section) => {
    const existing = existingByKey.get(section.key)
    if (!existing) return section
    if (round.inspection.reportLockedAt && existing.contentMode !== section.contentMode) {
      return existing
    }
    if (existing.contentMode !== section.contentMode || section.contentMode === 'structured') {
      return mergeEbStructuredReportSection(section, existing, storedDraft.updatedAt ?? now)
    }
    if (section.contentMode === 'mixed') {
      return mergeEbMixedReportSection(section, existing, storedDraft.updatedAt ?? now)
    }
    return {
      ...section,
      status: existing.status,
      isRelevant: existing.isRelevant,
      relevanceOverridden: existing.relevanceOverridden,
      text: existing.text,
      updatedAt: existing.updatedAt ?? storedDraft.updatedAt ?? now,
    }
  })
  const defaultKeys = new Set(defaultsWithModes.map((section) => section.key))
  const additionalStoredSections = storedDraft.sections.filter(
    (section) => !defaultKeys.has(section.key)
  )

  return {
    schemaVersion: EB_REPORT_DRAFT_SCHEMA_VERSION,
    templateKey: storedDraft.templateKey,
    templateTitle: storedDraft.templateTitle,
    templateVersion: storedDraft.templateVersion,
    initializedAt: storedDraft.initializedAt,
    sourceSnapshot: storedDraft.sourceSnapshot,
    projectSourceRefreshBaseUpdatedAt: storedDraft.projectSourceRefreshBaseUpdatedAt,
    updatedAt: storedDraft.updatedAt,
    sections: input.materializeMissingSections === 'reuse'
      // Existing reused prose, inclusion choices and intentionally empty text
      // belong to this inspection and must not be reset during completion.
      ? [
          ...defaultsWithModes.map((section) => {
            const existing = existingByKey.get(section.key)
            if (!existing) return section
            // A frozen legacy source can still have a historical field-driven
            // mode. Make its inherited prose editable now, without allowing a
            // later generic mode migration to replace the copied narrative.
            return existing.contentMode === section.contentMode
              ? existing
              : { ...existing, contentMode: section.contentMode }
          }),
          ...additionalStoredSections,
        ]
      : input.materializeMissingSections === 'initialize'
        ? [...initializedSections, ...additionalStoredSections]
        : templateAlreadyCopied
        ? copiedTemplateSections
        : [...initializedSections, ...additionalStoredSections],
    noteHeadings: reconcileEbReportNoteHeadings(storedDraft.noteHeadings, round.notes),
  }
}

export async function saveEbReportDraft(
  input: SaveEbReportDraftInput,
  conflictRetryCount = 0
): Promise<EbReportDraft> {
  await assertEbInspectionEditable(input)
  let now = new Date().toISOString()
  const hasSectionsPayload = Array.isArray(input.sections)
  const hasNoteHeadingsPayload = Array.isArray(input.noteHeadings)
  const hasExpectedUpdatedAt = Object.prototype.hasOwnProperty.call(
    input,
    'expectedUpdatedAt'
  )
  if (!hasSectionsPayload && !hasNoteHeadingsPayload) {
    throw new Error('EB_REPORT_DRAFT_EMPTY')
  }
  if (hasNoteHeadingsPayload && !hasExpectedUpdatedAt) {
    throw new Error('EB_REPORT_DRAFT_VERSION_REQUIRED')
  }

  const requestedSections = (input.sections ?? [])
    .map(normalizeEbReportDraftSection)
    .filter((section): section is EbReportDraftSection => Boolean(section))
    .map((section) => ({ ...section, updatedAt: now }))
  if (requestedSections.length === 0 && !hasNoteHeadingsPayload) {
    throw new Error('EB_REPORT_DRAFT_EMPTY')
  }
  if ((input.sections?.length ?? 0) > 0 && requestedSections.length === 0) {
    throw new Error('EB_REPORT_DRAFT_EMPTY')
  }

  const requestedNoteHeadings = hasNoteHeadingsPayload
    ? normalizeEbReportNoteHeadings(input.noteHeadings)
    : null
  if (
    requestedNoteHeadings &&
    requestedNoteHeadings.length !== (input.noteHeadings?.length ?? 0)
  ) {
    throw new Error('EB_REPORT_NOTE_HEADINGS_INVALID')
  }

  const report = await getEbInspectionReport(input)
  const baseDraft = report.reportDraft
  const canRebaseAcrossSourceRefresh = canRebaseEbReportDraftAcrossSourceRefresh(
    baseDraft,
    input.expectedUpdatedAt
  )
  if (
    hasExpectedUpdatedAt &&
    !isSameTimestamp(baseDraft.updatedAt, input.expectedUpdatedAt) &&
    !canRebaseAcrossSourceRefresh
  ) {
    throw new Error('EB_REPORT_DRAFT_CONFLICT')
  }
  now = nextEbReportDraftUpdatedAt(baseDraft.updatedAt)
  const sectionsByKey = new Map(baseDraft.sections.map((section) => [section.key, section]))
  const sanitizedSections = requestedSections.filter((section) => {
    const existing = sectionsByKey.get(section.key)
    return Boolean(
      existing &&
        (existing.contentMode !== 'structured' || section.relevanceOverridden === true)
    )
  })
  if (requestedSections.length > 0 && sanitizedSections.length === 0) {
    throw new Error('EB_REPORT_DRAFT_EMPTY')
  }

  if (requestedNoteHeadings) {
    const noteIds = new Set(report.notes.map((note) => note.id))
    if (
      requestedNoteHeadings.some(
        (heading) => heading.beforeNoteId && !noteIds.has(heading.beforeNoteId)
      )
    ) {
      throw new Error('EB_REPORT_NOTE_HEADING_ANCHOR_INVALID')
    }
  }

  for (const requested of sanitizedSections) {
    const existing = sectionsByKey.get(requested.key)
    if (!existing) continue

    if (existing.contentMode === 'structured') {
      sectionsByKey.set(requested.key, {
        ...existing,
        status:
          requested.isRelevant
            ? existing.status === 'not_applicable'
              ? 'draft'
              : existing.status
            : 'not_applicable',
        isRelevant: requested.isRelevant,
        relevanceOverridden: true,
        updatedAt: now,
      })
      continue
    }

    if (existing.contentMode === 'mixed') {
      sectionsByKey.set(requested.key, {
        ...existing,
        status:
          requested.isRelevant
            ? existing.status === 'not_applicable'
              ? 'draft'
              : existing.status
            : 'not_applicable',
        isRelevant: requested.isRelevant,
        relevanceOverridden:
          requested.relevanceOverridden === true || existing.relevanceOverridden === true,
        text: requested.text,
        updatedAt: now,
      })
      continue
    }

    sectionsByKey.set(requested.key, {
      ...existing,
      status: requested.status,
      isRelevant: requested.isRelevant,
      relevanceOverridden:
        requested.relevanceOverridden === true || existing.relevanceOverridden === true,
      text: requested.text,
      updatedAt: now,
    })
  }

  const savedDraft: EbReportDraft = {
    ...baseDraft,
    updatedAt: now,
    sections: baseDraft.sections.map((section) => sectionsByKey.get(section.key) ?? section),
    noteHeadings: requestedNoteHeadings
      ? requestedNoteHeadings.map((heading) => ({ ...heading, updatedAt: now }))
      : baseDraft.noteHeadings,
  }

  try {
    return await writeEbReportDraft(input, savedDraft, {
      expectedUpdatedAt: baseDraft.updatedAt,
    })
  } catch (error) {
    if (
      error instanceof Error &&
      error.message === 'EB_REPORT_DRAFT_CONFLICT' &&
      conflictRetryCount < 2
    ) {
      // A project-source refresh can win the write race after the version was
      // checked above. Retry once so the rebase check against the fresh draft
      // can distinguish that safe case from an ordinary editor conflict.
      return saveEbReportDraft(input, conflictRetryCount + 1)
    }
    throw error
  }
}

type EbReportProjectSourceRefreshOptions = {
  /**
   * Rebuild structured report content even if the project-field snapshot has
   * not changed. Agreement document links live outside the project snapshot,
   * so they need this path after a link is saved.
   */
  forceContentRefresh?: boolean
}

export async function refreshEbReportProjectSource(
  input: Omit<SaveEbReportDraftInput, 'sections'>,
  options: EbReportProjectSourceRefreshOptions = {},
  conflictRetryCount = 0
): Promise<EbInspectionReport> {
  await assertEbInspectionEditable(input)
  const currentReport = await getEbInspectionReport(input)
  const liveRound = await getEbInspectionRound(input)
  const currentSnapshot = currentReport.reportDraft.sourceSnapshot
  if (!currentSnapshot) throw new Error('EB_REPORT_DRAFT_NOT_INITIALIZED')
  const projectSourceChanged = hasEbReportProjectSourceChanged(
    currentSnapshot.project,
    liveRound.project
  )
  if (!projectSourceChanged && !options.forceContentRefresh) {
    return currentReport
  }

  const now = nextEbReportDraftUpdatedAt(currentReport.reportDraft.updatedAt)
  const sourceSnapshot: EbReportSourceSnapshot = projectSourceChanged
    ? {
        ...currentSnapshot,
        capturedAt: now,
        project: createEbReportSourceSnapshot({
          project: liveRound.project,
          inspectorText: currentSnapshot.inspectorText,
          branding: currentSnapshot.branding,
          capturedAt: now,
        }).project,
      }
    : currentSnapshot
  const project = applyEbReportProjectSnapshot(liveRound.project, sourceSnapshot.project)
  const round: EbInspectionRound = { ...liveRound, project }
  const [participants, inspectionDocuments] = await Promise.all([
    listParticipantsForInspection(input),
    listEbInspectionDocuments(input),
  ])
  const refreshedDraft = buildEbReportDraft({
    round,
    participants: enrichParticipantsForReport(project, participants),
    attachments: round.projectAttachments,
    inspectionDocuments,
    inspectorText: sourceSnapshot.inspectorText,
    storedDraft: {
      ...currentReport.reportDraft,
      sourceSnapshot,
      projectSourceRefreshBaseUpdatedAt:
        currentReport.reportDraft.projectSourceRefreshBaseUpdatedAt ??
        currentReport.reportDraft.updatedAt,
      updatedAt: now,
    },
  })

  try {
    await writeEbReportDraft(input, refreshedDraft, {
      expectedUpdatedAt: currentReport.reportDraft.updatedAt,
      preserveProjectSourceRefreshBase: true,
    })
  } catch (error) {
    if (
      error instanceof Error &&
      error.message === 'EB_REPORT_DRAFT_CONFLICT' &&
      conflictRetryCount < 2
    ) {
      return refreshEbReportProjectSource(input, options, conflictRetryCount + 1)
    }
    throw error
  }
  return getEbInspectionReport(input)
}

/**
 * A project edit is the authoritative source for field-controlled report
 * content (for example agreement form and parties). Update existing, unlocked
 * report drafts immediately, but never create a draft merely because the
 * project was edited and never mutate a locked report revision.
 */
export async function refreshEbProjectReportSources(input: {
  orgId: string
  requestedByUserId: string
  project: EbProjectListItem
}, options: EbReportProjectSourceRefreshOptions = {}): Promise<EbProjectReportSourceRefreshResult> {
  const result: EbProjectReportSourceRefreshResult = {
    refreshedInspectionIds: [],
    skippedInspectionIds: [],
    failedInspectionIds: [],
  }

  const candidates = input.project.inspections.filter((inspection) => !inspection.reportLockedAt)
  const outcomes = await Promise.all(
    candidates.map(async (inspection) => {
      try {
        const draft = await fetchEbReportDraft({
          orgId: input.orgId,
          projectId: input.project.id,
          inspectionId: inspection.inspectionId,
        })
        // No report workspace has been opened yet, or it already reflects the
        // just-saved project. In both cases there is nothing to write.
        const projectSourceChanged =
          draft.sourceSnapshot &&
          hasEbReportProjectSourceChanged(draft.sourceSnapshot.project, input.project)
        if (!draft.initializedAt || !draft.sourceSnapshot || (!projectSourceChanged && !options.forceContentRefresh)) {
          return { inspectionId: inspection.inspectionId, outcome: 'skipped' as const }
        }

        await refreshEbReportProjectSource({
          orgId: input.orgId,
          requestedByUserId: input.requestedByUserId,
          projectId: input.project.id,
          inspectionId: inspection.inspectionId,
        }, options)
        return { inspectionId: inspection.inspectionId, outcome: 'refreshed' as const }
      } catch (error) {
        const message = error instanceof Error ? error.message : ''
        if (message === 'EB_REPORT_LOCKED') {
          return { inspectionId: inspection.inspectionId, outcome: 'skipped' as const }
        }
        return { inspectionId: inspection.inspectionId, outcome: 'failed' as const }
      }
    })
  )

  outcomes.forEach(({ inspectionId, outcome }) => {
    if (outcome === 'refreshed') result.refreshedInspectionIds.push(inspectionId)
    if (outcome === 'skipped') result.skippedInspectionIds.push(inspectionId)
    if (outcome === 'failed') result.failedInspectionIds.push(inspectionId)
  })

  return result
}

export async function refreshEbReportInspectorSource(
  input: Omit<SaveEbReportDraftInput, 'sections'>
): Promise<EbInspectionReport> {
  await assertEbInspectionEditable(input)
  const [currentReport, liveRound] = await Promise.all([
    getEbInspectionReport(input),
    getEbInspectionRound(input),
  ])
  const currentSnapshot = currentReport.reportDraft.sourceSnapshot
  if (!currentSnapshot) throw new Error('EB_REPORT_DRAFT_NOT_INITIALIZED')

  const inspectorSource = await loadEbInspectorReportSource({
    orgId: input.orgId,
    requestedByUserId: input.requestedByUserId,
    project: liveRound.project,
    inspection: liveRound.inspection,
  })
  const now = nextEbReportDraftUpdatedAt(currentReport.reportDraft.updatedAt)
  const sourceSnapshot: EbReportSourceSnapshot = {
    ...currentSnapshot,
    capturedAt: now,
    inspectorText: inspectorSource.inspectorText,
    branding: inspectorSource.branding,
  }
  const project = applyEbReportProjectSnapshot(liveRound.project, sourceSnapshot.project)
  const round: EbInspectionRound = { ...liveRound, project }
  const [participants, inspectionDocuments] = await Promise.all([
    listParticipantsForInspection(input),
    listEbInspectionDocuments(input),
  ])
  const refreshedDraft = buildEbReportDraft({
    round,
    participants: enrichParticipantsForReport(project, participants),
    attachments: round.projectAttachments,
    inspectionDocuments,
    inspectorText: sourceSnapshot.inspectorText,
    storedDraft: {
      ...currentReport.reportDraft,
      sourceSnapshot,
      updatedAt: now,
    },
  })

  await writeEbReportDraft(input, refreshedDraft, {
    expectedUpdatedAt: currentReport.reportDraft.updatedAt,
  })
  return getEbInspectionReport(input)
}

export async function resetEbReportDraftSection(input: Omit<SaveEbReportDraftInput, 'sections'> & {
  sectionKey: string
}): Promise<EbReportDraft> {
  await assertEbInspectionEditable(input)
  const report = await getEbInspectionReport(input)
  const currentSection = report.reportDraft.sections.find((section) => section.key === input.sectionKey)
  if (!currentSection || currentSection.contentMode === 'structured') {
    throw new Error('EB_REPORT_SECTION_NOT_EDITABLE')
  }

  const now = nextEbReportDraftUpdatedAt(report.reportDraft.updatedAt)
  const draftWithoutSection: EbReportDraft = {
    ...report.reportDraft,
    sections: report.reportDraft.sections.filter((section) => section.key !== input.sectionKey),
  }
  const defaults = buildEbReportDraft({
    round: report,
    participants: report.participants,
    attachments: report.projectAttachments,
    inspectionDocuments: report.inspectionDocuments,
    inspectorText: report.reportDraft.sourceSnapshot?.inspectorText ?? '',
    storedDraft: {
      ...draftWithoutSection,
      initializedAt: null,
      sourceSnapshot: null,
    },
  })
  const defaultSection = defaults.sections.find((section) => section.key === input.sectionKey)
  if (!defaultSection) throw new Error('EB_REPORT_SECTION_NOT_FOUND')

  const savedDraft: EbReportDraft = {
    ...report.reportDraft,
    updatedAt: now,
    sections: report.reportDraft.sections.map((section) =>
      section.key === input.sectionKey ? { ...defaultSection, updatedAt: now } : section
    ),
  }
  return writeEbReportDraft(input, savedDraft, {
    expectedUpdatedAt: report.reportDraft.updatedAt,
  })
}

async function listParticipantsForInspection(input: {
  orgId: string
  projectId: string
  inspectionId: string
}) {
  const admin = createSupabaseAdminClient()
  const baseSelect = 'id,role_label,company_name,person_name,email,phone,receives_invitation,sort_order'
  const withAttendanceSelect =
    'id,role_label,company_name,person_name,email,phone,receives_invitation,attended,receives_report,represents_party_key,can_represent_party,sort_order'
  const { data, error } = await admin
    .from('eb_participants')
    .select(withAttendanceSelect)
    .eq('org_id', input.orgId)
    .eq('eb_project_id', input.projectId)
    .eq('inspection_id', input.inspectionId)
    .order('sort_order', { ascending: true })

  if (error) {
    if (isMissingColumnError(error)) {
      const fallback = await admin
        .from('eb_participants')
        .select(baseSelect)
        .eq('org_id', input.orgId)
        .eq('eb_project_id', input.projectId)
        .eq('inspection_id', input.inspectionId)
        .order('sort_order', { ascending: true })

      if (fallback.error) {
        throw new Error(fallback.error.message ?? 'Kunde inte hämta deltagare.')
      }
      return ((fallback.data ?? []) as EbParticipantRow[]).map(mapParticipant)
    }
    throw new Error(error.message ?? 'Kunde inte hämta deltagare.')
  }

  const rows = (data ?? []) as EbParticipantRow[]
  return rows.map(mapParticipant)
}

function buildInvitationSubject(input: {
  project: EbProjectListItem
  inspection: EbInspectionSummary
  detail: EbInvitationDetailRow
}) {
  const existingSubject = normalizeText(input.detail.invitation_subject)
  if (existingSubject) return existingSubject

  return `Kallelse till ${input.inspection.variantLabel} - ${input.project.title}`
}

function buildInvitationBody(input: {
  project: EbProjectListItem
  inspection: EbInspectionSummary
  detail: EbInvitationDetailRow
  inspector: ProfileContactRow | null
}) {
  const existingBody = normalizeText(input.detail.invitation_body)
  if (existingBody) return existingBody

  const address = [input.project.address, input.project.postalCode, input.project.city]
    .filter(Boolean)
    .join(', ')
  const inspectorName = normalizeText(input.inspector?.full_name) ?? 'Besiktningsmannen'
  const inspectorEmail = normalizeText(input.inspector?.email)
  const contactLine = inspectorEmail ? `${inspectorName}, ${inspectorEmail}` : inspectorName

  return [
    'Hej,',
    '',
    `Härmed kallas ni till ${input.inspection.variantLabel.toLowerCase()}.`,
    '',
    `Entreprenad: ${input.project.contractName ?? input.project.title}`,
    `Fastighet/adress: ${address || input.project.propertyDesignation || input.project.brfApartmentNumber || 'Ej satt'}`,
    `Beställare: ${input.project.clientName ?? 'Ej satt'}`,
    `Entreprenör: ${input.project.contractorName ?? 'Ej satt'}`,
    `Datum: ${formatSwedishDate(input.inspection.date)}`,
    `Tid: ${formatTime(input.inspection.inspectionTime)}`,
    `Samlingsplats: ${input.detail.meeting_place ?? 'Ej satt'}`,
    `Startmöte: ${formatTime(input.detail.start_meeting_time)}`,
    `Slutmöte: ${formatTime(input.detail.final_meeting_time)}`,
    '',
    'Om tiden inte fungerar, kontakta besiktningsmannen direkt.',
    '',
    'Med vänlig hälsning',
    contactLine,
    'BesiktApp',
  ].join('\n')
}

async function getProfileContact(profileId: string) {
  const admin = createSupabaseAdminClient()
  const selectAttempts = [
    'id,full_name,email,phone,company_name,company_orgno,company_address,company_postal_code,company_city,avatar_path,logo_path,logo_url,signature_path,signature_url,certification_number',
    'id,full_name,email,avatar_path,logo_path,logo_url,signature_path,signature_url,certification_number',
    'id,full_name,email,phone,company_name,company_orgno,company_address,company_postal_code,company_city,avatar_path,logo_path,logo_url,signature_path,certification_number',
    'id,full_name,email,avatar_path,logo_path,logo_url,signature_path,certification_number',
    'id,full_name,email,phone,company_name,company_orgno,company_address,company_postal_code,company_city,avatar_path,logo_path,logo_url,signature_path',
    'id,full_name,email,avatar_path,logo_path,logo_url,signature_path',
    'id,full_name,email,avatar_path,logo_path,logo_url,certification_number',
    'id,full_name,email,avatar_path,logo_path,logo_url',
    'id,full_name,email,avatar_path,logo_path',
    'id,full_name,email',
  ]

  for (const select of selectAttempts) {
    const { data, error } = await admin
      .from('profiles')
      .select(select)
      .eq('id', profileId)
      .maybeSingle()

    if (error) {
      if (isMissingColumnError(error)) continue
      throw new Error(error.message ?? 'Kunde inte hämta besiktningsman.')
    }

    const row = (data ?? null) as Partial<ProfileContactRow> | null
    if (!row) return null
    if (!row.id) return null

    return {
      id: row.id,
      full_name: row.full_name ?? null,
      email: row.email ?? null,
      phone: row.phone ?? null,
      company_name: row.company_name ?? null,
      company_orgno: row.company_orgno ?? null,
      company_address: row.company_address ?? null,
      company_postal_code: row.company_postal_code ?? null,
      company_city: row.company_city ?? null,
      certification_number: row.certification_number ?? null,
      avatar_path: row.avatar_path ?? null,
      logo_path: row.logo_path ?? null,
      logo_url: row.logo_url ?? null,
      signature_path: row.signature_path ?? null,
      signature_url: row.signature_url ?? null,
    }
  }

  throw new Error('Kunde inte hämta besiktningsman.')
}

async function buildInspectorReportText(input: {
  orgId: string
  profileId: string
  inspector?: ProfileContactRow | null
}) {
  const admin = createSupabaseAdminClient()
  const inspector = input.inspector ?? (await getProfileContact(input.profileId))
  const { summary } = await resolveInspectorCertificationSummary(admin, {
    orgId: input.orgId,
    profileId: input.profileId,
    legacy: {
      certification_number: inspector?.certification_number ?? null,
    },
  })
  const certificationName = isObCertificationText(summary.status_name) ? null : summary.status_name
  const membershipName = isObCertificationText(summary.membership_name) ? null : summary.membership_name
  const credentialRows = formatCertificationDisplayLines(
    ebRelevantCertificationItems(summary.all_selected_items)
  ).map((line) => reportLine('Licens/medlemskap', line))
  const fallbackCredentialRows = [
    certificationName ? reportLine('Certifiering', certificationName) : null,
    certificationName && summary.certification_number
      ? reportLine('Certifikatnummer', summary.certification_number)
      : null,
    membershipName ? reportLine('Medlemskap', membershipName) : null,
    membershipName && summary.membership_number ? reportLine('Medlemsnummer', summary.membership_number) : null,
  ]

  return [
    inspector?.full_name ? reportLine('Besiktningsman', inspector.full_name) : null,
    inspector?.company_name ? reportLine('Företag', inspector.company_name) : null,
    inspector?.company_orgno ? reportLine('Org.nr', inspector.company_orgno) : null,
    inspector?.company_address ? reportLine('Adress', inspector.company_address) : null,
    inspector?.company_postal_code || inspector?.company_city
      ? reportLine(
          'Postadress',
          [inspector.company_postal_code, inspector.company_city]
            .map((part) => normalizeText(part))
            .filter(Boolean)
            .join(' ')
        )
      : null,
    inspector?.phone ? reportLine('Telefon', inspector.phone) : null,
    inspector?.email ? reportLine('E-post', inspector.email) : null,
    ...(credentialRows.length > 0 ? credentialRows : fallbackCredentialRows),
  ]
    .map(normalizeText)
    .filter(Boolean)
    .join('\n')
}

export async function getEbInvitationContext(input: {
  orgId: string
  requestedByUserId: string
  projectId: string
  inspectionId: string
}): Promise<EbInvitationContext> {
  const project = await getEbProjectById({
    orgId: input.orgId,
    projectId: input.projectId,
  })

  if (!project) {
    throw new Error('EB_PROJECT_NOT_FOUND')
  }

  const inspection = project.inspections.find((item) => item.inspectionId === input.inspectionId)
  if (!inspection) {
    throw new Error('EB_INSPECTION_NOT_FOUND')
  }

  const detail = await getEbInspectionDetail(input)
  if (!detail) {
    throw new Error('EB_INSPECTION_NOT_FOUND')
  }

  const inspector = await getProfileContact(input.requestedByUserId)
  const participants = await listParticipantsForInspection(input)
  const resolvedParticipants = enrichParticipantsForReport(project, participants)

  return {
    project,
    inspection,
    participants: resolvedParticipants,
    subject: buildInvitationSubject({ project, inspection, detail }),
    body: buildInvitationBody({ project, inspection, detail, inspector }),
  }
}

function normalizeParticipantInput(
  participant: EbInvitationParticipantInput,
  index: number
): EbInvitationParticipant {
  return {
    id: normalizeText(participant.id) ?? null,
    roleLabel: normalizeText(participant.roleLabel),
    companyName: normalizeText(participant.companyName),
    personName: normalizeText(participant.personName),
    email: normalizeEmail(participant.email),
    phone: normalizeText(participant.phone),
    receivesInvitation: Boolean(participant.receivesInvitation),
    attended: Boolean(participant.attended),
    receivesReport: participant.receivesReport !== false,
    representsPartyKey: normalizePartyKey(participant.representsPartyKey),
    canRepresentParty: Boolean(participant.canRepresentParty),
    sortOrder: participant.sortOrder ?? (index + 1) * 100,
  }
}

function participantHasContent(participant: EbInvitationParticipant) {
  return Boolean(
    participant.roleLabel ||
      participant.companyName ||
      participant.personName ||
      participant.email ||
      participant.phone
  )
}

export function isEbInvitationParticipantDraftInput(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  const textKeys = ['id', 'roleLabel', 'companyName', 'personName', 'email', 'phone']
  if (textKeys.some((key) => record[key] != null && typeof record[key] !== 'string')) return false
  const booleanKeys = ['receivesInvitation', 'attended', 'receivesReport', 'canRepresentParty']
  if (booleanKeys.some((key) => record[key] !== undefined && typeof record[key] !== 'boolean')) {
    return false
  }
  if (record.sortOrder != null && (typeof record.sortOrder !== 'number' || !Number.isFinite(record.sortOrder))) {
    return false
  }
  if (
    record.representsPartyKey != null &&
    (typeof record.representsPartyKey !== 'string' ||
      (record.representsPartyKey.trim() !== '' && !normalizePartyKey(record.representsPartyKey)))
  ) {
    return false
  }
  // A newly added form row may still be blank while autosave runs. Recognize
  // its fields, then let the existing content filter omit that empty row.
  return textKeys.slice(1).some((key) => Object.prototype.hasOwnProperty.call(record, key))
}

async function replaceInspectionParticipants(input: {
  orgId: string
  projectId: string
  inspectionId: string
  participants: EbInvitationParticipant[]
}) {
  const admin = createSupabaseAdminClient()

  const { error: deleteError } = await admin
    .from('eb_participants')
    .delete()
    .eq('org_id', input.orgId)
    .eq('eb_project_id', input.projectId)
    .eq('inspection_id', input.inspectionId)

  if (deleteError) {
    throw new Error(deleteError.message ?? 'Kunde inte uppdatera deltagare.')
  }

  const rows = input.participants.filter(participantHasContent)
  if (rows.length === 0) return

  const { error: insertError } = await admin.from('eb_participants').insert(
    rows.map((participant, index) => ({
      org_id: input.orgId,
      eb_project_id: input.projectId,
      inspection_id: input.inspectionId,
      role_label: participant.roleLabel,
      company_name: participant.companyName,
      person_name: participant.personName,
      email: participant.email,
      phone: participant.phone,
      receives_invitation: participant.receivesInvitation,
      attended: participant.attended,
      receives_report: participant.receivesReport,
      represents_party_key: participant.representsPartyKey,
      can_represent_party: participant.canRepresentParty,
      sort_order: participant.sortOrder || (index + 1) * 100,
    }))
  )

  if (insertError) {
    throw new Error(insertError.message ?? 'Kunde inte spara deltagare.')
  }
}

function resolveRecipientName(participant: EbInvitationParticipant) {
  return (
    normalizeText(participant.personName) ??
    normalizeText(participant.companyName) ??
    normalizeText(participant.roleLabel) ??
    'Mottagare'
  )
}

export async function sendEbInvitation(input: SendEbInvitationInput): Promise<SendEbInvitationResult> {
  await assertEbInspectionEditable(input)
  await getEbInvitationContext(input)
  const subject = normalizeText(input.subject)
  const body = normalizeText(input.body)

  if (!subject) {
    throw new Error('INVITATION_SUBJECT_REQUIRED')
  }
  if (!body) {
    throw new Error('INVITATION_BODY_REQUIRED')
  }

  const participants = input.participants.map(normalizeParticipantInput).filter(participantHasContent)
  const recipients = participants.filter(
    (participant) => participant.receivesInvitation && Boolean(participant.email)
  )

  if (recipients.length === 0) {
    throw new Error('INVITATION_RECIPIENT_REQUIRED')
  }

  await replaceInspectionParticipants({
    orgId: input.orgId,
    projectId: input.projectId,
    inspectionId: input.inspectionId,
    participants,
  })

  const admin = createSupabaseAdminClient()
  const fromAddress = getMailFromAddress()
  const inspector = await getProfileContact(input.requestedByUserId)
  const replyTo = normalizeEmail(inspector?.email)
  const sentMessageIds: string[] = []
  const failures: string[] = []

  for (const recipient of recipients) {
    const recipientEmail = recipient.email
    if (!recipientEmail) continue

    const { data: messageData, error: messageError } = await admin
      .from('outbound_messages')
      .insert({
        org_id: input.orgId,
        inspection_id: input.inspectionId,
        eb_project_id: input.projectId,
        channel: 'email',
        recipient_email: recipientEmail,
        subject,
        template_key: 'eb_invitation',
        status: 'pending',
        created_by: input.requestedByUserId,
        reply_to_email: replyTo,
      })
      .select('id')
      .single()

    if (messageError || !messageData) {
      failures.push(`${resolveRecipientName(recipient)}: kunde inte skapa mejllogg`)
      continue
    }

    const messageId = String(messageData.id)

    try {
      const sendResult = await sendAssignmentEmail({
        to: recipientEmail,
        from: fromAddress,
        replyTo,
        subject,
        html: textToHtml(body),
        text: body,
      })

      await admin
        .from('outbound_messages')
        .update({
          status: 'sent',
          provider: sendResult.provider,
          provider_message_id: sendResult.providerMessageId,
          sent_at: new Date().toISOString(),
        })
        .eq('id', messageId)

      sentMessageIds.push(messageId)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Okänt fel vid mejlutskick.'
      await admin
        .from('outbound_messages')
        .update({
          status: 'failed',
          error_message: message,
        })
        .eq('id', messageId)

      failures.push(`${resolveRecipientName(recipient)}: ${message}`)
    }
  }

  if (failures.length > 0) {
    throw new Error(`INVITATION_SEND_FAILED:${failures.join(' | ')}`)
  }

  const now = new Date().toISOString()
  const { error: detailUpdateError } = await admin
    .from('eb_inspection_details')
    .update({
      invitation_sent_at: now,
      invitation_sent_by: input.requestedByUserId,
      invitation_message_id: sentMessageIds[0] ?? null,
      invitation_method: 'E-post',
      invitation_date: now.slice(0, 10),
      invitation_subject: subject,
      invitation_body: body,
    })
    .eq('org_id', input.orgId)
    .eq('eb_project_id', input.projectId)
    .eq('inspection_id', input.inspectionId)

  if (detailUpdateError) {
    throw new Error(detailUpdateError.message ?? 'Kallelsen skickades men kunde inte sparas på besiktningen.')
  }

  const updatedProject = await getEbProjectById({
    orgId: input.orgId,
    projectId: input.projectId,
  })

  if (!updatedProject) {
    throw new Error('Kallelsen skickades men projektet kunde inte läsas tillbaka.')
  }

  return {
    sentCount: sentMessageIds.length,
    project: updatedProject,
  }
}

export async function saveEbInvitationDraft(input: SaveEbInvitationDraftInput): Promise<EbInvitationContext> {
  await assertEbInspectionEditable(input)
  if (
    !Array.isArray(input.participants) ||
    input.participants.some((participant) => !isEbInvitationParticipantDraftInput(participant))
  ) {
    throw new Error('INVITATION_PARTICIPANTS_INVALID')
  }
  const participants = input.participants.map(normalizeParticipantInput).filter(participantHasContent)

  const emailUpdate: { invitation_subject?: string | null; invitation_body?: string | null } = {}
  if (input.subject !== undefined) {
    if (input.subject !== null && typeof input.subject !== 'string') {
      throw new Error('INVITATION_DRAFT_INVALID')
    }
    emailUpdate.invitation_subject = normalizeText(input.subject)
  }
  if (input.body !== undefined) {
    if (input.body !== null && typeof input.body !== 'string') {
      throw new Error('INVITATION_DRAFT_INVALID')
    }
    emailUpdate.invitation_body = normalizeText(input.body)
  }

  await replaceInspectionParticipants({
    orgId: input.orgId,
    projectId: input.projectId,
    inspectionId: input.inspectionId,
    participants,
  })

  // A participant-only save must not read and then write back email fields:
  // they may be NULL, or a newer invitation may be saved concurrently.
  if (Object.keys(emailUpdate).length > 0) {
    const admin = createSupabaseAdminClient()
    const { error } = await admin
      .from('eb_inspection_details')
      .update(emailUpdate)
      .eq('org_id', input.orgId)
      .eq('eb_project_id', input.projectId)
      .eq('inspection_id', input.inspectionId)

    if (error) {
      throw new Error(error.message ?? 'Kunde inte spara kallelse och deltagare.')
    }
  }

  return getEbInvitationContext(input)
}
