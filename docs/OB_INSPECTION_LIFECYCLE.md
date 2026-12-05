# Besiktningens Arkiv Och Radering

## Beslut 2026-12-05

Användaren har beslutat att återinföra **Radera utkast**, **Arkivera besiktning**
och **Återför från arkiv** i den gemensamma ÖB-listan. Samma regler ska gälla
i andra ingångar. Tidigare utlåtanden får inte påverkas.

Status: SQL installerad i produktion 2026-12-05. Användaren har godkänt
publicering av appversionen. Vercels status för publiceringscommiten är
driftsättningskvittot. Ingen kundbesiktning har arkiverats, återförts eller raderats.

## Regler

- Ett olåst utkast kan raderas om det saknar kopplad UB/arbetsflöde,
  rapport-/publiceringshistorik, låshistorik och fakturamarkering. Även återkallade
  eller misslyckade rapportposter hindrar radering. Kontroll sker på servern
  igen när kommandot genomförs, inte enbart när knappen visas.
- Radering är permanent och omfattar besiktningens underordnade innehåll enligt
  befintliga FK-regler. Fastigheten, andra besiktningar och fysiska bildfiler
  raderas inte av kommandot. Bilduppgifternas 30-dagarspapperskorg är inte en
  återställningsfunktion för en helt raderad besiktning.
- Pågående och klara besiktningar kan arkiveras. Den exakta tidigare statusen
  sparas separat innan status blir `archived`. Ordinarie list-/dashboardfilter
  används; ingen extra gömd dashboarduppgift införs.
- Återföring återställer exakt sparad status. `locked_at` och `locked_by`
  ändras aldrig. En tidigare låst besiktning är fortfarande låst efter återföring.
- Äldre arkiveringar utan sparad tidigare status återförs inte automatiskt.
  Gränssnittet förklarar begränsningen. Ingen massändring eller gissning görs.
- Arkiverade huvud- och extrabyggnader skyddas även mot fördröjda skrivningar
  från redan öppna/offline redigeringsvyer.
- UB:s avbokning/arkivering är ett separat arbetsflöde. Dessa kommandon varken
  ändrar UB eller godkännanden, skickar mejl, återkallar kundlänkar eller bygger
  om rapporter. Rapporternas snapshots och PDF-filer lämnas orörda.

## Gemensam Implementation

`ObInspectionLifecycleActions` används i ÖB-listans detaljrad och i
`/properties/[id]/ob`. Den senare har inte längre en direkt raderingsknapp
mot Supabase. Gamla generella listadresser fortsätter omdirigera till `/ob`.

`GET/POST /api/ob/inspections/[id]/lifecycle?orgId=...` kräver aktiv organisation,
ÖB-behörighet och besiktningens ägare. Kollegors läsbehörighet ger inte dessa
åtgärder. POST kräver samma ursprung och explicit status, låsdatum och
arkivrevision från den granskade versionen. Inaktuella kommandon avvisas.

Databasens server-RPC tar radlås, upprepar behörighets-/versionskontrollerna
och sparar åtgärdslogg i samma transaktion. Logg för raderat utkast bevaras.
Direkt DELETE och direkt byte till/från arkivstatus blockeras för ÖB/STATUS;
det gäller också äldre vyer och borttagning genom en överordnad fastighet.
Övriga modulers regler ändras inte.

En privat transaktionsbunden kvittens tillåter enbart det avsedda statusbytet
genom den befintliga låsvakten. Låsning och rapportinnehåll kan inte ändras
genom undantaget. Predikatet är anropbart av låsvaktens invoker-roll men
returnerar alltid falskt för klientroller och skriver ingen kvittens.

## Installation Och Verifiering

Installera [SQL-migreringen](db/2026-12-05_01_ob_inspection_lifecycle.sql) före
appversionen. Den kräver befintlig organisations-/kollegiebehörighet och
låsskydd. Den är transaktionell och repeterbar, utan omskrivning av historiska
poster. Okänd version av låsvakten stoppar installationen för manuell
granskning. Vid saknad SQL visar åtgärdskomponenten ett uttryckligt fel;
övriga listfunktioner fungerar fortsatt.

Återgång av appversion får inte radera arkivmetadata eller åtgärdsloggen.
Återföring ska fortsatt ske med sparad tidigare status och befintligt låsskydd.

```powershell
node --experimental-strip-types --test --test-concurrency=1 test/ob-inspection-lifecycle-sql.test.ts test/ob-inspection-lifecycle-api.test.ts
node scripts/preview-ob-overview.mjs --test-lifecycle
```

Tester använder syntetiska data och lokal PGlite. SQL-proven omfattar bland
annat oförändrade publicerade rapportposter och låsmetadata, andra besiktningar
på samma fastighet, spärrad direkt radering, versionskonflikter, transaktionell
återgång vid loggfel samt oförändrad tidigare status vid återföring.

Verifierat lokalt 2026-12-05: 101 riktade tester godkända. Klickprov för de nya
besiktningsåtgärderna och de befintliga UB-åtgärderna är godkända vid 320,
390 och 1280 px. Dialogernas skärmbilder är visuellt granskade, även med 200 %
text. API- och SQL-testdata är syntetiska. TypeScript, riktad ESLint och
`npm run build -- --webpack` är godkända (63 statiska sidor). Bygget använder
Supabase-platshållare, inte produktionsuppgifter. Inget funktionellt slutprov
som muterar en kundbesiktning ingår.

## Produktions-SQL 2026-12-05

Användaren beställde uttryckligen SQL-körning och publicering. Migreringen
kördes i Supabase SQL Editor för `rfresrbuekidumbwzpcm` och svarade
`Success. No rows returned`. Editorns hela innehåll kontrollerades mot den
testade SQL-filen före den lyckade körningen.

Före/efter-fingeravtryck är identiska för samtliga 61 ÖB/STATUS-besiktningar
och 89 rapportposter, inklusive frysta payloads och PDF-metadata:

- Besiktningar: `e27303c83c819df67806602cdcd80371`.
- Rapportposter: `217638ae2e9baff2ac1f06f1e73cd649`.
- Befintlig låsvakt matchade den granskade klassificeringsversionen före körning.
- Efteråt finns 34 innehållsskydd. Klientroller kan varken läsa arkivtabellen
  eller köra mutationskommandot; serverrollen kan köra kommandot.
- Arkiv- och åtgärdslogg innehåller noll rader efter installationen. Ingen
  befintlig besiktnings status ändrades för att testa publiceringen.

Vid arbetets start fanns cirka 1,6 GB ledigt på C:, så inget stort bygge startades.
När en senare kontroll visade cirka 50 GB ledigt genomfördes även produktionsbygget.
Befintlig arbetskopia och beroenden återanvändes; inga paket installerades eller
projektkopior skapades. Inga manuella cache- eller dokumentraderingar gjordes.
