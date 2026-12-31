import { customerOfferContext, customerOfferError, offerRequestBody } from '@/lib/action-cases/customerOffersHttp'
import { changeChoiceOrder, readChoiceOrder } from '@/lib/action-cases/choiceOrderServer'

export const runtime = 'nodejs'
export const maxDuration = 120
type Params = { params: Promise<{ caseId:string; categoryId:string }> }
const problems: Record<string,string> = {
  ORDER_INVALID: 'Kontrollera beställare, pris, betalningsvillkor och datum.',
  ORDER_FORBIDDEN: 'Endast projektansvarig kan hantera tilläggsbeställningar.',
  ORDER_CLOSED: 'Projektets ekonomi är stängd.',
  ORDER_UNAVAILABLE: 'Tilläggsbeställningar är inte tillgängliga.',
  ORDER_STALE: 'En nyare version finns. Öppna tillägget igen.',
  ORDER_SAVE: 'Sparningen kunde inte bekräftas. Öppna tillägget igen innan du försöker på nytt.',
  ORDER_FILES: 'Kontrollera PDF-filerna. Dokumentet med bilagor får vara högst 20 MB.',
  ORDER_USED: 'Betalningsplanen används redan. Stäm av tidigare delbetalningar innan du ändrar avtalet.',
  ORDER_CUSTOMER: 'Kundkopplingen har ändrats. Kontrollera beställaren och skapa en ny version.',
  ORDER_LEGAL_NAME: 'Välj en avsändarprofil eller ange organisationens juridiska företagsnamn innan du skapar beställningens PDF.',
  ORDER_OVERLAP: 'Arbetet är redan kopplat till en annan debitering. Kontrollera Underlag och fakturor.',
}
function failure(error: unknown) {
  const key = error instanceof Error ? error.message : ''
  return problems[key] ? Response.json({ error:problems[key] },{ status:key === 'ORDER_FORBIDDEN' ? 403 : 409 }) : customerOfferError(error)
}
export async function GET(request: Request, {params}: Params) {
  try {
    const {caseId,categoryId} = await params
    return await readChoiceOrder(await customerOfferContext(),caseId,categoryId,new URL(request.url).searchParams)
  } catch (error) { return failure(error) }
}
export async function POST(request: Request, {params}: Params) {
  try {
    const {caseId,categoryId} = await params
    const result = await changeChoiceOrder(await customerOfferContext(),caseId,categoryId,await offerRequestBody(request))
    return result instanceof Response ? result : Response.json(result)
  } catch (error) { return failure(error) }
}
