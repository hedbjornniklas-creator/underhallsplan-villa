import type { ActionCaseView } from './contracts'

export const projectViews = ['overview', 'work', 'offer', 'contract', 'choices', 'payments', 'schedule', 'questions', 'diary', 'files', 'properties', 'customer', 'review', 'offerReview'] as const
export const projectFilePilotView = 'filePilot'
export type ProjectView = typeof projectViews[number] | typeof projectFilePilotView

export function parseProjectView(value: string | null | undefined, fileLibraryPilot = false): ProjectView {
  if (value === projectFilePilotView) return fileLibraryPilot ? value : 'overview'
  if (value === 'sharing') return 'properties'
  return projectViews.includes(value as typeof projectViews[number]) ? value as ProjectView : 'overview'
}

export function projectUrl(caseId: string, view: ProjectView = 'overview') {
  return `/uppdrag/${encodeURIComponent(caseId)}${view === 'overview' ? '' : `?view=${view}`}`
}

export function projectLabel(project: Pick<ActionCaseView, 'title' | 'projectNumber'>) {
  return project.projectNumber == null ? project.title : `${project.projectNumber} · ${project.title}`
}

export const projectStatus: Record<ActionCaseView['status'], string> = {
  preparing: 'Samla underlag', pricing: 'Kalkyl pågår', quote_ready: 'Offert klar',
  awaiting_customer: 'Väntar på kund', approved: 'Godkänt', in_progress: 'Pågår',
  completed: 'Slutfört', cancelled: 'Avbrutet',
}

export function projectNeeds(actionCase: ActionCaseView) {
  const scope = actionCase.items.filter((i) => i.status === 'scope_needed').length
  const pricing = actionCase.items.filter((i) => i.status === 'pricing_needed').length
  const ue = actionCase.items.filter((i) => i.status === 'waiting_subcontractor').length
  if (actionCase.status === 'completed' || actionCase.status === 'cancelled') return projectStatus[actionCase.status]
  return [scope && `${scope} saknar omfattning`, pricing && `${pricing} behöver kalkyl`, ue && `${ue} väntar på UE`].filter(Boolean).join(' · ') || 'Inget markerat åtgärdsbehov'
}
