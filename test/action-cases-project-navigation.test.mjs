import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import * as navigation from '../src/lib/action-cases/projectNavigation.ts'

test('project views are allowlisted and URLs retain the project identity', () => {
  for (const view of navigation.projectViews) assert.equal(navigation.parseProjectView(view), view)
  for (const view of [undefined, null, '', 'constructor', 'payments/other', 'https://other.test']) assert.equal(navigation.parseProjectView(view), 'overview')
  assert.equal(navigation.projectUrl('project-a'), '/uppdrag/project-a')
  assert.equal(navigation.projectUrl('project-a', 'payments'), '/uppdrag/project-a?view=payments')
  assert.equal(navigation.projectUrl('../other', 'files'), '/uppdrag/..%2Fother?view=files')
  assert.equal(navigation.parseProjectView('filePilot'), 'overview')
  assert.equal(navigation.parseProjectView('filePilot', true), 'filePilot')
  assert.equal(navigation.projectUrl('project-a', 'filePilot'), '/uppdrag/project-a?view=filePilot')
  assert.equal(navigation.parseProjectView('sharing'), 'properties')
})

test('questions follow the schedule in project navigation without changing deep links', () => {
  assert.equal(navigation.projectViews.indexOf('questions'), navigation.projectViews.indexOf('schedule') + 1)
  const source = readFileSync(new URL('../src/components/tasks/ActionCaseProject.tsx', import.meta.url), 'utf8')
  const section = source.slice(source.indexOf('const sections = ['), source.indexOf('] as const'))
  const keys = [...section.matchAll(/key: '([^']+)'/g)].map(match => match[1])
  assert.deepEqual(keys, ['overview', 'work', 'offer', 'contract', 'choices', 'payments', 'schedule', 'questions', 'diary', 'files', 'properties'])
  assert.match(source, /\.\.\.sections\.slice\(0, -1\), filePilotTab, sections\[sections\.length - 1\]/)
  assert.match(source, /<ProjectCustomerSharing[^>]+active=\{view === 'properties' \|\| view === 'customer'\}[^>]+preview=\{view === 'customer'\}/)
  assert.equal(navigation.projectUrl('project-a', 'properties'), '/uppdrag/project-a?view=properties')
  assert.equal(navigation.projectUrl('project-a', 'diary'), '/uppdrag/project-a?view=diary')
  assert.equal(navigation.projectUrl('project-a', 'questions'), '/uppdrag/project-a?view=questions')
})

test('list attention counts refer to work items, not fictitious project completion', () => {
  const project = { status: 'pricing', items: [{ status: 'scope_needed' }, { status: 'pricing_needed' }, { status: 'waiting_subcontractor' }] }
  assert.equal(navigation.projectNeeds(project), '1 saknar omfattning · 1 behöver kalkyl · 1 väntar på UE')
  assert.equal(navigation.projectNeeds({ ...project, status: 'completed' }), 'Slutfört')
  assert.equal(navigation.projectNeeds({ ...project, status: 'cancelled' }), 'Avbrutet')
  assert.equal(navigation.projectNeeds({ status: 'pricing', items: [] }), 'Inget markerat åtgärdsbehov')
})

function loadPage(path, deps) {
  const output = ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 }
  }).outputText
  const loaded = { exports: {} }
  new Function('require', 'module', 'exports', output)((name) => {
    if (name === 'react/jsx-runtime') return { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) }
    if (!(name in deps)) throw new Error('Unexpected dependency: ' + name)
    return deps[name]
  }, loaded, loaded.exports)
  return loaded.exports.default
}
const id = '00000000-0000-4000-8000-000000000001'
function setup({ authorized = true, found = true, offerFails = false, companyFails = false, switcherFails = false, workspaceWait, detailsWait, scheduleRead, listRead, question, role = 'admin', fileLibraryPilot = false, isBuildingProject = true, view = 'payments' } = {}) {
  const calls = []
  const page = loadPage('../src/app/(dashboard)/uppdrag/[caseId]/page.tsx', {
    'next/navigation': { notFound: () => { throw new Error('NOT_FOUND') }, redirect: (path) => { throw new Error('REDIRECT:' + path) } },
    '@/components/tasks/ActionCaseProject': () => {},
    '@/components/tasks/UppdragScope': () => {},
    '@/lib/auth/returnPath': { authLoginUrl: (path) => `/login?redirect=${encodeURIComponent(path)}` },
    '@/lib/auth/serverRecovery': { currentAuthReturnPath: async (fallback) => fallback },
    '@/lib/assignments/server': { requireOrgContext: async () => ({ orgId: 'org-a', userId: 'user-a', role }) },
    '@/lib/access/server': { requireModuleAccess: async (scope) => { calls.push(['access', scope]); if (!authorized) throw new Error('DENIED') } },
    '@/lib/action-cases/server': { startProjectWorkspace: async (ctx, caseId) => {
      calls.push(['workspace', ctx, caseId])
      await workspaceWait
      return found ? { isBuildingProject, workspace: Promise.resolve(detailsWait).then(() => ({
        cases: [{ id: caseId, fileLibraryPilot, isBuildingProject }],
      })) } : null
    } },
    '@/lib/action-cases/projectScheduleServer': { getProjectSchedule: async (ctx, caseId) => {
      calls.push(['schedule', ctx, caseId])
      return scheduleRead?.() ?? { rows: [] }
    } },
    '@/lib/action-cases/customerOffersServer': { getCustomerOfferWorkspace: async (ctx, caseId) => { calls.push(['offer', ctx, caseId]); if (offerFails) throw new Error('unavailable'); return { revision: 1 } } },
    '@/lib/tasks/server': { getTaskPeople: async (ctx) => { calls.push(['people', ctx]); return [] } },
    '@/lib/action-cases/projectQuestionsServer': { getProjectQuestionList: async (ctx, caseId, people) => {
      calls.push(['questions', ctx, caseId, people])
      return listRead ? listRead() : { questions: [] }
    } },
    '@/lib/action-cases/projectSwitcherServer': { getProjectSwitchOptions: async ctx => { calls.push(['switcher', ctx]); if (switcherFails) throw Error('unavailable'); return [{ id, title: 'Testprojekt', status: 'in_progress' }] } },
    '@/lib/organizations/companyProfile': { readOrganizationBranding: async (orgId) => {
      calls.push(['company', orgId]); if (companyFails) throw new Error('unavailable')
      return { name: 'Scoped company', organizationNumber: '556000-0000', address: 'Testgatan 1', postalCode: '11122', city: 'Stockholm' }
    } },
    '@/lib/supabase/admin': { createSupabaseAdminClient: () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }) }) }) }) },
    '@/lib/action-cases/projectNavigation': navigation,
  })
  return { page, calls, run: () => page({ params: Promise.resolve({ caseId: id }), searchParams: Promise.resolve({ view, question }) }) }
}

test('authorized building projects overlap calculations, contracts, register and a single non-blocking schedule read', async () => {
  const details = Promise.withResolvers()
  const schedule = Promise.withResolvers()
  const h = setup({ view: 'overview', detailsWait: details.promise, scheduleRead: () => schedule.promise })
  const result = h.run()
  await new Promise(resolve => setImmediate(resolve))
  for (const part of ['schedule', 'offer', 'questions']) {
    assert.deepEqual(h.calls.filter(([name]) => name === part).map(call => call.slice(1, 3)),
      [[{ orgId: 'org-a', userId: 'user-a' }, id]])
  }
  details.resolve()
  const project = (await result).props.children.props.children[2].props
  schedule.resolve({ revision: 3, rows: [] })
  assert.deepEqual(await project.initialSchedule, { revision: 3, rows: [] })
})

test('overview and question list start the scoped register without blocking project rendering', async () => {
  for (const view of [undefined, 'overview', 'questions']) {
    const pending = Promise.withResolvers()
    const h = setup({ view: view ?? '', listRead: () => pending.promise })
    const result = await h.run()
    const project = result.props.children.props.children[2].props
    const reads = h.calls.filter(([name]) => name === 'questions')
    assert.equal(reads.length, 1)
    assert.deepEqual(reads[0].slice(1,3), [{ orgId: 'org-a', userId: 'user-a' }, id])
    assert.equal(await reads[0][3], project.people)
    assert.equal(h.calls.filter(([name]) => name === 'people').length, 1)
    pending.resolve({ questions: [{ number: 7 }] })
    assert.deepEqual(await project.initialQuestionList, { caseId: id, list: { questions: [{ number: 7 }] } })
  }
})

test('question preload is not started for simple projects, other views or a question deep link', async () => {
  for (const options of [{ isBuildingProject: false, view: 'overview' }, { view: 'work' }, { view: 'questions', question: id }]) {
    const h = setup(options)
    const project = (await h.run()).props.children.props.children[2].props
    assert.equal(await project.initialQuestionList, null)
    assert.ok(!h.calls.some(([name]) => name === 'questions'))
  }
})

test('a failed streamed list leaves the project available for a fresh client read', async () => {
  const h = setup({ view: 'overview', listRead: async () => { throw Error('unavailable') } })
  const project = (await h.run()).props.children.props.children[2].props
  assert.equal(project.initialWorkspace.cases[0].id, id)
  assert.equal(await project.initialQuestionList, null)
})

test('only an administrator in the bound pilot can open a direct pilot link', async () => {
  for (const [fileLibraryPilot, role, allowed] of [[true, 'admin', true], [true, 'member', false], [false, 'admin', false]]) {
    const result = await setup({ view: 'filePilot', fileLibraryPilot, role }).run()
    const project = result.props.children.props.children[2]
    assert.equal(project.props.fileLibraryPilot, allowed)
    assert.equal(project.props.initialView, allowed ? 'filePilot' : 'overview')
  }
  const result = await setup({ view: 'files', fileLibraryPilot: true }).run()
  assert.equal(result.props.children.props.children[2].props.initialView, 'files')
})

test('project page checks module access before loading organization-scoped data', async () => {
  const { run, calls } = setup()
  await run()
  assert.equal(calls[0][0], 'access')
  assert.equal(calls[0][1].scopeId, 'org-a')
  assert.deepEqual(calls[1], ['workspace', { orgId: 'org-a', userId: 'user-a', isOrgAdmin: true }, id])
  assert.deepEqual(calls.find(([name]) => name === 'offer'), ['offer', { orgId: 'org-a', userId: 'user-a' }, id])
  assert.equal(calls.find(([name]) => name === 'people')[1].isOrgAdmin, true)
  assert.deepEqual(calls.find(([name]) => name === 'switcher'), ['switcher', { orgId: 'org-a', userId: 'user-a' }])
})

test('a simple project opens without fetching the building offer workspace', async () => {
  const { run, calls } = setup({ isBuildingProject: false })
  const result = await run()
  const project = result.props.children.props.children[2]
  assert.equal(project.props.initialOffer, null)
  assert.equal(project.props.initialOfferError, null)
  assert.equal(await project.props.initialSchedule, null)
  assert.equal(calls.some(([name]) => name === 'schedule'), false)
  assert.equal(calls.some(([name]) => name === 'offer'), false)
})

test('people and branding load during the workspace read, but offers still wait for project existence', async () => {
  let release
  const h = setup({ workspaceWait: new Promise(resolve => { release = resolve }) })
  const result = h.run()
  await new Promise(resolve => setImmediate(resolve))
  assert.ok(h.calls.some(([name]) => name === 'people'))
  assert.ok(h.calls.some(([name]) => name === 'company'))
  assert.equal(h.calls.some(([name]) => name === 'offer'), false)
  release()
  await result
  assert.ok(h.calls.some(([name]) => name === 'offer'))
})

test('denied access never loads project or offer data', async () => {
  const { run, calls } = setup({ authorized: false, view: 'overview' })
  await assert.rejects(run, /DENIED/)
  assert.equal(calls.length, 1)
})

test('missing or other-organization project does not load its offers', async () => {
  const { run, calls } = setup({ found: false, view: 'overview' })
  await assert.rejects(run, /NOT_FOUND/)
  assert.equal(calls.some(([name]) => name === 'schedule'), false)
  assert.equal(calls.some(([name]) => name === 'questions'), false)
  assert.equal(calls.some(([name]) => name === 'offer'), false)
})

test('offer unavailability does not remove access to existing project tools', async () => {
  const { run } = setup({ offerFails: true })
  const result = await run()
  const project = result.props.children.props.children[2]
  assert.equal(project.props.initialOffer, null)
  assert.match(project.props.initialOfferError, /fortfarande tillgängliga/)
  assert.equal(project.props.initialView, 'payments')
  assert.equal(project.props.initialWorkspace.cases[0].id, id)
})

test('a failed project list leaves the current project and its tools available', async () => {
  const result=await setup({switcherFails:true}).run()
  const project=result.props.children.props.children[2]
  assert.deepEqual(project.props.projectOptions,[])
  assert.match(project.props.projectOptionsError,/Projektlistan kunde inte hämtas/)
  assert.equal(project.props.initialWorkspace.cases[0].id,id)
})

test('contractor defaults use only the checked organization and optional profile failure leaves project tools available', async () => {
  const h = setup(), result = await h.run()
  const project = result.props.children.props.children[2]
  assert.deepEqual(h.calls.find(([name]) => name === 'company'), ['company', 'org-a'])
  assert.equal(project.props.contractorSource.organizationNumber, '556000-0000')
  assert.equal(project.props.contractorSource.companyName, 'Scoped company')
  assert.equal('fTax' in project.props.contractorSource, false)
  const failed = await setup({ companyFails: true }).run()
  assert.match(failed.props.children.props.children[1].props.children, /kunde inte hämtas/)
  assert.equal(failed.props.children.props.children[2].props.initialWorkspace.cases[0].id, id)
})

test('legacy customer editor URL redirects to the same project contract', async () => {
  const page = loadPage('../src/app/(dashboard)/uppdrag/[caseId]/kund/page.tsx', {
    'next/navigation': { redirect: (url) => { throw new Error(url) } },
    '@/lib/action-cases/projectNavigation': navigation,
  })
  await assert.rejects(() => page({ params: Promise.resolve({ caseId: id }) }), { message: navigation.projectUrl(id, 'contract') })
})
