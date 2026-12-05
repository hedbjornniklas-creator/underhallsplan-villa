/* eslint-disable @typescript-eslint/no-explicit-any -- Synthetic React-hook and HTTP boundaries; no real invitations or access writes. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import ts from 'typescript'

type UiNode = { type: any; props: Record<string, any> }
const jsx = (type: any, props: Record<string, any>): UiNode => ({ type, props })
const ORG = '11111111-1111-4111-8111-111111111111'

function load(path: string, dependencies: Record<string, unknown>, testExports = ''): Record<string, any> {
  const compiled = ts.transpileModule(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  const loaded = { exports: {} }
  new Function('require', 'module', 'exports', `${compiled}\n${testExports}`)((name: string) => {
    if (Object.hasOwn(dependencies, name)) return dependencies[name]
    throw new Error(`Unexpected dependency ${name}`)
  }, loaded, loaded.exports)
  return loaded.exports
}
const moduleContract = load('src/lib/organizations/supportedModules.ts', {})

function nodes(value: any): UiNode[] {
  if (Array.isArray(value)) return value.flatMap(nodes)
  if (!value || typeof value !== 'object' || !('props' in value)) return []
  return [value, ...nodes(value.props.children)]
}
function text(value: any): string {
  if (Array.isArray(value)) return value.map(text).join('')
  if (value && typeof value === 'object') return text(value.props?.children)
  return typeof value === 'string' || typeof value === 'number' ? String(value) : ''
}
function control(tree: UiNode, label: string) {
  const target = nodes(tree).find(node => node.type === 'label' && text(node).startsWith(label))
  assert(target, `Missing label ${label}`)
  const input = nodes(target).find(node => ['input', 'select'].includes(node.type))
  assert(input, `Missing control ${label}`)
  return input
}

function harness(componentName: 'OrganizationMembers' | 'MemberEditor', enabledModules: string[]) {
  const hooks: any[] = []
  let cursor = 0
  const pending: Array<() => void> = []
  const calls: Array<{ url: string; method: string; body: Record<string, unknown> }> = []
  const before = new Map<string, PropertyDescriptor | undefined>()
  function global(name: string, value: unknown) {
    before.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { value, writable: true, configurable: true })
  }
  global('window', { addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true })
  global('document', { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} })
  global('fetch', async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {}
    calls.push({ url: String(url), method, body })
    if (String(url).startsWith('/api/organizations/members')) return Response.json(method === 'PATCH' ? { saved: true } : {
      members: [], invitations: [], enabledModules,
    })
    if (url === '/api/organizations/invitations') return Response.json({ message: 'Simulerad inbjudan sparad.' })
    throw new Error(`Unexpected synthetic endpoint ${url}`)
  })
  const equalDeps = (a: any[] | undefined, b: any[] | undefined) => a && b && a.length === b.length && a.every((value, index) => Object.is(value, b[index]))
  const ui = load('src/components/organizations/OrganizationSettingsClient.tsx', {
    react: {
      useState(initial: any) {
        const index = cursor++
        if (!(index in hooks)) hooks[index] = typeof initial === 'function' ? initial() : initial
        return [hooks[index], (next: any) => { hooks[index] = typeof next === 'function' ? next(hooks[index]) : next }]
      },
      useRef(initial: any) {
        const index = cursor++
        if (!(index in hooks)) hooks[index] = { current: initial }
        return hooks[index]
      },
      useCallback(callback: any, deps: any[]) {
        const index = cursor++
        if (!hooks[index] || !equalDeps(hooks[index].deps, deps)) hooks[index] = { deps, callback }
        return hooks[index].callback
      },
      useEffect(effect: () => void, deps: any[]) {
        const index = cursor++
        if (!hooks[index] || !equalDeps(hooks[index].deps, deps)) {
          hooks[index] = { deps }
          pending.push(effect)
        }
      },
    },
    'react/jsx-runtime': { jsx, jsxs: jsx }, 'next/link': {},
    'next/navigation': { useRouter: () => ({ refresh() {} }) }, 'lucide-react': {},
    '@/components/settings/FortnoxConnectionCard': {}, './OrganizationSenderProfiles': {},
    '@/lib/organizations/supportedModules': moduleContract,
  }, 'exports.OrganizationMembers = OrganizationMembers;')
  const props = componentName === 'OrganizationMembers'
    ? { orgId: ORG, viewerProfileId: 'viewer', disabled: false }
    : { member: { profileId: 'member', displayName: 'Testperson', email: 'member@example.test', role: 'inspector', isActive: true, modules: [] },
      orgId: ORG, isSelf: false, enabledModules, disabled: false, onSaved: async () => {} }
  function render(): UiNode {
    cursor = 0
    const tree = ui[componentName](props)
    const effects = pending.splice(0)
    effects.forEach(effect => effect())
    return tree
  }
  return {
    calls, render,
    async settle() { await setImmediate(); await setImmediate() },
    dispose() {
      for (const [name, descriptor] of before) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor)
        else Reflect.deleteProperty(globalThis, name)
      }
    },
  }
}

test('a Gizmo-only invitation retains ordinary membership and sends no other work modules', async () => {
  const h = harness('OrganizationMembers', ['tasks'])
  try {
    let tree = h.render()
    await h.settle(); tree = h.render()
    control(tree, 'Namn').props.onChange({ target: { value: 'Testperson' } })
    control(tree, 'E-post').props.onChange({ target: { value: 'member@example.test' } })
    control(tree, 'Gizmo – projekt och uppgifter').props.onChange({ target: { checked: true } })
    tree = h.render()
    assert.match(text(tree), /Gizmo ger tillgång till organisationens projekt och kalkyler/)
    assert.equal(h.calls.filter(call => call.method === 'POST').length, 0, 'Selecting a module never sends an invitation')
    const form = nodes(tree).find(node => node.type === 'form')!
    form.props.onSubmit({ preventDefault() {} })
    await h.settle()
    const writes = h.calls.filter(call => call.method === 'POST')
    assert.equal(writes.length, 1)
    assert.deepEqual(writes[0].body.modules, ['tasks'])
    assert.equal(writes[0].body.role, 'inspector')
    assert.equal(writes[0].body.orgId, ORG)
    assert.equal(writes[0].body.moduleSetVersion, moduleContract.ORGANIZATION_MODULE_SET_VERSION)
    assert.equal(writes[0].body.email, 'member@example.test')
  } finally { h.dispose() }
})

test('an organization without Gizmo cannot select or submit a Gizmo-only invitation', async () => {
  const h = harness('OrganizationMembers', [])
  try {
    let tree = h.render()
    await h.settle(); tree = h.render()
    assert.equal(control(tree, 'Gizmo – projekt och uppgifter').props.disabled, true)
    control(tree, 'Namn').props.onChange({ target: { value: 'Testperson' } })
    control(tree, 'E-post').props.onChange({ target: { value: 'member@example.test' } })
    control(tree, 'Gizmo – projekt och uppgifter').props.onChange({ target: { checked: true } })
    tree = h.render()
    const submit = nodes(tree).find(node => node.type === 'button' && node.props.type === 'submit')!
    assert.equal(submit.props.disabled, true)
    nodes(tree).find(node => node.type === 'form')!.props.onSubmit({ preventDefault() {} })
    await h.settle()
    assert.equal(h.calls.filter(call => call.method === 'POST').length, 0)
  } finally { h.dispose() }
})

test('an existing member can receive Gizmo alone without changing role or organization', async () => {
  const h = harness('MemberEditor', ['tasks'])
  try {
    let tree = h.render()
    control(tree, 'Gizmo').props.onChange({ target: { checked: true } })
    tree = h.render()
    await nodes(tree).find(node => node.type === 'form')!.props.onSubmit({ preventDefault() {} })
    const write = h.calls.find(call => call.method === 'PATCH')!
    assert.deepEqual(write.body, { orgId: ORG, moduleSetVersion: moduleContract.ORGANIZATION_MODULE_SET_VERSION,
      profileId: 'member', role: 'inspector', isActive: true, modules: ['tasks'] })
  } finally { h.dispose() }
})

test('Gizmo acceptance uses a readable label and keeps the organization-scoped destination', () => {
  const ui = load('src/components/organizations/OrganizationInvitationAccept.tsx', {
    react: {}, 'react/jsx-runtime': {}, 'next/link': {}, 'lucide-react': {}, '@/lib/supabaseClient': {},
  }, 'exports.testModuleLabel = moduleLabel;')
  assert.equal(ui.testModuleLabel('tasks'), 'Gizmo – projekt och uppgifter')
  assert.deepEqual(ui.invitationWorkspaceLinks(['tasks'], ORG), [], 'Gizmo must not link to an unsupported organization query')
  const source = readFileSync(new URL('../src/components/organizations/OrganizationInvitationAccept.tsx', import.meta.url), 'utf8')
  assert.match(source, /workspaceLinks\.length === 0[\s\S]*\/settings\/organisation\?orgId=/)
})
