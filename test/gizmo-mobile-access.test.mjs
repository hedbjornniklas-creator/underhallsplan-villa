import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import * as jsxRuntime from 'react/jsx-runtime'
import ts from 'typescript'
import * as returnPath from '../src/lib/auth/returnPath.ts'

const route = '/gizmo-mobil/projekt'
const login = '/gizmo-mobil/logga-in'
const read = path => readFileSync(new URL('../src/' + path, import.meta.url), 'utf8')
const compile = path => ts.transpileModule(read(path), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText

async function render({ denied, projects = [] } = {}) {
  const calls = []
  function check(name, input, result) {
    calls.push([name, input])
    if (denied === name) throw new Error(name === 'membership' ? 'UNAUTHORIZED' : 'MODULE_ACCESS_REQUIRED')
    return result
  }
  const modules = {
    'server-only': {},
    'react/jsx-runtime': jsxRuntime,
    'next/navigation': { redirect(url) { throw new Error(url) } },
    '@/components/gizmo-mobile/TimeApp': { default: 'TimeApp' },
    '@/lib/auth/returnPath': returnPath,
    '@/lib/auth/serverRecovery': { authRecoveryReason: () => 'forbidden' },
    '@/lib/organizations/administration': {
      requireOrganizationContext: value => check('membership', value, { profileId: 'p', organization: { id: 'o', name: 'Test AB' } }),
    },
    '@/lib/access/server': {
      requireProductAccess: value => check('product', value),
      requireModuleAccess: value => check('module', value, { identity: { profileId: 'p', fullName: 'Anna Maria Lund' } }),
    },
    '@/lib/action-cases/projectSwitcherServer': { getProjectSwitchOptions: value => check('projects', value, projects) },
  }
  const load = path => {
    const exports = {}
    new Function('require', 'exports', compile(path))(name => {
      assert.ok(Object.hasOwn(modules, name), name)
      return modules[name]
    }, exports)
    return exports
  }
  modules['@/lib/gizmo-mobile/access'] = load('lib/gizmo-mobile/access.ts')
  return { calls, view: await load('app/gizmo-mobil/projekt/page.tsx').default() }
}

test('only the Gizmo Mobil project page requires login and retains its return path', async () => {
  assert.ok(read('proxy.ts').includes(`'${route}'`))
  assert.equal(returnPath.authLoginUrl(route), login)
  assert.equal(returnPath.authLoginUrl(route + '?next=https://example.com&view=demo#test'), login)
  assert.equal(returnPath.isProtectedAppPath(login), false)
  assert.equal(returnPath.authLoginUrl('/uppdrag'), '/login?next=%2Fuppdrag')
  for (const path of ['/gizmo-mobil', '/gizmo-mobil/tid', '/gizmo-mobil/sw.js', route + '/other']) {
    assert.equal(returnPath.isProtectedAppPath(path), false)
  }
  await assert.rejects(render({ denied: 'membership' }), { message: login })
})

test('the project list is never read after a failed access check', async () => {
  for (const denied of ['product', 'module']) {
    const { calls, view } = await render({ denied })
    assert.equal(calls.at(-1)[0], denied)
    assert.match(view.props.message, /saknar åtkomst/)
  }
})

test('only active projects from the authorized organization reach the local test app', async () => {
  const projects = [
    { id: '1', title: 'Eken', status: 'in_progress' },
    { id: '2', title: 'Linden', status: 'completed' },
    { id: '3', title: 'Boken', status: 'cancelled' },
  ]
  const { calls, view } = await render({ projects })
  assert.deepEqual(calls, [
    ['membership', undefined], ['product', 'dashboard'],
    ['module', { productKey: 'dashboard', moduleKey: 'tasks', scopeType: 'organization', scopeId: 'o' }],
    ['projects', { orgId: 'o' }],
  ])
  assert.equal(view.type, 'TimeApp')
  assert.deepEqual(view.props, {
    scope: 'org:o:user:p', company: 'Test AB', initials: 'AL', demo: false, projects: [{ id: '1', title: 'Eken' }],
  })
  const empty = await render({ projects: projects.slice(1) })
  assert.deepEqual(empty.view.props.projects, [])
})
