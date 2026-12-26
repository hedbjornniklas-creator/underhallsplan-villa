import 'server-only'
import { normalizeTuInlineImages, tuInlineImageIds, TU_INLINE_IMAGE_MISSING_MESSAGE } from './inlineImages'

import { hasCurrentUserAccess } from '@/lib/access/server'
import { hasOrganizationTuAccess } from '@/lib/organizations/moduleAvailability'
import type { TuInvestigationBillingStatus } from '@/lib/tu/billing'
import { getTuInvestigationBillingStatuses } from '@/lib/tu/billingServer'
import {
  buildBaseUrl,
  createAssignment,
  getAssignmentById,
  listAssignmentsByOrg,
  requireOrgContext,
  sendAssignmentConfirmation,
  updateAssignmentById,
  type AssignmentDetails,
  type AssignmentListItem,
} from '@/lib/assignments/server'
import { resolveInspectorCertificationSummary } from '@/lib/certifications/profileResolver'
import { formatCertificationDisplayLines } from '@/lib/certifications/display'
import type { InspectorCertificationListItem } from '@/lib/certifications/profileSummary'
import type { TuAssignmentProgress } from '@/lib/tu/assignmentProgress'
import { loadTuAssignmentProgress } from '@/lib/tu/assignmentProgressServer'
import { tuWorkflowRpc } from '@/lib/tu/assignmentWorkflowServer'
import { buildInspectionAssignmentNumberPrefix, getNextInspectionAssignmentNumber } from '@/lib/inspections/assignmentNumber'
import { validTuSchedule } from '@/lib/tu/assignmentSchedule'
import {
  requireConfiguredOrganizationProfileCard,
  resolveOrganizationProfileCard,
} from '@/lib/organizations/profileCard'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import {
  resolveTuReportAuthoringMode,
  type TuReportAuthoringMode,
} from '@/lib/tu/authoring'
import { normalizeTuOrdererRole } from '@/lib/tu/customerRole'
import { readTuCustomer, parseTuCustomer, type TuCustomer, type TuPricing } from '@/lib/tu/customer'
import { EMPTY_TU_COPY_EXTRAS, tuCopyPartiesText, type TuCopyExtraFields } from '@/lib/tu/copy'
import type { TuReportSectionTypeOption } from '@/lib/tu/reportSectionTypes'
import type {
  TuReportTemplateOption,
  TuReportTemplateSectionOption,
} from '@/lib/tu/reportTemplates'
import {
  resolveTuWorkflowProfile,
  type TuWorkflowProfile,
} from '@/lib/tu/workflowProfiles'

export type { TuReportSectionTypeOption } from '@/lib/tu/reportSectionTypes'
export type { TuReportTemplateOption, TuReportTemplateSectionOption } from '@/lib/tu/reportTemplates'

export type TuReportSystemSectionKey =
  | 'assignment_parties'
  | 'background_scope'
  | 'assignment_scope'
  | 'construction_description'
  | 'basis_conditions'
  | 'observed_execution'
  | 'technical_assessment'
  | 'time_assessment'
  | 'continued_risk'
  | 'recommended_actions'
  | 'closing_comments'
  | 'signature'

export type TuReportSectionKey = string

export type TuObjectType = 'villa' | 'apartment'

export type TuReportSubsection = {
  id: string
  title: string
  text: string
  inlineImages?: import('./inlineImages').TuInlineImage[]
}

export type TuReportSection = {
  id: string
  key: TuReportSectionKey
  title: string
  text: string
  subsections?: TuReportSubsection[]
  inlineImages?: import('./inlineImages').TuInlineImage[]
  templateSectionKey?: string
  aiInstruction?: string | null
  isRequired?: boolean
  includeInToc?: boolean
  allowDelete?: boolean
}

export type TuReportDraft = {
  sections: TuReportSection[]
}

export type TuAssignmentListItem = AssignmentListItem & {
  assignment_type: 'TU'
  progress?: TuAssignmentProgress
}

export type TuPropertySummary = {
  id: string
  name: string | null
  address: string | null
  postal_code: string | null
  city: string | null
  municipality: string | null
  cadastral_id: string | null
  owner_name: string | null
  client_name: string | null
}

export type TuInspectionSummary = {
  inspectionId: string
  propertyId: string | null
  assignmentId: string | null
  assignmentNumber: string | null
  title: string
  projectType: string | null
  objectType: TuObjectType
  status: string | null
  date: string | null
  inspectionTime: string | null
  customerName: string | null
  customerEmail: string | null
  propertyAddress: string | null
  propertyCity: string | null
  cadastralId: string | null
  brfName: string | null
  apartmentNumber: string | null
  apartmentHolderName: string | null
  scopeDescription: string | null
  reportLockedAt: string | null
  createdAt: string | null
  updatedAt: string | null
}

/** Internal overview projection only; report/details payloads remain billing-free. */
export type TuInspectionListItem = TuInspectionSummary & { billing: TuInvestigationBillingStatus }

export type TuInspectorProfileCard = {
  fullName: string | null
  phone: string | null
  email: string | null
  companyName: string | null
  companyOrgNo: string | null
  companyAddress: string | null
  companyPostalCode: string | null
  companyCity: string | null
  avatarUrl: string | null
  logoUrl: string | null
  credentialLines: string[]
  organizationConfigured: boolean
}

export type TuInvestigationDetails = TuInspectionSummary & {
  tuCustomer?: TuCustomer | null
  orgId: string
  inspectorProfileId: string | null
  reportTemplateKey: string | null
  reportTemplateTitle: string | null
  reportTemplateVersion: number | null
  reportTemplateAppliedAt: string | null
  reportAuthoringMode: TuReportAuthoringMode
  reportWorkflowProfile: TuWorkflowProfile
  inspection: {
    id: string
    status: string | null
    date: string | null
    inspection_time: string | null
    assignment_number: string | null
    customer_name: string | null
    customer_email: string | null
    customer_phone: string | null
    customer_address: string | null
    customer_postal_code: string | null
    customer_city: string | null
  }
  property: TuPropertySummary | null
  assignment: AssignmentDetails | null
  inspector: TuInspectorProfileRow | null
  reportDraft: TuReportDraft
  background: string | null
  basis: string | null
  accessibility: string | null
}

export type TuInvestigationImage = {
  id: string
  inspectionId: string
  orgId: string
  sectionKey: 'bank' | 'appendix' | 'cover'
  storageBucket: string
  filePath: string
  publicUrl: string
  caption: string | null
  reportCaption: string | null
  sortOrder: number
  uploadedBy: string | null
  createdAt: string | null
  updatedAt: string | null
}

type TuDetailRow = {
  customer_details?: unknown
  inspection_id: string
  org_id: string
  inspector_profile_id: string | null
  assignment_id: string | null
  property_id: string | null
  title: string | null
  project_type: string | null
  property_object_type: string | null
  scope_description: string | null
  brf_name: string | null
  apartment_number: string | null
  apartment_holder_name: string | null
  background: string | null
  basis: string | null
  accessibility: string | null
  report_draft: unknown
  report_draft_updated_at: string | null
  invoice_email?: string | null
  report_template_key?: string | null
  report_template_title?: string | null
  report_template_version?: number | null
  report_template_applied_at?: string | null
  report_authoring_mode?: string | null
  report_workflow_profile?: string | null
  report_locked_at: string | null
  created_by: string | null
  created_at: string | null
  updated_at: string | null
}

type TuInspectorProfileRow = {
  id: string
  full_name: string | null
  email: string | null
  phone: string | null
  avatar_path: string | null
  avatar_url: string | null
  company_name: string | null
  company_orgno: string | null
  company_address: string | null
  company_postal_code: string | null
  company_city: string | null
  logo_path: string | null
  logo_url: string | null
  signature_path: string | null
  signature_url: string | null
  report_footer_text: string | null
  sbr_group: string | null
  sbr_status: string | null
  membership_number: string | null
  certification_number: string | null
  certification_items: InspectorCertificationListItem[]
  organization_profile_configured: boolean
}

type InspectionRow = {
  id: string
  property_id: string | null
  status: string | null
  date: string | null
  inspection_time: string | null
  assignment_number: string | null
  customer_name: string | null
  customer_email: string | null
  customer_phone: string | null
  customer_address: string | null
  customer_postal_code: string | null
  customer_city: string | null
  created_at: string | null
}

type PropertyRow = TuPropertySummary

type TuImageRow = {
  id: string
  inspection_id: string
  org_id: string
  section_key: string | null
  storage_bucket: string | null
  file_path: string
  caption: string | null
  report_caption: string | null
  sort_order: number | null
  uploaded_by: string | null
  created_at: string | null
  updated_at: string | null
}

type TuReportSectionTypeRow = {
  id: string
  key: string
  title: string
  description: string | null
  sort_order: number | null
  is_active: boolean | null
  is_system: boolean | null
}

type TuReportTemplateRow = {
  id: string
  key: string
  title: string
  description: string | null
  document_title: string
  project_type: string
  authoring_mode: string | null
  workflow_profile: string | null
  version: number | null
  sort_order: number | null
  is_active: boolean | null
  is_system: boolean | null
}

type TuReportTemplateSectionRow = {
  id: string
  template_id: string
  template_section_key: string
  section_type_key: string
  title_override: string | null
  default_content: string | null
  ai_instruction: string | null
  sort_order: number | null
  is_required: boolean | null
  include_in_toc: boolean | null
  allow_delete: boolean | null
}

type SupabaseError = {
  message?: string
} | null

type SupabaseResponse<T> = Promise<{ data: T | null; error: SupabaseError }>
type SupabaseListResponse<T> = { data: T[] | null; error: SupabaseError }
type TuOrganizationMembershipRow = {
  org_id: string
  is_default: boolean
  created_at: string
}

type QueryBuilder<T = Record<string, unknown>> = {
  then: <TResult1 = SupabaseListResponse<T>, TResult2 = never>(
    onfulfilled?: ((value: SupabaseListResponse<T>) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
  ) => PromiseLike<TResult1 | TResult2>
  select: (columns: string) => QueryBuilder<T>
  insert: (values: unknown) => QueryBuilder<T>
  update: (values: unknown) => QueryBuilder<T>
  delete: () => QueryBuilder<T>
  eq: (column: string, value: unknown) => QueryBuilder<T>
  like: (column: string, pattern: string) => QueryBuilder<T>
  is: (column: string, value: unknown) => QueryBuilder<T>
  in: (column: string, values: unknown[]) => QueryBuilder<T>
  order: (column: string, options?: { ascending?: boolean }) => QueryBuilder<T>
  single: () => SupabaseResponse<T>
  maybeSingle: () => SupabaseResponse<T>
}

type TuSupabaseClient = {
  from: (table: string) => QueryBuilder
}

type TuStorageClient = TuSupabaseClient & {
  storage: {
    from: (bucket: string) => {
      getPublicUrl: (path: string) => { data: { publicUrl: string } }
      remove: (paths: string[]) => Promise<{ error: SupabaseError }>
    }
  }
}

export const TU_REPORT_SECTIONS: Array<Pick<TuReportSection, 'key' | 'title'>> = [
  { key: 'assignment_parties', title: 'Uppdragsgivare och besiktningsman' },
  { key: 'signature', title: 'Signering' },
]

const TU_REPORT_SECTION_BY_KEY = new Map<string, Pick<TuReportSection, 'key' | 'title'>>(
  TU_REPORT_SECTIONS.map((section) => [section.key, section])
)

function isTuReportSectionKey(value: unknown): value is TuReportSectionKey {
  return typeof value === 'string' && value.trim() !== '' && /^[a-z0-9_]+$/.test(value.trim())
}

const DEFAULT_TU_SECTION_TEXT: Partial<Record<string, string>> = {
  closing_comments:
    'Detta utlåtande baseras på de uppgifter, handlingar och iakttagelser som varit tillgängliga vid utredningstillfället. Bedömningarna avser de förhållanden som kunnat konstateras inom ramen för uppdraget och ska inte ses som en fullständig garanti för dolda fel, framtida skadeutveckling eller förhållanden som inte varit åtkomliga för kontroll.',
}

function cleanText(value: string | null | undefined) {
  const normalized = value?.trim() ?? ''
  return normalized === '' ? null : normalized
}

function normalizeTuObjectType(value: string | null | undefined): TuObjectType {
  return value === 'apartment' ? 'apartment' : 'villa'
}

function resolveTuDetailObjectType(detail: Pick<TuDetailRow, 'property_object_type' | 'brf_name' | 'apartment_number'>): TuObjectType {
  if (detail.property_object_type === 'villa') return 'villa'
  if (normalizeTuObjectType(detail.property_object_type) === 'apartment') return 'apartment'
  if (cleanText(detail.brf_name) || cleanText(detail.apartment_number)) return 'apartment'
  return 'villa'
}

function inferTuObjectType(input: {
  objectType?: string | null
  brfName?: string | null
  apartmentNumber?: string | null
  assignment?: AssignmentDetails | null
}): TuObjectType {
  if (input.objectType === 'apartment') return 'apartment'
  if (input.objectType === 'villa') return 'villa'
  const assignmentObjectType = input.assignment?.assignment_details?.objectType
  if (assignmentObjectType === 'apartment' || assignmentObjectType === 'villa') return assignmentObjectType
  if (cleanText(input.brfName) || cleanText(input.apartmentNumber)) return 'apartment'
  const role = input.assignment?.orderer_role?.toLowerCase() ?? ''
  if (role.includes('lägenhet') || role.includes('lagenhet') || role.includes('apartment')) {
    return 'apartment'
  }
  if (input.assignment?.brf_name || input.assignment?.apartment_number) return 'apartment'
  return 'villa'
}

function toPropertyName(address: string | null, fallback: string) {
  return cleanText(address) ?? fallback
}

export function createTuReportDraft(seed?: Partial<Record<string, string>>): TuReportDraft {
  return {
    sections: TU_REPORT_SECTIONS.map((section) => ({
      id: section.key,
      key: section.key,
      title: section.title,
      text: seed?.[section.key] ?? DEFAULT_TU_SECTION_TEXT[section.key] ?? '',
      subsections: [],
    })),
  }
}

function normalizeTuReportSubsections(value: unknown, sectionId: string): TuReportSubsection[] {
  if (!Array.isArray(value)) return []

  const usedIds = new Set<string>()
  return value
    .map((item, index) => {
      if (!item || typeof item !== 'object') return null
      const rawId = cleanText((item as { id?: unknown }).id as string | null | undefined)
      const baseId = rawId ?? `${sectionId}-subsection-${index + 1}`
      let id = baseId
      let duplicateCount = 2
      while (usedIds.has(id)) {
        id = `${baseId}-${duplicateCount}`
        duplicateCount += 1
      }
      usedIds.add(id)

      return {
        id,
        title: cleanText((item as { title?: unknown }).title as string | null | undefined) ?? 'Underrubrik',
        text: typeof (item as { text?: unknown }).text === 'string' ? (item as { text: string }).text : '',
        ...('inlineImages' in item ? { inlineImages: normalizeTuInlineImages(item.inlineImages) } : {}),
      }
    })
    .filter((item): item is TuReportSubsection => Boolean(item))
}

function readOptionalBoolean(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined
}

export function normalizeTuReportDraft(value: unknown): TuReportDraft {
  if (!value || typeof value !== 'object' || !('sections' in value)) return createTuReportDraft()

  const rawSections = Array.isArray((value as { sections?: unknown }).sections)
    ? ((value as { sections: unknown[] }).sections)
    : []

  const normalizedSections: TuReportSection[] = []
  const usedIds = new Set<string>()
  const keyCounts = new Map<string, number>()
  let legacyAccessibilityText = ''

  for (const section of rawSections) {
    if (!section || typeof section !== 'object') continue

    const rawKey = (section as { key?: unknown }).key
    const sectionKey = rawKey === 'accessibility' ? 'construction_description' : rawKey
    if (rawKey === 'accessibility' && typeof (section as { text?: unknown }).text === 'string') {
      legacyAccessibilityText = (section as { text: string }).text
    }
    if (!isTuReportSectionKey(sectionKey)) continue

    const defaultSection = TU_REPORT_SECTION_BY_KEY.get(sectionKey) ?? {
      key: sectionKey,
      title: sectionKey,
    }
    const rawId = cleanText((section as { id?: unknown }).id as string | null | undefined)
    const nextCount = (keyCounts.get(sectionKey) ?? 0) + 1
    keyCounts.set(sectionKey, nextCount)
    const baseId = rawId ?? (nextCount === 1 ? sectionKey : `${sectionKey}-${nextCount}`)
    let id = baseId
    let duplicateCount = 2
    while (usedIds.has(id)) {
      id = `${baseId}-${duplicateCount}`
      duplicateCount += 1
    }
    usedIds.add(id)

    const rawTitle = cleanText((section as { title?: unknown }).title as string | null | undefined)
    const rawText = (section as { text?: unknown }).text
    const templateSectionKey = cleanText(
      (section as { templateSectionKey?: unknown }).templateSectionKey as string | null | undefined
    )
    const aiInstruction = cleanText(
      (section as { aiInstruction?: unknown }).aiInstruction as string | null | undefined
    )
    normalizedSections.push({
      id,
      key: sectionKey,
      title: rawTitle ?? defaultSection.title,
      text:
        typeof rawText === 'string'
          ? rawText
          : sectionKey === 'construction_description'
            ? legacyAccessibilityText || DEFAULT_TU_SECTION_TEXT[sectionKey] || ''
            : DEFAULT_TU_SECTION_TEXT[sectionKey] || '',
      subsections: normalizeTuReportSubsections((section as { subsections?: unknown }).subsections, id),
      ...('inlineImages' in section ? { inlineImages: normalizeTuInlineImages(section.inlineImages) } : {}),
      ...(templateSectionKey ? { templateSectionKey } : {}),
      ...(aiInstruction ? { aiInstruction } : {}),
      ...(readOptionalBoolean((section as { isRequired?: unknown }).isRequired) !== undefined
        ? { isRequired: readOptionalBoolean((section as { isRequired?: unknown }).isRequired) }
        : {}),
      ...(readOptionalBoolean((section as { includeInToc?: unknown }).includeInToc) !== undefined
        ? { includeInToc: readOptionalBoolean((section as { includeInToc?: unknown }).includeInToc) }
        : {}),
      ...(readOptionalBoolean((section as { allowDelete?: unknown }).allowDelete) !== undefined
        ? { allowDelete: readOptionalBoolean((section as { allowDelete?: unknown }).allowDelete) }
        : {}),
    })
  }

  if (normalizedSections.length === 0) return createTuReportDraft()

  if (!normalizedSections.some((section) => section.key === 'assignment_parties')) {
    const assignmentPartiesSection = TU_REPORT_SECTION_BY_KEY.get('assignment_parties')
    if (assignmentPartiesSection) {
      normalizedSections.unshift({
        id: 'assignment_parties',
        key: 'assignment_parties',
        title: assignmentPartiesSection.title,
        text: DEFAULT_TU_SECTION_TEXT.assignment_parties ?? '',
        subsections: [],
      })
    }
  }

  return {
    sections: normalizedSections,
  }
}

function mapTuReportSectionType(row: TuReportSectionTypeRow): TuReportSectionTypeOption | null {
  if (!isTuReportSectionKey(row.key)) return null
  const title = cleanText(row.title)
  if (!title) return null
  return {
    id: row.id,
    key: row.key.trim(),
    title,
    description: row.description,
    sortOrder: row.sort_order ?? 100,
    isActive: Boolean(row.is_active),
    isSystem: Boolean(row.is_system),
  }
}

export async function listTuReportSectionTypeOptions(): Promise<TuReportSectionTypeOption[]> {
  const admin = createSupabaseAdminClient() as unknown as TuSupabaseClient
  const { data, error } = await admin
    .from('settings_tu_report_section_types')
    .select('id, key, title, description, sort_order, is_active, is_system')
    .eq('is_active', true)
    .order('sort_order', { ascending: true })
    .order('title', { ascending: true })

  if (error) {
    console.warn('[tu] could not load section types from settings_tu_report_section_types', error.message)
    return []
  }

  const rows = ((data ?? []) as TuReportSectionTypeRow[])
    .map(mapTuReportSectionType)
    .filter((item): item is TuReportSectionTypeOption => Boolean(item))

  return rows
}

function mapTuReportTemplate(row: TuReportTemplateRow): TuReportTemplateOption | null {
  if (!isTuReportSectionKey(row.key)) return null
  const title = cleanText(row.title)
  const documentTitle = cleanText(row.document_title)
  const projectType = cleanText(row.project_type)
  if (!title || !documentTitle || !projectType) return null
  return {
    id: row.id,
    key: row.key.trim(),
    title,
    description: row.description,
    documentTitle,
    projectType,
    authoringMode: resolveTuReportAuthoringMode(row.authoring_mode, row.key),
    workflowProfile: resolveTuWorkflowProfile(row.workflow_profile, row.key),
    version: row.version ?? 1,
    sortOrder: row.sort_order ?? 100,
    isActive: Boolean(row.is_active),
    isSystem: Boolean(row.is_system),
  }
}

function mapTuReportTemplateSection(
  row: TuReportTemplateSectionRow,
  titleBySectionTypeKey: Map<string, string>
): TuReportTemplateSectionOption | null {
  if (!isTuReportSectionKey(row.template_section_key)) return null
  if (!isTuReportSectionKey(row.section_type_key)) return null
  return {
    id: row.id,
    templateSectionKey: row.template_section_key.trim(),
    sectionTypeKey: row.section_type_key.trim(),
    sectionTypeTitle: titleBySectionTypeKey.get(row.section_type_key.trim()) ?? null,
    titleOverride: cleanText(row.title_override),
    defaultContent: typeof row.default_content === 'string' ? row.default_content : null,
    aiInstruction: cleanText(row.ai_instruction),
    sortOrder: row.sort_order ?? 100,
    isRequired: Boolean(row.is_required),
    includeInToc: row.include_in_toc !== false,
    allowDelete: row.allow_delete !== false,
  }
}

export async function listTuReportTemplateOptions(): Promise<TuReportTemplateOption[]> {
  const admin = createSupabaseAdminClient() as unknown as TuSupabaseClient
  const { data, error } = await admin
    .from('settings_tu_report_templates')
    .select('id,key,title,description,document_title,project_type,authoring_mode,workflow_profile,version,sort_order,is_active,is_system')
    .eq('is_active', true)
    .order('sort_order', { ascending: true })
    .order('title', { ascending: true })

  if (error) {
    console.warn('[tu] could not load report templates from settings_tu_report_templates', error.message)
    return []
  }

  return ((data ?? []) as TuReportTemplateRow[])
    .map(mapTuReportTemplate)
    .filter((item): item is TuReportTemplateOption => Boolean(item))
}

async function getActiveTuReportTemplateByKey(key: string): Promise<TuReportTemplateOption> {
  const templateKey = cleanText(key)
  if (!templateKey) throw new Error('TU_REPORT_TEMPLATE_REQUIRED')

  const admin = createSupabaseAdminClient() as unknown as TuSupabaseClient
  const { data: templateData, error: templateError } = await admin
    .from('settings_tu_report_templates')
    .select('id,key,title,description,document_title,project_type,authoring_mode,workflow_profile,version,sort_order,is_active,is_system')
    .eq('key', templateKey)
    .eq('is_active', true)
    .maybeSingle()

  if (templateError) {
    throw new Error(templateError.message ?? 'TU_REPORT_TEMPLATE_LOAD_FAILED')
  }

  const template = templateData ? mapTuReportTemplate(templateData as TuReportTemplateRow) : null
  if (!template) throw new Error('TU_REPORT_TEMPLATE_NOT_FOUND')
  if (!template.id) throw new Error('TU_REPORT_TEMPLATE_NOT_FOUND')

  const { data: sectionData, error: sectionError } = await admin
    .from('settings_tu_report_template_sections')
    .select(
      'id,template_id,template_section_key,section_type_key,title_override,default_content,ai_instruction,sort_order,is_required,include_in_toc,allow_delete'
    )
    .eq('template_id', template.id)
    .order('sort_order', { ascending: true })

  if (sectionError) {
    throw new Error(sectionError.message ?? 'TU_REPORT_TEMPLATE_SECTIONS_LOAD_FAILED')
  }

  const rawSections = (sectionData ?? []) as TuReportTemplateSectionRow[]
  if (rawSections.length === 0) throw new Error('TU_REPORT_TEMPLATE_EMPTY')

  const sectionTypeKeys = [...new Set(rawSections.map((row) => row.section_type_key.trim()).filter(Boolean))]
  const { data: sectionTypeData, error: sectionTypeError } =
    sectionTypeKeys.length > 0
      ? await admin
          .from('settings_tu_report_section_types')
          .select('key,title')
          .in('key', sectionTypeKeys)
      : { data: [], error: null }

  if (sectionTypeError) {
    throw new Error(sectionTypeError.message ?? 'TU_REPORT_TEMPLATE_SECTION_TYPES_LOAD_FAILED')
  }

  const titleBySectionTypeKey = new Map(
    ((sectionTypeData ?? []) as Array<{ key: string; title: string | null }>).map((row) => [
      row.key,
      cleanText(row.title) ?? row.key,
    ])
  )
  const sections = rawSections
    .map((row) => mapTuReportTemplateSection(row, titleBySectionTypeKey))
    .filter((item): item is TuReportTemplateSectionOption => Boolean(item))

  if (sections.length === 0) throw new Error('TU_REPORT_TEMPLATE_EMPTY')

  return {
    ...template,
    sections,
  }
}

function createTuReportDraftFromTemplate(
  template: TuReportTemplateOption,
  seed?: Partial<Record<string, string>>
): TuReportDraft {
  const contentSections = (template.sections ?? [])
    .filter((section) => isTuReportSectionKey(section.sectionTypeKey))
    .sort((left, right) => left.sortOrder - right.sortOrder || left.templateSectionKey.localeCompare(right.templateSectionKey, 'sv'))
    .map((section) => {
      const sectionKey = section.sectionTypeKey.trim()
      const title =
        cleanText(section.titleOverride) ??
        cleanText(section.sectionTypeTitle) ??
        TU_REPORT_SECTION_BY_KEY.get(sectionKey)?.title ??
        sectionKey
      const defaultContent =
        typeof section.defaultContent === 'string'
          ? section.defaultContent
          : seed?.[sectionKey] ?? DEFAULT_TU_SECTION_TEXT[sectionKey] ?? ''
      return {
        id: section.templateSectionKey,
        key: sectionKey,
        title,
        text: defaultContent,
        subsections: [],
        templateSectionKey: section.templateSectionKey,
        aiInstruction: section.aiInstruction ?? null,
        isRequired: section.isRequired,
        includeInToc: section.includeInToc,
        allowDelete: section.allowDelete,
      } satisfies TuReportSection
    })

  return {
    sections: [
      {
        id: 'assignment_parties',
        key: 'assignment_parties',
        title: TU_REPORT_SECTION_BY_KEY.get('assignment_parties')?.title ?? 'Uppdragsgivare och besiktningsman',
        text: seed?.assignment_parties ?? DEFAULT_TU_SECTION_TEXT.assignment_parties ?? '',
        subsections: [],
        isRequired: true,
        includeInToc: true,
        allowDelete: false,
      },
      ...contentSections,
      {
        id: 'signature',
        key: 'signature',
        title: TU_REPORT_SECTION_BY_KEY.get('signature')?.title ?? 'Signering',
        text: seed?.signature ?? DEFAULT_TU_SECTION_TEXT.signature ?? '',
        subsections: [],
        isRequired: true,
        includeInToc: false,
        allowDelete: false,
      },
    ],
  }
}

function extractTuInspectorBlock(text: string) {
  const match = text.match(/(?:^|\r?\n\r?\n)Besiktningsman\r?\n([\s\S]*)$/)
  return match?.[1]?.trim() ?? null
}

function upsertAssignmentPartiesSectionText(
  draft: TuReportDraft,
  defaultText: string | null
): TuReportDraft {
  const normalizedText = cleanText(defaultText)
  if (!normalizedText) return draft

  const inspectorBlock = extractTuInspectorBlock(normalizedText)
  const hasInspectorText = Boolean(inspectorBlock && inspectorBlock !== 'Ej angivet.')
  const inspectorPattern = /Besiktningsman\r?\n[\s\S]*$/m

  return {
    sections: draft.sections.map((section) => {
      if (section.key !== 'assignment_parties') return section

      const currentText = section.text.trim()
      if (!currentText) return { ...section, text: normalizedText }

      if (hasInspectorText && inspectorPattern.test(currentText)) {
        return {
          ...section,
          text: currentText.replace(inspectorPattern, `Besiktningsman\n${inspectorBlock}`),
        }
      }

      if (hasInspectorText) {
        return {
          ...section,
          text: `${currentText}\n\nBesiktningsman\n${inspectorBlock}`,
        }
      }

      return section
    }),
  }
}

function upsertAssignmentScopeSectionText(draft: TuReportDraft, scopeDescription: string | null): TuReportDraft {
  const normalizedText = cleanText(scopeDescription)
  if (!normalizedText) return draft

  return {
    sections: draft.sections.map((section) => {
      if (section.key !== 'assignment_scope') return section
      return section.text.trim() ? section : { ...section, text: normalizedText }
    }),
  }
}

function joinLine(label: string, value: string | null | undefined) {
  const normalized = cleanText(value)
  return normalized ? `${label}: ${normalized}` : null
}

function joinAddress(parts: Array<string | null | undefined>) {
  return cleanText(parts.filter(Boolean).join(', '))
}

function resolveTuPublicMediaUrl(path: string | null | undefined) {
  const trimmed = cleanText(path)
  if (!trimmed) return null
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return trimmed

  const base = process.env.NEXT_PUBLIC_SUPABASE_URL
  if (trimmed.startsWith('/storage/')) return base ? `${base}${trimmed}` : trimmed
  if (trimmed.startsWith('storage/')) return base ? `${base}/${trimmed}` : `/${trimmed}`
  if (trimmed.startsWith('/')) return trimmed

  return createSupabaseAdminClient().storage.from('property-media').getPublicUrl(trimmed).data.publicUrl
}

function buildTuAssignmentPartiesText(input: {
  assignment: AssignmentDetails | null
  inspection: InspectionRow | null
  inspector: TuInspectorProfileRow | null
}) {
  const assignment = input.assignment
  const inspection = input.inspection
  const customerAddress = joinAddress([
    assignment?.customer_address ?? inspection?.customer_address,
    joinAddress([
      assignment?.customer_postal_code ?? inspection?.customer_postal_code,
      assignment?.customer_city ?? inspection?.customer_city,
    ]),
  ])
  const inspectorAddress = joinAddress([
    input.inspector?.company_address,
    joinAddress([input.inspector?.company_postal_code, input.inspector?.company_city]),
  ])

  const customerLines = [
    joinLine('Namn', assignment?.customer_name ?? inspection?.customer_name),
    joinLine('Roll/beställartyp', normalizeTuOrdererRole(assignment?.orderer_role)),
    joinLine('Person-/org.nr', assignment?.personal_identity_number),
    joinLine('Adress', customerAddress),
    joinLine('Telefon', assignment?.customer_phone ?? inspection?.customer_phone),
    joinLine('E-post', assignment?.customer_email ?? inspection?.customer_email),
    joinLine('Fakturanamn', assignment?.invoice_name),
    joinLine('Fakturaadress', assignment?.invoice_address),
    joinLine('Fastighetsägare', assignment?.property_owner_name),
  ].filter(Boolean)

  const inspectorLines = [
    joinLine('Namn', input.inspector?.full_name),
    joinLine('Företag', input.inspector?.company_name),
    joinLine('Org.nr', input.inspector?.company_orgno),
    joinLine('Adress', inspectorAddress),
    joinLine('Telefon', input.inspector?.phone),
    joinLine('E-post', input.inspector?.email),
    joinLine('SBR', input.inspector?.sbr_group),
    joinLine('Status', input.inspector?.sbr_status),
    joinLine('Medlemsnummer', input.inspector?.membership_number),
    joinLine('Certifieringsnummer', input.inspector?.certification_number),
  ].filter(Boolean)

  return [
    'Uppdragsgivare',
    ...(customerLines.length > 0 ? customerLines : ['Ej angivet.']),
    '',
    'Besiktningsman',
    ...(inspectorLines.length > 0 ? inspectorLines : ['Ej angivet.']),
  ].join('\n')
}

async function getTuInspectorProfile(input: {
  profileId: string | null | undefined
  orgId: string
}) {
  const normalizedProfileId = cleanText(input.profileId)
  if (!normalizedProfileId) return null

  const admin = createSupabaseAdminClient() as unknown as TuSupabaseClient
  const card = await resolveOrganizationProfileCard({
    profileId: normalizedProfileId,
    orgId: input.orgId,
  })
  const { summary } = await resolveInspectorCertificationSummary(admin, {
    profileId: normalizedProfileId,
    orgId: input.orgId,
  })

  return {
    id: normalizedProfileId,
    full_name: cleanText(card.displayName),
    email: cleanText(card.email),
    phone: cleanText(card.phone),
    avatar_path: cleanText(card.avatarPath),
    avatar_url: resolveTuPublicMediaUrl(card.avatarPath),
    company_name: cleanText(card.companyName),
    company_orgno: cleanText(card.companyOrgNo),
    company_address: cleanText(card.companyAddress),
    company_postal_code: cleanText(card.companyPostalCode),
    company_city: cleanText(card.companyCity),
    logo_path: cleanText(card.logoPath),
    logo_url: resolveTuPublicMediaUrl(card.logoPath),
    signature_path: cleanText(card.signaturePath),
    signature_url: resolveTuPublicMediaUrl(card.signaturePath),
    report_footer_text: cleanText(card.reportFooterText),
    sbr_group: summary.sbr_group,
    sbr_status: summary.sbr_status,
    membership_number: summary.membership_number,
    certification_number: summary.certification_number,
    certification_items: summary.all_selected_items,
    organization_profile_configured: card.configured,
  } satisfies TuInspectorProfileRow
}

export async function getTuInspectorProfileCard(input: {
  profileId: string | null | undefined
  orgId: string
}): Promise<TuInspectorProfileCard | null> {
  const profile = await getTuInspectorProfile(input)
  if (!profile) return null

  const fallbackCredentialLines = [
    profile.sbr_group,
    profile.sbr_status,
    profile.membership_number ? `Medlemsnummer: ${profile.membership_number}` : null,
    profile.certification_number ? `Certifieringsnummer: ${profile.certification_number}` : null,
  ].filter((line): line is string => Boolean(line))
  const credentialLines = formatCertificationDisplayLines(profile.certification_items).slice(0, 4)

  return {
    fullName: profile.full_name,
    phone: profile.phone,
    email: profile.email,
    companyName: profile.company_name,
    companyOrgNo: profile.company_orgno,
    companyAddress: profile.company_address,
    companyPostalCode: profile.company_postal_code,
    companyCity: profile.company_city,
    avatarUrl: profile.avatar_url,
    logoUrl: profile.logo_url,
    credentialLines: credentialLines.length > 0 ? credentialLines : fallbackCredentialLines,
    organizationConfigured: profile.organization_profile_configured,
  }
}

export async function requireTuOrganizationProfileCard(input: {
  orgId: string
  profileId: string
}) {
  const card = await requireConfiguredOrganizationProfileCard(input)
  if (card.migrationRequired) throw new Error('ORG_PROFILE_CARD_MIGRATION_REQUIRED')
  return card
}

export async function requireTuContext(requestedOrgId?: unknown) {
  const context = await requireOrgContext(requestedOrgId)
  const [hasOrganizationAccess, hasGlobalAccess] = await Promise.all([
    hasCurrentUserAccess({
      productKey: 'dashboard',
      moduleKey: 'technical_investigations',
      scopeType: 'organization',
      scopeId: context.orgId,
    }),
    hasCurrentUserAccess({
      productKey: 'dashboard',
      moduleKey: 'technical_investigations',
      scopeType: 'global',
    }),
  ])
  if (await hasOrganizationTuAccess(context.orgId, hasOrganizationAccess, hasGlobalAccess)) return context

  // An explicit URL/body selection must never fall back to another organization.
  if (requestedOrgId !== undefined) throw new Error('MODULE_ACCESS_REQUIRED')

  // For a legacy URL without orgId, pick the first active membership where TU is
  // actually available. This lets the switcher canonicalize the URL without
  // getting stuck on a default organization that lacks TU access.
  const admin = createSupabaseAdminClient()
  const { data, error } = await admin
    .from('org_members')
    .select('org_id,is_default,created_at')
    .eq('profile_id', context.userId)
    .eq('is_active', true)
    .order('is_default', { ascending: false })
    .order('created_at', { ascending: true })
    .order('org_id', { ascending: true })

  if (error) throw new Error('MODULE_ACCESS_REQUIRED')
  const memberships = (data ?? []) as unknown as TuOrganizationMembershipRow[]
  const access = await Promise.all(
    memberships.map(async (membership) => ({
      orgId: membership.org_id,
      allowed: await hasOrganizationTuAccess(membership.org_id, await hasCurrentUserAccess({
        productKey: 'dashboard',
        moduleKey: 'technical_investigations',
        scopeType: 'organization',
        scopeId: membership.org_id,
      }), hasGlobalAccess),
    }))
  )
  const fallback = access.find((item) => item.allowed)
  if (!fallback) throw new Error('MODULE_ACCESS_REQUIRED')
  return requireOrgContext(fallback.orgId)
}

export async function requireTuRequestContext(request: Request) {
  const searchParams = new URL(request.url).searchParams
  if (searchParams.getAll('orgId').length !== 1) {
    throw new Error('ORG_SELECTION_INVALID')
  }
  return requireTuContext(searchParams.get('orgId'))
}

export async function listTuAssignments(orgId: string): Promise<TuAssignmentListItem[]> {
  const assignments = await listAssignmentsByOrg(orgId)
  const scoped = assignments.filter((assignment): assignment is TuAssignmentListItem => assignment.assignment_type === 'TU')
  const progress = await loadTuAssignmentProgress(orgId, scoped)
  return scoped.map(assignment => ({ ...assignment, progress: progress.get(assignment.id) }))
}

export async function getTuAssignmentById(orgId: string, assignmentId: string) {
  const assignment = await getAssignmentById(orgId, assignmentId)
  if (!assignment) return null
  if (assignment.assignment_type !== 'TU') throw new Error('TU_ASSIGNMENT_NOT_FOUND')
  return assignment
}

export async function createTuAssignmentDraft(input: {
  orgId: string
  createdBy: string
  responsibleProfileId: string
  customerEmail: string
  customerName?: string | null
  customerPhone?: string | null
  customerPostalCode?: string | null
  customerCity?: string | null
  customerAddress?: string | null
  propertyAddress?: string | null
  propertyPostalCode?: string | null
  propertyCity?: string | null
  propertyMunicipality?: string | null
  propertyOwnerName?: string | null
  cadastralId?: string | null
  brfName?: string | null
  apartmentNumber?: string | null
  apartmentHolderName?: string | null
  invoiceEmail?: string | null
  objectType?: TuObjectType | null
  customerType?: 'consumer' | 'business' | null
  scopeDescription?: string | null
  preferredDate?: string | null
  preferredTime?: string | null
  priceAmount?: number | null
  notesInternal?: string | null
  invoiceName?: string | null
  invoiceAddress?: string | null
  customerRole?: string | null
  customerIdentityNumber?: string | null
  tuCustomer?: TuCustomer | null
  tuPricing?: TuPricing | null
}) {
  const objectType = inferTuObjectType({
    objectType: input.objectType,
    brfName: input.brfName,
    apartmentNumber: input.apartmentNumber,
  })

  return createAssignment({
    orgId: input.orgId,
    createdBy: input.createdBy,
    responsibleProfileId: input.responsibleProfileId,
    assignmentType: 'TU',
    customerEmail: input.customerEmail,
    customerName: input.customerName,
    customerPhone: input.customerPhone,
    customerPostalCode: input.customerPostalCode,
    customerCity: input.customerCity,
    customerAddress: input.customerAddress,
    preliminaryAddress: input.propertyAddress,
    propertyAddress: input.propertyAddress,
    propertyPostalCode: input.propertyPostalCode,
    propertyCity: input.propertyCity,
    propertyMunicipality: input.propertyMunicipality,
    propertyOwnerName: input.propertyOwnerName,
    cadastralId: objectType === 'villa' ? input.cadastralId : null,
    brfName: objectType === 'apartment' ? input.brfName : null,
    apartmentNumber: objectType === 'apartment' ? input.apartmentNumber : null,
    apartmentHolderName: objectType === 'apartment' ? input.apartmentHolderName : null,
    invoiceEmail: input.invoiceEmail,
    invoiceName: input.tuCustomer?.invoiceName || input.invoiceName,
    invoiceAddress: input.tuCustomer?.invoiceAddress || input.invoiceAddress,
    personalIdentityNumber: input.tuCustomer?.identityNumber || input.customerIdentityNumber,
    scopeDescription: input.scopeDescription,
    ordererRole: normalizeTuOrdererRole(input.customerRole),
    preferredDate: input.preferredDate,
    preferredTime: input.preferredTime,
    priceAmount: input.priceAmount,
    currency: 'SEK',
    notesInternal: input.notesInternal,
    assignmentDetails: {
      objectType,
      customerType: input.customerType === 'business' ? 'business' : 'consumer',
      ...(input.tuCustomer ? { tuCustomer: input.tuCustomer } : {}),
      ...(input.tuPricing ? { tuPricing: input.tuPricing } : {}),
    },
  })
}

export async function sendTuAssignmentConfirmation(input: {
  assignment: AssignmentDetails
  orgName: string | null
  requestedByUserId: string
}) {
  if (input.assignment.assignment_type !== 'TU') throw new Error('TU_ASSIGNMENT_NOT_FOUND')
  if (input.assignment.archived_at || input.assignment.accepted_at || !['draft', 'sent', 'expired'].includes(input.assignment.status)) throw new Error('TU_ACTION_NOT_ALLOWED')
  const progress = (await loadTuAssignmentProgress(input.assignment.org_id, [input.assignment])).get(input.assignment.id)
  if (!progress?.available || progress.approvalRecorded) throw new Error('TU_ACTION_NOT_ALLOWED')
  const responsibleProfile = await requireTuOrganizationProfileCard({
    orgId: input.assignment.org_id,
    profileId: input.assignment.responsible_profile_id,
  })
  // Claim the version before replacing any customer link. Stale tabs must not send.
  const assignment = await updateAssignmentById({
    orgId: input.assignment.org_id, assignmentId: input.assignment.id, updatedBy: input.requestedByUserId,
    expectedUpdatedAt: input.assignment.updated_at, patch: {},
  })
  return sendAssignmentConfirmation({
    assignment,
    orgName: responsibleProfile.companyName || input.orgName,
    requestedByUserId: input.requestedByUserId,
    responsibleEmail: responsibleProfile.email,
    baseUrl: buildBaseUrl(),
  })
}

async function createPropertyForTu(input: {
  ownerProfileId: string
  titleFallback: string
  objectType?: TuObjectType | null
  address?: string | null
  postalCode?: string | null
  city?: string | null
  municipality?: string | null
  cadastralId?: string | null
  ownerName?: string | null
  clientName?: string | null
}) {
  const admin = createSupabaseAdminClient() as unknown as TuSupabaseClient
  const { data, error } = await admin
    .from('properties')
    .insert({
      owner: input.ownerProfileId,
      name: toPropertyName(input.address ?? null, input.titleFallback),
      status: 'Utkast',
      address: cleanText(input.address),
      postal_code: cleanText(input.postalCode),
      city: cleanText(input.city),
      municipality: cleanText(input.municipality ?? input.city),
      cadastral_id: normalizeTuObjectType(input.objectType) === 'villa' ? cleanText(input.cadastralId) : null,
      owner_name: cleanText(input.ownerName ?? input.clientName),
      client_name: cleanText(input.clientName),
    })
    .select('id,name,address,postal_code,city,municipality,cadastral_id,owner_name,client_name')
    .single()

  if (error || !data) throw new Error(error?.message ?? 'Kunde inte skapa fastighet för TU.')
  return data as PropertyRow
}

async function createInspectionForTu(input: {
  propertyId: string
  status?: string | null
  date?: string | null
  inspectionTime?: string | null
  scopeDescription?: string | null
  customerName?: string | null
  customerEmail?: string | null
  customerPhone?: string | null
  customerAddress?: string | null
  customerPostalCode?: string | null
  customerCity?: string | null
}) {
  const admin = createSupabaseAdminClient() as unknown as TuSupabaseClient
  const contactParts = [input.customerPhone, input.customerEmail].filter(Boolean)
  const inspectionDate = cleanText(input.date)
  let assignmentNumber: string | null = null

  if (inspectionDate) {
    const { data: assignmentNumberRows, error: assignmentNumberError } = await admin
      .from('inspections')
      .select('assignment_number')
      .like('assignment_number', `${buildInspectionAssignmentNumberPrefix(inspectionDate)}-%`)
      .eq('inspection_family', 'TU')

    if (assignmentNumberError) {
      throw new Error(assignmentNumberError.message ?? 'Kunde inte generera uppdragsnummer för TU.')
    }

    assignmentNumber = getNextInspectionAssignmentNumber(inspectionDate, assignmentNumberRows ?? [])
  }

  const { data, error } = await admin
    .from('inspections')
    .insert({
      property_id: input.propertyId,
      type: 'TU',
      inspection_family: 'TU',
      inspection_variant: 'TU',
      status: input.status ?? 'draft',
      inspection_side: null,
      date: inspectionDate,
      inspection_time: cleanText(input.inspectionTime),
      assignment_number: assignmentNumber,
      scope: cleanText(input.scopeDescription),
      client_name: cleanText(input.customerName),
      client_contact: contactParts.length > 0 ? contactParts.join(' | ') : null,
      customer_name: cleanText(input.customerName),
      customer_email: cleanText(input.customerEmail),
      customer_phone: cleanText(input.customerPhone),
      customer_address: cleanText(input.customerAddress),
      customer_postal_code: cleanText(input.customerPostalCode),
      customer_city: cleanText(input.customerCity),
    })
    .select('id')
    .single()

  if (error || !data) throw new Error(error?.message ?? 'Kunde inte skapa TU-utredning.')
  return data as { id: string }
}

async function createTuDetail(input: {
  inspectionId: string
  orgId: string
  inspectorProfileId: string
  assignmentId?: string | null
  propertyId: string
  title?: string | null
  projectType?: string | null
  reportTemplate?: TuReportTemplateOption | null
  objectType?: TuObjectType | null
  scopeDescription?: string | null
  brfName?: string | null
  apartmentNumber?: string | null
  apartmentHolderName?: string | null
  invoiceEmail?: string | null
  createdBy: string
  reportDraft?: TuReportDraft
  tuCustomer?: TuCustomer | null
}) {
  const admin = createSupabaseAdminClient() as unknown as TuSupabaseClient
  const objectType = normalizeTuObjectType(input.objectType)
  const { data, error } = await admin
    .from('technical_investigation_details')
    .insert({
      inspection_id: input.inspectionId,
      org_id: input.orgId,
      inspector_profile_id: input.inspectorProfileId,
      assignment_id: input.assignmentId ?? null,
      ...(input.tuCustomer ? { customer_details: input.tuCustomer } : {}),
      property_id: input.propertyId,
      title: cleanText(input.title) ?? 'Teknisk utredning',
      project_type: cleanText(input.projectType) ?? 'Fördjupad teknisk utredning',
      report_template_key: input.reportTemplate?.key ?? null,
      report_template_title: input.reportTemplate?.title ?? null,
      report_template_version: input.reportTemplate?.version ?? null,
      report_template_applied_at: input.reportTemplate ? new Date().toISOString() : null,
      report_authoring_mode: input.reportTemplate?.authoringMode ?? 'standard',
      report_workflow_profile: input.reportTemplate?.workflowProfile ?? 'field_report',
      property_object_type: objectType,
      scope_description: cleanText(input.scopeDescription),
      brf_name: objectType === 'apartment' ? cleanText(input.brfName) : null,
      apartment_number: objectType === 'apartment' ? cleanText(input.apartmentNumber) : null,
      apartment_holder_name: objectType === 'apartment' ? cleanText(input.apartmentHolderName) : null,
      invoice_email: cleanText(input.invoiceEmail)?.toLowerCase() ?? null,
      background: cleanText(input.scopeDescription),
      report_draft: input.reportDraft ?? createTuReportDraft({ assignment_scope: input.scopeDescription ?? '' }),
      report_draft_updated_at: new Date().toISOString(),
      created_by: input.createdBy,
      updated_by: input.createdBy,
    })
    .select('inspection_id')
    .single()

  if (error || !data) throw new Error(error?.message ?? 'Kunde inte skapa TU-underlag.')
  return data as { inspection_id: string }
}

export async function createScratchTuInvestigation(input: {
  orgId: string
  createdBy: string
  reportTemplateKey?: string | null
  responsibleProfileId?: string | null
  title?: string | null
  scopeDescription?: string | null
  propertyAddress?: string | null
  propertyPostalCode?: string | null
  propertyCity?: string | null
  propertyMunicipality?: string | null
  propertyOwnerName?: string | null
  cadastralId?: string | null
  brfName?: string | null
  apartmentNumber?: string | null
  apartmentHolderName?: string | null
  objectType?: TuObjectType | null
  customerName?: string | null
  customerEmail?: string | null
  customerPhone?: string | null
  customerAddress?: string | null
  customerPostalCode?: string | null
  customerCity?: string | null
  invoiceEmail?: string | null
  date?: string | null
  time?: string | null
  customerDetails?: TuCopyExtraFields
  tuCustomer?: TuCustomer | null
}) {
  const reportTemplate = await getActiveTuReportTemplateByKey(input.reportTemplateKey ?? '')
  const ownerProfileId = cleanText(input.responsibleProfileId) ?? input.createdBy
  const title = cleanText(input.title) ?? reportTemplate.documentTitle
  const objectType = inferTuObjectType({
    objectType: input.objectType,
    brfName: input.brfName,
    apartmentNumber: input.apartmentNumber,
  })
  const property = await createPropertyForTu({
    ownerProfileId,
    titleFallback: title,
    objectType,
    address: input.propertyAddress,
    postalCode: input.propertyPostalCode,
    city: input.propertyCity,
    municipality: input.propertyMunicipality,
    cadastralId: objectType === 'villa' ? input.cadastralId : null,
    ownerName: input.propertyOwnerName,
    clientName: input.customerName,
  })

  let createdInspectionId: string | null = null
  try {
    const inspection = await createInspectionForTu({
      propertyId: property.id,
      date: input.date,
      inspectionTime: input.time,
      scopeDescription: input.scopeDescription,
      customerName: input.customerName,
      customerEmail: input.customerEmail,
      customerPhone: input.customerPhone,
      customerAddress: input.customerAddress,
      customerPostalCode: input.customerPostalCode,
      customerCity: input.customerCity,
    })
    createdInspectionId = inspection.id

    await createTuDetail({
      inspectionId: inspection.id,
      orgId: input.orgId,
      inspectorProfileId: ownerProfileId,
      propertyId: property.id,
      title,
      projectType: reportTemplate.projectType,
      reportTemplate,
      objectType,
      scopeDescription: input.scopeDescription,
      brfName: input.brfName,
      apartmentNumber: input.apartmentNumber,
      apartmentHolderName: input.apartmentHolderName,
      invoiceEmail: input.invoiceEmail,
      tuCustomer: input.tuCustomer,
      reportDraft: createTuReportDraftFromTemplate(reportTemplate, {
        assignment_scope: input.scopeDescription ?? '',
        ...(input.customerDetails ? {
          assignment_parties: tuCopyPartiesText({ ...input, ...EMPTY_TU_COPY_EXTRAS, ...input.customerDetails }),
        } : {}),
      }),
      createdBy: input.createdBy,
    })

    return { propertyId: property.id, inspectionId: inspection.id }
  } catch (error) {
    const admin = createSupabaseAdminClient() as unknown as TuSupabaseClient
    if (createdInspectionId) {
      await admin.from('inspections').delete().eq('id', createdInspectionId)
    }
    await admin.from('properties').delete().eq('id', property.id)
    throw error
  }
}

export async function convertTuAssignmentToInvestigation(input: {
  orgId: string
  assignmentId: string
  reportTemplateKey?: string | null
  requestedByUserId: string
  earlyStartReason?: string | null
}) {
  const assignment = await getTuAssignmentById(input.orgId, input.assignmentId)
  if (!assignment) throw new Error('TU_ASSIGNMENT_NOT_FOUND')
  const reportTemplate = assignment.inspection_id ? null : await getActiveTuReportTemplateByKey(input.reportTemplateKey ?? '')
  const objectType = inferTuObjectType({
    assignment,
    brfName: assignment.brf_name,
    apartmentNumber: assignment.apartment_number,
  })
  return tuWorkflowRpc<{ propertyId: string; inspectionId: string }>('tu_start_assignment_investigation', {
    p_assignment_id: assignment.id, p_org_id: input.orgId, p_actor: input.requestedByUserId,
    p_expected_updated_at: assignment.updated_at, p_template: reportTemplate, p_object_type: objectType,
    p_report_draft: reportTemplate ? createTuReportDraftFromTemplate(reportTemplate, { assignment_scope: assignment.scope_description ?? '' }) : null,
    p_early_reason: input.earlyStartReason ?? null,
  })
}

function buildSummary(detail: TuDetailRow, inspection?: InspectionRow | null, property?: PropertyRow | null): TuInspectionSummary {
  const objectType = resolveTuDetailObjectType(detail)
  return {
    inspectionId: detail.inspection_id,
    propertyId: detail.property_id ?? inspection?.property_id ?? null,
    assignmentId: detail.assignment_id,
    assignmentNumber: inspection?.assignment_number ?? null,
    title: detail.title ?? 'Teknisk utredning',
    projectType: detail.project_type,
    objectType,
    status: inspection?.status ?? null,
    date: inspection?.date ?? null,
    inspectionTime: inspection?.inspection_time ?? null,
    customerName: inspection?.customer_name ?? null,
    customerEmail: inspection?.customer_email ?? null,
    propertyAddress: property?.address ?? null,
    propertyCity: property?.city ?? null,
    cadastralId: property?.cadastral_id ?? null,
    brfName: detail.brf_name,
    apartmentNumber: detail.apartment_number,
    apartmentHolderName: detail.apartment_holder_name,
    scopeDescription: detail.scope_description,
    reportLockedAt: detail.report_locked_at,
    createdAt: detail.created_at,
    updatedAt: detail.updated_at,
  }
}

async function ensureTuInspectionAssignmentNumber(
  admin: TuSupabaseClient,
  inspection: InspectionRow | null
) {
  if (!inspection?.date || inspection.assignment_number) return inspection

  const { data: assignmentNumberRows, error: assignmentNumberError } = await admin
    .from('inspections')
    .select('assignment_number')
    .like('assignment_number', `${buildInspectionAssignmentNumberPrefix(inspection.date)}-%`)
    .eq('inspection_family', 'TU')

  if (assignmentNumberError) {
    throw new Error(assignmentNumberError.message ?? 'Kunde inte generera uppdragsnummer för TU.')
  }

  const assignmentNumber = getNextInspectionAssignmentNumber(inspection.date, assignmentNumberRows ?? [])
  if (!assignmentNumber) return inspection

  const { data: updatedInspection, error: updateError } = await admin
    .from('inspections')
    .update({ assignment_number: assignmentNumber })
    .eq('id', inspection.id)
    .is('assignment_number', null)
    .select(
      'id,property_id,status,date,inspection_time,assignment_number,customer_name,customer_email,customer_phone,customer_address,customer_postal_code,customer_city,created_at'
    )
    .maybeSingle()

  if (updateError) {
    throw new Error(updateError.message ?? 'Kunde inte spara uppdragsnummer för TU.')
  }

  return (updatedInspection as InspectionRow | null) ?? inspection
}

export async function listTuInvestigations(orgId: string): Promise<TuInspectionListItem[]> {
  const admin = createSupabaseAdminClient() as unknown as TuSupabaseClient
  const { data: detailData, error: detailError } = await admin
    .from('technical_investigation_details')
    .select(
      'inspection_id,org_id,inspector_profile_id,assignment_id,property_id,title,project_type,property_object_type,scope_description,brf_name,apartment_number,apartment_holder_name,background,basis,accessibility,report_draft,report_draft_updated_at,invoice_email,customer_details,report_template_key,report_template_title,report_template_version,report_template_applied_at,report_authoring_mode,report_workflow_profile,report_locked_at,created_by,created_at,updated_at'
    )
    .eq('org_id', orgId)
    .order('updated_at', { ascending: false })

  if (detailError) throw new Error(detailError.message ?? 'Kunde inte hämta TU-utredningar.')

  const details = (detailData ?? []) as TuDetailRow[]
  if (details.length === 0) return []

  const inspectionIds = details.map((detail) => detail.inspection_id)
  const propertyIds = [...new Set(details.map((detail) => detail.property_id).filter(Boolean) as string[])]

  const [{ data: inspectionData, error: inspectionError }, { data: propertyData, error: propertyError }, billingStatuses] =
    await Promise.all([
      admin
        .from('inspections')
        .select(
          'id,property_id,status,date,inspection_time,assignment_number,customer_name,customer_email,customer_phone,customer_address,customer_postal_code,customer_city,created_at'
        )
        .in('id', inspectionIds),
      propertyIds.length > 0
        ? admin
            .from('properties')
            .select('id,name,address,postal_code,city,municipality,cadastral_id,owner_name,client_name')
            .in('id', propertyIds)
        : Promise.resolve({ data: [], error: null }),
      getTuInvestigationBillingStatuses({ orgId, inspectionIds }),
    ])

  if (inspectionError) throw new Error(inspectionError.message ?? 'Kunde inte hämta TU-inspektioner.')
  if (propertyError) throw new Error(propertyError.message ?? 'Kunde inte hämta TU-fastigheter.')

  const inspectionRows = (inspectionData ?? []) as InspectionRow[]
  const propertyRows = (propertyData ?? []) as PropertyRow[]
  const inspections = new Map(inspectionRows.map((row) => [row.id, row]))
  const properties = new Map(propertyRows.map((row) => [row.id, row]))

  return details.map((detail) => ({
    ...buildSummary(
      detail,
      inspections.get(detail.inspection_id) ?? null,
      detail.property_id ? properties.get(detail.property_id) ?? null : null
    ),
    billing: { status: billingStatuses.get(detail.inspection_id)?.status ?? 'unavailable' },
  }))
}

export async function getTuInvestigationById(input: {
  orgId: string
  inspectionId: string
  ensureAssignmentNumber?: boolean
}): Promise<TuInvestigationDetails | null> {
  const admin = createSupabaseAdminClient() as unknown as TuSupabaseClient
  const { data: detailData, error: detailError } = await admin
    .from('technical_investigation_details')
    .select(
      'inspection_id,org_id,inspector_profile_id,assignment_id,property_id,title,project_type,property_object_type,scope_description,brf_name,apartment_number,apartment_holder_name,background,basis,accessibility,report_draft,report_draft_updated_at,invoice_email,customer_details,report_template_key,report_template_title,report_template_version,report_template_applied_at,report_authoring_mode,report_workflow_profile,report_locked_at,created_by,created_at,updated_at'
    )
    .eq('org_id', input.orgId)
    .eq('inspection_id', input.inspectionId)
    .maybeSingle()

  if (detailError) throw new Error(detailError.message ?? 'Kunde inte hämta TU-utredning.')
  if (!detailData) return null

  const detail = detailData as TuDetailRow
  const [{ data: inspectionData, error: inspectionError }, { data: propertyData, error: propertyError }] =
    await Promise.all([
      admin
        .from('inspections')
        .select(
          'id,property_id,status,date,inspection_time,assignment_number,customer_name,customer_email,customer_phone,customer_address,customer_postal_code,customer_city,created_at'
        )
        .eq('id', detail.inspection_id)
        .maybeSingle(),
      detail.property_id
        ? admin
            .from('properties')
            .select('id,name,address,postal_code,city,municipality,cadastral_id,owner_name,client_name')
            .eq('id', detail.property_id)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
    ])

  if (inspectionError) throw new Error(inspectionError.message ?? 'Kunde inte hämta TU-inspektion.')
  if (propertyError) throw new Error(propertyError.message ?? 'Kunde inte hämta TU-fastighet.')

  const inspection = input.ensureAssignmentNumber === false || detail.report_locked_at
    ? inspectionData as InspectionRow | null
    : await ensureTuInspectionAssignmentNumber(admin, inspectionData as InspectionRow | null)
  const property = propertyData as PropertyRow | null
  const assignment = detail.assignment_id
    ? await getAssignmentById(input.orgId, detail.assignment_id)
    : null
  const inspectorProfileId =
    detail.inspector_profile_id ??
    (detail.report_locked_at ? null : assignment?.responsible_profile_id ?? detail.created_by)
  let inspector: TuInspectorProfileRow | null = null
  try {
    inspector = await getTuInspectorProfile({
      profileId: inspectorProfileId,
      orgId: input.orgId,
    })
  } catch (error) {
    // A locked report is rendered from its immutable report snapshot. Keep it
    // readable and re-sendable if its former inspector is no longer an active
    // organization member; unlocked work must still fail closed.
    if (
      !detail.report_locked_at ||
      !(error instanceof Error && error.message === 'ORG_MEMBERSHIP_REQUIRED')
    ) {
      throw error
    }
  }
  const summary = buildSummary(detail, inspection, property)
  const tuCustomer = readTuCustomer(detail.customer_details) ?? readTuCustomer(assignment?.assignment_details?.tuCustomer)
  const assignmentBrfName = cleanText(assignment?.brf_name)
  const assignmentApartmentNumber = cleanText(assignment?.apartment_number)
  const assignmentApartmentHolderName = cleanText(assignment?.apartment_holder_name)
  const hasApartmentAssignmentFields = Boolean(assignmentBrfName || assignmentApartmentNumber)
  const resolvedSummary = {
    ...summary,
    objectType: detail.property_object_type ? summary.objectType : hasApartmentAssignmentFields ? 'apartment' : summary.objectType,
    brfName: cleanText(summary.brfName) ?? assignmentBrfName,
    apartmentNumber: cleanText(summary.apartmentNumber) ?? assignmentApartmentNumber,
    apartmentHolderName: cleanText(summary.apartmentHolderName) ?? assignmentApartmentHolderName,
  } satisfies TuInspectionSummary
  const reportDraft = upsertAssignmentScopeSectionText(
    upsertAssignmentPartiesSectionText(
      normalizeTuReportDraft(detail.report_draft),
      buildTuAssignmentPartiesText({ assignment, inspection, inspector })
    ),
    detail.scope_description
  )

  return {
    ...resolvedSummary,
    tuCustomer,
    orgId: detail.org_id,
    inspectorProfileId,
    reportTemplateKey: cleanText(detail.report_template_key),
    reportTemplateTitle: cleanText(detail.report_template_title),
    reportTemplateVersion: detail.report_template_version ?? null,
    reportTemplateAppliedAt: detail.report_template_applied_at ?? null,
    reportAuthoringMode: resolveTuReportAuthoringMode(
      detail.report_authoring_mode,
      detail.report_template_key
    ),
    reportWorkflowProfile: resolveTuWorkflowProfile(
      detail.report_workflow_profile,
      detail.report_template_key
    ),
    inspection: {
      id: detail.inspection_id,
      status: inspection?.status ?? null,
      date: inspection?.date ?? null,
      inspection_time: inspection?.inspection_time ?? null,
      assignment_number: inspection?.assignment_number ?? null,
      customer_name: inspection?.customer_name ?? null,
      customer_email: inspection?.customer_email ?? null,
      customer_phone: inspection?.customer_phone ?? null,
      customer_address: inspection?.customer_address ?? null,
      customer_postal_code: inspection?.customer_postal_code ?? null,
      customer_city: inspection?.customer_city ?? null,
    },
    property,
    assignment,
    inspector,
    reportDraft,
    background: detail.background,
    basis: detail.basis,
    accessibility: detail.accessibility,
  }
}

const TU_IMAGE_COLUMNS =
  'id,inspection_id,org_id,section_key,storage_bucket,file_path,caption,report_caption,sort_order,uploaded_by,created_at,updated_at'

function normalizeTuImageSectionKey(value: string | null | undefined): 'bank' | 'appendix' | 'cover' {
  if (value === 'appendix') return 'appendix'
  if (value === 'cover') return 'cover'
  return 'bank'
}

function mapTuInvestigationImage(row: TuImageRow, admin: TuStorageClient): TuInvestigationImage {
  const bucket = row.storage_bucket?.trim() || 'inspection-images'
  return {
    id: row.id,
    inspectionId: row.inspection_id,
    orgId: row.org_id,
    sectionKey: normalizeTuImageSectionKey(row.section_key),
    storageBucket: bucket,
    filePath: row.file_path,
    publicUrl: admin.storage.from(bucket).getPublicUrl(row.file_path).data.publicUrl,
    caption: row.caption,
    reportCaption: row.report_caption,
    sortOrder: row.sort_order ?? 100,
    uploadedBy: row.uploaded_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export async function listTuInvestigationImages(input: {
  orgId: string
  inspectionId: string
  sectionKey?: 'bank' | 'appendix' | 'cover'
}): Promise<TuInvestigationImage[]> {
  const admin = createSupabaseAdminClient() as unknown as TuStorageClient
  let query = admin
    .from('technical_investigation_images')
    .select(TU_IMAGE_COLUMNS)
    .eq('org_id', input.orgId)
    .eq('inspection_id', input.inspectionId)

  if (input.sectionKey) {
    query = query.eq('section_key', input.sectionKey)
  }

  const { data, error } = await query
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true })

  if (error) throw new Error(error.message ?? 'Kunde inte hämta TU-bilder.')

  return ((data ?? []) as TuImageRow[]).map((row) => mapTuInvestigationImage(row, admin))
}

export async function updateTuInvestigationDraft(input: {
  orgId: string
  inspectionId: string
  updatedBy: string
  patch: {
    inspectionDate?: string | null
    title?: string | null
    projectType?: string | null
    scopeDescription?: string | null
    propertyAddress?: string | null
    propertyPostalCode?: string | null
    propertyCity?: string | null
    objectType?: TuObjectType | null
    cadastralId?: string | null
    brfName?: string | null
    apartmentNumber?: string | null
    apartmentHolderName?: string | null
    background?: string | null
    basis?: string | null
    accessibility?: string | null
    reportDraft?: TuReportDraft
    tuCustomer?: TuCustomer
  }
}) {
  const hasInspectionDatePatch = 'inspectionDate' in input.patch
  const nextInspectionDate = cleanText(input.patch.inspectionDate)
  if (hasInspectionDatePatch && nextInspectionDate && !validTuSchedule({
    preferredDate: nextInspectionDate,
    preferredTime: '',
  })) {
    throw new Error('TU_INSPECTION_DATE_INVALID')
  }
  const admin = createSupabaseAdminClient() as unknown as TuSupabaseClient
  const existing = await getTuInvestigationById({
    orgId: input.orgId,
    inspectionId: input.inspectionId,
    ensureAssignmentNumber: false,
  })
  if (!existing) throw new Error('TU_INVESTIGATION_NOT_FOUND')
  if (existing.reportLockedAt) throw new Error('TU_REPORT_LOCKED')

  const hasPropertyLocationPatch =
    'propertyAddress' in input.patch
    || 'propertyPostalCode' in input.patch
    || 'propertyCity' in input.patch
  const nextPropertyAddress = 'propertyAddress' in input.patch
    ? cleanText(input.patch.propertyAddress)
    : cleanText(existing.property?.address)
  const nextPropertyPostalCode = 'propertyPostalCode' in input.patch
    ? cleanText(input.patch.propertyPostalCode)
    : cleanText(existing.property?.postal_code)
  const nextPropertyCity = 'propertyCity' in input.patch
    ? cleanText(input.patch.propertyCity)
    : cleanText(existing.property?.city)
  const propertyLocationChanged = hasPropertyLocationPatch && (
    nextPropertyAddress !== cleanText(existing.property?.address)
    || nextPropertyPostalCode !== cleanText(existing.property?.postal_code)
    || nextPropertyCity !== cleanText(existing.property?.city)
  )

  const payload: Record<string, unknown> = {
    updated_by: input.updatedBy,
  }

  if ('title' in input.patch) payload.title = cleanText(input.patch.title) ?? existing.title
  if ('tuCustomer' in input.patch) payload.customer_details = parseTuCustomer(input.patch.tuCustomer)
  if ('projectType' in input.patch) {
    payload.project_type = cleanText(input.patch.projectType) ?? existing.projectType ?? 'Fördjupad teknisk utredning'
  }
  if ('scopeDescription' in input.patch) payload.scope_description = cleanText(input.patch.scopeDescription)
  const resolvedObjectType =
    'objectType' in input.patch ? normalizeTuObjectType(input.patch.objectType) : existing.objectType
  if (
    'objectType' in input.patch ||
    'brfName' in input.patch ||
    'apartmentNumber' in input.patch ||
    'apartmentHolderName' in input.patch
  ) {
    payload.property_object_type = resolvedObjectType
    payload.brf_name =
      resolvedObjectType === 'apartment'
        ? cleanText('brfName' in input.patch ? input.patch.brfName : existing.brfName)
        : null
    payload.apartment_number =
      resolvedObjectType === 'apartment'
        ? cleanText('apartmentNumber' in input.patch ? input.patch.apartmentNumber : existing.apartmentNumber)
        : null
    payload.apartment_holder_name =
      resolvedObjectType === 'apartment'
        ? cleanText(
            'apartmentHolderName' in input.patch ? input.patch.apartmentHolderName : existing.apartmentHolderName
          )
        : null
  }
  if ('background' in input.patch) payload.background = cleanText(input.patch.background)
  if ('basis' in input.patch) payload.basis = cleanText(input.patch.basis)
  if ('accessibility' in input.patch) payload.accessibility = cleanText(input.patch.accessibility)
  if ('reportDraft' in input.patch) {
    payload.report_draft = normalizeTuReportDraft(input.patch.reportDraft)
    const referencedImages = tuInlineImageIds(payload.report_draft)
    if (referencedImages.length) {
      const availableImages = await listTuInvestigationImages({ orgId: input.orgId, inspectionId: input.inspectionId })
      const imageIds = new Set(availableImages.map(image => image.id))
      if (referencedImages.some(id => !imageIds.has(id))) {
        throw new Error(TU_INLINE_IMAGE_MISSING_MESSAGE)
      }
    }
    payload.report_draft_updated_at = new Date().toISOString()
  }

  const { error } = await admin
    .from('technical_investigation_details')
    .update(payload)
    .eq('org_id', input.orgId)
    .eq('inspection_id', input.inspectionId)

  if (error) throw new Error(error.message ?? 'Kunde inte spara TU-utredning.')

  if (hasPropertyLocationPatch && !existing.propertyId) throw new Error('TU_PROPERTY_NOT_FOUND')

  if (existing.propertyId && (
    'objectType' in input.patch
    || 'cadastralId' in input.patch
    || hasPropertyLocationPatch
  )) {
    const propertyPayload: Record<string, unknown> = {
      cadastral_id:
        resolvedObjectType === 'villa'
          ? cleanText('cadastralId' in input.patch ? input.patch.cadastralId : existing.cadastralId)
          : null,
    }
    if (hasPropertyLocationPatch) {
      propertyPayload.address = nextPropertyAddress
      propertyPayload.postal_code = nextPropertyPostalCode
      propertyPayload.city = nextPropertyCity
      if (
        !cleanText(existing.property?.name)
        || cleanText(existing.property?.name) === cleanText(existing.property?.address)
      ) {
        propertyPayload.name = toPropertyName(nextPropertyAddress, existing.title)
      }
      if (
        !cleanText(existing.property?.municipality)
        || cleanText(existing.property?.municipality) === cleanText(existing.property?.city)
      ) {
        propertyPayload.municipality = nextPropertyCity
      }
    }
    const { error: propertyError } = await admin
      .from('properties')
      .update(propertyPayload)
      .eq('id', existing.propertyId)

    if (propertyError) throw new Error(propertyError.message ?? 'Kunde inte spara TU-objekt.')
  }

  if (propertyLocationChanged) {
    const { data: workflowData, error: workflowReadError } = await admin
      .from('tu_analysis_workflows')
      .select('status,current_analysis_run_id')
      .eq('org_id', input.orgId)
      .eq('inspection_id', input.inspectionId)
      .maybeSingle()
    if (workflowReadError) throw new Error(workflowReadError.message ?? 'Kunde inte uppdatera analysstatus.')
    const workflow = workflowData as {
      status?: string | null
      current_analysis_run_id?: string | null
    } | null
    if (workflow && workflow.status !== 'in_progress') {
      const staleAt = new Date().toISOString()
      if (workflow.current_analysis_run_id) {
        const { error: runError } = await admin
          .from('tu_ai_runs')
          .update({
            status: 'cancelled',
            error_message: 'Källunderlaget ändrades efter att analysen startades.',
            progress_stage: 'cancelled',
            progress_message: 'Analysen avbröts eftersom underlaget ändrades.',
            heartbeat_at: staleAt,
            completed_at: staleAt,
          })
          .eq('id', workflow.current_analysis_run_id)
          .in('status', ['queued', 'processing'])
        if (runError) throw new Error(runError.message ?? 'Kunde inte avbryta den tidigare analysen.')
      }
      const { error: workflowError } = await admin
        .from('tu_analysis_workflows')
        .update({
          status: 'in_progress',
          analysis_approved_at: null,
          analysis_approved_by: null,
          analysis_stale_at: staleAt,
        })
        .eq('org_id', input.orgId)
        .eq('inspection_id', input.inspectionId)
      if (workflowError) throw new Error(workflowError.message ?? 'Kunde inte uppdatera analysstatus.')
    }
  }

  if (hasInspectionDatePatch || 'scopeDescription' in input.patch || 'reportDraft' in input.patch) {
    const inspectionPayload: Record<string, unknown> = {}
    if (hasInspectionDatePatch) inspectionPayload.date = nextInspectionDate
    if ('scopeDescription' in input.patch || 'reportDraft' in input.patch) {
      inspectionPayload.scope = 'scopeDescription' in input.patch
        ? cleanText(input.patch.scopeDescription)
        : existing.scopeDescription
    }
    const { data: savedInspection, error: inspectionError } = await admin
      .from('inspections')
      .update(inspectionPayload)
      .eq('id', input.inspectionId)
      .eq('inspection_family', 'TU')
      .select('id')
      .maybeSingle()
    if (inspectionError || !savedInspection) {
      throw new Error(hasInspectionDatePatch ? 'TU_INSPECTION_DATE_SAVE_FAILED' : 'Kunde inte spara TU-utredning.')
    }
  }

  return getTuInvestigationById({
    orgId: input.orgId,
    inspectionId: input.inspectionId,
  })
}

export async function deleteTuInvestigation(input: {
  orgId: string
  inspectionId: string
}) {
  const admin = createSupabaseAdminClient() as unknown as TuStorageClient
  const { data: detailData, error: detailError } = await admin
    .from('technical_investigation_details')
    .select('inspection_id,report_locked_at')
    .eq('org_id', input.orgId)
    .eq('inspection_id', input.inspectionId)
    .maybeSingle()

  if (detailError) throw new Error(detailError.message ?? 'Kunde inte hämta TU-utredning.')
  if (!detailData) throw new Error('TU_INVESTIGATION_NOT_FOUND')

  const detail = detailData as Pick<TuDetailRow, 'inspection_id' | 'report_locked_at'>
  if (detail.report_locked_at) throw new Error('TU_REPORT_LOCKED')

  const { data: imageRows, error: imageError } = await admin
    .from('technical_investigation_images')
    .select('storage_bucket,file_path')
    .eq('org_id', input.orgId)
    .eq('inspection_id', detail.inspection_id)

  if (imageError) throw new Error(imageError.message ?? 'Kunde inte hämta TU-bilder.')

  const pathsByBucket = new Map<string, string[]>()
  for (const row of (imageRows ?? []) as Array<Pick<TuImageRow, 'storage_bucket' | 'file_path'>>) {
    const bucket = row.storage_bucket?.trim() || 'inspection-images'
    const path = row.file_path?.trim()
    if (!path) continue
    pathsByBucket.set(bucket, [...(pathsByBucket.get(bucket) ?? []), path])
  }

  for (const [bucket, paths] of pathsByBucket) {
    const { error: storageError } = await admin.storage.from(bucket).remove(paths)
    if (storageError) throw new Error(storageError.message ?? 'Kunde inte radera TU-bilder.')
  }

  const { error: deleteError } = await admin
    .from('inspections')
    .delete()
    .eq('id', detail.inspection_id)

  if (deleteError) throw new Error(deleteError.message ?? 'Kunde inte radera TU-utredning.')

  return { inspectionId: detail.inspection_id }
}
