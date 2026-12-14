import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import ts from 'typescript'
import * as navigation from '../src/lib/tasks/lobbyNavigation.ts'

const require = createRequire(import.meta.url)
const source = readFileSync(new URL('../src/app/(dashboard)/uppdrag/page.tsx', import.meta.url), 'utf8')
const pageCode = ts.transpileModule(source, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022,
} }).outputText

function route({ authorizationError = '', projectsError = '' } = {}) {
  const calls = []
  const workspace = { currentUser: { name: 'Alex' } }, projects = { cases: [] }
  const Dashboard = () => null, AccountControls = () => null
  const modules = {
    '@/components/tasks/TaskDashboardClient': { default: Dashboard },
    '@/components/Topbar': { default: AccountControls },
    '@/lib/tasks/lobbyNavigation': navigation,
    '@/lib/assignments/server': {
      requireOrgContext: async () => ({ orgId: 'approved-org', userId: 'approved-user', role: 'member' }),
    },
    '@/lib/access/server': {
      requireModuleAccess: async input => {
        calls.push(['access', input])
        if (authorizationError) throw new Error(authorizationError)
      },
    },
    '@/lib/tasks/server': { getTaskWorkspace: async input => { calls.push(['tasks', input]); return workspace } },
    '@/lib/action-cases/server': { getActionCaseWorkspace: async input => {
      calls.push(['projects', input])
      if (projectsError) throw new Error(projectsError)
      return projects
    } },
    '@/lib/auth/returnPath': { authLoginUrl: path => `/login?next=${encodeURIComponent(path)}` },
    '@/lib/auth/serverRecovery': { currentAuthReturnPath: async () => '/uppdrag?view=current' },
    'next/navigation': { redirect: path => { throw new Error(path) } },
  }
  const module = { exports: {} }
  new Function('require', 'module', 'exports', pageCode)(name => modules[name] ?? require(name), module, module.exports)
  return { calls, workspace, projects, Dashboard, AccountControls,
    render: params => module.exports.default({ searchParams: Promise.resolve(params) }) }
}

test('the real route opens the new homepage and keeps authenticated account controls', async () => {
  const { calls, workspace, projects, Dashboard, AccountControls, render } = route()
  const page = await render({})
  assert.equal(page.type, Dashboard)
  assert.equal(page.props.initialView, 'overview')
  assert.equal(page.props.initialWorkspace, workspace)
  assert.equal(page.props.initialActionCases, projects)
  assert.equal(page.props.accountControls.type, AccountControls)
  assert.equal(page.props.accountControls.props.layout, 'gizmo-actions')
  assert.deepEqual(calls, [
    ['access', { productKey: 'dashboard', moduleKey: 'tasks', scopeType: 'organization', scopeId: 'approved-org' }],
    ['tasks', { orgId: 'approved-org', userId: 'approved-user', isOrgAdmin: false }],
    ['projects', { orgId: 'approved-org', userId: 'approved-user', isOrgAdmin: false }],
  ])
})

test('direct views and old task links still resolve, including embedded use', async () => {
  const { render } = route()
  for (const [view, initialView] of [['projects', 'action_cases'], ['current', 'current'], ['supplier-invoices', 'supplier_invoices'], ['statistics', 'statistics']]) {
    assert.equal((await render({ view })).props.initialView, initialView)
  }
  const { props } = await render({ task: 'old-task-id', view: 'statistics', embed: '1' })
  assert.equal(props.initialView, 'current')
  assert.equal(props.initialTaskId, 'old-task-id')
  assert.equal(props.accountControls, null)
  assert.equal(navigation.gizmoLobbyUrl('overview', '?view=current&task=old-task-id&embed=1'), '/uppdrag?embed=1')
  assert.equal(navigation.gizmoLobbyUrl('action_cases', '?embed=1'), '/uppdrag?embed=1&view=projects')
})

test('project lookup errors do not hide the rest of the homepage', async () => {
  const { render, workspace } = route({ projectsError: 'PROJECT_LOOKUP_FAILED' })
  const { props } = await render({})
  assert.equal(props.initialWorkspace, workspace)
  assert.equal(props.initialActionCases, null)
  assert.match(props.initialActionCasesError, /Kunde inte läsa/)
})

test('authorization precedes workspace reads and preserves the login return path', async () => {
  const { render, calls } = route({ authorizationError: 'UNAUTHORIZED' })
  await assert.rejects(() => render({ view: 'current' }), /\/login\?next=%2Fuppdrag%3Fview%3Dcurrent/)
  assert.deepEqual(calls.map(([name]) => name), ['access'])
})
