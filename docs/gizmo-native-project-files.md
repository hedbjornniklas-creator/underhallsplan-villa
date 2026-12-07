# Bilder och filer utan Microsoft

Gizmo har tva parallella vager under utvarderingen. Bilder och filer fortsatter
anvanda den privata projektlagringen. Projektfiler (pilot) gar direkt till
STYR:s SharePoint. Inget flyttas, speglas eller delas automatiskt mellan dem.
Filer som redan har en arbetsplats behover inte laddas upp i den andra vyn.

## Inbyggt filarkiv

- Projektets befintliga bilagor visas i en kompakt lista med sokning over
  projektet och sortering pa uppladdningsdatum eller namn.
- Projektmenyn kan fallas in till ikoner pa dator och oppnas vid behov pa mobil.
  Uppladdning, atgardskoppling och delning oppnas fran Ladda upp; varje ny
  uppladdningsomgang borjar utan valda externa mottagare.
- Mappar och undermappar lagras som organisationsuppgifter. Filflytt andrar
  varken bilage-ID, lagringssokvag, behorigheter eller lankar fran andra vyer.
  Oplacerade filer visas som tidigare i projektets rot. Bara tomma mappar kan
  tas bort. Uppladdning i en mapp ateranvander den ordinarie uppladdningen. Om
  mappvalet inte kan sparas ligger den registrerade filen kvar i roten.
- PDF och bild granskas i befintliga visare. Andra format kan laddas ned.
  Filbladdringen anvander samma urval och sortering som listan och hoppar over
  filer som inte kan forhandsvisas. PDF-sidbyte ar separat fran filbyte.
  Dagboksbilder visas fortsatt i den separata bildbanken, i sin ursprungliga
  ordning och utan att bli flyttbara projektbilagor.
- Ritningsnummer och revision anges pa bilagan. En utsedd aktuell revision
  per ritningsnummer galler i hela projektet; den gissas inte fran namn eller
  uppladdningsdatum. Aldre filer behalls, och ritningsnumret leder till alla
  registrerade revisioner. Ta inte bort en ritning bara for att den ersatts.
- Mappar och revisionsstatus ar interna. Ingen andring av avtal, offert,
  kalkyl, publicerade besiktningar, frysta bilagor eller externa utskick.

## Aktivering och jamforelse

1. Kor `docs/db/2026-12-06_01_gizmo_native_project_files.sql` fore publicering.
   Den ar additiv och gor ingen backfill. Utan SQL kan gamla filer fortfarande
   visas och laddas upp i roten; mapp- och revisionskontrollerna inaktiveras.
2. Verifiera med fiktiva filer: ladda upp en ritning A, lagg till revision B,
   gor B aktuell, ladda om, och kontrollera att A fortfarande gar att oppna.
   Kontrollera att delningsbehorigheten ar oforandrad.
3. Jamfor med en separat ritningsserie i SharePoint-piloten via Utforskaren.
   Valj en arbetsplats per faktisk fil sa att provet inte skapar nya dubletter.
   Jamfor tid att hitta ratt revision, forhandsgranskning och arbete i Utforskaren.

Tester: `node --experimental-strip-types --test test/action-cases-native-files.test.mjs`
och `node --experimental-strip-types scripts/test-native-project-files-ui.mjs`.
Granssnittsprovet kor mot en fiktiv lokal filindexering; SQL-provet anvander
Postgres via PGlite. Laggen `--serve` oppnar samma fiktiva vy for eget prov.
