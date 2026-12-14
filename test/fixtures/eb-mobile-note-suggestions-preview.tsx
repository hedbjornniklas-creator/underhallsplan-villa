import { createRoot } from 'react-dom/client'
import EbInspectionMobileRoundClient from '../../src/components/eb/EbInspectionMobileRoundClient'
import { EbToastProvider } from '../../src/components/eb/EbToastProvider'
import type { EbInspectionRound, EbNote } from '../../src/lib/eb/server'
import { ebOverviewInspection, ebOverviewProject } from './eb-overview-data'

const inspection = ebOverviewInspection({ inspectionId: 'mobile-suggestions-preview' })
const original: EbNote = {
  id: 'existing-note', projectId: 'project-alpha', inspectionId: inspection.inspectionId, disciplineId: 'building',
  noteNumber: 1, noteText: 'Tidigare notering.', room: 'Badrum', location: 'Vägg', placeDetail: 'Vid golvbrunn',
  markerKey: 'E', statusKey: 'open', remediationAssigneeId: null, remediationAssigneeName: null,
  responsibleParty: null, tradeGroup: null, investigationResponsibleParty: null, investigationResponsibleNote: null,
  investigationCostParty: null, investigationDueDate: null, deductionAmount: null, sortOrder: 100,
  createdAt: null, updatedAt: null, disciplineLabel: 'Bygg', disciplineLittera: 'SLB1', markerLabel: 'Fel', statusLabel: 'Kvarstår',
}
const round: EbInspectionRound = {
  project: ebOverviewProject({ inspections: [inspection] }), inspection, notes: [original], images: [],
  disciplines: [{ id: 'building', key: 'building', label: 'Bygg', littera: 'SLB1', sortOrder: 100, isActive: true }],
  markers: [{ key: 'E', label: 'Fel', colorToken: 'amber', sortOrder: 100 }],
  statuses: [{ key: 'open', label: 'Kvarstår', colorToken: 'gray', sortOrder: 100, isDefault: true }],
  suggestions: [{ id: 'phrase', phrase: 'Spricka i fog.', normalizedPrefix: 'spricka i fog.', useCount: 1, lastUsedAt: null }],
  remediationAssignees: [], projectAttachments: [], checkpoints: [],
}

type Write = { id: string; text: string; room: string; completed: boolean }
declare global {
  interface Window {
    __ebMobileSuggestionTest: {
      writes: Write[]; holdNext: boolean; failNext: boolean; pending: Array<() => void>; saved: Record<string, EbNote>
    }
  }
}
window.__ebMobileSuggestionTest = { writes: [], holdNext: false, failNext: false, pending: [], saved: {} }
window.fetch = async (input, init) => {
  const url = new URL(String(input), location.href)
  if (url.origin !== location.origin) throw Error('Synthetic mobile round forbids external requests')
  const state = window.__ebMobileSuggestionTest
  const method = init?.method ?? 'GET'
  if (method === 'GET') return Response.json({ round })
  if (/\/notes(?:\/[^/]+)?$/.test(url.pathname) && ['PATCH', 'POST'].includes(method)) {
    const body = JSON.parse(String(init?.body ?? '{}'))
    const id = method === 'POST' ? body.clientNoteId : url.pathname.split('/').at(-1)!
    const record = { id, text: body.noteText, room: body.room, completed: false }
    state.writes.push(record)
    if (state.holdNext) {
      state.holdNext = false
      await new Promise<void>(resolve => state.pending.push(resolve))
    }
    if (state.failNext) {
      state.failNext = false
      return Response.json({ error: 'Simulerat sparfel.' }, { status: 503 })
    }
    const note: EbNote = { ...original, ...body, id, noteNumber: id === original.id ? 1 : 2 }
    state.saved[id] = note
    record.completed = true
    return Response.json({ note })
  }
  throw Error(`Unexpected synthetic mutation: ${method} ${url.pathname}`)
}

createRoot(document.getElementById('root')!).render(
  <EbToastProvider><EbInspectionMobileRoundClient initialRound={round} initialDisciplineId="building" /></EbToastProvider>,
)
