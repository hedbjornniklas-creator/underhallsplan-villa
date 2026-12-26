import type {
  TuPrintHeader,
  TuPrintImage,
  TuPrintMetaRow,
  TuPrintPagedDocumentProps,
  TuPrintPartiesSection,
  TuPrintSection,
  TuPrintSignature,
} from '@/components/tu/TuPrintPagedDocument'
import {
  resolveTuReportDocumentTitle,
  resolveTuReportProjectType,
  resolveTuReportSectionTitle,
} from '@/lib/tu/reportTemplates'
import type { TuObservation } from '@/lib/tu/evidence'
import { resolveTuPrintImageCaption } from '@/lib/tu/imageAppendix'
import { resolveTuInlineImages } from '@/lib/tu/inlineImages'
import { normalizeTuOrdererRole } from '@/lib/tu/customerRole'
import { readTuCustomer, TU_CUSTOMER_LABELS } from '@/lib/tu/customer'
import { formatTuMeasurementAssessment, formatTuMeasurementResult } from '@/lib/tu/measurementConfig'
import type { TuInvestigationDetails, TuInvestigationImage } from '@/lib/tu/server'

const EMPTY_PRINT_VALUES = new Set(['-', '--', 'ej angivet', 'ej angivet.'])
const PARTY_HEADINGS = new Set(['Uppdragsgivare', 'Besiktningsman'])

export type TuPrintPayload = Pick<
  TuPrintPagedDocumentProps,
  | 'companyLogoUrl'
  | 'companyLogoAlt'
  | 'header'
  | 'coverTitle'
  | 'coverImage'
  | 'parties'
  | 'metaRows'
  | 'objectRows'
  | 'sections'
  | 'signature'
  | 'appendixImages'
  | 'footer'
>

export type TuReportSnapshotPayloadV1 = {
  schema: 'tu_report_snapshot_v1'
  module: 'TU'
  inspectionId: string
  createdAt: string
  report: TuPrintPayload
  deliveryDocuments?: TuReportDeliveryDocument[]
  meta: {
    assignmentNumber: string | null
    propertyAddress: string | null
    reportDate: string
    customerName: string | null
    finalizationReview?: {
      analysisStaleAt: string
      staleAnalysisAcknowledgedAt: string
      staleAnalysisAcknowledgedBy: string
    }
  }
}

export type TuReportDeliveryDocument = {
  id: string
  storageBucket: string
  filePath: string
  fileName: string | null
  title: string | null
  contentType: string | null
  fileSizeBytes: number | null
  createdAt: string | null
}

function compact(parts: Array<string | null | undefined>) {
  const filtered = parts.map((part) => part?.trim()).filter(Boolean)
  return filtered.length > 0 ? filtered.join(', ') : null
}

function formatReportDate(value: Date) {
  return value.toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' })
}

function formatReportDateLong(value: Date) {
  return value.toLocaleDateString('sv-SE', {
    timeZone: 'Europe/Stockholm',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })
}

function formatInspectionDate(value: string | null | undefined) {
  const normalized = normalizePrintableText(value)
  if (!normalized) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(normalized)) return normalized

  const parsed = new Date(normalized)
  if (Number.isNaN(parsed.getTime())) return normalized

  return parsed.toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' })
}

function formatInspectionTime(value: string | null | undefined) {
  const normalized = normalizePrintableText(value)
  if (!normalized) return null

  const match = normalized.match(/^(\d{2}):(\d{2})/)
  return match ? `${match[1]}:${match[2]}` : normalized
}

function normalizePrintableText(value: string | null | undefined) {
  const lines = String(value ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => !EMPTY_PRINT_VALUES.has(line.trim().toLowerCase()))

  return lines.join('\n').trim()
}

function normalizeAssignmentPartiesText(value: string) {
  const cleaned = normalizePrintableText(value)
  if (!cleaned) return ''

  const lines = cleaned.split('\n')
  const segments: string[] = []
  let currentHeading: string | null = null
  let currentRows: string[] = []
  const standaloneRows: string[] = []

  const flush = () => {
    if (!currentHeading) return
    const rows = currentRows.map((line) => line.trim()).filter(Boolean)
    if (rows.length > 0) {
      segments.push([currentHeading, ...rows].join('\n'))
    }
    currentHeading = null
    currentRows = []
  }

  for (const line of lines) {
    const trimmed = line.trim()
    if (PARTY_HEADINGS.has(trimmed)) {
      flush()
      currentHeading = trimmed
      continue
    }
    if (currentHeading) {
      currentRows.push(line)
    } else if (trimmed) {
      standaloneRows.push(line)
    }
  }
  flush()

  return [...standaloneRows, ...segments].join('\n\n').trim()
}

function normalizeSectionText(key: string, text: string) {
  return key === 'assignment_parties'
    ? normalizeAssignmentPartiesText(text)
    : normalizePrintableText(text)
}

export function buildTuMeasurementPrintSection(observations: TuObservation[]): TuPrintSection | null {
  const measurementRows = observations
    .filter((observation) => observation.reviewStatus === 'reviewed' && observation.includeInReport)
    .flatMap((observation) => observation.measurements.map((measurement) => ({
      id: `measurement-${measurement.id}`,
      location: normalizePrintableText(measurement.location) || normalizePrintableText(observation.location),
      measurementType: normalizePrintableText(measurement.measurementType),
      result: formatTuMeasurementResult(measurement),
      assessment: formatTuMeasurementAssessment(measurement),
      method: normalizePrintableText(measurement.method),
      instrument: normalizePrintableText(measurement.instrument),
      note: normalizePrintableText(measurement.note),
    })))
  if (measurementRows.length === 0) return null
  return {
    id: 'structured-measurements',
    key: 'measurements',
    title: 'Mätningar',
    text: '',
    measurements: measurementRows,
  }
}

export function insertTuMeasurementPrintSection(
  sections: TuPrintSection[],
  measurementSection: TuPrintSection | null
) {
  if (!measurementSection || sections.some((section) => /mätning/i.test(section.key))) return sections
  const next = [...sections]
  let resultIndex = -1
  next.forEach((section, index) => {
    if (section.key === 'observed_execution' || /(?:result|observation|iakttag)/i.test(section.key)) {
      resultIndex = index
    }
  })
  if (resultIndex >= 0) {
    next.splice(resultIndex + 1, 0, measurementSection)
    return next
  }
  const assessmentIndex = next.findIndex((section) => (
    /(?:assessment|recommended|closing)/i.test(section.key)
  ))
  next.splice(assessmentIndex >= 0 ? assessmentIndex : next.length, 0, measurementSection)
  return next
}

function toPrintRow(label: string, value: string | null | undefined): TuPrintMetaRow | null {
  const normalized = normalizePrintableText(value)
  return normalized ? { label, value: normalized } : null
}

type AssignmentPartiesFields = {
  customerName?: string | null
  customerRole?: string | null
  customerPhone?: string | null
  customerEmail?: string | null
  customerAttendees?: string | null
  propertyOwnerName?: string | null
  inspectorName?: string | null
  inspectorMembershipNumber?: string | null
  inspectorPhone?: string | null
  inspectorEmail?: string | null
  hasCustomerRows: boolean
  hasInspectorRows: boolean
}

function parseAssignmentPartiesFields(value: string | null | undefined): AssignmentPartiesFields {
  const parsed: AssignmentPartiesFields = {
    hasCustomerRows: false,
    hasInspectorRows: false,
  }
  const text = normalizeAssignmentPartiesText(value ?? '')
  let activeBlock: 'customer' | 'inspector' | null = null

  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim()
    if (!line) continue

    const normalizedHeading = line.toLowerCase()
    if (normalizedHeading === 'uppdragsgivare') {
      activeBlock = 'customer'
      continue
    }
    if (normalizedHeading === 'besiktningsman') {
      activeBlock = 'inspector'
      continue
    }

    const separatorIndex = line.indexOf(':')
    if (!activeBlock || separatorIndex < 0) continue

    const label = line.slice(0, separatorIndex).trim().toLowerCase()
    const fieldValue = normalizePrintableText(line.slice(separatorIndex + 1))
    if (!fieldValue) continue

    if (activeBlock === 'customer') {
      parsed.hasCustomerRows = true
      if (label === 'namn') parsed.customerName = fieldValue
      if (label === 'roll/beställartyp' || label === 'roll' || label === 'beställartyp') {
        parsed.customerRole = fieldValue
      }
      if (label === 'telefon') parsed.customerPhone = fieldValue
      if (label === 'e-post' || label === 'e.post' || label === 'e-mail' || label === 'email') {
        parsed.customerEmail = fieldValue
      }
      if (label === 'närvarande') parsed.customerAttendees = fieldValue
      if (label === 'fastighetsägare') parsed.propertyOwnerName = fieldValue
    }

    if (activeBlock === 'inspector') {
      parsed.hasInspectorRows = true
      if (label === 'namn') parsed.inspectorName = fieldValue
      if (label === 'medlemsnummer') parsed.inspectorMembershipNumber = fieldValue
      if (label === 'telefon') parsed.inspectorPhone = fieldValue
      if (label === 'e-post' || label === 'e.post' || label === 'e-mail' || label === 'email') {
        parsed.inspectorEmail = fieldValue
      }
    }
  }

  return parsed
}

function buildPartiesSection(investigation: TuInvestigationDetails): TuPrintPartiesSection {
  const assignment = investigation.assignment
  const customer = readTuCustomer(investigation.tuCustomer)
    ?? readTuCustomer(assignment?.assignment_details?.tuCustomer)
  const inspector = investigation.inspector
  const assignmentPartiesText =
    investigation.reportDraft.sections.find((section) => section.key === 'assignment_parties')?.text ?? ''
  const assignmentParties = parseAssignmentPartiesFields(assignmentPartiesText)
  const customerName =
    assignmentParties.customerName ?? assignment?.customer_name ?? investigation.inspection.customer_name
  const customerRole =
    normalizeTuOrdererRole(assignmentParties.customerRole) ??
    normalizeTuOrdererRole(assignment?.orderer_role)
  const customerPhone =
    assignmentParties.customerPhone ?? assignment?.customer_phone ?? investigation.inspection.customer_phone
  const customerEmail =
    assignmentParties.customerEmail ?? assignment?.customer_email ?? investigation.inspection.customer_email
  const customerAttendees = assignmentParties.customerAttendees
  const propertyOwnerName = assignmentParties.propertyOwnerName ?? assignment?.property_owner_name
  const address = investigation.property?.address ?? investigation.propertyAddress
  const postalCity = compact([
    investigation.property?.postal_code ?? assignment?.property_postal_code,
    investigation.property?.city ?? investigation.propertyCity ?? assignment?.property_city,
  ])
  const cadastralOrApartment =
    investigation.objectType === 'apartment'
      ? compact([
          investigation.brfName,
          investigation.apartmentNumber ? `Lgh ${investigation.apartmentNumber}` : null,
        ])
      : investigation.cadastralId
  const objectIdentifierLabel =
    investigation.objectType === 'apartment' ? 'BRF/lägenhet' : 'Fastighetsbeteckning'
  const inspectionDate = formatInspectionDate(investigation.inspection.date ?? assignment?.preferred_date)
  const inspectionTime = formatInspectionTime(assignment?.preferred_time ?? investigation.inspection.inspection_time)

  return {
    leftRows: [
      // Inspector identity is organization-managed. Never let a legacy or
      // manually edited draft override the exact organization card here.
      toPrintRow('Besiktningsman', inspector?.full_name),
      toPrintRow('Medlemsnummer SBR', inspector?.membership_number),
      toPrintRow('Telefon', inspector?.phone),
      toPrintRow('E-Post', inspector?.email),
      toPrintRow('Närvarande', customerAttendees),
      toPrintRow('Besiktningsdag', inspectionDate),
      toPrintRow('Klockslag', inspectionTime),
    ].filter((row): row is TuPrintMetaRow => Boolean(row)),
    rightRows: [
      toPrintRow('Uppdragsgivare', customerName),
      toPrintRow('Beställartyp', customer ? TU_CUSTOMER_LABELS[customer.kind] : null),
      toPrintRow('Org.nr', customer?.kind !== 'consumer' ? customer?.identityNumber : null),
      toPrintRow('Kontaktperson', customer?.contactName),
      toPrintRow('Kontaktpersonens roll', customer?.contactRole),
      toPrintRow(customer ? 'Roll' : 'Roll/beställartyp', customerRole),
      toPrintRow('Telefon', customerPhone),
      toPrintRow('E-post', customerEmail),
      toPrintRow('Fastighetsägare', propertyOwnerName),
      toPrintRow(objectIdentifierLabel, cadastralOrApartment),
      toPrintRow('Kommun', assignment?.property_municipality ?? investigation.property?.municipality),
      toPrintRow('Adress', address),
      toPrintRow('Postnummer, ort', postalCity),
    ].filter((row): row is TuPrintMetaRow => Boolean(row)),
  }
}

function buildFooter(investigation: TuInvestigationDetails) {
  const inspector = investigation.inspector
  const companyAddress = compact([
    inspector?.company_address,
    compact([inspector?.company_postal_code, inspector?.company_city]),
  ])
  const companyLines = [
    inspector?.company_name,
    inspector?.company_orgno ? `Org.nr ${inspector.company_orgno}` : null,
    companyAddress,
    ...String(inspector?.report_footer_text ?? '')
      .split(/\r?\n/u)
      .map((line) => normalizePrintableText(line))
      .filter(Boolean),
  ]
    .map((line) => normalizePrintableText(line))
    .filter(Boolean)
  const contactLines = [inspector?.phone, inspector?.email]
    .map((line) => normalizePrintableText(line))
    .filter(Boolean)

  return {
    companyLines,
    contactLines,
  }
}

function buildHeader(investigation: TuInvestigationDetails, reportDate: string): TuPrintHeader {
  const address = compact([
    investigation.property?.address ?? investigation.propertyAddress,
    investigation.property?.city ?? investigation.propertyCity,
  ])
  const apartmentIdentifier = compact([
    investigation.brfName,
    investigation.apartmentNumber ? `Lgh ${investigation.apartmentNumber}` : null,
  ])
  const objectIdentifier =
    investigation.objectType === 'apartment'
      ? apartmentIdentifier
      : normalizePrintableText(investigation.cadastralId)

  return {
    documentTitle: resolveTuReportDocumentTitle({
      templateKey: investigation.reportTemplateKey,
      storedTitle: normalizePrintableText(investigation.title),
    }),
    objectIdentifierLabel:
      investigation.objectType === 'apartment' ? 'Objekt, BRF/lägenhet' : 'Objekt, Fastighetsbeteckning',
    objectIdentifier: (objectIdentifier || address || '-').toLocaleUpperCase('sv-SE'),
    projectType: resolveTuReportProjectType({
      templateKey: investigation.reportTemplateKey,
      storedProjectType: normalizePrintableText(investigation.projectType),
    }),
    reportDate,
    address: address ?? '-',
    assignmentNumber: investigation.assignmentNumber ?? investigation.inspection.assignment_number ?? '-',
  }
}

function buildSignature(
  investigation: TuInvestigationDetails,
  reportDateLong: string
): TuPrintSignature | null {
  const inspector = investigation.inspector
  if (!inspector) return null

  const inspectorName = normalizePrintableText(inspector.full_name)
  const credentialLines = (inspector.certification_items ?? [])
    .map((item) => {
      const name = normalizePrintableText(item.name)
      if (!name) return null
      const number = normalizePrintableText(item.number_value)
      return number ? `${name} ${number}` : name
    })
    .filter((line): line is string => Boolean(line))

  const hasSignatureData =
    Boolean(inspectorName) ||
    Boolean(inspector.avatar_url) ||
    Boolean(inspector.signature_url) ||
    credentialLines.length > 0
  if (!hasSignatureData) return null

  const location = normalizePrintableText(inspector.company_city)
  const locationAndDate = location
    ? `${location}, den ${reportDateLong}`
    : `Den ${reportDateLong}`

  return {
    locationAndDate,
    inspectorName: inspectorName || 'Besiktningsman',
    avatarUrl: inspector.avatar_url ?? null,
    signatureUrl: inspector.signature_url ?? null,
    credentialLines,
  }
}

export function buildTuPrintPayload(input: {
  investigation: TuInvestigationDetails
  coverImages: TuInvestigationImage[]
  appendixImages: TuInvestigationImage[]
  inlineImageSources?: TuInvestigationImage[]
  observations?: TuObservation[]
  reportDate?: Date
}): TuPrintPayload {
  const reportDate = input.reportDate ?? new Date()
  const reportDateShort = formatReportDate(reportDate)
  const reportDateLong = formatReportDateLong(reportDate)
  const investigation = input.investigation
  const reportSections: TuPrintSection[] = investigation.reportDraft.sections
    .filter((section) => section.key !== 'assignment_parties' && section.key !== 'signature')
    .map((section) => ({
      id: section.id,
      key: section.key,
      title: resolveTuReportSectionTitle(investigation.reportTemplateKey, section),
      text: normalizeSectionText(section.key, section.text),
      ...(section.inlineImages?.length ? { inlineImages: resolveTuInlineImages(section.inlineImages, input.inlineImageSources ?? []) } : {}),
      subsections: (section.subsections ?? [])
        .map((subsection) => ({
          id: subsection.id,
          title: normalizePrintableText(subsection.title),
          text: normalizePrintableText(subsection.text),
          ...(subsection.inlineImages?.length ? { inlineImages: resolveTuInlineImages(subsection.inlineImages, input.inlineImageSources ?? []) } : {}),
        }))
        .filter((subsection) => Boolean(subsection.title && (subsection.text || subsection.inlineImages?.length))),
    }))
    .filter((section) => Boolean(section.text || section.inlineImages?.length || (section.subsections && section.subsections.length > 0)))
  const printableSections = insertTuMeasurementPrintSection(
    reportSections,
    buildTuMeasurementPrintSection(input.observations ?? [])
  )
  const appendixImages: TuPrintImage[] = input.appendixImages.map((image, index) => ({
    id: image.id,
    src: image.publicUrl,
    caption: resolveTuPrintImageCaption(image, index),
  }))
  const coverImageSource = input.coverImages[0] ?? null
  const coverImage: TuPrintImage | null = coverImageSource
    ? {
        id: coverImageSource.id,
        src: coverImageSource.publicUrl,
        caption: coverImageSource.caption?.trim() || 'Omslagsbild',
      }
    : null

  return {
    companyLogoUrl: investigation.inspector?.logo_url ?? null,
    companyLogoAlt: investigation.inspector?.company_name ?? 'Besiktningsbolag',
    header: buildHeader(investigation, reportDateShort),
    coverTitle: resolveTuReportDocumentTitle({
      templateKey: investigation.reportTemplateKey,
      storedTitle: normalizePrintableText(investigation.title),
    }),
    coverImage,
    parties: buildPartiesSection(investigation),
    metaRows: [],
    objectRows: [],
    sections: printableSections,
    signature: buildSignature(investigation, reportDateLong),
    appendixImages,
    footer: buildFooter(investigation),
  }
}

export function createTuReportSnapshotPayloadV1(input: {
  investigation: TuInvestigationDetails
  coverImages: TuInvestigationImage[]
  appendixImages: TuInvestigationImage[]
  inlineImageSources?: TuInvestigationImage[]
  observations?: TuObservation[]
  deliveryDocuments?: TuReportDeliveryDocument[]
  createdAt?: Date
}): TuReportSnapshotPayloadV1 {
  const createdAt = input.createdAt ?? new Date()
  const report = buildTuPrintPayload({
    investigation: input.investigation,
    coverImages: input.coverImages,
    inlineImageSources: input.inlineImageSources,
    appendixImages: input.appendixImages,
    observations: input.observations,
    reportDate: createdAt,
  })

  return {
    schema: 'tu_report_snapshot_v1',
    module: 'TU',
    inspectionId: input.investigation.inspectionId,
    createdAt: createdAt.toISOString(),
    report,
    deliveryDocuments: input.deliveryDocuments ?? [],
    meta: {
      assignmentNumber:
        input.investigation.assignmentNumber ?? input.investigation.inspection.assignment_number ?? null,
      propertyAddress:
        input.investigation.property?.address ?? input.investigation.propertyAddress ?? null,
      reportDate: report.header.reportDate,
      customerName:
        input.investigation.assignment?.customer_name ??
        input.investigation.inspection.customer_name ??
        null,
    },
  }
}

export function isTuReportSnapshotPayloadV1(value: unknown): value is TuReportSnapshotPayloadV1 {
  if (!value || typeof value !== 'object') return false
  const payload = value as Partial<TuReportSnapshotPayloadV1>
  return payload.schema === 'tu_report_snapshot_v1' && payload.module === 'TU' && Boolean(payload.report)
}

export function getTuSnapshotEmailMeta(snapshot: TuReportSnapshotPayloadV1) {
  return {
    assignmentNumber: snapshot.meta.assignmentNumber,
    propertyAddress: snapshot.meta.propertyAddress ?? snapshot.report.header.address,
    reportDate: snapshot.meta.reportDate,
    customerName: snapshot.meta.customerName,
  }
}
