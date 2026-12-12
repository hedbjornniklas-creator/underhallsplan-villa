const views = {
  overview: null,
  current: 'current',
  action_cases: 'projects',
  supplier_invoices: 'supplier-invoices',
  statistics: 'statistics',
} as const

export type LobbyView = keyof typeof views

export function gizmoLobbyUrl(view: LobbyView, search = '') {
  const query = new URLSearchParams(search)
  query.delete('task')
  const value = views[view]
  if (value) query.set('view', value)
  else query.delete('view')
  return query.size ? `/uppdrag?${query}` : '/uppdrag'
}

export function parseGizmoLobbyView(view?: string | null, task?: string | null): LobbyView {
  if (task || view === 'current') return 'current'
  if (view === 'projects') return 'action_cases'
  if (view === 'supplier-invoices') return 'supplier_invoices'
  if (view === 'statistics') return 'statistics'
  return 'overview'
}
