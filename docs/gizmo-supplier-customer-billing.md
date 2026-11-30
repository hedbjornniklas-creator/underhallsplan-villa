# Leverantörsfaktura till fakturaunderlag

Kostnadsfördelningen visar projektets interna utfall. Kunddebiteringen är ett
separat val per fördelningsrad och ändrar inte avtal, kundpris eller kalkyl.

## Arbetsgång

1. Lägg in fakturan och fördela kostnaden på moment, ÄTA eller gemensamt.
2. Välj kunddebitering för respektive del:
   - Enligt avtal eller ÄTA: befintlig prisgrund används. Fastpriskostnader ger
     inte en extra debitering.
   - Separat vidarefakturering: ange kundtext, entreprenörsarvode, kundmoms och
     hänvisning till kundens överenskommelse. Noll procent måste anges uttryckligen.
   - Ingen kunddebitering: kostnaden finns kvar i projektets ekonomi.
3. Kontrollera fakturan och välj Fortsätt till fakturering.
4. För separat vidarefakturering: granska den sparade överenskommelsen och ange
   vem som godkänt den och datum. En sådan registrering skapar inte ett kundgodkännande.
5. Koppla fakturakostnaden, granska och gör den fakturerbar.
6. Välj posten under Att fakturera och skapa ett fakturaunderlag. PDF:en är ett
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
