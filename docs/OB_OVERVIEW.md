# Gemensam uppdragslista för ÖB

Implementerad 2026-09-23. Publiceringsunderlag och verifieringsgränser finns i
[OB_OVERVIEW_RELEASE.md](OB_OVERVIEW_RELEASE.md).

## Omfattning

### Besiktningsåtgärder 2026-12-05 (lokalt)

**Detaljer och åtgärder** innehåller även **Radera utkast**, **Arkivera
besiktning** och **Återför från arkiv** för ägarens besiktningar. Detta är inte
UB:s separata arkivåtgärder. Gemensamma server- och databasregler används även
i den kvarvarande fastighetsvyn; historiska utlåtanden lämnas oförändrade.
Se [regler, SQL och verifiering](OB_INSPECTION_LIFECYCLE.md).

`/ob` har en gemensam lista, **ÖB-uppdrag**. Startsidan använder skapa-knappar
och snabbskick i en dialog. Visitkortet är borttaget från startsidan, inte
från profilen. Uppföljningen 2026-10-14 avvecklar de gamla generella listorna
`/ob/assignments` och `/inspections` till förmån för denna lista.

### Granskning av äldre ingångar 2026-10-14

Kodgranskningen före avvecklingen visade följande kvarvarande ingångar.
Detta är inte en mätning av hur ofta användare öppnade sidorna.

- Startsidan länkar uttryckligen till `/ob/assignments` och `/inspections`.
- Tillbaka från besiktningen går till `/inspections`. Tillbaka från skapande
  och redigering av en bekräftelse går till `/ob/assignments`.
- Den äldre UB-listan har avbokning, arkivering, återföring från arkiv och
  filter för utgångna kundlänkar. Den gemensamma listan visar arkiverade poster,
  men har inte dessa mutationskommandon.
- Den äldre besiktningslistans skapa-, öppna-, PDF- och upplåsningsfunktioner
  har alternativ på startsidan respektive Skicka utlåtande.
- `/properties/[id]/ob` är dessutom en separat, fortfarande nåbar
  fastighetslista med skapa-, öppna- och raderingsfunktion. Den ska bedömas
  separat, särskilt vad gäller skyddet för historiska dokument.
- `/ob/assignments/new`, `/ob/assignments/[id]`, besiktningens arbetsvy och
  kundens godkännandesida är aktuella arbetsflöden, inte överflödiga listvyer.

### Avveckling 2026-10-14 (publicering godkänd 2026-10-15)

Användaren har beslutat att avveckla de två gamla generella listorna.

- Listornas komponenter är borttagna. Adresserna omdirigerar till `/ob` och
  bevarar `orgId`; befintliga organisations- och modulkrav gäller på målsidan.
  Dubbla eller ogiltiga organisationsval skickas vidare för samma avvisning,
  inte en tyst växling till en annan organisation.
- Startsidan länkar inte längre till de gamla listorna. Tillbaka från
  besiktning och från skapande/redigering av UB går till `/ob` i vald organisation.
- **Detaljer och åtgärder** i den gemensamma listan ger arkivering,
  återföring från arkiv och avbokning av den aktuella uppdragsbekräftelsen,
  även på mobil. Separata statusar för bekräftelse och besiktning behålls.
- Varje åtgärd bekräftas i en dialog. Befintligt organisationsavgränsat API
  används. Skickad, beställd eller bokad UB måste först avbokas före arkivering.
  Avbokning arkiverar UB och kan pausa besiktningsarbetet; återföring från arkiv
  häver inte en avbokning. Besiktningen och utlåtanden raderas inte.
- En öppen dialog kan inte tyst riktas om till en ersättningsbekräftelse.
  Om listans ID, status, arkivläge eller organisation har ändrats före
  bekräftelsen stoppas kommandot och användaren får kontrollera underlaget igen.
- Utgångna kundlänkar visas redan i listan och i **Kräver åtgärd**.
  Förnyelse, acceptans och start sker fortsatt på den befintliga detaljsidan.
- Skapa-, PDF- och upplåsningsfunktionerna behålls på startsidan respektive
  Skicka utlåtande. Detaljsidor, API:er, kundlänkar och historiska dokument
  är inte avvecklade. Den separata fastighetslistan `/properties/[id]/ob`
  omfattas inte av detta beslut.
- Ingen ny SQL krävs för listavvecklingen. Den separata migreringen
  [för framtida inbjudningsacceptans](db/2026-10-14_01_organization_invitation_profile_identity.sql)
  hör till medlemsrättningen, inte denna navigation.

Verifierat lokalt: 59 riktade tester för omdirigeringar, organisationsval,
status, sidindelning och navigering. Syntetiska klickprov för arkivering,
återföring, avbokning, avbruten dialog och misslyckade anrop på 320/390/1280 px
är godkända; samtidiga dubbelklick och Escape under sparande gör ingen extra
ändring. Typkontroll och riktad ESLint är godkända (två befintliga varningar).
Responsiv verifiering omfattar även 200 % text och dialogernas radbrytning.
Produktionsbyggningen är godkänd i en isolerad kopia mot staging, utan
produktionsnycklar eller mejlutskick. De byggda källfilerna har jämförts med
leveransens filer.
Inga kunduppgifter ändras av testerna. Produktionspublicering redovisas
separat efter godkännande.

### Digitala rapportverktyg 2026-10-14 (publicering godkänd 2026-10-15)

Skicka utlåtande skiljer på klarmarkering och faktiskt låsdatum. En tidigare
klarmarkerad men upplåst besiktning visar **Skicka och lås**, inte **Skicka och
behåll låst**. Utskick utan ändrad låsning bevarar befintligt låsläge och
resultattexten beskriver det, inte enbart klarmarkeringsstatus. Ingen ändring
görs av serverns skickande, låsning eller sparade utlåtanden.

Den interna digitala vyn får delning och PDF-hämtning för exakt det valda
rapport-ID:t. Den får aldrig falla tillbaka till en annan färdig version eller
bygga ett nytt utlåtande. ÖB och statusbesiktning använder samma verktyg.

Vid sammanslagningen med produktionsversionen 2026-10-15 behålls kollegors
läsbehörighet. Den ger hämtning av den sparade PDF-versionen, men inte
delningsåtgärder, avbokning eller arkivering av kollegans uppdrag. Den privata
PDF-statusvägen är enbart läsande och bygger aldrig om ett historiskt utlåtande.

Äldre kundtoken finns bara som hash och kan inte återskapas. Delningsdialogen
tar därför emot den ursprungliga kundlänken och kontrollerar dess ursprung och
token mot den valda aktiva rapporten innan kopiering eller utskick. Ingen ny
kundlänk, snapshot eller PDF skapas. Kundens befintliga delningsflöde behålls.

Bildrutorna i den digitala vyn är kvadratiska, två per rad på mobil och tre på
dator. Hela bilden visas utan beskärning och kan öppnas större. Den frysta
utskriftslayouten och arkiverade PDF-filer ändras inte.

Listan följer [varumärkesprofil 1.2](OB_BRAND_PROFILE.md): blå handlingar,
Manrope, neutrala statustexter och vita rader med tunna avdelare. Mobilen
använder samma rader och länkar i en vertikal layout utan sidscroll.

### Startsida och rapportåtgärder 2026-09-27 (lokalt, inte publicerat)

- Direkt åtkomst till ny tom besiktning och ny uppdragsbekräftelse.
- Snabbskick använder befintligt API och samma fält, i en normalt stängd,
  blå/neutral formulärsektion. Fel och bekräftelser följer gemensam toaststandard.
- Start från befintlig bekräftelse går fortsatt via listans bekräftelselänk.
- PDF-hämtning finns för synliga besiktningar som har lagrad PDF. Metadata
  läses under användarens RLS och organisation, för enbart den aktuella sidan.
  De senaste 25 icke återkallade rapporterna kontrolleras per besiktning,
  samma urval som nedladdningsvägen. PDF-innehåll och kundtoken läses inte in
  i listan; äldre base64-filer kontrolleras med begränsade ID-frågor.
- Upplåsning på Skicka utlåtande återanvänder ägarkontroll, anledning om minst
  tio tecken och loggning i befintligt API. Låsstatus uppdateras utan omladdning.
  Historiska snapshots, PDF-filer och kundlänkar skrivs inte om.
- Ingen ny SQL. Ingen publicering eller ändring av kunddata i denna leverans.

Verifierat med syntetiska data: 12 skärmbredder och 7 panelbredder, jämna rader,
200 % text, öppet/stängt snabbskick, skapande med snapshot och felåterställning,
mejlfel, PDF-länkar samt upplåsning på 320/390/1280 px. Riktade enhetstester
kontrollerar status, sidindelning, PDF-urval och befintliga rapportlänkar.
Projektets fulla typkontroll har ett sedan tidigare känt fel i
`test/ob-round-history-transfer.test.ts:3` (TS5097).

### Visuell uppföljning 2026-09-24

Användaren har godkänt publicering av den tätare listvyn samt uppföljningen
med ortkolumn, dolt uppdragsnummer och rättad layout för mellanbredder.

- Bredare listyta (sidbehållare upp till 1856 px), utan att bredda övriga moduler.
- Dator: 14/20 px genom tabellen, egna ort- och kundkolumner och 56 px standardrader.
- Uppföljning: ort visas i en egen kolumn efter adress, inte på adressens
  andra rad. Mobilen behåller orten i den staplade raden. Saknad ort visas
  som ett streck i tabellen; fullständiga långa ortnamn finns i detaljraden.
- Uppföljning efter publiceringen: uppdragsnumret visas inte längre i listan,
  mobilraderna eller detaljraden. Det behålls i data och sökningen.
- Långa värden trunkeras visuellt, men full text och åtgärdsorsaker kan öppnas
  i en detaljrad med mus eller tangentbord. De finns även i ikonernas/cellernas tooltip.
- Två 44 px ikonlänkar för befintliga flöden. Statusar och länkadresser är oförändrade.
- En containerstyrd staplad layout behåller fullständiga texter, synliga
  åtgärdslänkar och 48 px kontroller när bredd eller textstorlek kräver det.
- Rättning efter granskning i sidopanel: tabellen behålls från 56 rem
  innehållsbredd (896 px vid normal textstorlek), med smalare kolumner upp
  till 68 rem. Tidigare växlade den redan under 68 rem till höga mobilrader.
  Testerna kräver nu kompakt tabell även på mellanbredder och vid panelvisning.
- Klicktestet kontrollerar även 1920 px, jämna rader, gemensam textstorlek,
  utnyttjad bredd och utfällda detaljer med långa texter. Ingen ny SQL.

Verifierat i en isolerad produktionskopia baserad på `f076e54`: 37 funktionstester,
klicktester på nio bredder (320 till 1920 px), 200 % textförstoring och riktad
ESLint godkända. Testerna använder fiktiva uppdrag utan skrivning eller utskick.

## Organisationshämtning 2026-10-08

Användaren har godkänt publicering. Driftsättningsstatus verifieras separat
från den dokumenterade implementationen nedan.

Toppmenyn och ÖB:s organisationsgräns använder en gemensam
`OrganizationContextProvider` i respektive app-layout. Den håller bara den
aktuella flikens UI-kontext i minnet. Navigering mellan ÖB:s arbetsytor med
samma organisation och utan objekt-ID, samt ändrade filter, hämtar inte om
samma organisationsuppgifter. När ett saknat `orgId` skrivs in i adressen
återanvänds det redan verifierade svaret utan ett extra anrop.

- Ny organisation, modul, besiktning, uppdragsbekräftelse eller inloggad person
  kräver ett nytt kontextanrop. Den tidigare kontexten döljs direkt, och sena
  svar från avbrutna anrop får inte återställa den.
- Befintliga objektslänkar verifieras mot sin lagrade organisationsbindning.
  Medlemskap eller organisationsadministration ger inte automatiskt tillgång
  till en annan besiktningsmans objekt.
- Fokus/synlighet återkontrollerar kontexten i bakgrunden, tidigast 30 sekunder
  efter senaste avslutade kontroll. Ett tillfälligt nätverksfel eller 5xx under
  den kontrollen kastar inte ett öppet formulär. Nekad åtkomst eller ett
  inkonsekvent svar stänger däremot arbetsytan.
- Detta är inte en behörighetscache för API-anrop. Skyddade läsningar och
  ändringar gör fortsatt sina serverkontroller/RLS. Ingen kontext sparas i
  localStorage/sessionStorage eller återanvänds mellan serveranrop.
- Servern delar autentisering, medlemskapslista och åtkomstbeslut enbart inom
  ett enskilt ÖB-kontextanrop. Övriga modulernas befintliga serverbehörigheter
  ändras inte. Svar förblir `private, no-store`.
- ÖB-länkar i toppmenyn behåller det uttryckliga organisationsvalet. Osparade
  formulär och pågående skrivningar behåller sitt skydd vid organisationsbyte.

Deterministiskt test med två organisationer och äldre global ÖB-behörighet:
12 autentiseringsanrop/19 databasläsningar blir 1/5 per kontextsvar.
Webbläsarprovet med syntetiska data och React StrictMode visar en gemensam
organisationshämtning, oförändrad räknare vid filtrering och en ny hämtning
vid organisationsbyte. Inga riktiga uppdrag eller kunder har skapats.

Första inläsningen väntar fortfarande på verifierad kontext innan ÖB-formulär
monteras. Ingen uppmätt produktionstid eller fullständigt borttagen laddtid
påstås. Ingen SQL behövs för denna ändring. Inloggat slutprov och mätning
av laddtid på hushub.se återstår efter driftsättning.

## Datakoppling och åtkomst

- `GET /api/ob/overview` använder samma organisationskontext som den befintliga
  uppdragslistan och läser bara `assignment_type = OB`.
- Besiktningar läses med användarens Supabase-klient och RLS, dessutom med
  den äldre besiktningslistans filter på fastigheter som användaren äger och
  `inspection_family = OB`. Admin-klienten används inte för denna läsning.
- Besiktningens objektsnapshot prioriteras före fastighetens aktuella uppgifter.
- Bekräftelser och besiktningar kopplas bara genom ID, aldrig kundnamn/adress.
  Flera besiktningar på samma fastighet är separata uppdrag.
- Vid tidig start/ersättning är `ob_assignment_workflows.current_assignment_id`
  den aktuella bekräftelsen. Äldre versioner skapar inte extra aktiva rader.
  Historiken raderas inte och de gamla ingångarna finns kvar.
- Besiktningar utan kopplad bekräftelse finns kvar med **Ingen kopplad**.
  En bekräftelse vars besiktning inte finns i användarens tillåtna urval visar
  **Ej tillgänglig**, utan besiktningslänk eller dolda besiktningsuppgifter.
- Saknad/oväntad besiktningsstatus visas uttryckligen, inte som automatiskt
  pågående eller avslutad. Tvetydiga ID-kopplingar utan arbetsflödets pekare
  slås inte ihop på gissning; de separata posterna behålls för kontroll.
- Läsfel ger ett fel med återförsök, aldrig en tyst ofullständig lista.
  Vid fel efter uppdatering märks den tidigare listan som senast hämtad.
- Svaret har `private, no-store`. API:t tillhandahåller inga skrivkommandon.

## Två oberoende statusar

| Bekräftelsedata | Visning |
| --- | --- |
| `draft` | Utkast |
| `sent`, inte godkänd, giltig oanvänd länk | Inväntar kund |
| `sent` utan giltig oanvänd länk | Länk behöver förnyas |
| `expired` | Länken har gått ut |
| `accepted_at` med motsvarande `assignment_acceptances` | Godkänd av kund |
| Verifierat kundgodkännande och `booked_at`, status `booked`/`completed` | Godkänd och accepterad |
| `cancelled` | Avbokad |
| Annan/motsägande godkännandedata | Godkännande behöver kontrolleras |

Arkiverad bekräftelse märks också som arkiverad. `completed` på bekräftelsen
betyder **inte** att besiktningen är klar. Besiktningsstatus kommer enbart från
besiktningsposten: Utkast, Pågår, Klar eller Arkiverad, med befintliga stavningsvarianter.
Klar är inte ett nytt påstående om rapportleverans.

Tidig starts avstämningsbehov/paus hämtas från den befintliga serverfunktionen
`ob_assignment_workflow_state`, inte en ny kopia av reglerna. Ändras pekaren
under läsningen krävs omladdning i stället för att blanda två versioner.

## Filter och åtgärder

- **Alla**: ej arkiverade uppdrag, även avbokade. Arkiverade kan visas separat.
- **Aktuella**: besiktningen är inte klar/arkiverad, eller en fristående
  bekräftelse som inte är avbokad/arkiverad. Utgångna bekräftelser är aktuella.
- **Avslutade**: klar/arkiverad besiktning eller avbokad/arkiverad fristående
  bekräftelse. Avbokad bekräftelse stänger inte en pågående besiktning i listan.
- **Kräver åtgärd**: utkast att färdigställa, utgången/ogiltig länk, kundgodkänt
  uppdrag att acceptera, kvarstående tekniskt länkfel, okänd status eller
  tidig starts paus/avstämning. Att enbart invänta kunden räknas inte som en
  åtgärd för besiktningsmannen. Orsaken skrivs ut på raden.
- Markeringens prioritet är arkiverad, åtgärdsbehov, avslutad, aktiv besiktning,
  övrigt. Statusarna och orsakstexten fungerar även utan färg.
- Sökningen omfattar adress, ort, kund och uppdragsnummer. Datum sorteras med
  odaterade sist; lika datum får stabil ID-ordning. Sidstorlek 10/25/50.
- **Öppna besiktning** går till befintlig besiktning. **Öppna bekräftelse**,
  **Acceptera uppdrag** och **Starta besiktning** går till den befintliga
  bekräftelsesidan. Accept/start måste därefter utföras med befintliga
  kontroller; ett klick i listan accepterar eller skapar aldrig något.
- Listan uppdateras efter snabbskick, när sidan återfår fokus,
  samt med uppdateringsknappen. Äldre svar får inte skriva över nyare svar.
- Bekräftelsens arkiv-/avbokningsåtgärder finns i den utfällda detaljraden.
  Vid fel ändras inte radens visade status; ett lyckat anrop hämtar listan på nytt.

## Drift och verifiering

### Sidindelning i databasen, 2026-09-25

Uppdateringen ersätter hämtning av hela registret med en sida per API-anrop.
Installera först [SQL-migreringen](db/2026-09-25_01_ob_overview_pagination.sql),
sedan appversionen. Saknad migrering ger ett uttryckligt läsfel; API:t faller
inte tillbaka till att hämta allt. Publiceringsstatus redovisas separat i
[releaseunderlaget](OB_OVERVIEW_RELEASE.md).

- API:t tar `search`, `filter`, `sort`, `attentionOnly`, `showArchived`, `page`
  och `pageSize`. Sidstorlek är 10, 25 eller 50, med 10 som standard.
- Sökning, sortering, arkivfilter, statusfilter, koppling och deduplicering
  sker före sidindelningen. Sökningen omfattar alltså även andra sidor.
- Svaret innehåller endast sidans rader samt totalt antal, filterräknare,
  faktisk sida och sidstorlek. Räknarna följer sökning/arkiv/åtgärdsfilter
  men räknas före valet Alla/Aktuella/Avslutade.
- `ob_overview_page` körs som inloggad användare med befintlig RLS.
  En snäv hjälpfunktion verifierar organisationsmedlemskap och returnerar
  endast översiktens statusflaggor, aldrig kundsnapshots eller granskningstoken.
- Vanlig listvisning kontrollerar arbetsflöden endast för sidans rader.
  **Kräver åtgärd** behöver däremot bedöma alla behöriga kandidater som
  matchar sökningen för att träffar och antal ska bli korrekta. Det filtret
  kan därför fortfarande ta längre tid vid många arbetsflöden.
- Sökning väntar 250 ms efter inmatning. Samtidiga fokus-/synlighetshändelser
  delar pågående hämtning; nyss hämtade uppgifter uppdateras automatiskt först
  efter fem sekunder. Manuellt återförsök och uppdatering efter mutation
  hämtar alltid på nytt. Ingen bestående kunddatacache införs.
- Gamla svar kan inte skriva över nyare. Vid fel behålls det senaste lyckade
  svaret tillsammans med dess sidmetadata och en tydlig feltext.

Databasen behöver fortfarande söka och räkna det behöriga underlaget, men
webbläsaren och appservern hämtar inte längre alla uppdrag eller alla detaljerade
arbetsflödesbedömningar för vanlig listvisning. Ingen mätning för tusentals
arbetsflöden i produktion påstås av de syntetiska testerna.

```powershell
node --experimental-strip-types --test test/ob-overview.test.ts test/ob-overview-page.test.ts test/ob-overview-pagination.test.ts test/ob-overview-refresh.test.ts
node scripts/preview-ob-overview.mjs --test
node node_modules/typescript/bin/tsc --noEmit --incremental false
npm run build
```

Browserprovet använder den riktiga startsidan/listkomponenten, men en separat
Supabase-stub och fiktiva uppdrag. Inga kundmejl skickas eller data sparas.
Det kontrollerar 320/360/390/430/768/960/1024/1080/1120/1280/1440/1920 px,
sju panelbredder kring brytpunkterna vid 125 % pixeltäthet, 200 % text, genvägar,
sökning, filter, länkar, sidbläddring, laddning, tom lista, återförsök och
avbrutna äldre svar. Skärmbilder hamnar under `tmp/ob-overview-preview/`.

Verifierat 2026-09-23:

- 22 nya domän-/läs-/API-testfall godkända; 37 totalt med relevanta befintliga
  tester för modulavgränsning, tidig start, profil och startsidans guide.
- Browserprovet ovan godkänt och dator-/mobilskärmbilder visuellt granskade.
- TypeScript och riktad ESLint godkända. Produktionsbyggning godkänd med två
  befintliga varningar om breda filberoenden i `renderPreviewPdf.ts`.
- Lokal Next-app svarar på `/ob`. Anonymt anrop till `/api/ob/overview` ger
  HTTP 401 och `Cache-Control: private, no-store`.
- Laddnings-/åtkomstfel är bestående listtillstånd enligt
  [UI_FEEDBACK_STANDARD.md](UI_FEEDBACK_STANDARD.md), inte tillfälliga toasts.

Användaren har godkänt publicering. Den isolerade produktionsbyggningen och
klicktesterna är godkända. Ett avgränsat, skrivskyddat läsprov mot produktionens
databas gav 86 rader, varav 41 med besiktning. Det använde admin-klienten och
verifierar därför inte en inloggad användares RLS eller webbläsarsession.
Inloggat slutprov i produktion återstår. Ingen kundbesiktning har skapats/ändrats.
