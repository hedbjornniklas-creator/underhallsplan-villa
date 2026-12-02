/** A section 59 inspection is separate from contractual guarantee inspections. */
export function isEbSection59Inspection(inspectionVariant: string | null | undefined) {
  return inspectionVariant === 'P59'
}

export const EB_SECTION_59_SCOPE_TEXT = [
  'Besiktningen avser fel som har framträtt inom två år från entreprenadens godkännande vid slutbesiktning eller, om slutbesiktning inte har gjorts, från arbetenas avslutande enligt 59 § konsumenttjänstlagen.',
  'Det är inte en ny slutbesiktning eller en efterbesiktning av tidigare noterade fel. Bedömningen begränsas till besiktningens redovisade omfattning och tillgängligt underlag.',
].join('\n\n')

export const EB_SECTION_59_RECLAMATION_TEXT = [
  'Beställaren behöver själv reklamera nytillkomna fel till entreprenören. Besiktningen eller utlåtandet ersätter inte en sådan reklamation. Enligt 17 § konsumenttjänstlagen ska reklamation ske inom skälig tid efter att felet märkts eller borde ha märkts. En reklamation inom två månader efter att beställaren märkt felet anses alltid ha skett i rätt tid.',
  'Tvåårsregeln i 59 § konsumenttjänstlagen är en regel för bedömningen av fel, inte en allmän sista reklamationsdag. Näringsidkaren kan undgå ansvar om denne gör sannolikt att förhållandet beror på olyckshändelse eller jämförlig händelse, vanvård, onormalt brukande eller liknande förhållande på konsumentens sida. Efter en slutbesiktning finns begränsningar och undantag för vilka fel som får åberopas enligt 60 §.',
  'Enligt 17 och 61 §§ konsumenttjänstlagen är den yttersta reklamationsfristen normalt tio år från entreprenadens godkännande vid slutbesiktning eller, om slutbesiktning inte har gjorts, från arbetenas avslutande, om inte längre tid följer av garanti eller liknande utfästelse. Kravet på reklamation inom skälig tid gäller samtidigt.',
].join('\n\n')

/** Suggestions only: neither an inspection nor its approval date is inferred. */
export function ebSection59PreviousInspectionDefaults() {
  return [
    { key: 'section_59_final_inspection', label: 'Slutbesiktning med godkännande', status: null, date: null },
    { key: 'section_59_after_inspection', label: 'Efterbesiktning', status: null, date: null },
  ]
}

/** Do not reinterpret legacy B markers outside this inspection type. */
export function ebSection59NoteMarkers<T extends { key: string; label: string }>(
  markers: T[],
  inspectionVariant: string | null | undefined
): T[] {
  if (!isEbSection59Inspection(inspectionVariant)) return markers
  return markers.map((marker) => marker.key === 'B'
    ? { ...marker, label: 'Beställarens påpekande' }
    : marker)
}
