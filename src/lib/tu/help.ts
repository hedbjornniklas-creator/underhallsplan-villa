export type TuHelpContext = 'overview' | 'assignment' | 'preparation' | 'field' | 'evidence' | 'assessment' | 'report' | 'delivery'

export const TU_HELP_CATEGORIES = [
  { id: 'assignment', title: 'Uppdrag och objekt' },
  { id: 'confirmation', title: 'Uppdragsbekräftelse' },
  { id: 'field', title: 'Dokumentera på plats' },
  { id: 'report', title: 'Skriva och granska' },
  { id: 'appearance', title: 'Rapportens utseende' },
  { id: 'delivery', title: 'Fastställa och skicka' },
  { id: 'troubleshooting', title: 'När något inte fungerar' },
] as const

export type TuHelpCategory = typeof TU_HELP_CATEGORIES[number]['id']
export type TuHelpArticle = {
  id: string
  category: TuHelpCategory
  title: string
  summary: string
  steps: readonly string[]
  note?: string
  keywords: readonly string[]
  related: readonly string[]
}

// Keep instructions aligned with the actual TU controls; see docs/tu-help.md.
export const TU_HELP_ARTICLES: readonly TuHelpArticle[] = [
  {
    id: 'new-assignment', category: 'assignment', title: 'Hur skapar jag ett nytt uppdrag?',
    summary: 'Börja på TU-översikten med Ny utredning.',
    steps: ['Välj Ny utredning och det arbetssätt som passar uppdraget.', 'Ange beställare, kontaktperson och objekt. Välj en tillgänglig mall som passar uppdragets innehåll.', 'Beskriv vad uppdraget omfattar och kontrollera datum, tid och pris innan du går vidare.'],
    note: 'Att skapa uppdraget är inte samma sak som att skicka en uppdragsbekräftelse till kunden.',
    keywords: ['starta', 'mall', 'skapa', 'ny kund'], related: ['customer-object', 'price-vat', 'send-confirmation'],
  },
  {
    id: 'customer-object', category: 'assignment', title: 'Vad är skillnaden mellan beställare, kontaktperson och objekt?',
    summary: 'Beställaren beställer tjänsten. Objektet är det som ska besiktas.',
    steps: ['Välj Privatperson, Företag eller Förening utifrån vem som beställer uppdraget.', 'Ange beställarens uppgifter. För företag och förening anger du även kontaktpersonen och kontaktuppgifterna.', 'Fyll i objektets uppgifter separat. En privatperson kan beställa en besiktning av en lägenhet i en förening utan att föreningen är beställare.'],
    keywords: ['brf', 'namn', 'kund', 'adress', 'e-post', 'lägenhet'], related: ['edit-assignment', 'price-vat'],
  },
  {
    id: 'price-vat', category: 'assignment', title: 'Hur anger jag pris och moms?',
    summary: 'Kontrollera både prisbasen och beloppet kunden ska betala.',
    steps: ['Ange priset och kontrollera om fältet gäller inklusive eller exklusive moms.', 'För privatperson och förening är inklusive moms förvalt. För företag är exklusive moms förvalt.', 'Kontrollera momssats och sammanställning innan uppdragsbekräftelsen skickas.'],
    note: 'Beställartypen avgör inte om kunden får dra av moms. Kontrollera prisuppgifterna för det aktuella uppdraget.',
    keywords: ['kostnad', 'belopp', 'företag', 'förening', 'privatperson'], related: ['customer-object', 'send-confirmation'],
  },
  {
    id: 'edit-assignment', category: 'assignment', title: 'Hur ändrar jag uppgifter efter att utredningen har startat?',
    summary: 'Uppdragets omfattning och objekt kan redigeras utan att du skriver om rapporten.',
    steps: ['Öppna utredningen och välj Redigera uppdrag.', 'Ändra exempelvis besiktningsdatum, objekt eller uppdragets omfattning och välj Spara uppgifter.', 'För rapportens beställaruppgifter och dokumentrubrik öppnar du Granska utlåtandet och väljer Redigera uppgifter.', 'Kontrollera själv att rapporttexten stämmer med ändringarna. Ändrade uppdragsuppgifter skriver inte automatiskt om din text.'],
    note: 'Ett fastställt utlåtande är låst. En ändrad rapport behöver hanteras som en ny version.',
    keywords: ['adress', 'kontakt', 'rubrik', 'datum', 'omfattning'], related: ['assignment-number', 'new-version', 'edit-confirmation'],
  },
  {
    id: 'assignment-number', category: 'assignment', title: 'Hur får rapporten ett uppdragsnummer?',
    summary: 'Numret skapas automatiskt när en olåst utredning har ett besiktningsdatum men saknar nummer.',
    steps: ['Öppna Redigera uppdrag i utredningen.', 'Kontrollera Besiktningsdatum och välj Spara uppgifter.', 'Kontrollera Uppdragsnummer i rapportuppgifterna och öppna förhandsgranskningen på nytt.'],
    note: 'Ett befintligt nummer behålls även om datumet ändras. Fastställda versioner ändras inte automatiskt.',
    keywords: ['arbetsnummer', 'nummer saknas', 'rapportnummer', 'datum'], related: ['edit-assignment', 'save-problem'],
  },
  {
    id: 'send-confirmation', category: 'confirmation', title: 'Hur skickar jag en uppdragsbekräftelse?',
    summary: 'Skicka från uppdragsbekräftelsen och kontrollera därefter utskicksstatusen.',
    steps: ['Öppna uppdragsbekräftelsen från TU-översikten.', 'Kontrollera beställare, mottagarens e-postadress, objekt, omfattning, datum, tid och pris.', 'Välj Skicka uppdragsbekräftelse och bekräfta utskicket.', 'Kontrollera statusen och Senaste utskick. Ett felmeddelande betyder att du behöver kontrollera resultatet innan du försöker igen.'],
    keywords: ['mejl', 'email', 'kund', 'skicka'], related: ['confirmation-status', 'resend-confirmation', 'send-problem'],
  },
  {
    id: 'edit-confirmation', category: 'confirmation', title: 'Kan jag ändra en bekräftelse som kunden inte har godkänt?',
    summary: 'En väntande bekräftelse kan redigeras när Redigera uppgifter är tillgänglig.',
    steps: ['Öppna uppdragsbekräftelsen på TU-översikten.', 'Välj Redigera uppgifter, gör ändringarna och välj Spara uppgifter.', 'För enbart besökstid kan du använda Ändra datum och tid. Vänta tills det står Sparat.', 'Kontrollera den sparade sammanställningen och informera kunden om ändringar som påverkar uppdraget.'],
    note: 'Om kunden redan har godkänt uppdraget är redigeringen begränsad. Använd det versionsflöde som sidan erbjuder i stället för att ändra ett redan godkänt underlag.',
    keywords: ['stavning', 'adress', 'datum', 'tid', 'omboka', 'klockslag'], related: ['resend-confirmation', 'edit-assignment'],
  },
  {
    id: 'resend-confirmation', category: 'confirmation', title: 'Hur skickar jag uppdragsbekräftelsen igen?',
    summary: 'Använd åtgärden på samma uppdrag, inte ett nytt uppdrag.',
    steps: ['Öppna den befintliga uppdragsbekräftelsen.', 'Välj Skicka om uppdragsbekräftelse, eller Förnya och skicka bekräftelse om länken inte längre är aktiv.', 'Läs bekräftelserutan och kontrollera mottagaren innan du skickar.'],
    note: 'Omskick av en uppdragsbekräftelse kan ersätta en tidigare oanvänd godkännandelänk. Det är ett annat flöde än Skicka om samma länk för ett publicerat utlåtande.',
    keywords: ['borttappad länk', 'utgången', 'förnya', 'mejl'], related: ['confirmation-status', 'resend-report'],
  },
  {
    id: 'confirmation-status', category: 'confirmation', title: 'Vad betyder uppdragsbekräftelsens status?',
    summary: 'Utskick, kundgodkännande och din uppdragsaccept är olika händelser.',
    steps: ['Utkast är en bekräftelse som ännu inte har skickats. Inväntar kund betyder att kundgodkännande återstår.', 'Godkänd av kund betyder att kundens godkännande har registrerats. Acceptera uppdrag är din efterföljande uppdragsaccept.', 'Kontrollera Senaste utskick för utskickshistorik. Skickat är inte i sig bevis på att kunden har läst eller godkänt uppdraget.', 'Om statusen behöver kontrolleras, uppdatera den innan du drar slutsatsen att något inte har skickats.'],
    note: 'Länken har gått ut eller Länk behöver förnyas innebär att länken behöver hanteras innan kunden kan fortsätta.',
    keywords: ['levererat', 'läst', 'öppnat', 'historik', 'godkänd', 'bokad'], related: ['early-start', 'send-problem'],
  },
  {
    id: 'early-start', category: 'confirmation', title: 'Var finns Starta före godkännande?',
    summary: 'Funktionen gäller skickade uppdrag med aktiv kundlänk som ännu inte har startats eller godkänts.',
    steps: ['Öppna uppdragsbekräftelsen och kontrollera att den är skickad och har en aktiv godkännandelänk.', 'Välj Starta före godkännande när åtgärden visas.', 'Läs och bekräfta villkoren för att starta arbetet innan kunden har godkänt.', 'Slutför kundgodkännande, uppdragsaccept och avstämning före fastställande och leverans.'],
    note: 'Knappen visas inte för exempelvis utkast, arkiverade uppdrag eller uppdrag som redan har en utredning. Att starta tidigt ersätter inte kundens godkännande.',
    keywords: ['saknar knapp', 'starta utan', 'spärr', 'godkännande'], related: ['send-confirmation', 'finalize-blocked'],
  },
  {
    id: 'field-notes', category: 'field', title: 'Hur dokumenterar och ändrar jag en fältpost?',
    summary: 'Samla text, tal och bilder i fältloggen och kontrollera dem före rapportskrivningen.',
    steps: ['Öppna Dokumentera på plats och skapa en fältpost med text, foto eller röstanteckning.', 'Beskriv platsen och vad du faktiskt observerat. Kontrollera röstutskriften så att viktiga uppgifter blir rätt.', 'Öppna en befintlig fältpost för att komplettera text eller bilder. Du kan också granska posten i Sortera och granska.', 'Kontrollera sparstatusen innan du lämnar sidan.'],
    keywords: ['tal', 'röst', 'foto', 'observation', 'redigera', 'plats'], related: ['measurements', 'appendix', 'review-evidence'],
  },
  {
    id: 'measurements', category: 'field', title: 'Vad ska jag fylla i för en mätning?',
    summary: 'Registrera avläsningen tillsammans med rätt mättyp, instrument och mätplats.',
    steps: ['Skapa en mätning och välj mättyp och det instrument du faktiskt använder.', 'Ange värdet och kontrollera enheten. Fuktindikering är ett indikationsvärde, inte automatiskt en fuktkvot i procent.', 'Ange mätplats och relevanta förutsättningar. Lägg gärna till ett foto av displayen och mätpunkten.', 'Komplettera och spara mätningen i Sortera och granska. Välj en bedömning för varje mätning innan posten markeras som kontrollerad.'],
    note: 'Kontrollera instrumentvalet även när ett tidigare val är förifyllt. Bedömningen behöver stöd i metod, material och relevant jämförelsegrund, inte bara ett tal.',
    keywords: ['fukt', 'fk', 'rf', 'metod', 'enhet', 'instrument', 'mätvärde'], related: ['measurement-conflict', 'review-evidence'],
  },
  {
    id: 'measurement-conflict', category: 'field', title: 'Vad gör jag om AI har läst fel på instrumentbilden?',
    summary: 'Kontrollera originalbilden och den registrerade avläsningen innan du avgör vilken uppgift som är rätt.',
    steps: ['Öppna den utpekade mätposten och jämför bildens display med ditt registrerade värde.', 'Om det registrerade värdet är rätt, välj det alternativ som bekräftar detta. Om du skrev fel, rätta och spara mätningen.', 'Kontrollera därefter rapporttexten. Om en tidigare konflikt fortfarande nämns behöver texten granskas mot den rättade uppgiften.'],
    note: 'Ändra inte en korrekt mätning bara för att bildtolkningen ger ett annat värde.',
    keywords: ['konflikt', 'motstridig', 'display', 'registrerat värde', 'ai'], related: ['measurements', 'manual-report'],
  },
  {
    id: 'review-evidence', category: 'field', title: 'Hur granskar jag underlag, bilder och dokument?',
    summary: 'Skilj mellan arbetsunderlag och det som ska visas för beställaren.',
    steps: ['Öppna Sortera och granska och kontrollera fältposternas text, mätningar och bildkopplingar.', 'Komplettera felaktiga eller ofullständiga uppgifter och markera genomgångna poster som kontrollerade.', 'Kontrollera vilka observationer som ska ingå i rapporten och vilka som bara är interna.', 'Granska bildbilagan separat. En bild kopplad till en fältpost följer inte automatiskt med i bilagan.'],
    note: 'Uppladdade dokument är underlag för arbetet. Utgå inte från att kunden får dem som bilagor; kontrollera den version du ska leverera.',
    keywords: ['dokument', 'pdf', 'underlag', 'osorterade', 'intern', 'kontrollerad'], related: ['appendix', 'manual-report'],
  },
  {
    id: 'manual-report', category: 'report', title: 'Kan jag skriva och skicka utan att använda AI?',
    summary: 'Ja. Förberedelsen och Skapa med AI är valfria. Du kan arbeta direkt i Granska utlåtandet.',
    steps: ['Öppna Granska utlåtandet och skriv eller redigera rapportens delar.', 'Kontrollera rapportuppgifter, obligatoriska delar, bilder och signering.', 'Öppna förhandsgranskningen och kontrollera den sparade texten.', 'Gå till Fastställ och leverera när slutgranskningen är klar.'],
    note: 'Valfri AI tar inte bort andra krav, exempelvis uppdragsgodkännande där det krävs eller obligatoriska rapportdelar.',
    keywords: ['utan ai', 'frivillig', 'valfri', 'förberedelse', 'egen text'], related: ['edit-report', 'finalize-report', 'finalize-blocked'],
  },
  {
    id: 'edit-report', category: 'report', title: 'Hur ändrar jag text eller rubriker och förhandsgranskar?',
    summary: 'Redigera direkt i Granska utlåtandet. Förhandsgranskningen ska öppnas först när ändringarna har sparats.',
    steps: ['Ändra texten eller rubriken i den aktuella rapportdelen.', 'Kontrollera att sparandet är klart. Om något inte kan sparas, stanna kvar och åtgärda felet.', 'Öppna förhandsgranskningen och kontrollera både rubriker och innehåll.', 'Använd Tillbaka till granskning för att fortsätta redigera.'],
    note: 'En ändrad rubrik byter inte rapportdelens typ. Använd typvalet bara om du faktiskt vill ändra vilken sorts del det är.',
    keywords: ['rubrik', 'spara', 'autospara', 'förhandsgranska', 'text', 'punkt'], related: ['inline-images', 'save-problem', 'ai-report'],
  },
  {
    id: 'ai-text-support', category: 'report', title: 'Hur använder jag AI-textstöd i en vanlig utredning?',
    summary: 'Skapa textförslag ger förslag som du själv granskar och väljer att infoga.',
    steps: ['Beskriv ärendet, observationerna eller önskad ändring i AI-textstöd.', 'Välj Skapa textförslag. Använd Fyll tomma sektioner om du vill ha förslag till de delar som saknar text.', 'Granska varje förslag. Ersätt byter texten i den aktuella delen; Lägg till placerar förslaget efter den befintliga texten.', 'Kontrollera den sammanhängande rapporten och förhandsgranskningen efter infogningen.'],
    note: 'Ett förslag ändrar inte rapporten förrän du väljer att infoga det. Rensa förslag tar bort förslagen från arbetsytan, inte dina rapporttexter.',
    keywords: ['skapa textförslag', 'fyll tomma sektioner', 'standard', 'lägg till', 'ersätt'], related: ['manual-report', 'edit-report', 'ai-report'],
  },
  {
    id: 'ai-report', category: 'report', title: 'När ska jag använda Skapa med AI eller Justera hela med AI?',
    summary: 'Skapa med AI utgår från underlaget. AI-justering används när det redan finns en rapporttext att arbeta vidare med.',
    steps: ['Kontrollera underlaget innan du använder Skapa med AI.', 'För en befintlig rapport: spara dina egna ändringar och välj Justera med AI för en del eller Justera hela med AI.', 'Beskriv den ändring du vill ha och granska förslaget innan det förs in.', 'Kontrollera alltid den färdiga rapporten, även om underlaget redan är granskat.'],
    note: 'Skapa inte om hela utlåtandet enbart för att du har ändrat formuleringar. Dina manuellt skrivna texter kan granskas och fastställas utan en ny AI-generering.',
    keywords: ['generera', 'manuella ändringar', 'skriva om', 'förbered', 'utkast'], related: ['manual-report', 'ai-text-support', 'finalize-blocked'],
  },
  {
    id: 'cover', category: 'appearance', title: 'Hur lägger jag till en omslagsbild?',
    summary: 'Omslagsbilden väljs i rapportredigeringen, inte på kundens digitala utlåtande.',
    steps: ['Öppna Granska utlåtandet och hitta Omslagsbild.', 'Välj en bild från datorn eller använd en befintlig bild i bildbanken med Använd som omslagsbild.', 'Kontrollera utsnittet i förhandsgranskningen.'],
    note: 'Omslagsbild och bildbilaga är separata val. En redan publicerad version ändras inte av att du byter bild i ett nytt utkast.',
    keywords: ['foto', 'framsida', 'bildbank'], related: ['appendix', 'new-version'],
  },
  {
    id: 'inline-images', category: 'appearance', title: 'Hur infogar jag en bild mitt i rapporttexten?',
    summary: 'Infoga bild finns under textfältet i varje rapportdel och underrubrik i Granska utlåtandet.',
    steps: ['Välj Infoga bild under den text där bilden ska visas.', 'Välj Placering: före texten, efter ett visst stycke eller efter texten. Stycken avgränsas med en tom rad.', 'Markera bilder från utredningen och välj Infoga valda bilder, eller ladda upp en bild. Du kan också dra bildfiler till uppladdningsytan.', 'Skriv bildtext och justera placeringen vid behov. Pilarna ändrar ordningen mellan bilder på samma placering.', 'Förhandsgranska och kontrollera text, bildtext och sidbrytning innan du fastställer rapporten.'],
    note: 'Bilden hamnar inte automatiskt i bildbilagan. Ta bort bild ur texten tar bara bort placeringen, inte originalbilden. Kontrollera placeringen igen om du lägger till eller tar bort textstycken.',
    keywords: ['infoga', 'bild', 'foto', 'mitt i texten', 'stycke', 'bildtext', 'underrubrik'], related: ['edit-report', 'appendix', 'cover'],
  },
  {
    id: 'appendix', category: 'appearance', title: 'Hur väljer jag bilder och bildtexter till bildbilagan?',
    summary: 'Endast bilder valda för bilagan ska följa med i rapportens bildbilaga.',
    steps: ['Öppna bildbanken eller bilderna på en fältpost.', 'Välj Lägg till i bilaga eller Lägg i bildbilaga. I bilaga visar att bilden har valts.', 'Kontrollera ordningen och skriv sakliga bildtexter som anger plats och vad bilden visar.', 'Förhandsgranska bilagan och kontrollera läsbarhet, bildstorlek och bildtexter före fastställandet.'],
    note: 'Om du använder ett AI-förslag för bildbilagan behöver du själv granska urvalet och bildtexterna.',
    keywords: ['bilder', 'små', 'bildtext', 'foto', 'ordning', 'bilaga'], related: ['inline-images', 'cover', 'edit-report'],
  },
  {
    id: 'branding', category: 'appearance', title: 'Var ändrar jag logga, signatur och besiktningsmannens uppgifter?',
    summary: 'Kontrollera Visitkort för den organisation som utför uppdraget.',
    steps: ['Öppna Visitkort från TU-översikten.', 'Kontrollera avsändaruppgifterna, loggan och underskriften och spara ändringarna.', 'Öppna rapportens förhandsgranskning och kontrollera sidhuvud och signering.'],
    note: 'Ändringar i visitkortet uppdaterar inte automatiskt en tidigare fastställd eller publicerad version.',
    keywords: ['logotyp', 'underskrift', 'signering', 'profil', 'företag'], related: ['new-version', 'finalize-report'],
  },
  {
    id: 'finalize-report', category: 'delivery', title: 'Vad skiljer fastställande från att skicka?',
    summary: 'Fastställandet låser en version. Utskicket är ett separat steg där du väljer mottagare.',
    steps: ['Slutgranska text, rapportuppgifter, mätningar, bilder och signering.', 'Öppna Fastställ och leverera och välj Fastställ utlåtandet.', 'Vänta tills versionen har skapats och kontrollera resultatet.', 'Välj mottagare och skicka när du vill lämna ut den fastställda versionen.'],
    note: 'Att bara fastställa skickar inte automatiskt ett mejl till kunden.',
    keywords: ['låsa', 'leverera', 'skicka', 'publicera', 'pdf'], related: ['finalize-blocked', 'customer-link', 'resend-report'],
  },
  {
    id: 'customer-link', category: 'delivery', title: 'Vilken länk ska beställaren få?',
    summary: 'Använd länken till kundens publicerade version, inte din interna förhandsvisning.',
    steps: ['Öppna Fastställ och leverera och kontrollera Kundens publicerade version.', 'Skicka via leveransfunktionen eller använd den publicerade kundlänk som sidan erbjuder.', 'Dela inte adressen till utredningsredigeringen eller intern digital förhandsvisning. De kräver inloggning.'],
    note: 'Kundlänken är avsedd för mottagaren utan din interna inloggning. Hantera den som en delningslänk: den som får länken kan få tillgång till rapporten.',
    keywords: ['digitalt', 'inloggning', 'länk', 'dela', 'beställare'], related: ['resend-report', 'new-version'],
  },
  {
    id: 'resend-report', category: 'delivery', title: 'Hur skickar jag senaste utlåtandet igen?',
    summary: 'Om rapporten är oförändrad behöver du inte skapa en ny version.',
    steps: ['Öppna den aktuella utredningen och Fastställ och leverera.', 'Kontrollera vilken version som är publicerad och välj omskicksåtgärden, exempelvis Skicka om samma länk.', 'Kontrollera mottagaren och bekräfta utskicket.'],
    note: 'För äldre leveranser kan åtgärden heta Skicka om samma version. Läs då informationen på sidan om länken. Detta är inte samma flöde som omskick av uppdragsbekräftelse.',
    keywords: ['tappat', 'hittar inte', 'mejl', 'senaste', 'omskick'], related: ['customer-link', 'new-version'],
  },
  {
    id: 'new-version', category: 'delivery', title: 'Hur levererar jag en ändrad rapport?',
    summary: 'Arbetstexten och kundens publicerade version är olika versioner.',
    steps: ['Öppna utredningen och använd sidans funktion för fortsatt redigering om den är låst.', 'Gör ändringarna och slutgranska den nya texten i förhandsgranskningen.', 'Fastställ den nya versionen och kontrollera leveranssteget innan du skickar den.', 'Kontrollera Kundens publicerade version efter leveransen.'],
    note: 'Att redigera eller fastställa ett nytt utkast är inte samma sak som att skicka eller publicera den nya versionen för kunden.',
    keywords: ['revision', 'låst', 'låsa upp', 'gammal text', 'ändring'], related: ['finalize-report', 'resend-report'],
  },
  {
    id: 'finalize-blocked', category: 'troubleshooting', title: 'Varför går det inte att fastställa utlåtandet?',
    summary: 'Läs den angivna orsaken på Fastställ och leverera. Kör inte AI på nytt bara för att knappen är grå.',
    steps: ['Kontrollera att pågående sparande är klart och uppdatera leveransstatusen.', 'Komplettera de obligatoriska rapportdelar eller signeringsuppgifter som uttryckligen efterfrågas.', 'Om du startat före kundgodkännande, kontrollera kundgodkännande, uppdragsaccept och avstämning.', 'Om underlaget ändrats: granska rapporten mot aktuella uppgifter. Använd den särskilda bekräftelsen för att fastställa nuvarande text när den visas och du har gjort granskningen.'],
    note: 'Förberedelse, AI-generering och förbättringsförslag är inte i sig krav på att skriva om rapporten. Om ingen orsak visas trots att knappen är spärrad, kontakta support med uppdragsnummer och steget där felet uppstår.',
    keywords: ['spärr', 'grå knapp', 'blockerad', 'signering', 'underlaget ändrades', 'frivillig'], related: ['manual-report', 'early-start', 'save-problem'],
  },
  {
    id: 'save-problem', category: 'troubleshooting', title: 'Vad gör jag när en ändring inte syns eller inte sparas?',
    summary: 'Stanna kvar på sidan om ett sparfel visas så att du inte förlorar det du skrivit.',
    steps: ['Kontrollera sparstatusen och eventuella felmeddelanden.', 'Använd Spara uppgifter eller Spara mätningen där det finns en särskild sparknapp. Rapporttext sparas automatiskt.', 'Öppna förhandsgranskningen på nytt efter att sparandet lyckats. Jämför inte ett nytt utkast med kundens äldre publicerade version.', 'Om felet kvarstår, kontakta support med uppdragsnummer, aktuell sida och vad du försökte ändra.'],
    note: 'Ladda inte om sidan medan text fortfarande är osparad. Undvik att redigera samma utredning i flera flikar samtidigt.',
    keywords: ['borta', 'försvann', 'rubrik', 'autospar', 'förhandsgranskning', 'nummer'], related: ['edit-report', 'assignment-number', 'new-version'],
  },
  {
    id: 'send-problem', category: 'troubleshooting', title: 'Hur kontrollerar jag om ett mejl har skickats?',
    summary: 'Kontrollera utskickshistoriken innan du skickar igen.',
    steps: ['Öppna uppdragsbekräftelsen eller rapportens leveransvy, beroende på vilket mejl det gäller.', 'Kontrollera senaste utskicket, mottagaradressen och eventuella felmeddelanden. Uppdatera statusen vid behov.', 'Be mottagaren kontrollera skräpposten om utskicket är registrerat men mejlet inte hittas.', 'Om statusen är oklar, kontakta support med uppdragsnummer, ungefärlig utskickstid och mottagare.'],
    note: 'Ett registrerat utskick är inte samma sak som att kunden har öppnat mejlet eller godkänt uppdraget. Skicka inte upprepade gånger utan att kontrollera statusen.',
    keywords: ['leverans', 'resend', 'mejl', 'email', 'skickats', 'fel'], related: ['confirmation-status', 'resend-confirmation', 'resend-report'],
  },
]

const RECOMMENDED: Record<TuHelpContext, readonly string[]> = {
  overview: ['new-assignment', 'assignment-number', 'resend-report'],
  assignment: ['send-confirmation', 'edit-confirmation', 'early-start'],
  preparation: ['manual-report', 'edit-assignment', 'review-evidence'],
  field: ['field-notes', 'measurements', 'review-evidence'],
  evidence: ['review-evidence', 'measurements', 'measurement-conflict'],
  assessment: ['ai-report', 'manual-report', 'measurement-conflict'],
  report: ['edit-report', 'assignment-number', 'appendix'],
  delivery: ['finalize-report', 'finalize-blocked', 'resend-report'],
}

export function recommendedTuHelp(context: TuHelpContext): readonly TuHelpArticle[] {
  return RECOMMENDED[context].map(id => TU_HELP_ARTICLES.find(article => article.id === id)!)
}

function normalized(value: string) {
  return value.toLocaleLowerCase('sv-SE').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
}

export function searchTuHelp(query: string, category?: TuHelpCategory): readonly TuHelpArticle[] {
  const words = normalized(query).trim().split(/\s+/).filter(Boolean)
  return TU_HELP_ARTICLES.filter(article => (!category || article.category === category) && words.every(word =>
    normalized([article.title, article.summary, ...article.steps, article.note ?? '', ...article.keywords].join(' ')).includes(word)
  ))
}
