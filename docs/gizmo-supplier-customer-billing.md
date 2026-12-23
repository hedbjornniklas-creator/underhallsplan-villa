# Leverantörsfaktura till fakturaunderlag

Kostnadsfördelningen visar projektets interna utfall. Kunddebiteringen är ett
separat val per fördelningsrad och ändrar inte avtal, kundpris eller kalkyl.

## Arbetsgång

### Kompakta Fördelningsrader, 30 November 2026

Beslut: kunddebitering visas direkt i samma kompakta rad som beskrivning,
moment/val/ÄTA, kostnadsslag och belopp. Informationsknappen öppnar villkor
och eventuell separat överenskommelse under just den raden. På smala ytor
staplas samma fält. Autosparning, radidentiteter och källspärrar återanvänds.

- **Ingår i fast pris** registrerar intern kostnad men tillåter inte en extra
  löpande debitering av den. Det avtalade priset och betalningsplanen ändras inte.
- **Löpande** väljer en kompatibel befintlig prisgrund från den frysta
  avtalsversionen eller aktuellt utkast. Nyckel och fingerprint sparas på raden.
  Ändrad prisgrund kräver ett nytt uttryckligt val; kunden anses inte ha godkänt
  något genom kostnadsfördelningen.
- **Behöver bedömas** sparar kostnaden men spärrar kunddebitering. Kostnadsdelen
  kan granskas senare utan att registreras på nytt.
- **Separat vidarefakturering** kräver kundtext, entreprenörsarvode och kundmoms.
  **Överenskommelse med kunden** är en frivillig hänvisning. En tom hänvisning
  sparas som tom text, utan antaganden om kundens godkännande.
- Kostnadsslag avgör inte prisform: två materialrader på samma moment kan avse
  exempelvis lim inom fast pris och golvmaterial på löpande räkning.
- Befintliga V1-val och rader utan uttryckligt val visas som tidigare val enligt
  avtal, inte som ett nytt automatiskt fast- eller löpandeprisval. Ingen backfill.
- V2-val kan inte nedgraderas tyst av en äldre klient. Den äldre direkta
  underlagsvägen får inte kringgå de nya reglerna.

Kör `docs/db/2026-11-30_04_supplier_row_billing.sql` efter
`2026-11-30_03_supplier_project_exclusions.sql`. Migrationerna ändrar funktioner,
inte befintliga fakturor, priser eller avtal.

1. Lägg in fakturan och fördela kostnaden på moment, ÄTA eller gemensamt.
2. Välj kunddebitering för respektive del:
   - Enligt avtal eller ÄTA: befintlig prisgrund används. Fastpriskostnader ger
     inte en extra debitering.
   - Separat vidarefakturering: ange kundtext, entreprenörsarvode och kundmoms.
     Noll procent måste anges uttryckligen. Lägg till en hänvisning vid behov.
   - Ingen kunddebitering: kostnaden finns kvar i projektets ekonomi.
3. Kontrollera och spara leverantörsfakturan. Gå till Fakturering → Att fakturera.
   Färdiga rader visas direkt. Gå tillbaka till leverantörsfakturan för att ändra villkoren.
4. Välj raderna och skapa ett gemensamt fakturaunderlag. För separat vidarefakturering:
   kontrollera villkoren och ange vid behov vem som godkänt dem och när. Det skapar
   inte ett kundgodkännande. Avbryter du dialogen registreras inte raderna.
5. Hämta PDF under Underlag och fakturor. PDF:en är ett
   underlag till fakturan som skapas separat i ekonomisystemet, inte en kundfaktura.

## Skydd

- Ofullständiga villkor sparas som utkast, inte som fakturerbar överenskommelse.
- Samma fakturadel kan bara kopplas till en kostnad. Reservationer förhindrar att
  samma belopp används i två underlag.
- Ändrad faktura eller debiteringsinstruktion kräver ny kontroll före fakturering.
- En reserverad fakturadel skyddas av befintlig historik och rättningsflöde.
- Äldre fakturor utan ett uttryckligt val behåller tidigare beteende. Ingen backfill.
- Kundmoms väljs separat från leverantörsmomsen; systemet bedömer inte skatteregler.
- En registrerad kundfaktura kan inte kombinera underlag med olika frysta
  fakturamottagare eller avsändare. Kontroll görs mot underlagen, inte dagens kundregister.

## Driftsättning

Kör `docs/db/2026-11-30_01_supplier_customer_billing.sql` före applikationsreleasen.
Migreringen är återkörbar och ändrar endast valideringsfunktioner. Den skriver
inte om befintliga fakturor, avtal, priser eller kalkyler.

Nordic Guarantee 4193 provas enbart som fiktivt fall: 12 512 kr, 0 % arvode och
0 % kundmoms. Den verkliga fakturan är redan vidarefakturerad och ska inte
debiteras igen i detta test.
