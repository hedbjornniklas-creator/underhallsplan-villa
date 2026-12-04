# Gizmo i organisationens inbjudningar

Förberett 2026-12-04. Organisationens arbetsområden omfattar nu ÖB, TU och
Gizmo. Gizmo använder den befintliga modulnyckeln `tasks`; inga nya personliga
konton eller särskilda projekt skapas när behörighetsflödet installeras.

## Användning

1. Central HusHub-administration aktiverar uttryckligen Gizmo för företaget
   under organisationens moduler. Installationen aktiverar det inte automatiskt.
2. Företagets administratör kan välja endast **Gizmo** i en inbjudan eller vid
   medlemsredigering. Rollen **Medlem** räcker; administratörsrollen behövs inte.
3. En mottagare med befintligt HusHub-konto accepterar med samma konto och
   matchande verifierade e-postadress. Mottagarportalen och tidigare delade
   uppgifter behåller sina separata behörigheter.

Gizmo-behörigheten omfattar organisationens projekt och kalkyler. Den innebär
inte en begränsning till enbart personens tilldelade projekt. Detta förklaras
kort i modulvalet och när inbjudan accepteras.

Gizmo använder fortfarande kontots standardorganisation. En inbjudan ändrar
inte någon befintlig standardorganisation. Acceptanssidan länkar därför till
den organisationsbundna profilen/företagsinställningen, utan att konstruera en
Gizmo-länk vars `orgId` skulle ignoreras. En person som redan har ett annat
standardföretag behöver få rätt standardföretag ordnat separat. För ett konto
utan tidigare medlemskap blir det första accepterade medlemskapet standard
genom det befintliga acceptansflödet.

## Driftsättning

Kör den läsande förkontrollen
`docs/db/2026-12-04_01_gizmo_organization_invitations_preflight.sql`, därefter
migreringen med samma basnamn utan `_preflight`, och efterkontrollen med
`_postflight`. Samtliga efterkontroller ska vara godkända.

**Databasmigreringen måste köras före den nya applikationen.** Den befintliga
databasens strikta parameterkontroll accepterar inte modulversion 3. När
migreringen är installerad avvisas äldre servers skrivningar av modulval tills
applikationen uppdaterats. Lägg därför momenten direkt efter varandra och gör
inga ändringar av medlemmar, moduler eller nya inbjudningar under utrullningen.
Läsning samt befintlig acceptans och omsändning behåller sina flöden.

Applikationen skickar modulversion 3 även till databasen. Det skyddar mot både
äldre webbläsarformulär och äldre serverversioner som annars skulle kunna
skriva över ett Gizmo-val med enbart ÖB/TU. Central moduländring använder
`platform_organization_modules_save_v3` med ett explicit versionsargument.

Befintliga, ännu inte organisationsstyrda Gizmo-behörigheter bevaras tills
företaget uttryckligen tar modulen under denna administration. Avaktivering av
Gizmo återkallar dess organisationsbundna behörigheter och berörda väntande
inbjudningar; den återaktiverar inga personliga rättigheter senare.

## Verifiering

SQL-regressionerna använder en enda PGlite-databas i minnet och syntetiska
personer. De verifierar bland annat befintligt mottagarkonto, Gizmo utan ÖB/TU,
vanlig medlemsroll, organisationsgränser, återkallning och gamla klientversioner.
Tjänste- och UI-tester mockar autentisering, databas och e-post.

Ingen riktig inbjudan eller personlig behörighet ska ändras som en del av
förberedelsen. Den här dokumentationen är inte ett intyg på produktionsinstallation.
