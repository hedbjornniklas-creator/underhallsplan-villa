# Kundfakturautkast i Fortnox

Avgränsad pilot, avstängd som standard. Ingen kundfaktura skapas vid öppning
eller PDF-hämtning. Fakturaunderlaget hör till Gizmo. Endast när en
administratör som ansvarar för projektet uttryckligen bekräftar valet
förbereds en obokförd kundfaktura i Fortnox. Bokföring och utskick sker
uteslutande i Fortnox.

## Före pilotprov

- Installera `docs/db/2026-12-22_02_fortnox_draft_inbox.sql` efter de tidigare
  Fortnox-migreringarna. Befintliga anslutningar behöver inte skrivas om.
- Sätt `FORTNOX_DRAFT_PILOT_ORG_ID` enbart till Gizmo-organisationens id för
  testbolaget Hushub 1. Ett annat företagsnamn nekas även om id sätts fel.
- Kontrollera Inbox i utvecklarportalen. Låt administratören uttryckligen
  godkänna PDF-bilagor för kundfakturor i testanslutningen. Pilotens exakta
  behörigheter är companyinformation, customer, invoice och inbox. Detta
  ersätter aldrig en leverantörsfakturaanslutning.
- Använd en fiktiv kund och ett separat testprojekt i samma bolag. Kontrollera
  kopplingen under Ekonomi / Fakturakund. Testa inte med riktiga original.

## Projektpilot i STYR

Efter godkänt test i Hushub 1: installera `docs/db/2026-12-22_03_fortnox_project_draft.sql`.
Ingen anslutning aktiveras av migreringen. Bara en administrativt godkänd rad
i `fortnox_draft_projects` för rätt organisation, tenant, projekt, underlag,
kundkort och Fortnox-kundnummer kan ge åtkomst till just det underlaget.
Ändra inte testbolagets miljövariabel. Administratören godkänner inkorgen
i Fortnox tillsammans med anslutningens sex befintliga behörigheter.
Vid utkast används bara de fyra utkastbehörigheterna. Leverantörsimporten
använder fortfarande bara sina egna behörigheter.

Projektomfattning: `docs/db/2026-12-22_04_fortnox_project_draft_scope.sql`
lägger till `allow_project_bases` med standardvärde false. Före installation
eller utan uttrycklig aktivering gäller fortfarande bara pilotunderlaget.
Sätt flaggan till true enbart på den godkända raden för rätt bolag, tenant,
projekt och fakturakund. Nya underlag för samma projekt och kund kan då få
egna utkast. Behåll ursprungligt `basis_id` för det äldre mottagarnamnet.

Om underlaget skapades före kundkopplingen måste det tidigare mottagarnamnet
eller det fullständiga namnet inom parentes matcha det verifierade kundkortet.
Bekräfta i förhandsvisningen att det är samma mottagare. Bara den överförda
PDF-kopian använder då kundkortets namn. Spara inte om originalunderlaget.

## Flöde och kontroll

Ett reserverat eller PDF-exporterat underlag med en positiv momssats, bara
positiva poster och hela beloppet kvar får en samlingsrad i SEK. Inga
ROT-uppgifter, krediter eller blandade momssatser ingår i piloten.
Slutpriserna med rabatt och arvode summeras utan ny prissättning. Kundnumret
styr mottagaren i Fortnox. Gizmo skriver inte över någon adress.

Under Fakturering / Underlag och fakturor öppnar Skapa utkast i Fortnox en
förhandsvisning. Kontrollera namn, kundnummer, radtext, moms och totalsumma.
Knappen i förhandsvisningen bekräftar skapandet. En extra kryssruta
visas bara för ett äldre mottagarnamn eller ett ändrat bilageval.
Hämta PDF och Skapa utkast i Fortnox har samma bilageval. Ett enda original
i ett format som stöds förväljs för en hel vidarefakturerad leverantörsfaktura.
Efter hämtning eller skapat utkast återanvänds urvalet för samma användare,
projekt och underlag i samma flik. Även ett tomt urval sparas. Avbryt ändrar
inte urvalet. Endast filnycklar sparas i flikens session, inte filerna.
Delade fakturor och flera filer kräver alltid aktivt val. Kontrollera valet
igen om ett tidigare valt original har ändrats eller inte längre är tillgängligt.
En PDF med underlaget och valda original
laddas upp till Inbox_kf. Inbox Id identifierar uppladdningen och ArchiveFileId
används för kopplingen till kundfakturan. För en tidigare uppladdning som saknar
arkiv-ID krävs en entydig match på inkorgs-ID och filnamn i kundfakturamappen.
Kontrollera med ett faktiskt pilotprov att uppladdning,
filidentifierare, enhetstyp F och includeOnSend fungerar och att inställningar
för avrundning inte ändrar summan innan någon utökad utrullning övervägs.

Projektets versionskontroll hindrar samtidiga skapanden. När projektets
fakturering öppnas eller uppdateras läser Gizmo befintliga, ännu inte
registrerade utkast och deras bilagekopplingar. Om numret saknas krävs en
entydig träff på extern referens och kundnummer. En bekräftad koppling kan
sparas i Gizmo utan att registrera någon kundfaktura eller ändra beloppen.
Andra filer valda för utskick visas som Bilaga i Fortnox, utan att deras
innehåll intygas. Avvikande belopp, bortvalda bilagor och makuleringar
visas utan automatisk rättning. Avstämningen skriver aldrig till Fortnox.
Efter uppladdningsfel före skapande kan en okopplad fil ligga kvar
i inkorgen. En avbruten uppladdning kan startas om efter två minuter.
Vid bilagefel kontrolleras samma utkast och samma fil på nytt, utan ny
faktura. Ingen automatisk radering, makulering eller omsändning utförs.

Endast ett uttryckligt avslag på fakturaskapandet (HTTP 400, Fortnox 2001358,
saknat räkenskapsår) ger valet Försök igen. Efter att året lagts upp och
administratören bekräftat på nytt söker Gizmo på samma kund och referens.
En entydig träff återanvänds. Bara en tom lista med noll träffar tillåter
ett nytt försök att skapa utkastet med samma PDF. Vid osäkert svar gäller
fortfarande spärren ovan.

Kontrollera att rätt PDF visas på det obokförda, oskickade utkastet i
Fortnox. Avsluta pilotprovet där. Utkastet är reserverat, inte intäkt eller
registrerad fakturering. En senare manuell registrering efter bokföring måste
avse exakt detta fakturanummer och hela underlaget.

Referenser: [Fortnox API](https://apps.fortnox.se/apidocs) och
[Fortnox behörigheter](https://www.fortnox.se/developer/guides-and-good-to-know/scopes).
