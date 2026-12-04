import type { ActionCaseItemView } from './contracts'
import { actionCaseCostCoverage, actionCaseItemCompletion } from './domain'

type Guidance = { label: string; reason: string; recommendation?: string }
const costTypes = 'Kalkyl → … → Kostnadsslag'

export function workItemGuidance(item: ActionCaseItemView, saveIssue?: string | null): Guidance {
  if (item.contractWork?.locked) return item.contractWork.differences.length ? {
    label: 'Befintlig skillnad mot avtalet',
    reason: 'Projektarbetet och den låsta avtalsversionen har olika uppgifter.',
    recommendation: 'Jämför uppgifterna med den låsta versionen under Avtal. Ingen uppgift har skrivits över.',
  } : { label: 'Ingår i låst avtal', reason: 'Omfattning och pris är låsta. Kalkylen går fortfarande att läsa.' }
  if (saveIssue === 'Sparar kalkyl') return { label: 'Ändringar sparas i bakgrunden', reason: 'En kalkyländring väntar på att sparas.', recommendation: 'Vänta på bekräftelse innan du utgår från de nya uppgifterna.' }
  if (saveIssue) return {
    label: 'Öppna för att spara', reason: `${saveIssue}.`,
    recommendation: saveIssue === 'Rubrik saknas' ? 'Ange en rubrik under Omfattning.'
      : saveIssue === 'Komplettera kalkylrad' ? 'Öppna Kalkyl och komplettera raden som inte går att spara.'
      : 'Öppna momentet, läs felmeddelandet vid sparstatusen och välj Försök igen.',
  }
  if (actionCaseItemCompletion(item) === 100) return { label: 'Kalkylunderlaget är komplett', reason: 'Ingen kalkylåtgärd återstår. Det betyder inte att offerten är skickad.' }
  if (!item.scope?.trim()) return { label: 'Beskriv arbetets omfattning', reason: 'Momentet saknar en beskrivning av arbetet.', recommendation: 'Öppna Omfattning och skriv vad som ingår i momentet.' }
  if (item.lumpSum) return item.lumpSum.customerPrice === null
    ? { label: 'Ange samlat kundpris', reason: 'Momentet använder samlat pris men saknar ett kundbelopp.', recommendation: 'Öppna Kalkyl och ange kundpriset i det samlade prisunderlaget.' }
    : { label: 'Markera priset som klart', reason: 'Ett samlat kundpris finns men är inte klarmarkerat.', recommendation: 'Granska priset i Kalkyl och markera det som klart när det stämmer.' }

  if (item.costLines.length) {
    const { missingQuantity, missingPrice, unchecked } = actionCaseCostCoverage(item.costLines)
    if (missingQuantity) return {
      label: `Komplettera mängd på ${missingQuantity} ${missingQuantity === 1 ? 'rad' : 'rader'}`,
      reason: 'En rad utan mängd räknas inte med i den preliminära summan.',
      recommendation: 'Öppna Kalkyl och ange mängd och rätt enhet på raderna där mängd saknas.',
    }
    if (missingPrice) return {
      label: `Inhämta pris för ${missingPrice} ${missingPrice === 1 ? 'rad' : 'rader'}`,
      reason: 'En rad utan pris räknas inte med i den preliminära summan.',
      recommendation: 'Öppna Kalkyl och ange kostnaden per enhet eller använd en kontrollerad leverantörsoffert där det är aktuellt.',
    }
    if (unchecked) return {
      label: `${unchecked} ${unchecked === 1 ? 'kalkylrad' : 'kalkylrader'} kvar att klarmarkera`,
      reason: 'Mängd och pris finns, men alla rader är inte kontrollerade.',
      recommendation: 'Granska de rader som inte är klara i Kalkyl och kryssa i Klar när uppgifterna stämmer.',
    }
  }

  if (!item.ownLaborReady) return {
    label: 'Beräkna eget arbete',
    reason: 'Kostnadsslaget Arbete är inte avklarat för momentet. Klarmarkeringen gäller bara de rader som redan finns.',
    recommendation: `Om arbete hör hit, lägg in arbetskostnaden och klarmarkera raden när den stämmer. Välj Arbete: ej aktuellt under ${costTypes} bara om ingen arbetskostnad ska räknas här.`,
  }
  if (!item.materialPriceReady) return {
    label: 'Kontrollera material och priser',
    reason: 'Gizmo har inte fått bekräftat hur materialkostnaden ska hanteras i det här momentet. Bockarna gäller bara befintliga rader.',
    recommendation: `Om material hör hit, lägg till det som Material i Kalkyl och klarmarkera när mängd och pris stämmer. Välj Material: ej aktuellt under ${costTypes} bara om materialet inte ska räknas här, till exempel om kostnaden redan ligger på ett annat moment.`,
  }
  if (item.requiresSubcontractor && !item.subcontractorPriceReady) return {
    label: 'Begär eller registrera UE-pris',
    reason: 'Momentet är markerat som beroende av en underentreprenör, men UE-priset är inte klart.',
    recommendation: 'Öppna Leverantörsofferter på relevant rad i Kalkyl. Begär offert eller registrera det pris du redan fått och välj vilken offert som ska ingå i kalkylen.',
  }
  if (!item.wasteSolutionReady) return {
    label: 'Välj avfallslösning',
    reason: 'Gizmo har inte fått bekräftat att avfall, transport och andra övriga kostnader har beaktats för momentet. Kostnaden kan saknas helt trots att alla befintliga kalkylrader är klara.',
    recommendation: `Om kostnaden hör hit, lägg till en rad för Avfall, Transport eller Övrigt och klarmarkera när mängd och pris stämmer. Välj Övrigt: ej aktuellt under ${costTypes} bara om kostnaden inte ska räknas här, till exempel om den redan ligger på ett annat moment.`,
  }
  return {
    label: 'Färdigställ kalkylen',
    reason: 'Kalkylen är inte komplett enligt momentets kontroller.',
    recommendation: 'Kontrollera att rätt kostnader finns med, att mängd och pris är ifyllda och att de kontrollerade raderna är markerade som klara.',
  }
}
