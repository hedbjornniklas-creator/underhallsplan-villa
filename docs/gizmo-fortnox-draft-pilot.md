# Kundfakturautkast i Fortnox

Gizmo stöder utkast i alla befintliga och nya projekt med ansluten
fakturakund. Ingen kundfaktura skapas vid öppning eller PDF-hämtning.
En administratör som ansvarar för projektet väljer underlag och bekräftar
ett obokfört utkast. Bokföring och utskick sker uteslutande i Fortnox.

## Förutsättningar

- Organisationens Fortnox-anslutning ska vara aktiv. Administratören kan
  godkänna PDF-bilagor för kundfakturor under anslutningsinställningarna.
  Vid utkast används bara companyinformation, customer, invoice och inbox.
  Finns leverantörsimport med original behålls dess behörigheter vid samtycke.
- Välj projektets kund under Ekonomi / Fakturakund. Kundkortet ska vara
  aktivt och länkat till ett kundnummer hos samma Fortnox-företag.
  Företag, kund och underlag kontrolleras på servern vid överföring.
- Ingen särskild projekt- eller underlagsaktivering behövs. Tidigare
  pilotmiljövariabel och tabellen fortnox_draft_projects används inte.
  Inga nya behörigheter tilldelas av publiceringen.

Om underlaget skapades före kundkopplingen måste det tidigare mottagarnamnet
eller det fullständiga namnet inom parentes matcha det verifierade kundkortet.
Bekräfta i förhandsvisningen att det är samma mottagare. Bara den överförda
PDF-kopian använder då kundkortets namn. Spara inte om originalunderlaget.

## Flöde och kontroll

Ett reserverat eller PDF-exporterat underlag med en positiv momssats, bara
positiva poster och hela beloppet kvar får en samlingsrad i SEK. Inga
ROT-uppgifter, krediter eller blandade momssatser stöds inte i utkastflödet.
Slutpriserna med rabatt och arvode summeras utan ny prissättning. Kundnumret
styr mottagaren i Fortnox. Gizmo skriver inte över någon adress.

Under Fakturering / Underlag och fakturor öppnar Skapa utkast i Fortnox en
förhandsvisning. Kontrollera namn, kundnummer, radtext, moms och totalsumma.
Om projektet är kopplat till samma Fortnox-företag visas dess Fortnox-nummer
och skickas på fakturaraden. Utan koppling kan projektansvarig fylla i numret
för just detta utkast. Gizmos interna projektnummer används inte automatiskt.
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
Kontrollera med ett testunderlag att uppladdning,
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

Vid uttryckligt avslag på fakturaskapandet (HTTP 400 med Fortnox-kod
2001358 eller 2002378) visas Försök igen. Kontrollera räkenskapsåret
respektive kontrollera om kontot kräver projektnummer. Efter ny
bekräftelse söker Gizmo på samma kund och referens.
En entydig träff återanvänds. Bara en tom lista med noll träffar tillåter
ett nytt försök att skapa utkastet med samma PDF. Vid osäkert svar gäller
fortfarande spärren ovan.

Kontrollera att rätt PDF visas på det obokförda, oskickade utkastet i
Fortnox. Utkastet är reserverat, inte intäkt eller
registrerad fakturering. En senare manuell registrering efter bokföring måste
avse exakt detta fakturanummer och hela underlaget.

Referenser: [Fortnox API](https://apps.fortnox.se/apidocs) och
[Fortnox behörigheter](https://www.fortnox.se/developer/guides-and-good-to-know/scopes).
