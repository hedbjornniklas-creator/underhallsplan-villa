import { NextResponse } from 'next/server'
import { requireOrgContext } from '@/lib/assignments/server'
import { requireModuleAccess } from '@/lib/access/server'

export async function customerOfferContext() {
  const org = await requireOrgContext()
  await requireModuleAccess({
    productKey: 'dashboard',
    moduleKey: 'tasks',
    scopeType: 'organization',
    scopeId: org.orgId
  })
  return { orgId: org.orgId, userId: org.userId, isOrgAdmin: org.role === 'admin' }
}
export async function offerRequestBody(request: Request) {
  if (
    request.headers.get('origin') &&
    request.headers.get('origin') !== new URL(request.url).origin
  )
    throw new Error('CUSTOMER_OFFER_CLOSED')
  const raw = await request.text()
  if (raw.length > 500000) throw new Error('CUSTOMER_OFFER_INVALID')
  try {
    const body = JSON.parse(raw)
    if (!body || typeof body !== 'object' || Array.isArray(body))
      throw new Error()
    return body as Record<string, unknown>
  } catch {
    throw new Error('CUSTOMER_OFFER_INVALID')
  }
}
export function customerOfferError(error: unknown) {
  const code = error instanceof Error ? error.message : ''
  const errors: Record<string, [number, string]> = {
    CUSTOMER_PRESENTATION_INVALID: [400, 'Kontrollera beställartyp och momsvisning. Privatpriser visas inklusive moms.'],
    CUSTOMER_PRESENTATION_STALE: [409, 'Projektets beställaruppgifter eller utkast har ändrats. Hämta sparade uppgifter innan du fortsätter.'],
    CUSTOMER_PRESENTATION_IDENTITY: [409, 'Ta först hand om personnummer eller extra beställare i Avtal. De tas inte bort automatiskt vid byte till företag eller förening.'],
    CUSTOMER_PRESENTATION_CUSTOMER: [409, 'Beställartypen måste stämma med den kopplade kunden. Välj rätt kund eller uppdatera kundtypen i kundregistret först.'],
    CUSTOMER_PRESENTATION_SCHEMA: [503, 'Projektets momsvisning behöver aktiveras i databasen.'],
    CUSTOMER_PRESENTATION_FAILED: [500, 'Beställarvalet kunde inte bekräftas. Dina val är kvar; försök igen.'],
    PROJECT_ADMIN_INVALID: [400, 'Kontrollera underlagets datum, rader och belopp.'],
    BILLING_USE_FLOW: [409, 'Använd projektets nya Fakturering. Tidigare underlag är skrivskyddade.'],
    BILLING_INCOMPLETE: [409, 'Faktureringsavstämningen behöver vara klar före projektavslut. Öppna Betalning och fakturering → Fakturering.'],
    INVOICE_SOURCE_IN_USE: [409, 'Kostnadsraden är kopplad till en leverantörsfaktura och kan inte ändras eller tas bort. Använd en kredit för rättning.'],
    PROJECT_ADMIN_FORBIDDEN: [403, 'Du saknar behörighet till projektet.'],
    PROJECT_ADMIN_MANAGER: [403, 'Endast projektansvarig kan klarmarkera och avsluta projektet.'],
    PROJECT_ADMIN_NOT_FOUND: [404, 'Projektet eller fakturaunderlaget kunde inte hittas.'],
    PROJECT_ADMIN_STALE: [409, 'Uppgifterna har ändrats. Dina ändringar är kvar. Hämta den sparade versionen innan du fortsätter.'],
    PROJECT_ADMIN_SCHEMA: [503, 'Projektavslut och fakturaunderlag behöver aktiveras i databasen.'],
    PROJECT_ADMIN_CLOSED: [409, 'Projektet är avslutat eller avbrutet. Återöppna det innan du ändrar underlaget.'],
    PROJECT_ADMIN_INCOMPLETE: [409, 'Bekräfta att arbetet är klart och projektet färdigfakturerat före avslut.'],
    PROJECT_ADMIN_OPEN_QUESTIONS: [409, 'Avsluta alla projektets frågor innan projektet avslutas.'],
    PROJECT_ADMIN_PDF_INCOMPLETE: [409, 'Fyll i avsändare, fakturakund och samtliga rader innan PDF skapas.'],
    PROJECT_ADMIN_FAILED: [500, 'Åtgärden kunde inte bekräftas. Dina uppgifter är kvar. Försök igen.'],
    PROJECT_QUESTION_PROJECT_CLOSED: [409, 'Projektet är avslutat. Projektansvarig behöver återöppna det innan nya eller återöppnade frågor kan hanteras.'],
    PROJECT_PRICE_READ_ONLY: [409, 'Kopplade kundprisvillkor ändras i Kalkyl. Dina övriga ändringar är kvar.'],
    PROJECT_PRICE_HOURS: [409, 'Offerten har en separat timuppskattning med ett gemensamt timpris. Granska och ta bort den under Priset innan momentens egna prisvillkor används. Inga timmar eller belopp fördelas automatiskt.'],
    PROJECT_PRICE_STALE: [409, 'Momentets kundprisvillkor har ändrats i Kalkyl. Hämta det sparade underlaget innan du fortsätter.'],
    PROJECT_PRICE_MANUAL_TOTAL: [409, 'Gemensamma kundprisvillkor kan inte blandas med en manuell klumpsumma. Välj summan av prisraderna och granska beloppen först.'],
    PROJECT_PRICE_APPROXIMATE: [409, 'Planeringsbudget och ungefärligt pris är olika prisupplägg. Hantera den ungefärliga prisuppgiften innan budgetvillkoren kopplas in.'],
    CUSTOMER_SHARING_INVALID: [400, 'Kontrollera vald flik och dess synlighet.'],
    CUSTOMER_SHARING_FORBIDDEN: [403, 'Endast projektansvarig kan ändra beställarens flikar.'],
    CUSTOMER_SHARING_NOT_FOUND: [404, 'Projektet eller beställaren kunde inte hittas.'],
    CUSTOMER_SHARING_HIDDEN: [404, 'Denna del av projektet visas inte för beställaren.'],
    CUSTOMER_SHARING_STALE: [409, 'Delningen har ändrats i en annan flik. Dina val är kvar. Hämta sparade inställningar innan du fortsätter.'],
    CUSTOMER_SHARING_SCHEMA: [503, 'Delning behöver aktiveras i databasen. Övriga projektet påverkas inte.'],
    CUSTOMER_SHARING_FAILED: [500, 'Delningen kunde inte bekräftas. Dina val är kvar.'],
    PROJECT_MANAGER_INVALID: [400, 'Välj en aktiv intern medarbetare med åtkomst till Gizmo.'],
    PROJECT_MANAGER_FORBIDDEN: [403, 'Endast en organisationsadministratör kan utse projektansvarig.'],
    PROJECT_MANAGER_NOT_FOUND: [404, 'Projektet kunde inte hittas.'],
    PROJECT_MANAGER_STALE: [409, 'Projektansvarig har ändrats. Ladda om Översikt innan du försöker igen.'],
    PROJECT_MANAGER_SCHEMA: [503, 'Projektansvarig behöver aktiveras i databasen.'],
    PROJECT_MANAGER_FAILED: [500, 'Projektansvarig kunde inte sparas. Ditt val är kvar.'],
    PROJECT_QUESTION_PARTICIPANT_REQUIRED: [403, 'Endast projektansvarig får lägga till en ny person till frågan.'],
    PROJECT_QUESTION_RATE_LIMITED: [429, 'För många meddelanden. Vänta en stund och försök igen.'],
    PROJECT_QUESTION_LINK_CONFIG: [503, 'Frågornas personliga länkar behöver konfigureras av administratören.'],
    PROJECT_QUESTION_INVALID: [400, 'Kontrollera frågans rubrik, text och valda filer.'],
    PROJECT_QUESTION_LINK_PROJECT_INVALID: [409, 'Välj ett öppet projekt i din organisation.'],
    PROJECT_QUESTION_ALREADY_LINKED: [409, 'Frågan är redan kopplad till ett projekt. Hämta den sparade frågan.'],
    PROJECT_QUESTION_DATES: [400, 'Ange svarsdatum och uppföljning. Uppföljningen får inte ligga efter svarsdatumet. Bekräfta utskicket.'],
    PROJECT_QUESTION_ASSIGNEE: [400, 'Välj en tillgänglig ansvarig. Vid utskick behöver en extern mottagare en e-postadress.'],
    PROJECT_QUESTION_RECIPIENT_CHANGED: [409, 'Den ansvariges kontaktuppgifter har ändrats. Hämta frågorna, välj den ansvarige igen och spara före utskick.'],
    PROJECT_QUESTION_FILES: [409, 'En vald bilaga är inte längre tillgänglig för frågan.'],
    PROJECT_QUESTION_FILES_UNCHANGED: [409, 'Alla bifogade filer är redan delade med den ansvariga. Inget nytt utskick behövs.'],
    PROJECT_QUESTION_FILES_NOT_DISPATCHED: [409, 'Skicka först frågan till den nya ansvariga. Bilagorna följer med i samma utskick.'],
    PROJECT_QUESTION_STALE: [409, 'Frågan har ändrats i en annan session. Din text finns kvar. Hämta den sparade versionen innan du fortsätter.'],
    PROJECT_QUESTION_CLOSED: [409, 'Frågan är avslutad. Återöppna den innan du lägger till något.'],
    PROJECT_QUESTION_TASK_OPEN: [409, 'Frågan har en aktiv uppgift. Hantera eller avsluta den i Gizmo innan frågan avslutas eller skickas på nytt.'],
    PROJECT_QUESTION_ASSIGNEE_UNCHANGED: [400, 'Välj en annan person som ansvarig.'],
    PROJECT_QUESTION_ASSIGNMENT_DELIVERY_PENDING: [409, 'Ett utskick pågår eller har oklar leveransstatus. Kontrollera leveransen innan du byter ansvarig. Ditt val är kvar.'],
    PROJECT_QUESTION_ASSIGNMENT_PENDING_REQUEST: [409, 'Hantera det öppna beslutet om ändrad svarstid innan du ändrar ansvarig eller färdigdatum.'],
    PROJECT_QUESTION_DUE_UNCHANGED: [400, 'Välj ett annat färdigdatum eller klockslag.'],
    PROJECT_QUESTION_DUE_DELIVERY_PENDING: [409, 'Ett utskick pågår eller har oklar leveransstatus. Kontrollera leveransen innan du ändrar färdigdatum.'],
    PROJECT_QUESTION_DUE_PARENT: [409, 'Färdigdatumet får inte ligga efter huvuduppgiftens färdigdatum.'],
    PROJECT_QUESTION_DUE_CHILDREN: [409, 'En underuppgift har ett senare färdigdatum. Ändra underuppgiften först.'],
    PROJECT_QUESTION_DUE_RECURRENCE: [409, 'Hantera uppgiftens återkommande schema innan du ändrar färdigdatum.'],
    PROJECT_QUESTION_ASSIGNMENT_DISPATCHED: [409, 'Uppgiften har redan frigjorts för utskick. Hämta den sparade frågan.'],
    PROJECT_QUESTION_NOT_FOUND: [404, 'Frågan eller projektet kunde inte hittas.'],
    PROJECT_QUESTION_FORBIDDEN: [403, 'Du saknar behörighet till projektfrågan.'],
    PROJECT_QUESTION_SCHEMA: [503, 'Frågor och beslut behöver aktiveras i databasen. Övriga projektet påverkas inte.'],
    PROJECT_QUESTION_FAILED: [500, 'Åtgärden kunde inte bekräftas. Din text är kvar. Försök igen med samma uppgifter.'],
    PROJECT_NAME_INVALID: [400, 'Ange ett projektnamn med 1–250 tecken på en rad.'],
    PROJECT_NAME_NOT_FOUND: [404, 'Projektet kunde inte hittas.'],
    PROJECT_NAME_STALE: [409, 'Projektnamnet har ändrats i en annan flik. Ladda om sidan innan du försöker igen.'],
    PROJECT_NAME_FAILED: [500, 'Projektnamnet kunde inte sparas. Din text är kvar. Försök igen.'],
    CUSTOMER_SENDER_SCHEMA: [503, 'Avsändarval för avtal behöver aktiveras i databasen. Befintliga avtal är oförändrade.'],
    CUSTOMER_SENDER_INVALID: [400, 'Spara avtalsutkastet och kontrollera valet av avsändarprofil.'],
    CUSTOMER_SENDER_FORBIDDEN: [403, 'Du saknar behörighet till uppdraget eller organisationen.'],
    CUSTOMER_SENDER_PROFILE: [409, 'Välj en aktiv avsändarprofil som tillhör uppdragets organisation.'],
    CUSTOMER_SENDER_STALE: [409, 'Avsändaruppgifterna har ändrats. Hämta profilerna igen innan du väljer.'],
    CUSTOMER_SENDER_IDENTITY_REQUIRED: [409, 'Organisationens juridiska namn och organisationsnummer behöver kompletteras först.'],
    CUSTOMER_SENDER_MEDIA: [409, 'Avsändarprofilens logotyp kunde inte sparas med avtalet. Kontrollera eller ladda upp logotypen igen.'],
    CUSTOMER_SENDER_IMMUTABLE: [409, 'Avtalets avsändaruppgifter kommer från vald profil. Välj profilen igen för att hämta uppdaterade uppgifter.'],
    CUSTOMER_SENDER_WITHDRAW_FIRST: [409, 'Återkalla det öppna avtalet innan du byter avsändarprofil.'],
    CUSTOMER_SENDER_FAILED: [500, 'Avsändarvalet kunde inte bekräftas. Kontrollera den sparade avtalsversionen innan du fortsätter.'],
    CUSTOMER_OFFER_DELIVERY_SCHEMA: [503, 'Delning och registrering av underskriven kopia behöver aktiveras av administratören.'],
    CUSTOMER_OFFER_SIGNING_METHOD: [409, 'Kontrollera valt signeringssätt. Digitalt godkännande och papperssignering är separata flöden.'],
    CUSTOMER_OFFER_SIGNED_COPY: [400, 'Välj en PDF, högst 20 MB, och bekräfta att samtliga parter har skrivit under rätt avtalsversion.'],
    CUSTOMER_OFFER_SIGNING_FILES_MISSING: [409, 'En vald bilaga saknas i projektet. Kontrollera handlingsförteckningen och ta bort eller ersätt hänvisningen före låsning.'],
    CUSTOMER_OFFER_EXPORT_TERMS: [409, 'Rätt standardvillkor kunde inte hämtas för avtalet. Kontrollera villkoren under Avtalshandlingar innan du skriver ut.'],
    CUSTOMER_OFFER_EXPORT_FILES: [409, 'En vald bilaga saknas eller kan inte läggas in i utskriften. Kontrollera Avtalshandlingar. PDF:er med formulär eller kommentarer kan hämtas som original i ZIP-paketet.'],
    CUSTOMER_OFFER_EXPORT_FILE_TYPE: [409, 'En bilaga är inte en PDF. Hämta avtalet och alla original i ZIP-paketet, eller använd PDF-bilagor för en samlad utskrift.'],
    CUSTOMER_OFFER_LOCKED: [409, 'Avtalsversionen är låst för signering. Skapa ett nytt utkast om du behöver ändra den.'],
    CUSTOMER_OFFER_UNSIGNED_CONFIRM: [409, 'Bekräfta att avtalsversionen inte har undertecknats innan ett nytt utkast öppnas.'],
    CUSTOMER_OFFER_LINK_CONFLICT: [409, 'Momentet har motstridiga rubriker. Ändra rubriken på en plats i taget.'],
    ACTION_CASE_CONTRACT_LOCKED: [409, 'Momentet ingår i ett låst avtal och kan inte ändras.'],
    CUSTOMER_OFFER_SIGNING_SCHEMA: [503, 'Låsning och PDF behöver aktiveras av administratören. Avtalsutkastet är kvar.'],
    CUSTOMER_OFFER_PDF_FAILED: [503, 'Avtals-PDF:en kunde inte skapas. Kontrollera avtalsstatus innan du försöker igen.'],
    CUSTOMER_OFFER_PDF_LIMIT: [400, 'Avtalet eller bilagorna är för stora för PDF-hanteringen. Kontakta administratören.'],
    CUSTOMER_OFFER_PDF_ATTACHMENTS: [409, 'En vald PDF-bilaga kunde inte inkluderas. Kontrollera att filen är tillgänglig och högst 20 MB. PDF-filer med formulär eller kommentarer behöver anges som endast referens.'],
    CUSTOMER_OFFER_STANDARD_TERMS: [503, 'Standardvillkoren kunde inte förberedas. Dina ändringar är kvar. Försök igen innan avtalet skickas.'],
    CUSTOMER_OFFER_TERMS_LIMIT: [400, 'Lämna plats för ABS 18:s standardvillkor. Avtalet kan innehålla högst 30 bilagor.'],
    PROPERTY_SCHEMA: [503, 'Fastighetskopplingen behöver aktiveras av administratören. Dina ändringar är kvar.'],
    PROPERTY_INVALID: [400, 'Kontrollera fastighetsuppgifterna. Ange kommun och fastighetsbeteckning.'],
    PROPERTY_FORBIDDEN: [403, 'Du saknar behörighet till fastigheten eller projektet.'],
    PROPERTY_NOT_FOUND: [404, 'Fastigheten kunde inte hittas. Hämta fastighetslistan igen.'],
    PROPERTY_AMBIGUOUS: [409, 'Flera fastigheter har samma beteckning och kommun. Välj rätt fastighet från HusHub.'],
    PROPERTY_EXISTS: [409, 'Fastigheten finns redan i HusHub. Välj den från fastighetslistan.'],
    PROPERTY_STALE: [409, 'Fastighetsuppgifterna har ändrats. Hämta listan igen innan du kopplar fastigheten.'],
    PROPERTY_FAILED: [500, 'Fastigheten kunde inte kopplas. Dina ändringar är kvar. Försök igen.'],
    PROJECT_BILLING_SCHEMA: [503, 'Fakturakopplingen behöver aktiveras av administratören.'],
    PROJECT_BILLING_FAILED: [500, 'Faktureringsuppgifterna kunde inte sparas. Dina ändringar är kvar. Försök igen.'],
    PROJECT_BILLING_STALE: [409, 'Fakturakopplingen har ändrats. Dina ändringar är kvar. Hämta den sparade versionen innan du fortsätter.'],
    PROJECT_BILLING_CUSTOMER: [409, 'Välj en aktiv kund i organisationens kundregister och kontrollera kundversionen.'],
    CUSTOMER_REGISTRY_SCHEMA: [503, 'Kundkopplingen behöver aktiveras av administratören. Dina ändringar är kvar.'],
    CUSTOMER_REGISTRY_FORBIDDEN: [403, 'Du saknar behörighet att skapa eller koppla denna kund.'],
    CUSTOMER_REGISTRY_NOT_FOUND: [404, 'Välj en aktiv privatkund i organisationens kundregister.'],
    CUSTOMER_REGISTRY_STALE: [409, 'Kunduppgifterna har ändrats. Hämta kundregistret igen innan du kopplar kunden.'],
    CUSTOMER_REGISTRY_WITHDRAW_FIRST: [409, 'Återkalla det öppna avtalet innan du byter beställare eller mottagare.'],
    CUSTOMER_REGISTRY_HISTORY_LOCKED: [409, 'Projektet har tidigare avtalsversioner. Ett byte av beställare eller mottagare behöver hanteras som ett nytt uppdrag.'],
    CUSTOMER_REGISTRY_CONTACT_INVALID: [400, 'Kontrollera beställarens namn, e-post och telefonnummer.'],
    CUSTOMER_REGISTRY_ADDRESS_INVALID: [400, 'Kundens postadress är för lång för avtalet. Kontrollera adressen i kundregistret.'],
    CUSTOMER_REGISTRY_FAILED: [500, 'Kunden kunde inte kopplas. Dina ändringar är kvar. Försök igen.'],
    CUSTOMER_IDENTITY_EXISTS: [409, 'En kund med detta personnummer finns redan. Välj kunden i kundregistret.'],
    CUSTOMER_IDENTITY_INVALID: [400, 'Kontrollera personnumret eller lämna det tomt.'],
    CUSTOMER_NAME_REQUIRED: [400, 'Ange beställarens namn, högst 200 tecken.'],
    CUSTOMER_EMAIL_INVALID: [400, 'Ange en giltig e-postadress.'],
    CUSTOMER_PHONE_INVALID: [400, 'Kontrollera telefonnumret, högst 50 tecken.'],
    CUSTOMER_ADDRESS_INVALID: [400, 'Kontrollera postadressen.'],
    CUSTOMER_POSTAL_CODE_INVALID: [400, 'Kontrollera postnumret.'],
    CUSTOMER_CITY_INVALID: [400, 'Kontrollera orten.'],
    PROJECT_SCHEDULE_SCHEMA: [503, 'Tidsplaneringen behöver aktiveras av administratören.'],
    PROJECT_SCHEDULE_INVALID: [400, 'Kontrollera momentens rubriker och datum. Slutdatum får inte ligga före startdatum.'],
    PROJECT_SCHEDULE_NOT_FOUND: [404, 'Projektet kunde inte hittas.'],
    PROJECT_SCHEDULE_STALE: [409, 'Tidsplanen har ändrats i en annan session. Dina ändringar är kvar. Hämta den sparade versionen innan du fortsätter.'],
    UNAUTHORIZED: [401, 'Logga in igen.'],
    MODULE_ACCESS_REQUIRED: [403, 'Du saknar behörighet till uppdraget.'],
    PRODUCT_ACCESS_REQUIRED: [403, 'Du saknar behörighet till uppdraget.'],
    ORG_MEMBERSHIP_REQUIRED: [403, 'Du saknar behörighet till organisationen.'],
    ORG_SELECTION_INVALID: [
      403,
      'Välj en organisation som du har tillgång till.'
    ],
    CUSTOMER_OFFER_SCHEMA: [
      503,
      'Kundofferter är inte aktiverade ännu. Administratören behöver uppdatera databasen.'
    ],
    CUSTOMER_OFFER_INVALID: [400, 'Kontrollera uppgifterna och försök igen.'],
    CUSTOMER_CHOICE_INVALID: [400, 'Kontrollera kategorierna och deras alternativ. Varje alternativ ska tillhöra en kategori.'],
    CUSTOMER_CHOICE_OFFER_INVALID: [400, 'Kontrollera alternativets prisvillkor och tidspåverkan.'],
    CUSTOMER_CHOICE_OFFER_STALE: [409, 'Alternativet har nya prisvillkor eller en ny kalkyl. Ladda om sidan före redigering.'],
    CUSTOMER_CHOICE_PDF_STALE: [409, 'Underlaget har ändrats. Hämta den sparade versionen och skapa PDF:en igen.'],
    CUSTOMER_CHOICE_PDF_FAILED: [503, 'PDF-underlaget kunde inte skapas. Dina uppgifter är kvar.'],
    CUSTOMER_CHOICE_SCHEMA: [503, 'Kategorier och kundval behöver aktiveras av administratören.'],
    CUSTOMER_CHOICE_COSTING_STALE: [409, 'Kalkylen har uppdaterats till kalkylrader. Ladda om sidan innan du ändrar priset. Dina ändringar är kvar.'],
    CUSTOMER_CHOICE_COSTING_INVALID: [400, 'Kontrollera kalkylradernas namn, kostnader och påslag.'],
    CUSTOMER_CHOICE_FILE_SCHEMA: [503, 'PDF-bilagor för val och tillval behöver aktiveras av administratören.'],
    CUSTOMER_CHOICE_FILES: [400, 'Kontrollera PDF-bilagorna. Välj kundgranskade PDF-filer, högst 20 MB per fil och 50 MB sammanlagt. Interna leverantörsofferter kan inte delas här.'],
    CUSTOMER_CHOICE_NOT_SHARED: [404, 'Dessa val visas inte längre för beställaren.'],
    CUSTOMER_CHOICE_STALE: [409, 'Alternativen eller det sparade valet har ändrats. Uppdatera vyn innan du sparar igen.'],
    CUSTOMER_CHOICE_CLOSED: [410, 'Länken till projektet är inte längre tillgänglig.'],
    CUSTOMER_CHOICE_RATE_LIMIT: [429, 'För många ändringar på kort tid. Vänta en minut innan du försöker igen.'],
    CUSTOMER_OFFER_SEPARATE_CHOICES: [409, 'Flytta valen till Val och tillval innan grundavtalet skickas.'],
    CUSTOMER_OFFER_WITHDRAW_FIRST: [409, 'Återkalla den öppna offertversionen innan valen flyttas. Ett godkänt avtal kan inte ändras.'],
    CUSTOMER_OFFER_INCOMPLETE: [
      400,
      'Komplettera offertens omfattning, priser, tider och villkor innan utskick.'
    ],
    CUSTOMER_OFFER_RECIPIENT: [
      409,
      'Beställarens e-post eller avsändaruppgifter behöver kontrolleras.'
    ],
    CUSTOMER_OFFER_CONFIRM: [
      400,
      'Granska kundvyn och bekräfta villkoren innan utskick.'
    ],
    CUSTOMER_OFFER_NOT_FOUND: [404, 'Offerten kunde inte hittas.'],
    CUSTOMER_CHOICE_ORDER_ACTIVE: [409, 'Alternativet hör till en tilläggsbeställning och kan inte flyttas eller tas bort. Öppna Val och tillval igen.'],
    CUSTOMER_OFFER_STALE: [
      409,
      'Offerten har ändrats. Uppdatera vyn innan du fortsätter.'
    ],
    CUSTOMER_OFFER_ACCEPTED: [
      409,
      'Avtalet är redan godkänt och kan inte skrivas över.'
    ],
    CUSTOMER_OFFER_IMMUTABLE: [409, 'Denna version kan inte ändras.'],
    CUSTOMER_OFFER_FILES: [
      409,
      'Bilagorna kunde inte förberedas. Kontrollera filvalet. UE-offerter får inte delas som kundbilagor.'
    ],
    CUSTOMER_OFFER_CLOSED: [
      410,
      'Offerten eller länken är inte längre tillgänglig för godkännande.'
    ],
    CUSTOMER_OFFER_BUSY: [409, 'Utskicket pågår redan. Vänta en stund.'],
    CUSTOMER_OFFER_SEND_UNKNOWN: [
      409,
      'Utskickets status behöver kontrolleras av administratören innan ett nytt försök.'
    ],
    CUSTOMER_OFFER_SEND_FAILED: [
      502,
      'Offertversionen är sparad, men utskicket kunde inte bekräftas. Försök skicka samma version igen.'
    ],
    CUSTOMER_OFFER_MAIL_CONFIG: [
      503,
      'Mejltjänsten är inte tillgänglig just nu. Kontakta administratören.'
    ],
    CUSTOMER_OFFER_RATE_LIMIT: [
      429,
      'Vänta en stund innan du begär en ny kod.'
    ],
    CUSTOMER_OFFER_CODE_SEND_FAILED: [
      502,
      'Koden kunde inte skickas. Vänta en minut och begär en ny kod.'
    ],
    CUSTOMER_OFFER_CODE_INVALID: [
      400,
      'Koden stämmer inte. Kontrollera mejlet och försök igen.'
    ],
    CUSTOMER_OFFER_CODE_EXPIRED: [
      410,
      'Koden har gått ut eller använts för många gånger. Begär en ny kod.'
    ]
  }
  const [status, message] = errors[code] ?? [
    500,
    'Uppgifterna kunde inte hanteras just nu. Försök igen.'
  ]
  return NextResponse.json(
    { error: message },
    { status, headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } }
  )
}
