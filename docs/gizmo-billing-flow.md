# Gizmo: faktureringsflöde

## Status

Releaseunderlag 2026-11-09. SQL-filen
`docs/db/2026-11-09_02_project_billing_flow.sql` måste köras före publicering.
Den kräver projektavslut och projektfördelning av leverantörsfakturor från
2026-11-07. Migrationen kan köras igen och fyller inte på befintliga projekt.

Detta ersätter inte Projektarbetes kalkyl eller någon prisredigerare.
Kundens överenskommelse och den interna kostnaden är olika uppgifter.
Att ett tillval finns, har ett pris eller är valt är inte en beställning.

## Beslutade grundregler

1. Faktiska manuella kostnader och arbetstimmar får registreras innan fakturan
   kommer. Ett uppskattat kostnadsbelopp är däremot inte ett faktiskt utfall.
   Underlag eller projektansvarigs motiverade undantag krävs före debitering.
2. Ett fakturaunderlag är inte en faktura. En verklig kundfaktura kan täcka flera
   underlag och delar av deras rader. Övrigt belopp på samma faktura visas separat.
   Ingen betalningsstatus registreras eller härleds.
3. Löpande arbete med planeringsbudget kräver dokumenterad avstämning vid 80 %
   förbrukning eller bedömt överskridande. Datum, deltagare, besked, underlag och
   återstående bedömning sparas. Budgeten höjs inte automatiskt.
4. Belopp beräknas konsekvent i heltalsöre. Påslag är inte moms; intern kostnad
   och debitering visas exklusive moms. Kundens sparade prisgrund är inklusive
   moms och omräknas med uttrycklig kundmomssats. Moms på nya underlag summeras
   per momssats. Ingen särskild funktion för öresdifferenser införs.

Fortnox används manuellt för att skapa fakturan och hantera dess slutliga
avrundning. Exakt beräkning eller inställning i användarens Fortnox-konto har
inte verifierats; den kontrollen blockerar enligt användarens besked inte denna
etapp. Äldre fakturaunderlags beräkningssätt ändras inte.

## Arbetsgång

Öppna **Ekonomi → Inköp** eller **Betalningsplan**. Markera poster och välj
**Skapa fakturaunderlag**. Båda använder samma granskning med PDF och bilageval.
Förhandsgranskningen låser inga belopp. Spara underlaget eller skapa ett obokfört
utkast i Fortnox. Om överföringen avbryts finns det sparade underlaget kvar
under **Underlag och fakturor**. Bokföring och utskick görs i Fortnox.

### Överblick över kundfakturering

Projektets leverantörsfakturor har en gemensam status: **Att granska**,
**Att fakturera**, **I underlag** eller **Klar**. En faktura som delats
bedöms bara för det aktuella projektets del. Listan visar endast statusnamnet.
Originalikonen öppnar filen för läsning utan att öppna fakturaredigeringen.
Inköp som inte ska debiteras
eller som ingår i fast pris ger ingen rest. En verklig ofakturerad rest
visas under **Att fakturera** utan ett eget delstatusläge.
Filtret **Kvar att hantera** omfattar både sådant som behöver
bedömas, fakturerbara belopp och reserverade underlag som väntar på registrering.
Fördelningsradens informationsvy visar kvar att debitera, i underlag och
fakturerat netto, inklusive avtalat arvode men exklusive kundmoms. Underlags- och
kundfakturareferenser hämtas från faktureringsregistret. Belopp utan granskad
debiteringsgrund visas som ej fastställda, inte som noll eller en uppskattad faktura.

**Underlag och fakturor** kan filtreras efter fakturanummer, bokföring och
utskick. Ett okänt Fortnox-besked räknas varken som ja eller nej. Detaljerna
visar vad som återstår att registrera i Gizmo. Nettot under registrerade
kundfakturor avser bara Gizmos egna registreringar, inte Fortnox-kontrollen.
En skapad eller hämtad PDF betyder endast reserverat
underlag, inte att kundfakturan är utfärdad. Återstående del efter delfakturering
ligger kvar tills den registreras eller uttryckligen frigörs. Krediter och
omfakturering följer ursprungskostnaden; nettning till noll döljer inte öppna poster.

I detaljvyn visas äldre manuella underlag som **Stäm av äldre underlag**, eller **Äldre
underlag avstämt** efter projektets uttryckliga historikavstämning. Detta
uppfinner inga fakturanummer eller fakturerade belopp. Status är en läsande
sammanställning, inte ett nytt redigerbart faktureringsfält. Inga befintliga
fakturor, priser, avtal eller reservationer migreras.

För ett reserverat inköp läser Inköp, Leverantörsfakturor och Underlag och fakturor
samma sparade Fortnox-besked. Flikbyten startar inte om kontroller av kända svar.
Alla berörda underlag behöver ha en bekräftad, bokförd, skickad och inte makulerad
kundfaktura för att inköpet ska visas som **Klar**. Saknat besked ger inte grönt.
Detta är enbart en visningsstatus. Den ersätter inte registrering i Gizmo och
ändrar inte betalningar, fakturabelopp, reservationer eller avtalsvillkor.

Filtret **Att fakturera** i Inköp visar leverantörsrader med fullständiga villkor när
projektets andel är fördelad på moment, val eller ÄTA. Ingen separat granskningsruta
eller ändring av fakturans registreringsstatus behövs. Bestridda och makulerade
fakturor kan inte gå vidare. Tidigare uttryckliga granskningar bevaras.
I projektvyn kan det föreslagna beloppet ändras direkt. En ny tom rad följer
den sista fördelningen och blir en del av utkastet först när den fylls i.
**Välj kunddebitering** är en uppmaning, inte ett debiteringsbeslut.
Ett uttryckligt val av löpande pris eller separat vidarefakturering kräver
ingen dubbelregistrering. Vid separat vidarefakturering är hänvisningen till
kundens överenskommelse frivillig för leverantörsfakturan. Vid första prisjusteringen eller reservationen sparas
prisgrunden som ett internt val, utan att ange en påhittad beställare eller
ett godkännandedatum. Befintliga prisgrunder behåller sin kundmoms. För en
ny löpande prisgrund kan förvalet 25 % ändras i samma dialog. Överenskommelser
för manuella kostnader registreras som tidigare.
När leverantörsfakturan är sparad visas de aktuella beloppen nästa gång vyn öppnas.
Rader som behöver kompletteras länkar till fakturan. Att öppna listan skapar
varken kostnader, godkännanden eller reservationer. Granskningen av nya eller
ändrade rader ingår i prisjusteringen eller i **Skapa fakturaunderlag**.
Hela urvalet kontrolleras och sparas samtidigt. Returer hanteras separat.

En tidigare granskad rad kan ersättas med aktuella villkor om inget underlag
utöver makulerade underlag använder raden. Det gamla underlaget och dess
faktureringspost behålls i historiken. Procentrabatter och beloppsrabatter
följer inköpet. Ett tidigare avtalat slutpris behålls vid ändrat arvode om
inköp och momssats är oförändrade och beloppet ryms. Kontrollera föreslaget
kundpris före bekräftelse. Redan reserverade och fakturerade rader skrivs inte om.

**Delbetalningar från en låst betalningsplan**

Under **Ekonomi → Betalningsplan** visas avtalets fasta delar och deras villkor
separat från den interna **Faktureringsplanen**. Avtalsdelarna ska tillsammans
motsvara det fasta priset. Datum eller belopp tolkas inte ur villkorstext.

1. Välj **Ny delbetalning** och ange avtalsdel, beskrivning, datum, moms och
   belopp inklusive moms. **Spara delbetalning** påverkar bara planen.
   Planerade och redan registrerade belopp räknas av från samma avtalsdel.
2. Markera en eller flera delbetalningar och välj **Skapa fakturaunderlag**.
   Vid sparning omvandlas bara de valda raderna till faktureringsposter och
   reserveras i samma transaktion. Även tidigare kölagda rader kan väljas.
3. En tidigare kölagd, oanvänd delbetalning kan flyttas tillbaka med **Tillbaka till planen**.
   Historiken bevaras. En rad som ingår i underlag eller faktura kan inte flyttas tillbaka.

För övriga poster och manuell registrering:

1. Under **Underlag och fakturor → Övrig fakturering → Överenskommelser, egna timmar och övriga poster**,
   välj **Hämta överenskommelse**. Befintlig avtalsdel,
   betalplansrad eller ÄTA hämtas utan att skriva om dess pris. Ange vem som
   godkänt, datum och hänvisning till avtal/beställning/mejl samt kundmoms.
   Detta dokumenterar ett godkännande utanför Gizmo; det skapar inget digitalt
   godkännande och skickar inget meddelande.
2. För fast pris: **Gör avtalad del fakturerbar**, ange belopp och uppfyllt
   faktureringsvillkor. Tidigare poster räknas av från samma fasta pris.
   Interna kostnader för den fasta delen får registreras men ger inte extra
   kunddebitering.
3. För löpande arbete: **Lägg till kostnad**. Registrera faktisk kostnad eller
   arbetstid, alternativt välj en fördelad leverantörsfakturarad. Endast den
   aktuella projekt-/ÄTA-andelen används. Kostnadsformuläret autosparar giltiga uppgifter.
4. **Granska och gör fakturerbart** använder den dokumenterade prisversionens
   timpris eller påslag. Det är ett uttryckligt steg, inte autosparning av ett
   godkännande. Saknat påslag eller timpris förblir okänt, aldrig automatiskt 0.
5. Under **Övrig fakturering**, markera poster och justera vid behov delbelopp.
   Delbelopp lämnar resten kvar. **Justera kundpris** sänker i stället
   slutpriset permanent. Skäl är frivilligt vid en prisjustering. Ange slutpriset inklusive eller
   exklusive moms, eller total rabatt i kronor exklusive moms eller procent.
   Rabatten dras från det ursprungliga beloppet före entreprenörsarvode.
   Arvodet beräknas på återstoden. En rabatt på 1 000 kr vid 15 % arvode
   sänker därför kundpriset med 1 150 kr exklusive moms. Vid exakt angivet
   slutpris särredovisas eventuell öresutjämning. Redan reserverade och
   fakturerade belopp går inte att minska här.
   Skapa underlaget. Valda belopp reserveras atomiskt och kan inte användas i
   ett annat underlag samtidigt. Positiva och negativa poster hålls isär.
6. Under **Underlag och fakturor**, hämta PDF. Innehållet är fryst och visar
   kundbelopp, avsändare, fakturakund och projektnamn från underlaget, inte den
   interna kalkylen eller interna anteckningar. Projektansvarig kan för varje
   hämtning välja original till de vidarefakturerade inköpen. En ensam
   tillgänglig fil för en hel faktura är förvald. Granska delade fakturor
   separat: hela originalet följer med, även delar utanför underlaget.
   Fastprisposter får inga original. Valen ändrar inte det frysta underlaget.
   Varje bifogad PDF- eller bildsida märks med **BILAGA - BILAGA - BILAGA - BILAGA**
   i den hämtade kopian. Underlagets egna sidor och sparade original ändras inte.
   Vid vidarefakturering visas leverantör, fakturanummer och hela fakturans
   belopp exklusive moms. Flera fördelningsrader från samma faktura summeras
   en gång. **Avgår** visar den del av inköpet som inte ingår i underlaget,
   medan **Rabatt** är en prisjustering. Kolumnerna döljs var för sig när
   de inte används. **EA\*** visar entreprenörsarvodet i kronor efter rabatt;
   förkortningen förklaras nedanför tabellen. Kundpriset visas inklusive moms.
   Delbetalningar märks som delbelopp utan att återstoden räknas som
   avdrag eller rabatt. Beloppen påverkas inte av vilka original som bifogas.
   Nya underlag bevarar uppdelningen per post. Äldre underlag behåller
   kundbeloppet, med uppdelning bara när den går att härleda.
   Kundfakturan skapas fortfarande separat i Fortnox.
7. **Registrera Fortnox-faktura**: ange verkligt nummer, datum och de faktiskt
   fakturerade delbeloppen. Samma faktura får flera underlag men inte dubbla
   registreringar för samma avsändare och fakturanummer inom projektet.
8. Efter kontroll av frågor, kostnader och rester: bekräfta faktureringsavstämning
   klar. Projektets befintliga avslutsflöde kräver fortfarande **Arbetet klart**,
   **Färdigfakturerat** och avslutade frågor. Databasen hindrar avslut om den nya
   faktureringsavstämningen är öppen. Ej registrerade beställningar kan inte
   antas vara fakturerade; projektansvarig gör slutavstämningen manuellt.

## Rättningar och tidigare fakturor

- En senare leverantörsfaktura kopplas till samma manuella kostnad med
  länkknappen. Skapa inte ett nytt inköp för samma händelse. Efter granskning
  beräknas endast skillnaden. Fakturerade belopp och gamla PDF:er behålls.
- Innan en ofakturerad kostnad rättas öppnas granskningen med ett skäl.
  Reserverade belopp måste först hanteras. **Makulera** frigör ett helt
  oanvänt underlag. **Frigör rest** återför endast ofakturerad rest till kön,
  även efter delfakturering. Underlagets innehåll skrivs inte om.
- Kredit registreras separat. Ett prisavdrag är inte en ny debiteringsrätt.
  Vid omfakturering spärras ersättningsposten tills den verkliga krediten har
  registrerats. Automatiska kostnadsrättningar och manuella krediter räknas
  tillsammans så att en kostnad inte överkrediteras.
- För att undanta en kostnad från kunddebitering krävs skäl, till skillnad
  från att justera kundpriset. Båda åtgärderna finns kvar i historiken.
- Tidigare manuella underlag bevaras. När det nya flödet börjar användas blir
  gamla redigerare skrivskyddade även från äldre öppna flikar. Stäm av verkliga
  fakturor före nya debiteringar; gamla PDF:er tolkas inte som obetalda fakturor.
- **Registrera tidigare fastprisfaktura** räknar av redan fakturerade fasta delar
  utan att skapa en ny utskrifts-PDF eller ny debitering. Tidigare löpande
  debitering registreras via sina faktiska kostnader, underlag och det tidigare
  fakturanumret. Ett fritt ingångsbelopp för löpande arbete skulle annars kunna
  räknas dubbelt när fakturans kostnader läggs in senare och tillåts därför inte.
- En sen kostnad kan återöppna faktureringsavstämningen, inte avtalet eller den
  interna kalkylen. Projektstatus ändras inte automatiskt.

## Säkerhet och avgränsning

Endast projektansvarig kan ändra faktureringsregistret. API:t återanvänder
befintlig organisations-/modulbehörighet; RPC:erna kontrollerar medlemskap,
projektansvarig och organisation igen. Frågeantal som avser dolda frågor
lämnas inte ut till andra medarbetare. Inget nytt kundportalflöde införs.

Faktureringsregistret, dess händelser och leverantörskopplingar ligger i nya
serverprivata tabeller. Sparning använder förväntad version, källfingeravtryck
och exakt anropsidentitet. Osäkra svar kan återförsökas utan dubbla poster.
Misslyckade eller ofullständiga kostnadsutkast behålls lokalt per användare och
projekt. En verklig versionskonflikt ersätts aldrig genom tyst överskrivning.

Reserverade/fakturerade leverantörsrader skyddas även i det gamla API:t.
Finansiella källändringar stoppas; interna fakturaanteckningar tillåts. Den
befintliga leverantörssparningens tillfälliga identitetsnormalisering kontrolleras
vid transaktionens slut. Att importera en rad som tidigare använts i det gamla
flödet stoppas.

Låst avtalsversion prioriteras framför accepterad offert och levande kundpris.
Saknade frysta villkor fylls inte från senare kalkyl eller nytt utkast. Villkor
och fakturaregistreringar sparas som tillägg; historiska värden skrivs inte om.

Utanför etappen: Fortnox-integration, OCR, betalningsbevakning, automatisk
budgethöjning, automatisk kundavisering och ett nytt digitalt ÄTA-godkännande.

## Kontroller

- `node --experimental-strip-types --test test/action-cases-billing-flow*.test.mjs`
- `node scripts/preview-billing-flow.mjs --test`
- `node --experimental-strip-types scripts/preview-billing-flow-pdf.mjs`
- Regression: alla `action-cases-*.test.mjs` och `supplier-invoices-*.test.mjs`.

SQL testas i PGlite, inklusive omkörning, roll-/organisationsgränser, exakt
återförsök, versionskonflikt, oförändrade historiska dokument, leverantörsspärr
och det gamla faktura-API:ts tvåstegssparning. Klicktester använder en isolerad
fiktiv testvy och lokala testdata, aldrig riktiga projekt eller mejlutskick.

## Beslutslogg

- 2026-12-27: spara senaste verifierade Fortnox-besked per underlag utanför
  projektets huvudbok. Projektfördelning och PDF hämtas parallellt när ett inköp öppnas.
  Installera `docs/db/2026-12-27_01_fortnox_invoice_status.sql` efter originalarkivet.
  Kontrollera att befintligt skyddat jobb för leverantörsfakturor är schemalagt.
  Det väcks var tionde minut och behåller den separata nattimporten av nya original.
  Statusjobbet hämtar ändrade fakturor sedan senaste lyckade sökningen med överlapp.
  Även utan ändringssignal kontrolleras öppna poster efter tio minuter och avslutade
  efter ett dygn. Uppdatera begär en ny kontroll med spärr mot upprepade klick.
  Första hämtning och stora uppdateringar fortsätter i omgångar om högst 40 fakturor.
  Ett avbrott behåller senaste beskedet. Byte av kund, bolag eller anslutningsversion
  gör den gamla kopian ogiltig. Inga priser, bokföringsposter eller bilagor skrivs.
  Vid återgång till äldre webbversion kan de separata statusuppgifterna ligga kvar.

- 2026-12-26: skapa underlag direkt från Inköp och Betalningsplan. Ekonomifliken
  Underlag och fakturor ersätter Fakturering och dess underflikar. Historik sparas
  men har ingen egen flik. En ny flik för timmar är inte del av denna ändring.
- 2026-12-26: kompakt ekonominavigering, sorterbara kolumner och statusfilter.
  **Att fakturera** visar färgade arbetslägen, **Underlag och fakturor** är
  neutral. Fakturakunden ändras i Projektegenskaper. Ingen ändring av belopp,
  registreringar eller reservationer.
- 2026-12-01: användaren godkände härledd kundfaktureringsstatus i
  leverantörsfakturalistan, belopp och referenser per fördelningsrad samt urval
  av underlag som väntar på Fortnox-registrering. Befintliga belopp och
  faktureringsspärrar återanvänds. Publicering godkänd efter tester; ingen SQL
  eller automatisk fakturaregistrering ingår.
- 2026-11-09: användaren godkände implementation enligt de fyra grundreglerna.
  Befintliga priser, kalkyler och låsta avtal får inte påverkas.
- 2026-11-09: avrundningsskillnader ska inte blockera bygget. Konsekvent vanlig
  avrundning räcker; ingen separat öresdifferensfunktion eller kontoåtkomst till
  Fortnox krävs för denna etapp.
- 2026-11-09: användaren bekräftade SQL och godkände publicering. Läsning av
  produktionsschemat verifierades före programuppdateringen; ingen automatisk
  aktivering eller omskrivning av befintliga projekt görs.

Detta dokument är en teknisk flödesbeskrivning, inte ett löfte om juridisk
bevisverkan. Kontrollerade kostnader är inte en fullständig slutkostnadsprognos.
