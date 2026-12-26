import { parseTuCustomer, TuCustomerError } from '@/lib/tu/customer'
import { TU_INLINE_IMAGE_MISSING_MESSAGE } from '@/lib/tu/inlineImages'
import { NextResponse } from 'next/server'
import {
  deleteTuInvestigation,
  getTuInvestigationById,
  normalizeTuReportDraft,
  requireTuContext,
  updateTuInvestigationDraft,
} from '@/lib/tu/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function jsonError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status })
}

function mapError(error: unknown) {
  if (error instanceof TuCustomerError) return jsonError(error.message, 400)
  const message = error instanceof Error ? error.message : ''
  if (message === TU_INLINE_IMAGE_MISSING_MESSAGE) return jsonError(message, 409)
  if (message === 'TU_WORK_PAUSED') return jsonError('Arbetet är pausat. Öppna uppdragsbekräftelsen och kontrollera dess status innan du fortsätter.', 409)
  if (message === 'TU_DELIVERY_BLOCKED') return jsonError('Uppdraget måste godkännas, accepteras och stämmas av innan utlåtandet kan fastställas eller skickas.', 409)
  if (message === 'UNAUTHORIZED') return jsonError('Inte inloggad.', 401)
  if (message === 'ORG_SELECTION_INVALID') return jsonError('Den valda organisationen är ogiltig.', 400)
  if (message === 'MODULE_ACCESS_REQUIRED') return jsonError('TU kräver egen modulbehörighet.', 403)
  if (message === 'ORG_MEMBERSHIP_REQUIRED') return jsonError('Ingen organisationskoppling hittades.', 403)
  if (message === 'TU_INVESTIGATION_NOT_FOUND') return jsonError('TU-utredningen hittades inte.', 404)
  if (message === 'TU_PROPERTY_NOT_FOUND') return jsonError('Objektet kunde inte uppdateras.', 409)
  if (message === 'TU_REPORT_LOCKED') return jsonError('Utlåtandet är låst och kan inte ändras.', 409)
  if (message === 'TU_INSPECTION_DATE_INVALID') return jsonError('Ange ett giltigt besiktningsdatum eller lämna datumet tomt.', 400)
  if (message === 'TU_INSPECTION_DATE_SAVE_FAILED') return jsonError('Besiktningsdatumet kunde inte sparas. Försök igen.', 500)
  return null
}

export async function GET(
  request: Request,
  context: { params: Promise<{ inspectionId: string }> }
) {
  try {
    const { inspectionId } = await context.params
    const searchParams = new URL(request.url).searchParams
    if (searchParams.getAll('orgId').length !== 1) {
      return jsonError('Välj arbetsorganisation innan utredningen hämtas.', 400)
    }
    const orgContext = await requireTuContext(searchParams.get('orgId'))
    const investigation = await getTuInvestigationById({
      orgId: orgContext.orgId,
      inspectionId,
    })
    if (!investigation) return jsonError('TU-utredningen hittades inte.', 404)
    return NextResponse.json({ investigation })
  } catch (error) {
    const mapped = mapError(error)
    if (mapped) return mapped
    return jsonError('Kunde inte hämta TU-utredning.', 500)
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ inspectionId: string }> }
) {
  try {
    const { inspectionId } = await context.params
    const searchParams = new URL(request.url).searchParams
    if (searchParams.getAll('orgId').length !== 1) {
      return jsonError('Välj arbetsorganisation innan utredningen sparas.', 400)
    }
    const orgContext = await requireTuContext(searchParams.get('orgId'))
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const patch: Parameters<typeof updateTuInvestigationDraft>[0]['patch'] = {}

    if ('tuCustomer' in body) patch.tuCustomer = parseTuCustomer(body.tuCustomer)
    if ('inspectionDate' in body) {
      if (body.inspectionDate !== null && typeof body.inspectionDate !== 'string') {
        throw new Error('TU_INSPECTION_DATE_INVALID')
      }
      patch.inspectionDate = body.inspectionDate as string | null
    }
    if ('title' in body) patch.title = typeof body.title === 'string' ? body.title : null
    if ('projectType' in body) patch.projectType = typeof body.projectType === 'string' ? body.projectType : null
    if ('scopeDescription' in body) {
      patch.scopeDescription = typeof body.scopeDescription === 'string' ? body.scopeDescription : null
    }
    if ('propertyAddress' in body) {
      patch.propertyAddress = typeof body.propertyAddress === 'string' ? body.propertyAddress : null
    }
    if ('propertyPostalCode' in body) {
      patch.propertyPostalCode = typeof body.propertyPostalCode === 'string' ? body.propertyPostalCode : null
    }
    if ('propertyCity' in body) {
      patch.propertyCity = typeof body.propertyCity === 'string' ? body.propertyCity : null
    }
    if ('objectType' in body) {
      patch.objectType = body.objectType === 'apartment' ? 'apartment' : 'villa'
    }
    if ('cadastralId' in body) patch.cadastralId = typeof body.cadastralId === 'string' ? body.cadastralId : null
    if ('brfName' in body) patch.brfName = typeof body.brfName === 'string' ? body.brfName : null
    if ('apartmentNumber' in body) {
      patch.apartmentNumber = typeof body.apartmentNumber === 'string' ? body.apartmentNumber : null
    }
    if ('apartmentHolderName' in body) {
      patch.apartmentHolderName = typeof body.apartmentHolderName === 'string' ? body.apartmentHolderName : null
    }
    if ('background' in body) patch.background = typeof body.background === 'string' ? body.background : null
    if ('basis' in body) patch.basis = typeof body.basis === 'string' ? body.basis : null
    if ('accessibility' in body) {
      patch.accessibility = typeof body.accessibility === 'string' ? body.accessibility : null
    }
    if ('reportDraft' in body) patch.reportDraft = normalizeTuReportDraft(body.reportDraft)

    const investigation = await updateTuInvestigationDraft({
      orgId: orgContext.orgId,
      inspectionId,
      updatedBy: orgContext.userId,
      patch,
    })

    return NextResponse.json({ investigation })
  } catch (error) {
    const mapped = mapError(error)
    if (mapped) return mapped
    return jsonError('Kunde inte spara TU-utredning.', 500)
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ inspectionId: string }> }
) {
  try {
    const { inspectionId } = await context.params
    const searchParams = new URL(request.url).searchParams
    if (searchParams.getAll('orgId').length !== 1) {
      return jsonError('Välj arbetsorganisation innan utredningen raderas.', 400)
    }
    const orgContext = await requireTuContext(searchParams.get('orgId'))
    const result = await deleteTuInvestigation({
      orgId: orgContext.orgId,
      inspectionId,
    })

    return NextResponse.json(result)
  } catch (error) {
    const mapped = mapError(error)
    if (mapped) return mapped
    return jsonError('Kunde inte radera TU-utredning.', 500)
  }
}
