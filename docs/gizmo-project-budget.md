# Ekonomi Och Budget

Beslut 30 november 2026: fliken Betalning och fakturering heter **Ekonomi**.
URL-nyckeln `view=payments`, befintliga länkar och övriga ekonomiflikar behålls.
Den nya interna underfliken **Budget** sammanställer Projektarbete och
leverantörsfakturor utan ny registrering, lagring eller kunddelning.

## Underlag Och Beräkningar

- Kundpris per åtgärd hämtas från fryst avtal när sådant finns. Före låsning
  används kundpris i utkast/Projektarbete eller tydligt märkt kalkylestimat.
- Fast kundpris, planeringsbudget, löpande kalkylestimat och Pris inväntas
  skiljs åt. En planeringsbudget är inte en garanterad intäkt.
- Beräknad internkostnad kommer från kalkylraderna eller intern klumpsumma.
  Kalkylreserv räknas som budgeterad kostnad innan resultat beräknas.
- Fakturautfall summerar endast projektets fördelningar exklusive moms.
  Krediter räknas negativt, makulerade fakturor och undantagna delar räknas inte.
  Fakturakostnaden läggs inte ovanpå kalkylen: detta är två jämförelsekolumner.
- Beräknat resultat är kundpris minus budgeterad internkostnad. Marginal är
  resultat dividerat med kundpris, inte påslag på kostnad.
- Saknade mängder, kostnader och priser förblir okända. Noll kronor bevaras.
  Ett fast pris på projektnivå räknas en gång och fördelas inte godtyckligt
  på åtgärder. Oklara val/ÄTA blir inte automatiskt beställd intäkt.
- Ofördelade och separata kostnader redovisas och markerar resultatet som
  preliminärt. De läggs inte ovanpå kalkylen. Utfall avser leverantörsfakturor, inte automatiskt
  eget arbete, alla återstående kostnader eller bokförd slutvinst.

## Ofullständiga Kalkyler

Beslut 1 december 2026: ofullständigt underlag får inte dölja kända summor.
Alla kända kostnadsrader och kundprisdelar summeras även när andra saknas.
Helt saknade belopp visas med streck, inte som noll. Ett känt nollbelopp
fortsätter att vara noll. Okända delar får inte fyllas från ny kalkyl i ett
låst avtal, och pris inväntas förblir oprissatt.

När delar saknas visas **Summa kända belopp**, **Preliminärt resultat** och
**Preliminär marginal**. Resultatet är summan av kända kundpriser minus summan
av kända kalkylkostnader, inte en prognos för ännu oprissatta delar. Antal
åtgärder med saknade eller ofullständiga priser/kostnader visas. Ofullständiga
radbelopp markeras **Delvis · känt underlag**. Om ingen kostnad alls är känd
beräknas inget resultat; en saknad kostnad antas inte vara noll.

Ett befintligt kundpris på projektnivå räknas fortfarande en gång, även om
åtgärdskalkyler är ofullständiga. Därför kan projektresultatet skilja sig från
summan av de individuella radresultaten. Alternativa offerter summeras inte.
Detta är en läsande översikt och ändrar inga kundpriser eller kalkylrader.

## Läsläge Efter Avtalslåsning

Kalkylradens Visa-knapp kan öppna mängd, enhetskostnad, reserv, arvode och
anteckningar även för låsta moment. Fälten är inaktiva, ingen sparning kopplas
till läsningen och befintliga serverlås kvarstår. Omfattning, kundpriser,
kalkyler och avtalsversioner skrivs inte om.

Beslut 1 december 2026: den kompakta kalkyllistan visar även **Mängd / enhet**
direkt på varje rad, exempelvis 40 tim eller 120 m2. Detta gäller alla
kostnadsslag, även material och låsta moment. Nollmängd visas som noll;
saknad mängd visas med streck. Nya redigeringsfält eller prisomräkningar införs inte.

## Förebild

[CoConstructs budgetöversikt](https://www.coconstruct.com/learn-construction-software/budget-overview)
skiljer kalkyl/budget, faktiska kostnader och vinst samt fast pris från löpande
projekt. Gizmo återanvänder det jämförande tabelltänket men inför inte deras
inköpsorder, kostnadskoder eller automatiska slutkostnadsprognos i denna etapp.

## Kontroller

Domänprov omfattar fast pris, klumpsumma utan påhittad radfördelning,
kalkylreserv, noll/saknade belopp, krediter, andra projektandelar, makulering,
ofördelat och alternativ som inte får summeras. Budgetvyn gör enbart GET.
Kalkylens mutationsspärrar och låsta dokument behålls.
