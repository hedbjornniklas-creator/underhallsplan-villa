# Gizmo Mobil – personlig tidrapportering

Öppna [Gizmo Mobil](https://hushub.se/gizmo-mobil/tid) i telefonens webbläsare.
Använd ditt vanliga HusHub-konto. Välj Lägg till på hemskärmen i Safari på
iPhone eller installera via menyn i Chrome på Android. Inloggning och Min dag
ligger inom samma app. Utloggning finns under Mitt konto.

Tid sparas på ditt konto i företagets Gizmo. Välj Granska dagen och tryck på en
rad för att rätta den. Dagen förblir redigerbar. Inga uppgifter skickas för attest.
Den lokala demon har ett separat datalager och en egen simulerad testattest.

## Öppna demon

Starta i projektroten med projektets Node-beroenden tillgängliga. Kör i ett separat PowerShell-fönster om servern på 3274 inte redan är igång.

```powershell
$env:GIZMO_MOBILE_DEMO = '1'
$env:NEXT_TELEMETRY_DISABLED = '1'
node node_modules/next/dist/bin/next dev --webpack --hostname 127.0.0.1 --port 3274
```

Öppna [Min dag](http://127.0.0.1:3274/gizmo-mobil/tid) på samma dator.
Den lokala demoingången kräver både utvecklingsläge och flaggan ovan. Inga
Supabase-uppgifter behövs. Använd fiktiva uppgifter. Tiderna finns kvar i samma
webbläsarprofil på samma adress.

1. Tryck på projektet över klockan. Listan visas direkt. Välj en rad för att
   återgå till Min dag. Välj arbetsmoment separat på raden under projektet.
   Tryck på **Starta** och därefter **Bekräfta start** ovanför knappen.
   Ladda om för att se att klockan fortsätter.
2. Välj **Lägg till tid** medan klockan går. Förslaget slutar när klockan startade.
   Flytta fram sluttiden en minut för att prova spärren mot överlapp. Välj sedan
   startögonblicket som sluttid och spara.
3. Tryck på **Stoppa**. Klockan fortsätter tills du väljer **Bekräfta stopp**.
   Granska tider och rast före sparning. Om start och stopp
   ligger i samma klockminut går det att fortsätta klockan, justera eller slänga passet.
4. Via **Visa exempeldag** finns två pass på dagen före första besöket. Villa Eken
   07.00–12.00 med 30 minuters rast ger 4 h 30 min. Brf Linden 12.00–15.30
   ger 3 h 30 min. Tryck på **Granska dagen** för att se 8 h totalt.
5. Ändra en rad eller välj **Skicka för attest**. Teststatusen låser dagen lokalt.
   **Öppna som utkast** låser upp den igen. Ingen mottagare kontaktas.

## Bekräftelse och förval

Dubbeltryck på samma huvudknapp startar eller stoppar aldrig passet. Välj
**Avbryt** eller tryck Escape för att stänga frågan. Den stängs även när du
byter dag, vy, projekt eller arbetsmoment eller lämnar fliken.

Senaste projekt och arbetsmoment du själv valt på Min dag visas nästa gång
du öppnar appen, även nästa dag. Ingen klocka startar automatiskt. Vid första
besöket eller om det sparade valet inte finns i den behöriga listan visas
första tillgängliga projektet och Montering. Tidigare testdata saknar sparat
förval tills du gör ett val i den här versionen. Ett pågående pass behåller
sitt projekt. Efterregistreringar och ändringar av tidsrader påverkar inte
förvalet. Det sparas med tiderna, lokalt för demon och per användare och
företag på servern för inloggade användare.

## Inloggad tidrapportering

Utan aktiv demoflagga går `/gizmo-mobil/tid` till `/gizmo-mobil/projekt`.
Sidan kräver befintlig inloggning via `/gizmo-mobil/logga-in`. Ett aktivt
projekt behövs för att spara ny tid. Användaren kan även se historik och
stoppa en pågående klocka om det sista aktiva projektet stängts.
Gizmos projektväxlare ger projektlistan. Inga projekt eller medlemmar skapas. Arbetsmomenten
kommer från en fast lista som också valideras i SQL.

Klienten läser och skriver via `/api/gizmo-mobil/tid`. Varje anrop kontrollerar
aktivt medlemskap i standardföretaget, produktåtkomst och Gizmos modulbehörighet.
Användar- och företags-ID hämtas ur serverns inloggningskontext. Sidans
identitetsnyckel används bara för att upptäcka byte av konto i en annan flik.
Servern läser den egna rapporten och validerar kommandot mot behöriga projekt,
tidigare rader och klockan. Start och stopp tidsstämplas när anropet kommer
till webbservern.

[Den fristående migrationen](db/2026-12-16_01_gizmo_mobile_time.sql) skapar
tre tabeller och två RPC-funktioner för webbservern. Klientrollerna saknar
direktåtkomst. Funktionerna kräver den privilegierade serverrollen.

- `gizmo_mobile_ledgers` håller förval, eventuell klocka inklusive granskningsläge
  och revision per person och företag. Skrivning låser raden och kontrollerar
  revisionen. Vid konflikt får användaren läsa om rapporten innan nästa ändring.
- `gizmo_mobile_time_entries` håller arbetspassen med projekt, arbetsmoment,
  datum, minuter, rast och ursprung. Manuell tid behåller sitt ursprung vid
  ändring. SQL kontrollerar bland annat medlemskap, projekt och överlapp.
- `gizmo_mobile_time_submissions` är förberedd för framtida attest. Webbappen
  saknar inlämningsknapp i inloggat läge och API:t avvisar både inlämning
  och återöppning. Aktivera inte inlämning förrän behörig mottagare och
  rättningsflöde finns.

Inloggat läge använder inte IndexedDB. Om servern saknar migrationen visas
ett meddelande om detta. Tidigare lokala testuppgifter lämnas kvar i
webbläsaren och förs aldrig över. Endast demon kan öppna en testdag igen.

## Gränser i den här versionen

- Demons fiktiva tider sparas i IndexedDB och försvinner om webbplatsdata rensas.
  Den inloggade vyn kräver nätåtkomst för ändringar. Den läser den egna historiken
  vid öppning och återgång till fliken. Ändringar från en annan enhet kan kräva
  omladdning. Det finns ingen direktuppdatering mellan enheter.
- Klockan visar sekunder. Arbetstid beräknas i hela svenska klockminuter med
  separat rast. Pass som korsar midnatt granskas dygn för dygn. Pass över
  omställning av sommartid kräver manuell kontroll. Pass över 12 timmar
  kräver bekräftelse i formuläret.
- Webbappens manifest, ikon och service worker gäller bara `/gizmo-mobil/`.
  Installera via webbläsarens appmeny där det stöds. En redan öppnad vy kan
  fortsätta räkna tid utan nät. En ny öppning kräver kontakt med servern.
  Vid nätfel finns en återförsökssida. Inga inloggade sidor lagras i en appcache.
- Enbart demon visar Fota kvitto och Dagbok som kommande funktioner. Varken efterregistrering
  eller klockan gör en närvaroincheckning. Dagbokens tid på plats är separat.

## Fortsatt arbete

Gizmo äger underlaget för framtida attest, löneunderlag och intern projektkostnad.
Eventuell överföring till Fortnox Lön eller annan leverantör är ett separat steg.
Inga exporter, lönekopplingar, bokföringsposter eller personalliggare ingår.

## Verifiering

Kör i projektroten. UI-testet kräver demon på 3274 och en installerad Chrome
eller Edge. Sätt vid behov `CHROME_PATH` till webbläsarens körbara fil.
`GIZMO_SCREENSHOTS` kan ange en målmapp för nio demobilder och två bilder från serverprovet.

```powershell
node --experimental-strip-types --test test/gizmo-mobile*.mjs test/auth-return-path.test.ts
node scripts/test-gizmo-mobile-ui.mjs
node --experimental-strip-types scripts/test-gizmo-mobile-server-ui.mjs
```

Webbläsartesterna använder separata tomma profiler med simulerade klockslag.
Serverprovet kontrollerar granskning, rättning efter omladdning och spärrad
inlämning. Det kör TimeApp, API-rutten och migrationen i en tillfällig PGlite-databas
i minnet. Inloggning, projektkatalog och transporten till Supabase simuleras.
Serverprovet behöver ingen startad webbserver och kontaktar ingen extern tjänst.
