# Gizmo Mobil – lokal tidrapportering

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
förvalet. Förvalet sparas per användare och företag i samma lokala lagring
som tiderna. Demon är separat.

## Gränser i den här versionen

- Utan demoflaggan går ingången till `/gizmo-mobil/projekt`. Den återanvänder HusHubs
  inloggning, aktivt medlemskap i standardföretaget, produkt- och modulbehörighet
  för Gizmo och den befintliga projektväxlarens läsning av aktiva projekt.
  Arbetsmomenten är ett fast testurval. Inga projekt eller medlemmar skapas.
- Båda lägena använder IndexedDB lokalt. Demodata har egen nyckel. Den inloggade
  testvyn delar upp data efter företag och användare. Det är ingen skyddsgräns
  mot andra med åtkomst till samma webbläsarprofil. Använd inga riktiga löneuppgifter.
  Att rensa webbplatsdata tar bort tiderna. Synk mellan enheter saknas.
- En transaktion kontrollerar version och uppdaterar en tidrapport per användare
  och företag. En klocka åt gången gäller inom denna webbläsarprofil och adress.
  Tidsstämplar för start och stopp överlever omladdning.
  Klockan visar sekunder. Arbetstid beräknas i hela lokala klockminuter med
  separat rast. Pass som korsar midnatt granskas dygn för dygn. Byte av tidszon
  eller sommartid kräver manuell kontroll. Pass över 12 timmar kräver bekräftelse.
- Webbappens manifest, ikon och service worker gäller bara `/gizmo-mobil/`.
  Installera via webbläsarens appmeny där det stöds. En redan öppnad vy kan
  fortsätta räkna tid utan nät. En ny öppning kräver kontakt med servern.
  Vid nätfel finns en återförsökssida. Inga inloggade sidor lagras i en appcache.
- Fota kvitto och Dagbok visas som kommande funktioner. Varken efterregistrering
  eller klockan gör en närvaroincheckning. Dagbokens tid på plats är separat.

## Fortsatt arbete före drift

Gizmo ska äga historiken. En framtida serverlagrad rapport med projekt, person,
företag, arbetsmoment, perioder, raster, registreringssätt och attesthistorik ska
kunna användas för både löneunderlag och intern projektkostnad. Behörighet,
versionshistorik, överlapp och en aktiv klocka behöver då upprätthållas på
servern över alla enheter. Eventuell överföring till Fortnox Lön eller en senare
leverantör hör hemma i ett separat steg. Den här versionen inför inga databastabeller,
utskick, exporter, lönekopplingar, bokföringsposter eller personalliggare.

## Verifiering

Kör i projektroten. UI-testet kräver demon på 3274 och en installerad Chrome
eller Edge. Sätt vid behov `CHROME_PATH` till webbläsarens körbara fil.
`GIZMO_SCREENSHOTS` kan ange en målmapp för nio mobilbilder från testet.

```powershell
node --experimental-strip-types --test test/gizmo-mobile-time.test.mjs test/gizmo-mobile-access.test.mjs test/auth-return-path.test.ts
node scripts/test-gizmo-mobile-ui.mjs
```

UI-testet använder en separat tom profil med simulerade klockslag. Behörighetstestet
använder simulerade svar utan kontakt med Supabase.
