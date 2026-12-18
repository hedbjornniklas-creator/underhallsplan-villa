import { NextResponse } from 'next/server'
import { requireModuleAccess } from '@/lib/access/server'
import { requireOrgContext } from '@/lib/assignments/server'
import {
  abortActionCaseUpload,
  addActionCaseItem,
  addActionCaseParticipant,
  completeActionCaseUpload,
  createActionCase,
  createActionCaseCostLine,
  createActionCaseSignedUpload,
  deleteActionCaseAttachment,
  enableBuildingProject,
  getActionCaseRegister,
  getActionCaseWorkspace,
  issueActionCaseParticipantLink,
  deleteActionCaseCostLine,
  deleteActionCaseItem,
  updateActionCaseAttachmentGrants,
  updateActionCaseItem,
  saveActionCaseScope,
  updateActionCaseCostLine,
  saveActionCaseCalculation,
  applyActionCaseCostSuggestions,
  setNextProjectNumber,
} from '@/lib/action-cases/server'
import { generateActionCaseCosts } from '@/lib/action-cases/costingAiServer'
import { scheduleActionCaseAiAdminAlert } from '@/lib/action-cases/costingAiAlerts'
import { handleQuoteAction, sendQuoteRequest } from '@/lib/action-cases/quotesServer'
import { handleRequestAction, sendGroupedRequest } from '@/lib/action-cases/quoteRequestsServer'
import { handleWorkPartAction } from '@/lib/action-cases/workPartsServer'
import { handleQuotePackageAction } from '@/lib/action-cases/quotePackagesServer'
import { revokeRfqDelivery } from '@/lib/action-cases/rfqDeliveryServer'
import { scopeSavePayload } from '@/lib/action-cases/scopeDraft'
import { workReadinessCommand } from '@/lib/action-cases/workReadiness'
import { setCostLineComplete } from '@/lib/action-cases/costCompletionServer'
import { assertContractWorkMutation, writeContractWorkPrice } from '@/lib/action-cases/contractWorkServer'
import { saveProjectCustomerPricing } from '@/lib/action-cases/projectCustomerPricingServer'

export const dynamic = 'force-dynamic'
export const maxDuration = 90

async function context() {
  const org = await requireOrgContext()
  await requireModuleAccess({ productKey: 'dashboard', moduleKey: 'tasks', scopeType: 'organization', scopeId: org.orgId })
  return { orgId: org.orgId, userId: org.userId, isOrgAdmin: org.role === 'admin' }
}

function errorResponse(error: unknown) {
  const code = error instanceof Error ? error.message : 'ACTION_CASE_UNKNOWN'
  if (code === 'UNAUTHORIZED') return NextResponse.json({ error: 'Inte inloggad.', code }, { status: 401 })
  if (code === 'MODULE_ACCESS_REQUIRED') return NextResponse.json({ error: 'Du saknar behörighet till Gizmo.', code }, { status: 403 })
  if (code === 'ACTION_CASE_PROJECT_TITLE_REQUIRED') return NextResponse.json({ error: 'Ange projektets namn.', code }, { status: 400 })
  if (code === 'ACTION_CASE_REQUIRED_FIELDS') return NextResponse.json({ error: 'Fyll i titel, beställare och objektadress.', code }, { status: 400 })
  if (code === 'ACTION_CASE_ITEM_REQUIRED') return NextResponse.json({ error: 'Lägg till minst en åtgärd.', code }, { status: 400 })
  if (code === 'ACTION_CASE_PARTICIPANT_INVALID') return NextResponse.json({ error: 'Ange namn och e-post eller telefon för underentreprenören.', code }, { status: 400 })
  if (code === 'ACTION_CASE_FILE_TOO_LARGE') return NextResponse.json({ error: 'Filen är för stor. Maximal storlek är 25 MB.', code }, { status: 400 })
  if (code === 'ACTION_CASE_FILE_INVALID') return NextResponse.json({ error: 'Filtypen stöds inte eller filuppgifterna är ogiltiga.', code }, { status: 400 })
  if (code === 'ACTION_CASE_FILE_UPLOAD_INCOMPLETE') return NextResponse.json({ error: 'Uppladdningen blev inte komplett. Försök igen.', code }, { status: 409 })
  if (code === 'ACTION_CASE_NOT_FOUND') return NextResponse.json({ error: 'Åtgärdsärendet kunde inte hittas.', code }, { status: 404 })
  if (code === 'ACTION_CASE_FILE_NOT_FOUND') return NextResponse.json({ error: 'Filen kunde inte hittas.', code }, { status: 404 })
  if (code === 'ACTION_CASE_FILE_IN_USE') return NextResponse.json({ error: 'Filen ingår i sparat underlag eller historik och kan inte tas bort.', code }, { status: 409 })
  if (code === 'ACTION_CASE_COST_LINE_INVALID') return NextResponse.json({ error: 'Kontrollera kalkylradens beskrivning, mängd, pris och påslag.', code }, { status: 400 })
  if (code === 'ACTION_CASES_SCHEMA_REQUIRED') return NextResponse.json({ error: 'Databasmigrationen för åtgärdsärenden behöver köras.', code }, { status: 503 })
  const quoteErrors: Record<string, [number, string]> = {
    ORG_ADMIN_REQUIRED: [403, 'En organisationsadministratör behöver ändra nästa projektnummer.'],
    ORG_MEMBERSHIP_REQUIRED: [403, 'Du behöver vara aktiv medlem i organisationen.'],
    ACTION_CASE_PROJECT_SCHEMA_REQUIRED: [503, 'Databasmigrationen för projektregistret behöver köras.'],
    ACTION_CASE_PROJECT_NUMBER_EXHAUSTED: [409, 'Projektnummerserien har nått sitt högsta nummer.'],
    ACTION_CASE_PROJECT_REQUEST_INVALID: [400, 'Begäran för att skapa projektet är ogiltig. Öppna projektformuläret igen.'],
    ACTION_CASE_PROJECT_REQUEST_CONFLICT: [409, 'Projektet kunde inte skapas med den här begäran. Öppna projektformuläret igen.'],
    ACTION_CASE_PROJECT_NEXT_NUMBER_INVALID: [400, 'Ange ett giltigt projektnummer.'],
    ACTION_CASE_PROJECT_NEXT_NUMBER_BELOW_CURRENT: [409, 'Nästa projektnummer är redan högre. Ladda om projektlistan och välj ett nytt nummer.'],
    ACTION_CASE_PROJECT_CONVERSION_FORBIDDEN: [403, 'Du saknar behörighet att aktivera byggfunktionerna i projektet.'],
    ACTION_CASE_PROJECT_CONVERSION_UNAVAILABLE: [409, 'Byggfunktionerna kan bara aktiveras i ett öppet projekt.'],
    PROJECT_PRICE_STALE: [409, 'Kundprisvillkoren eller dokumenten har ändrats. Dina ändringar är kvar; hämta aktuellt underlag innan du fortsätter.'],
    PROJECT_PRICE_READ_ONLY: [409, 'Momentets kundpris ändras i Kalkyl, inte i Offert eller Avtal.'],
    PROJECT_PRICE_HOURS: [409, 'Offerten har en separat timuppskattning med ett gemensamt timpris. Granska och ta bort den under Priset innan momentens egna prisvillkor kopplas in. Inga timmar eller belopp fördelas automatiskt.'],
    PROJECT_PRICE_ADOPT_REQUIRED: [409, 'Bekräfta först vilka gemensamma kundprisvillkor som ska användas.'],
    PROJECT_PRICE_MANUAL_TOTAL: [409, 'Utkastet har en manuell klumpsumma. Välj summan av prisraderna i dokumentets prisinställningar innan du kopplar momentets kundpris. Belopp fördelas inte automatiskt.'],
    PROJECT_PRICE_APPROXIMATE: [409, 'Utkastet innehåller en ungefärlig prisuppgift. Hantera den i dokumentets prisinställningar innan planeringsbudget kopplas in.'],
    PROJECT_PRICE_REQUEST_CONFLICT: [409, 'Sparningen kunde inte bekräftas. Dina ändringar är kvar.'],
    PROJECT_PRICE_UNCONFIRMED: [503, 'Kundpriset kunde inte bekräftas. Försök igen med samma sparning.'],
    ACTION_CASE_CALCULATION_CLIENT_OLD: [409, 'Den här fliken använder en äldre kalkylredigerare. Behåll dina uppgifter och ladda om sidan innan du fortsätter.'],
    ACTION_CASE_CALCULATION_SCHEMA: [503, 'Bakgrundssparning av kalkylen behöver aktiveras i databasen. Dina ändringar är kvar.'],
    ACTION_CASE_CALCULATION_REQUEST_CONFLICT: [409, 'Kalkylen kunde inte bekräftas. Hämta sparade uppgifter innan du fortsätter. Dina ändringar är kvar.'],
    ACTION_CASE_CONTRACT_LOCKED: [409, 'Momentet ingår i ett låst avtal. Omfattning, pris och kalkyl kan inte ändras.'],
    ACTION_CASE_CONTRACT_SCHEMA: [503, 'Databasmigrationen för kopplingen mellan Kalkyl och Avtal behöver köras.'],
    ACTION_CASE_CONTRACT_READ_FAILED: [503, 'Avtalslåsningen kunde inte kontrolleras. Försök igen.'],
    CONTRACT_WORK_INVALID: [400, 'Ange ett belopp eller lämna priset tomt.'],
    CUSTOMER_OFFER_INVALID: [400, 'Priset kan inte ändras på detta sätt. Kontrollera prisformen i Avtal.'],
    CUSTOMER_OFFER_NOT_FOUND: [404, 'Avtalsmomentet kunde inte hittas.'],
    CUSTOMER_OFFER_STALE: [409, 'Avtalet har ändrats. Ladda om underlaget innan du försöker igen.'],
    CUSTOMER_OFFER_LOCKED: [409, 'Avtalet är låst för signering.'],
    CUSTOMER_OFFER_LINK_CONFLICT: [409, 'Momentet har motstridiga rubriker i avtalet. Ändra en rubrik i taget.'],
    ACTION_CASE_ITEM_DELETE_LOCKED: [409, 'Åtgärden är offererad eller har gått vidare till utförande och kan inte tas bort.'],
    ACTION_CASE_ITEM_DELETE_QUOTES: [409, 'Åtgärden används i en UE-offert eller offertförfrågan. Ta bort kopplingen i oskickade utkast först. Skickade underlag bevaras.'],
    ACTION_CASE_ITEM_DELETE_OFFER: [409, 'Åtgärden finns i ett kundavtal eller offertutkast. Ta bort arbetsdelen ur oskickade utkast först. Skickade avtal bevaras.'],
    ACTION_CASE_ITEM_DELETE_SCHEDULE: [409, 'Åtgärden finns i tidsplanen. Ta bort momentet där och uppdatera eventuell delad tidsplan först.'],
    ACTION_CASE_ITEM_DELETE_FAILED: [500, 'Åtgärden kunde inte tas bort. Försök igen.'],
    ACTION_CASE_RFQ_COPY_FAILED: [502, 'Underlaget kunde inte förberedas. Dina val är kvar. Försök igen.'],
    ACTION_CASE_RFQ_CONFIG: [503, 'Utskicket kunde inte förberedas just nu. Kontakta administratören.'],
    ACTION_CASE_RFQ_ACCESS_CLOSED: [409, 'Länken har stängts. Skapa en ny förfrågan för ett nytt utskick.'],
    ACTION_CASE_RFQ_NOT_FOUND: [404, 'Offertunderlaget kunde inte hittas.'],
    ACTION_CASE_RFQ_FAILED: [503, 'Offertunderlaget kunde inte hanteras just nu. Försök igen.'],
    ACTION_CASE_WORK_PART_INVALID: [400, 'Kontrollera arbetsdelens namn och valda kalkylrader.'],
    ACTION_CASE_PACKAGE_INVALID: [400, 'Kontrollera grupppris, omfattning och valda kalkylrader.'],
    ACTION_CASE_PACKAGE_ALLOCATION_REQUIRED: [409, 'Bekräfta ett separat pris för arbetsdelen. Ett gemensamt paketpris får inte delas upp automatiskt.'],
    ACTION_CASE_PACKAGE_STALE: [409, 'Prisunderlaget har ändrats. Öppna förfrågan igen och kontrollera grupppriset.'],
    ACTION_CASE_PACKAGE_ACTIVE: [409, 'Ta bort grupppriset ur kalkylen innan dess underlag eller villkor ändras.'],
    ACTION_CASE_PACKAGE_REMOVE_FIRST: [409, 'Ta bort grupppriset ur kalkylen innan dess underlag eller villkor ändras.'],
    ACTION_CASE_PACKAGE_USE_RPC: [409, 'Hantera grupppriset i den samlade offertförfrågan.'],
    ACTION_CASE_PACKAGE_NOT_ACCEPTED: [409, 'Detta grupppris är inte längre valt. Öppna förfrågan igen.'],
    ACTION_CASE_PACKAGE_RESPONSE_REQUIRED: [409, 'Förfrågan måste vara skickad innan ett grupppris registreras.'],
    ACTION_CASE_PACKAGE_UNCHECKED: [400, 'Kontrollera gruppprisets belopp och omfattning innan det används.'],
    ACTION_CASE_PACKAGE_GROUP_NOT_FOUND: [404, 'Prisgruppen kunde inte hittas i förfrågan.'],
    ACTION_CASE_PACKAGE_AMOUNT_MISMATCH: [409, 'Grupppriset stämmer inte med det registrerade paketpriset. Kontrollera offertuppgifterna.'],
    ACTION_CASE_PACKAGE_CONFLICT: [409, 'En eller flera rader ingår redan i ett valt offertpris. Ta bort det tidigare prisvalet först.'],
    ACTION_CASE_WORK_PART_NOT_FOUND: [404, 'Arbetsdelen finns inte längre. Öppna åtgärden igen.'],
    ACTION_CASE_WORK_PART_NOT_EMPTY: [409, 'Flytta arbetsdelens kalkylrader innan den tas bort.'],
    ACTION_CASE_ITEM_LOCKED: [409, 'Kalkylen kan inte ändras i uppdragets nuvarande status.'],
    ACTION_CASE_COST_LINE_DIRECT_REQUIRED: [409, 'Valda rader använder offertpris. Återgå till egen kalkyl innan de redigeras eller flyttas.'],
    ACTION_CASE_COST_LINE_NOT_FOUND: [404, 'En vald kalkylrad finns inte längre. Öppna åtgärden igen.'],
    ACTION_CASE_REQUEST_INVALID: [400, 'Kontrollera mottagare, valda arbeten och uppgifter i förfrågan.'],
    ACTION_CASE_REQUEST_NOT_FOUND: [404, 'Offertförfrågan kunde inte hittas.'],
    ACTION_CASE_REQUEST_USE_GROUP: [409, 'Öppna den samlade förfrågan för att hantera utskicket.'],
    ACTION_CASE_REQUEST_PACKAGE_PRICE: [409, 'Bekräfta i den samlade förfrågan att UE:s delpriser gäller vid separat beställning. Ett paketpris får inte användas som fristående delpriser.'],
    ACTION_CASE_QUOTE_INVALID: [400, 'Kontrollera offertens uppgifter, belopp och e-postadress.'],
    ACTION_CASE_QUOTE_NOT_FOUND: [404, 'Offerten kunde inte hittas.'],
    ACTION_CASE_QUOTE_WORK_REQUIRED: [400, 'Offerter ska kopplas till en arbetsrad.'],
    ACTION_CASE_QUOTE_UNCHECKED: [400, 'Kontrollera offertens belopp och omfattning först.'],
    ACTION_CASE_QUOTE_STALE: [409, 'Underlaget har ändrats eller offerten har gått ut. Uppdatera vyn och kontrollera omfattningen.'],
    ACTION_CASE_QUOTE_COVERAGE: [409, 'Kontrollera vilka rader som ingår i vald offert. Ta bort offertvalet innan en sådan rad ändras. En rad kan inte ingå i två valda offerter.'],
    ACTION_CASE_QUOTE_SENT_IMMUTABLE: [409, 'En påbörjad eller skickad förfrågan kan inte ändras eller tas bort. Skapa en ny förfrågan.'],
    ACTION_CASE_QUOTE_CONFIRM_REQUIRED: [400, 'Granska och bekräfta förfrågan innan den skickas.'],
    ACTION_CASE_QUOTE_MAIL_CONFIG: [503, 'Mejltjänsten behöver konfigureras innan offertförfrågningar kan skickas.'],
    ACTION_CASE_QUOTE_REPLY_REQUIRED: [400, 'Din profil behöver en e-postadress för offertsvaret.'],
    ACTION_CASE_QUOTE_PRIVATE_DOCUMENT: [400, 'Offertdokument från UE får inte bifogas i en offertförfrågan.'],
    ACTION_CASE_QUOTE_SEND_BUSY: [409, 'Förfrågan håller redan på att skickas. Vänta en stund.'],
    ACTION_CASE_QUOTE_SEND_UNKNOWN: [409, 'Utskickets status behöver kontrolleras innan en ny förfrågan skickas. Kontakta administratören.'],
    ACTION_CASE_QUOTE_SEND_FAILED: [502, 'Kunde inte bekräfta utskicket. Försök igen med samma förfrågan för att undvika dubbelutskick.'],
  }
  if (quoteErrors[code]) return NextResponse.json({ error: quoteErrors[code][1], code }, { status: quoteErrors[code][0] })
  const aiServiceErrors: Record<string, number> = {
    ACTION_CASE_AI_NOT_CONFIGURED: 503,
    ACTION_CASE_AI_CREDIT_BALANCE: 503,
    ACTION_CASE_AI_QUOTA_EXCEEDED: 503,
    ACTION_CASE_AI_ACCESS_FAILED: 503,
    ACTION_CASE_AI_ORG_LIMIT: 429,
    ACTION_CASE_AI_TIMEOUT: 504,
    ACTION_CASE_AI_RATE_LIMIT: 429,
    ACTION_CASE_AI_INVALID: 502,
    ACTION_CASE_AI_FAILED: 502,
    ACTION_CASE_AI_SAVE_FAILED: 500,
  }
  if (aiServiceErrors[code]) {
    scheduleActionCaseAiAdminAlert(code)
    return NextResponse.json({
      error: 'Kalkylförslaget kunde inte skapas just nu. Försök igen senare. Dina befintliga kalkylrader är kvar.',
      code: 'ACTION_CASE_AI_UNAVAILABLE',
    }, { status: aiServiceErrors[code] })
  }
  const aiErrors: Record<string, [number, string]> = {
    ACTION_CASE_SCOPE_ATTACHMENTS_INVALID: [400, 'Filvalet kunde inte sparas. Välj högst 50 tillgängliga filer från detta uppdrag.'],
    ACTION_CASE_SCOPE_NOTES_INVALID: [400, 'Förutsättningar, Ingår inte och Avrådan får innehålla högst 6 000 tecken vardera.'],
    ACTION_CASE_ITEM_STALE: [409, 'Åtgärden har ändrats sedan den öppnades. Öppna den igen innan du sparar.'],
    ACTION_CASE_AI_FILES_TOO_LARGE: [400, 'Det valda underlaget är för stort för AI. Välj högst 20 filer och sammanlagt högst 25 MB under Omfattning.'],
    ACTION_CASE_AI_FILE_UNREADABLE: [400, 'En vald fil kunde inte läsas. Kontrollera bilder och dokument under Omfattning och försök igen.'],
    ACTION_CASE_AI_SCOPE_REQUIRED: [400, 'Spara arbetets omfattning innan du skapar ett kalkylförslag.'],
    ACTION_CASE_AI_SCOPE_TOO_LONG: [400, 'Underlaget är för stort. Avgränsa åtgärdens omfattning.'],
    ACTION_CASE_AI_STALE: [409, 'Omfattningen eller kalkylen har ändrats. Skapa ett nytt förslag.'],
    ACTION_CASE_AI_NOT_FOUND: [404, 'Förslaget finns inte längre. Uppdatera ärendet.'],
  }
  if (aiErrors[code]) return NextResponse.json({ error: aiErrors[code][1], code }, { status: aiErrors[code][0] })
  return NextResponse.json({ error: 'Åtgärdsärendet kunde inte hanteras just nu.', code }, { status: 500 })
}

const projectId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const invalidProject = () => NextResponse.json({ error: 'Ogiltigt projekt.' }, { status: 400 })

export async function GET(request: Request) {
  try {
    const ctx = await context()
    const query = new URL(request.url).searchParams
    const caseId = query.get('caseId')
    if (caseId !== null && !projectId.test(caseId)) return invalidProject()
    if (caseId === null && query.get('view') === 'register') return NextResponse.json({ workspace: await getActionCaseRegister(ctx) })
    return NextResponse.json({ workspace: await getActionCaseWorkspace(ctx, caseId ?? undefined) })
  }
  catch (error) { return errorResponse(error) }
}

export async function POST(request: Request) {
  try {
    const body = await request.json() as Record<string, unknown>
    const action = typeof body.action === 'string' ? body.action : ''
    const payload = body.payload && typeof body.payload === 'object' ? body.payload as Record<string, unknown> : {}
    const ctx = await context()
    // Restrict only the response read. The mutation still uses its own validated payload and guards.
    const { workspaceCaseId } = body
    if (workspaceCaseId !== undefined && (typeof workspaceCaseId !== 'string' || !projectId.test(workspaceCaseId))) return invalidProject()
    if (['save_calculation', 'save_item_readiness', 'save_project_customer_pricing', 'enable_building_project', 'set_next_project_number'].includes(action) && request.headers.get('origin') !== new URL(request.url).origin) return NextResponse.json({ error: 'Begäran måste komma från samma webbplats.' }, { status: 403 })
    if (action === 'save_item_readiness') {
      const command = workReadinessCommand(payload)
      const links = await assertContractWorkMutation(ctx, 'update_item', command)
      return NextResponse.json(await updateActionCaseItem(ctx, command, command.caseId, links))
    }
    await assertContractWorkMutation(ctx, action, payload)
    if (action === 'save_item_scope') return NextResponse.json(await saveActionCaseScope(ctx, scopeSavePayload(payload)))
    if (action === 'save_calculation') return NextResponse.json(await saveActionCaseCalculation(ctx, payload))
    if (action === 'save_project_customer_pricing') return NextResponse.json({ ...await saveProjectCustomerPricing(ctx, payload), workspace: await getActionCaseWorkspace(ctx, workspaceCaseId) })
    let accessUrl: string | undefined
    let itemId: string | undefined
    let upload: Awaited<ReturnType<typeof createActionCaseSignedUpload>> | undefined
    let caseId: string | undefined
    let attachmentId: string | undefined
    if (action === 'create_case') caseId = await createActionCase(ctx, payload)
    else if (action === 'enable_building_project') caseId = await enableBuildingProject(ctx, payload)
    else if (action === 'set_next_project_number') await setNextProjectNumber(ctx, payload)
    else if (action === 'update_contract_work_price') await writeContractWorkPrice(ctx, payload)
    else if (action === 'update_item') await updateActionCaseItem(ctx, payload)
    else if (action === 'delete_item') await deleteActionCaseItem(ctx, payload)
    else if (action === 'add_item') itemId = await addActionCaseItem(ctx, payload)
    else if (action === 'add_participant') await addActionCaseParticipant(ctx, payload)
    else if (action === 'create_signed_upload') upload = await createActionCaseSignedUpload(ctx, payload)
    else if (action === 'abort_upload') await abortActionCaseUpload(ctx, payload)
    else if (action === 'complete_upload') {
      attachmentId = await completeActionCaseUpload(ctx, payload)
      if (payload.questionId) return NextResponse.json({ attachmentId })
    }
    else if (action === 'update_attachment_grants') await updateActionCaseAttachmentGrants(ctx, payload)
    else if (action === 'delete_attachment') await deleteActionCaseAttachment(ctx, payload)
    else if (action === 'issue_participant_link') accessUrl = await issueActionCaseParticipantLink(ctx, payload, new URL(request.url).origin)
    else if (action === 'create_cost_line') await createActionCaseCostLine(ctx, payload)
    else if (action === 'delete_cost_line') await deleteActionCaseCostLine(ctx, payload)
    else if (action === 'update_cost_line') await updateActionCaseCostLine(ctx, payload)
    else if (action === 'set_cost_line_complete') await setCostLineComplete(ctx, payload)
    else if (action === 'generate_cost_suggestions') await generateActionCaseCosts(ctx, payload)
    else if (action === 'apply_cost_suggestions') await applyActionCaseCostSuggestions(ctx, payload)
    else if (action === 'work_quote') await handleQuoteAction(ctx, payload)
    else if (action === 'send_quote_request') await sendQuoteRequest(ctx, payload, new URL(request.url).origin)
    else if (action === 'quote_request') await handleRequestAction(ctx, payload)
    else if (action === 'work_part') await handleWorkPartAction(ctx, payload)
    else if (action === 'quote_package') await handleQuotePackageAction(ctx, payload)
    else if (action === 'send_grouped_quote_request') await sendGroupedRequest(ctx, payload, new URL(request.url).origin)
    else if (action === 'revoke_rfq_delivery') await revokeRfqDelivery(ctx, payload)
    else throw new Error('ACTION_CASE_ACTION_INVALID')
    if ((workspaceCaseId || payload.questionId) && (action === 'create_signed_upload' || action === 'abort_upload')) {
      return NextResponse.json({ upload })
    }
    return NextResponse.json({ workspace: await getActionCaseWorkspace(ctx, workspaceCaseId), accessUrl, upload, itemId, caseId, attachmentId })
  } catch (error) { return errorResponse(error) }
}
