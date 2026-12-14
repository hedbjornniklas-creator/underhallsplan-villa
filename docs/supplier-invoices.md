# Leverantörsfakturor i Uppgifter

## Granska Fortnox-fakturor i Gizmo, 14 december 2026

**Leverantörsfakturor → Hämta från Fortnox** har två arbetssätt. Under **Äldre fakturor**
väljer administratören period, eventuellt projekt och vilka fakturor som tas in.
Den hämtningen gäller fakturadatum till och med 31 december 2026.

Från fakturadatum 1 januari 2027 hämtar Gizmo hela Fortnox-företagets registrerade
leverantörsfakturor, oavsett projekt, valuta, betalstatus eller bokföringsstatus.
Fakturorna hämtas sida för sida och sparas en gång per företag och Fortnox-löpnummer.
En sen registrering med ett fakturadatum inom perioden följer med vid nästa fullständiga
hämtning. Inkomna underlag som ännu väntar på registrering i Fortnox ingår inte.

- **Att granska** visar nyinkomna fakturor. Kontrollera uppgifterna och välj **Markera
  granskad** när du är klar. Granskningen har en egen status och kan göras före
  projektfördelning. Fortnox projektnummer är en upplysning.
- **Visa original** hämtar filen från Fortnox när den är kopplad till fakturan. En
  organisationsadministratör aktiverar **Aktivera fakturaunderlag** i Fortnox-kortet.
  Det kräver Filkoppling och Arkivplats i utvecklarportalen och nytt Fortnox-godkännande.
- **Hämta automatiskt till Att granska** aktiveras för den anslutna organisationen.
  Den nattliga hämtningen börjar tidigast 1 januari 2027 svensk tid och kontrollerar
  fakturadatum från det datumet vid varje genomgång. En avbruten körning kan fortsätta
  från sparad sida. Källuppdateringar sparas utan att skriva om befintliga projektkostnader.
  Den ersätter pilotens nattliga hämtning per projekt.

Installera SQL 01–04 från 14 december i nummerordning efter Fortnox-migreringarna
från 7 december. SQL 04 återanvänder befintligt Supabase Cron-jobb för Fortnox.
På installationer utan jobbet används samma `configure_gizmo_fortnox_project_invoice_cron()`
som tidigare. Kör kontrollerad hämtning före produktionsaktivering och godkänn
filbehörigheterna först när visning av original ska användas.

Första versionen, 5 november 2026. Manuell registrering och uppföljning av leverantörskostnader i Uppgifter (`/uppdrag`). Registrering, granskning och manuellt noterad betalning är separata uppgifter. Funktionen bokför eller betalar inte fakturor och ansluter inte till Fortnox.

## Projektflöde, etapp 1 den 7 november 2026

### Del Utanför Projektet Och Prisjämförelse, 30 November 2026

- Under Fördelning kan ett belopp anges som **Avser inte detta projekt**, med
  kort beskrivning. Originalets netto och moms ändras inte. I läget Hela
  projektbeloppet räknas projektets andel om; delade kostnadsrader justeras
  uttryckligen tills summan stämmer. Befintliga andra projektandelar bevaras.
- Undantagna delar sparas separat i fakturans `projectExclusions`, inte som
  kostnadsrader, kunddebitering eller en markering i fritext. De räknas inte i
  projektutfall eller faktureringskällor. Helt undantagna fakturor finns kvar
  i ursprungsprojektets lista som Utanför projektet, utan kunddebitering.
- Undantag är ett fattat beslut, inte ett ännu ofördelat belopp. Fakturans
  kostnadsrader och undantag får tillsammans aldrig överstiga nettobeloppet.
  Detta är inte bokföring eller automatisk fördelning till andra projekt.
- Äldre öppna klienter får inte tyst radera undantagen. Befintliga källspärrar,
  revisioner, historik, kreditregler och integrationsägarskap kvarstår.
- Kostnadstabellen visar även kundpris, bidrag och marginal hittills. Alla
  jämförelser görs exklusive moms med befintlig momsberäkning för kundprisfält.
  Avtalsmoment hämtas från den låsta versionen när sådan finns, inte ett nytt
  levande pris. Val/ÄTA visar pris på underlaget, inte bevis på beställning.
  Löpande, blandade, saknade och inväntade priser ger ingen påhittad marginal.
  Eget arbete, framtida kostnader och ännu saknade fakturor ingår inte i utfallet;
  bidraget är inte slutvinst. Alternativa kundpriser summeras inte ihop.

Migration före aktivering: `docs/db/2026-11-30_03_supplier_project_exclusions.sql`.
Den är återkörbar, uppdaterar endast funktioner och skriver inte om befintliga
fakturor, priser, kalkyler eller avtalsdokument. Projektvyn visar inte
undantagsredigeringen förrän databasen signalerar stöd.

### Projektets Fakturalista Och Val/Tillval, 30 November 2026

- Projektlistan återanvänder registrets kompakta tabelltänk: leverantör och
  fakturanummer har egna kolumner, raderna är 32 px på dator och minst 44 px på
  pekskärm. Fullständiga namn och fördelningar finns i verktygstips och fakturavyn.
- Klickbara kolumnrubriker har synlig sorteringspil och korrekt `aria-sort`.
  Grundordningen är fakturadatum, nyast först. Tidsstämpeln senast ändrad styr
  inte ordningen. Oföränderliga skapandedatum och id avgör lika sorteringsvärden.
- Sortering och 25/50/100 rader per sida sparas lokalt per användare och projekt.
  Föregående/nästa faktura följer det filtrerade och sorterade urvalet, även över
  sidgränser. En sparning utan ändrat sorteringsfält flyttar inte fakturan.
- Fördelning visar Ej fördelad, Delvis fördelad eller Fördelad utifrån projektets
  kostnadsrader. Gemensamma rader utan moment/planeringspost räknas som kvar att
  fördela. Kreditbelopp visas negativt men fördelningen beräknas på deras magnitud.
  Granskning visas separat och fakturering påverkar inte fördelningsstatusen.
- Momentväljaren grupperar Moment, Val och tillval samt ÄTA-arbeten. Namngivna
  äldre val utan offerttyp stöds också; tomma formulärrader visas inte. Befintliga
  planerings-id:n återanvänds i `changeId`, utan att planeringens typ skrivs om.
- Ett val/tillval är endast en intern kostnadskoppling. Kundens eventuella pris
  lånas inte in som godkända ÄTA-villkor. Äldre direktutskrift av fakturaunderlag
  spärras för dessa poster; kundöverenskommelse måste hanteras separat i Fakturering.

Kopplingen till val kräver `docs/db/2026-11-30_02_supplier_invoice_choices.sql`
efter tidigare leverantörsfakturamigreringar. Den är återkörbar, uppdaterar endast
funktioner och skriver inte om befintliga fakturor, planering, avtal eller kalkyl.

### Kompakt helsidesvy, 30 november 2026

Beslut: efter granskning av Fortnox godkände användaren en helsidesvy med
kompakta fakturauppgifter till vänster och originalet till höger, i Gizmos profil.
Detta ersätter sidopanelen och fyrastegsraden från den 27 november.

- Fakturalista, leverantör, fakturanummer, registreringsstatus och bläddring
  samlas i sidhuvudet. Tillbakaknappen använder samma sparskydd som Stäng.
- Originalet kan döljas. Avdelaren kan dras eller justeras med tangentbordet.
  Dessa presentationsval sparar eller ändrar inga fakturauppgifter.
- Fördelningen visas som tabell: moment/ÄTA, kostnadsslag, beskrivning och
  nettobelopp. På smala ytor visas samma fält med etiketter under varandra.
  Hela beloppet/delat belopp, stabila rad-id:n, kopplingar till andra projekt
  och låsta kostnadsdelar fungerar som tidigare.
- Intern anteckning och rättningsfält är hopfällda. Den fasta fotraden behåller
  sparstatus, fel/återförsök och Fortsätt till fakturering. Ingen kunddebitering
  skapas genom att öppna eller bläddra mellan fakturor.
- Befintlig PDF.js-visning, nedladdningsrutt, autosparning, lokal återställning,
  behörigheter och lagring återanvänds. Ingen SQL eller datamigrering behövs.
  Befintliga fakturor, avtal, priser och kalkyler skrivs inte om vid publicering.

### Förtydligat projektflöde, 27 november 2026

Beslut: användaren godkände tydligare registrering och prov av hela kedjan till
budgetuppföljning och fakturaunderlag. Avtal, omfattning, intern kalkyl och
befintliga priser ändras inte. Ingen ny SQL-migrering behövs.

- Panelen visar fyra steg: **Faktura → Uppgifter → Fördelning → Sparat**.
  En lokalt vald fil märks inte som uppladdad. Saknade uppgifter, uppladdning,
  fel och återförsök visas separat. Originalet laddas fortfarande upp först när
  metadata och giltig fördelning har sparats. Textutkast återställs lokalt;
  osparade filer måste väljas igen efter omladdning.
- Sammanfattningen visar projektets fördelade nettokostnad och en uttrycklig
  granskning av fakturauppgifter och fördelning. Granskning betyder inte betalning,
  kundgodkännande eller att en kundfaktura har skapats.
- **Fortsätt till fakturering** öppnar det befintliga gemensamma faktureringsflödet
  med just den fakturans kostnadsdelar. Navigeringen skapar eller aktiverar inget.
  Välj eller hämta överenskommelsen och välj **Koppla kostnadsdel**. Uppgifter och
  belopp återanvänds. Finns kopplingen redan öppnas samma kostnad.
- Nya leverantörsunderlag går inte längre via den äldre direkta underlagsvägen,
  även om projektet ännu inte börjat använda faktureringsregistret. Befintliga
  manuella underlag och deras kopplingar bevaras under tidigare underlag;
  de kan inte importeras igen. Ingen automatisk migrering görs.
- Fastpriskostnader skapar ingen extra kunddebitering. Löpande delar och ÄTA
  kontrolleras mot dokumenterade villkor och godkännande innan de görs fakturerbara.
  Arbete och material fortsätter använda sina separata befintliga prisgrunder.
- **Kostnader per moment och ÄTA** jämför leverantörsutfall med intern kalkyl.
  **Kundens budgetuppföljning** i Fakturering avser granskad kunddebitering inklusive
  avtalat arvode, inte leverantörens nettokostnad. Okopplade och ogranskade kostnader
  ingår inte där. Återstående arbete måste bedömas för en prognos. Avstämningskravet
  vid 80 procent/överskridande behålls och höjer inte budgeten.
- Redan skyddade kostnadsdelar visas låsta även i leverantörspanelen. Rättningar
  går via befintligt faktureringsflöde; serverspärrar och historik ändras inte.

Kontroller: `node scripts/preview-project-supplier-invoices.mjs --test`,
`--test-pdf` och `--test-chain`. Kedjeprovet använder samma produktionskomponenter
och faktureringsmotor med fiktiva API-data: original, fördelning, kostnadskoppling,
arvode, budgetavstämning, fryst PDF-underlag och manuell fakturaregistrering.
Fastpris, löpande ÄTA, kredit, återöppning utan dubbla kostnader och omladdning
provas också. SQL-/serverregressionen provar behörigheter, gamla länkar,
delade fakturor, skyddade priser/avtal och samtidighet separat i isolerad databas.

### Ursprunglig projektetapp

Beslutat: projektets fakturor samlas under **Betalning och fakturering → Leverantörsfakturor**. Det gemensamma registret återanvänds; den gamla projektplaceringen under Projektarbete tas bort. Det globala registret behålls.

- Släpp PDF eller JPG/PNG/WebP i projektvyn, eller välj filer. Flera filer registreras som separata fakturor i en kö. Originalet visas i en bred sidopanel. Gräns: 4 MiB per fil, 20 bilagor per faktura.
- Fyll i leverantör, fakturanummer, fakturadatum, nettobelopp och momsbelopp. Bruttobelopp räknas fram. Projektflödet kräver inte förfallodag eller betalningsnotering. Äldre uppgifter om dessa fält bevaras.
- Metadata och fördelning autosparas när uppgifterna är giltiga. Sparfel behåller utkastet och kan återförsökas. Filer laddas upp efter bekräftad registrering; osparade filer måste väljas igen efter omladdning.
- En ny faktura räknas först helt som **Gemensamt / ej momentfördelat**. Fördela hela beloppet eller dela det på moment och ÄTA. Hela nettobeloppet ska vara fördelat innan ett ändrat projektutkast sparas; befintliga fördelningar till andra projekt lämnas kvar. En tillfälligt ofullständig fördelning skriver inte bort den sparade projektkostnaden.
- ÄTA avser alternativ med `offer.kind='change'` i Val och tillval. Att fördela en kostnad dit är inte ett godkännande av ÄTA:n.
- **Till fakturaunderlag** kräver originalfil, sparad faktura, uttryckligt urval och granskning av påslag, kundmoms och hänvisning till avtal/överenskommelse. För ÄTA anges även hänvisning till kundens godkännande, till exempel ett mejl. Detta är manuell dokumentation, inte ett nytt digitalt godkännandeflöde.
- Prisvillkor läses från låst avtalsversion när sådan finns, annars från momentets kundpris. Arbete och material väljs uttryckligen om momentets prisvillkor är uppdelade. Fastprisdelens kostnad får inte omvandlas till extra kunddebitering. Saknade villkor fylls inte med ett gissat standardpåslag.
- Fakturaunderlaget innehåller kundbeloppet, inte intern kalkyl, intern anteckning eller leverantörens original. Det är en bilaga till den faktura som skapas manuellt i ekonomisystemet, inte själva fakturan.
- Varje fördelningsrad har stabil identitet. Kopplingen till fakturaunderlaget skapas atomiskt och samma kostnadsrad kan inte hämtas igen. En kopplad kostnad och dess kundrad kan inte skrivas över eller tas bort; rättning sker via separat kredit. Andra manuella rader och underlagets rubrik/period kan redigeras.
- Krediter registreras som egna poster med positiva inmatningsbelopp och räknas negativt i projektkostnad och kundunderlag. Ingen betalning eller kvittning antas.

Migration: `docs/db/2026-11-07_02_project_supplier_invoices.sql`, efter de två migrationerna som anges överst i filen. Ingen automatisk omskrivning av befintliga fakturor, avtal, kundpriser eller kalkyler. Fortnox, OCR, automatisk ÄTA-attest och betalningsavstämning ligger utanför etappen. Kostnadsutfallet är leverantörskostnader, inte en fullständig prognos som även omfattar eget arbete.

Beslutslogg: 2026-11-07 godkände användaren etapp 1 med projektplacering, fördelning på moment/ÄTA och koppling till fakturaunderlag. Avtal och kalkyl ska vara oförändrade. Fortnox tas senare.

Lokala kontroller: `node scripts/preview-project-supplier-invoices.mjs --test` och `node --experimental-strip-types --test test/supplier-invoices-*.test.mjs`. Förhandsvisningen använder endast fiktiva data.

### Originalets förhandsvisning, 10 november 2026

Projektpanelen visar PDF med en egen PDF.js-läsare, inte webbläsarens inbyggda
PDF-tillägg. Sidbyte, zoom och anpassning till bredden finns i originalpanelen.
En vald lokal PDF kan läsas innan fakturan registrerats, även om webbläsaren
inte anger någon MIME-typ. Sparade original hämtas genom samma behörighetskontrollerade
bilagerutt som tidigare, utan cache. Dokumentet skickas inte till en extern
visningstjänst. Bilder använder fortsatt den befintliga bildvisningen.

**Vald fil är inte samma sak som uppladdad fil.** Leverantör, fakturanummer,
datum, netto, moms och giltig fördelning krävs fortfarande för registreringen.
Panelen visar saknade fakturauppgifter och filens uppladdningsstatus. Originalet
laddas upp efter bekräftad sparning. Stängningsvarningen behålls när filen bara
finns lokalt; att avbryta stängningen behåller filen i panelen. Inga belopp,
avtal, kalkyler, lagringsbehörigheter eller databasregler ändras av visningen.

PDF.js är versionslåst i `package.json`. `predev` och `prebuild` kör
`scripts/sync-pdfjs-assets.mjs`, som kopierar motsvarande worker, typsnitt,
teckenkartor och bildresurser till `public/vendor/pdfjs/<version>/`.
Resurserna levereras från den egna servern och genereras om vid byggning.
Ingen SQL-migrering behövs för den här ändringen.

Kontroller: `node scripts/preview-project-supplier-invoices.mjs --test-pdf`
provar lokal PDF före registrering, tom MIME-typ, avstängt inbyggt PDF-tillägg,
stäng/avbryt, sidbyte, zoom, dator/mobil, uppladdning, omladdning, läsfel med
återförsök och byte från en trasig PDF. Canvas-pixlar och sidtext kontrolleras
så att en tom visningsruta inte räknas som godkänt resultat.

## Ursprungligt Registerflöde

Den följande etappen beskrivs i [Gizmos faktureringsflöde](gizmo-billing-flow.md).
När ett projekt
uttryckligen börjar använda den, går **Till fakturering** till kostnads- och
faktureringsregistret. Det äldre underlagsflödet ovan bevaras som historik;
befintliga fakturor eller kalkyler migreras inte automatiskt.

1. Öppna fliken **Leverantörsfakturor** i Uppgifter. Projektets förenklade flöde finns enligt avsnittet ovan under **Betalning och fakturering**.
2. Registrera leverantör, organisationsnummer om det finns, fakturanummer, fakturadatum, förfallodatum, belopp exklusive moms och momsbelopp i SEK.
3. Vid behov: klistra in fakturatext och fyll fält med förslag. Extraktionen använder uttryckliga etiketter. Den gissar inte leverantör från sidhuvud, räknar inte fram netto från ett totalbelopp och antar ingen momssats. Kontrollera förslagen före sparning.
4. Bifoga PDF eller JPG/PNG/WebP. Filer sparas separat från projektets delade dokument och visas inte i kund- eller UE-portalen. Den direkta uppladdningen tillåter högst 4 MiB per fil och 20 bilagor per faktura.
5. Fördela nettobeloppet på ett eller flera åtgärdsärenden och valfria åtgärder. En rad utan åtgärd hör till hela projektet. Varje rad har kostnadsslag, beskrivning och belopp. Delvis fördelning är tillåten; det som återstår syns som ofördelat. Fördelningen får aldrig överstiga fakturans nettobelopp.
6. Ange granskning och betalning var för sig. **Granskad** innebär inte **Betald**. Betald kräver datum och är en manuell notering om betalning/reglering.
7. Registrera en kreditfaktura som en egen post med positiva belopp. Dokumenttypen vänder tecknet i summeringen. En kredit kan hänvisa till en vanlig faktura i samma organisation.

Projekt i denna version är Uppgifter-modulens åtgärdsärenden (`action_cases`). Fördelning till andra modulers EB-/TU-projekt eller fristående operativa uppgifter ingår inte.

Fakturaregistret använder en kompakt tabell med en rad per faktura, cirka 32 pixlar hög. Leverantör, fakturanummer, datum, projekt, status och belopp visas i kolumner; fullständiga uppgifter öppnas från raden. Tabellen har 50 rader per sida som standard och val för 25 eller 100. Sökning och filter gäller hela registret och återgår till första sidan. Smala skärmar kan rulla tabellen i sidled. Ekonomisummeringen beräknas över samtliga relevanta fakturor, oberoende av sidindelningen.

## Beräkningar och gränser

- Belopp lagras som heltal i öre, med positiva magnituder. Dokumenttypen styr tecknet. Fakturor i andra valutor än SEK stöds inte i denna etapp.
- Registertotalen räknar varje faktura en gång. Projektkostnad räknar endast projektets fördelade andel exklusive moms. En faktura delad på två projekt får därmed inte räknas i sin helhet i båda.
- Väljs ett projekt i fakturaregistrets projektfilter visas projektets ekonomi och respektive fakturas fördelade andel. Välj **Alla projekt** för organisationens hela fakturabelopp. Sökning och statusfilter avgränsar fakturalistan; projektets ekonomisummering visar samtliga registrerade projektkostnader.
- Registrerade, granskade och bestridda fakturor ingår i registrerade kostnader. Makulerade poster bevaras, men räknas inte in. Granskade kostnader kan även summeras separat.
- Obetalt saldo visas inklusive moms och efter avdrag för oreglerade krediter. Förfallna debetfakturor visas utan automatiskt avdrag för oreglerade krediter: en kredit antas inte ha betalat en annan faktura.
- Ofördelat belopp är en arbetskö i absoluta belopp, även för krediter. En ofördelad kredit kan inte dölja att en annan faktura behöver fördelas.
- Projektvyn jämför registrerade leverantörskostnader med befintlig intern kalkyl. Eget arbete, beställda men ännu inte fakturerade kostnader och återstående arbete måste tillkomma för en fullständig prognos. Skillnaden är därför **inte** en slutkostnadsprognos, marginal eller fritt disponibelt belopp.
- Okända kalkylbelopp förblir okända. De omvandlas inte till noll. Kundpris och accepterad kundoffert ändras inte av fakturaregistrering.
- Dubblettnyckeln omfattar organisation, normaliserat leverantörsnummer/organisationsnummer (namn används när nummer saknas) och fakturanummer. Makulerade fakturor omfattas. Byt inte leverantörsidentitet för att registrera samma dokument igen. En framtida leverantörsmaster behövs för säkrare matchning av namnvarianter och poster som saknar organisationsnummer.
- Samma normaliserade namn och fakturanummer stoppas också när den ena posten saknar organisationsnummer. Att komplettera det valfria numret ska inte öppna för dubbelregistrering. Två kompletta, olika organisationsnummer kan däremot ha samma företagsnamn.
- En vanlig faktura med aktiva krediter kan inte makuleras eller ändras till kredit. Makulera berörda krediter först. Historiska makulerade krediter behåller sin referens och kan fortfarande redigeras.

## Teknisk grund och drift

Migration: `docs/db/2026-11-05_01_supplier_invoices.sql`.

Den skapar tre serverprivata tabeller: `supplier_invoices`, `supplier_invoice_attachments` och `supplier_invoice_events`. Fakturans verksamhetsdata ligger i ett validerat JSON-kontrakt; källsystem, extern identitet, organisation, revision och revisionshistorik ligger separat. Endast serverns service-roll har direkt åtkomst. API-rutterna kontrollerar aktiv organisation och modulbehörighet före läsning och ändring.

`write_supplier_invoice` sparar faktura och revisionshändelse atomiskt. Klientgenererat UUID och förväntad revision gör exakta återförsök idempotenta och stoppar gamla flikar från att skriva över nya ändringar. Kontroller mellan fakturor serialiseras per organisation. Funktionen kontrollerar att fördelningsprojekt och åtgärder tillhör rätt organisation och varandra. Bilagans metadata och historikhändelse sparas atomiskt efter privat filuppladdning. Ett bekräftat registreringsfel försöker ta bort det nyuppladdade objektet. Vid osäkert RPC-svar kontrolleras metadata före eventuell städning; ett redan registrerat eller osäkert objekt raderas inte.

Lagringshinken `supplier-invoice-files` är privat. En restriktiv policy avgränsad till hinken blockerar även äldre generösa lagringspolicyer för `anon` och `authenticated`. Inloggade användare får kortlivade nedladdningslänkar först efter organisationskontroll i servern. Fakturor och bilagor ska inte kopieras till kundens projektbilagor.

API:

- `GET /api/supplier-invoices` läser organisationens fakturor och bilagemetadata. Servern hämtar samtliga sidor så att äldre fakturor inte försvinner vid Supabases standardgräns.
- `POST /api/supplier-invoices` tar `{ operation: 'save', id, expectedRevision, invoice }` enligt `SupplierInvoiceSaveRequest`. Ny post använder revision 0. Svaret innehåller fakturalistan och `saved: { id, revision }` från själva skrivkommandot. Editorn använder denna revision, eftersom en efterföljande listläsning redan kan innehålla en annan användares nyare ändring. Bilageuppladdning flyttar inte editorns fakturarevision. Manuella anrop kan inte ange Fortnox-källa eller externa ID:n.
- `POST /api/supplier-invoices/[invoiceId]/attachments` tar multipartfältet `file`.
- `GET /api/supplier-invoices/[invoiceId]/attachments/[attachmentId]` kontrollerar åtkomst och omdirigerar till en kortlivad nedladdningslänk.

Inför aktivering: kör migrationen i ordinarie Supabase-flöde och publicera applikationsändringarna tillsammans. Migrationen ändrar inte befintliga projekt eller Fortnox-anslutningar. Den kan köras om. Lokala tester tillämpar den enbart i en isolerad PGlite-databas och utgör inte en produktionsaktivering.

Validering:

```powershell
node --experimental-strip-types --test test/supplier-invoices-domain.test.mjs test/supplier-invoices-sql.test.mjs test/supplier-invoices-server.test.mjs
node scripts/preview-supplier-invoices.mjs --test
```

Gränssnittstestet använder riktiga React-komponenter med syntetiska data och ett lokalt API i minnet. Det kontrollerar mobil/dator, projektandelar, inklistrad text med granskning, fördelning, bilagefel och återförsök, bevarat utkast vid konflikt samt samtidig ändring mellan sparning och listläsning. Ingen produktionsdata eller extern tjänst används. Utan `--test` startar samma skript en lokal förhandsvisning. Bilder sparas i `tmp/supplier-invoices-preview/`.

Vid verifieringen passerade 48 domän-, server-, API- och databastester samt gränssnittstesterna. En riktad TypeScriptkontroll av den nya funktionen och dess integreringskomponenter passerade. Full kontroll av arbetskopian stoppades av det befintliga orelaterade felet `src/app/api/dashboard/travel/route.ts:6`: saknad modul `@/lib/organizations/companyProfile`. Ingen produktionsmigration eller publicering genomfördes under arbetet.

## Förebilder och val

Samordnad leverans 2026-11-05: fakturafunktionen har kopplats till den aktuella
projektvyn och registret utan att ersätta dess befintliga projektarbetsredigerare.
En omladdning startas från uppdateringsknappen; den återställer inte fakturans
redigeringsutkast. Funktionen ingår i samma release som förbättrad frågedialog.
De två migreringarna ändrar inte befintliga avtal, kundpriser eller kalkylrader.

Följande lästes den 5 november 2026. Mönstren inspirerar utformningen; HusHub har sin egen implementation.

- [Fieldly: koppla leverantörsfaktura till arbete](https://support.fieldly.com/sv/articles/5385690-koppla-leverantorsfaktura-eller-edi-orderbekraftelse-till-ett-arbete) beskriver fördelning av hela fakturor eller enskilda poster till projekt/arbetsorder. HusHub använder ett gemensamt register och visar ofördelat belopp.
- [Bygglet: leverantörsfakturor](https://bygglet.com/funktion/leverantorsfakturor/) beskriver projekttilldelning på faktura- och radnivå samt attestflöde. HusHubs första etapp skiljer granskning från betalningsnotering. Ett flerstegsflöde för attest är inte implementerat.
- [NEXT: budget med aktivitet och läge](https://helpdesk.next-tech.com/hc/sv/articles/15993751560476-Budget-med-aktivitet-och-l%C3%A4ge-i-Next-Project) jämför budget, bokfört och prognos. HusHub visar intern kalkyl och registrerade leverantörskostnader; en fullständig prognos återstår.
- [Vercels funktionsgränser](https://vercel.com/docs/functions/limitations) begränsar förfrågans kropp till 4,5 MB. Gränsen 4 MiB ger utrymme för multipart. Större underlag kräver senare direkt, signerad lagringsuppladdning.

## Manuell Fortnox-import

Organisationsadministratören aktiverar scope `supplierinvoice` enligt [Fortnox driftinstruktioner](FORTNOX_CONNECTION_OPERATIONS.md) och öppnar sedan **Leverantörsfakturor → Hämta från Fortnox**. Standardperioden är de senaste 30 dagarna. Båda gränserna gäller fakturadatum och får omfatta högst 366 dagar. Ett valt projekt använder samma sparade projektnummer som i Fortnox. Projektkopplingen gäller det aktuella Fortnox-företaget och är unik per projektnummer och Gizmo-projekt.

**Hämta fakturor** visar leverantörsfakturorna för urvalet. Kryssa i upp till 20 rader och välj **Spara valda**. Kolumnen **Vid sparning** visar destinationen. Importen hämtar på nytt uppgifterna från Fortnox före sparning. Det externa ID:t består av Fortnox-företagets tenant-ID och fakturans interna löpnummer (`GivenNumber`). Leverantörens fakturanummer visas separat och används som en del av dubblettkontrollen mot manuella poster. [Fortnox API](https://api.fortnox.se/apidocs)

När importen bekräftas hamnar en faktura med entydig koppling direkt i projektet. För en obetald leverantörsfaktura i SEK med kompletta fakturauppgifter tilldelas hela nettobeloppet projektet. Om fakturauppgifterna behöver kontrolleras visas fakturan i projektet utan att beloppet räknas in i kostnader eller kunddebitering. Original kan bifogas manuellt i fakturaregistret när fakturan finns där.

Fakturor som saknar en entydig projektkoppling hamnar i **Leverantörsfakturor → Att granska**. En organisationsadministratör kan välja projekt där. **Koppla loss** i projektets fakturavy flyttar fakturan tillbaka till granskningslistan med samma löpnummer, belopp och eventuella bilagor. En manuell projektkoppling eller losskoppling gäller vid senare hämtningar. En faktura som används i sparat fakturaunderlag måste först hanteras i faktureringen. Möjliga dubbletter kan sparas för jämförelse med fakturaregistret. Funktionen för losskoppling gäller importer med ett verifierat Fortnox-ID.

För release krävs de tidigare Fortnox-migreringarna `2026-12-07_01_fortnox_supplier_invoice_scopes.sql`, `2026-12-07_02_fortnox_supplier_invoice_import.sql` och `2026-12-07_03_gizmo_fortnox_project_links.sql` samt `2026-12-07_04_fortnox_supplier_invoice_routing.sql`. Testa först STYR och Lokevägen 6 med projektnummer `3111`. Kontrollera att tidigare importerade fakturor känns igen och att en ny faktura med okänd koppling kan flyttas från granskning till ett projekt och tillbaka.

## Automatisk hämtning per projekt

I **Leverantörsfakturor → Fortnox-projekt** sparar organisationsadministratören projektnumret, provkör hämtningen och slår på **Hämta automatiskt** för valda projekt. Alla börjar avstängda. När projektnumret ändras pausas hämtningen och administratören kan provköra den nya kopplingen före återaktivering. Stängda projekt hoppas över. Projektlistan visar nästa planerade körning, senaste lyckade körning, resultat och fel.

Jobbet söker i Fortnox på det exakta projektnumret och ändringsdatum, med sju dagars historik första gången och tre dagars överlapp från senaste lyckade körning därefter. En ny faktura med ett äldre fakturadatum kan därmed komma med. Jobbet sparar bekräftade projektmatchningar med samma dubblettskydd som den manuella hämtningen. Det respekterar manuella losskopplingar. Manuell hämtning över alla fakturor används för att hitta underlag utan projektnummer. Vid avbrott behålls senaste lyckade kontrollpunkt för återförsök.

### Driftsättning och pilot

1. Installera `2026-12-07_05_gizmo_fortnox_supplier_invoice_sync.sql` efter SQL 04. Publicera serverrouten `/api/cron/fortnox/supplier-invoices` och verifiera att autentisering med produktionsmiljöns `CRON_SECRET` fungerar.
2. Provkör Lokevägen 6 (`3111`) under **Fortnox-projekt**. Kontrollera resultatet mot Fortnox. Verifiera Gåshaga bryggas projektnummer i Fortnox innan projektet kopplas och provkörs. Provkörningen sparar inga fakturor.
3. Aktivera Supabase Cron med `select public.configure_gizmo_fortnox_project_invoice_cron();`. Den återanvänder befintliga Vault-värden `hushub_task_followup_endpoint_url` och `hushub_task_followup_cron_secret` om de är konfigurerade. Vid behov anger en databasägare `hushub_fortnox_supplier_invoice_cron_url` (full HTTPS-adress till den nya routen) och `hushub_fortnox_supplier_invoice_cron_secret` i Vault. Jobbet väcker servern för projekt som är förfallna att köras. Den ordinarie hämtningen startar omkring kl. 03.00 svensk tid.
4. Slå på de provkörda projekten. Supabase Crons körhistorik visar när anropet köades. Projektlistans senaste lyckade körning visar när hämtningen slutfördes.
