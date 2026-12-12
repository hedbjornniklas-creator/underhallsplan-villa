const viewPaths = {
  overview: '/uppdrag',
  current: '/uppdrag?view=current',
  action_cases: '/uppdrag?view=projects',
  supplier_invoices: '/uppdrag?view=supplier-invoices',
  statistics: '/uppdrag?view=statistics',
} as const

export type LobbyView = keyof typeof viewPaths

export function gizmoLobbyUrl(view: LobbyView) { return viewPaths[view] }

export function parseGizmoLobbyView(view?: string | null, task?: string | null): LobbyView {
  if (task || view === 'current') return 'current'
  if (view === 'projects') return 'action_cases'
  if (view === 'supplier-invoices') return 'supplier_invoices'
  if (view === 'statistics') return 'statistics'
  return 'overview'
}
