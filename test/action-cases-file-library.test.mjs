import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import * as domain from '../src/lib/action-cases/projectFileLibrary.ts'

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
function load(path, dependencies) {
  const module = { exports: {} }
  const code = ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  new Function('require', 'module', 'exports', code)(name => { assert.ok(name in dependencies, `Unexpected dependency ${name}`); return dependencies[name] }, module, module.exports)
  return module.exports
}
const config = load('../src/lib/action-cases/sharePointPilotConfig.ts', { 'server-only': {}, './projectFileLibrary': domain })
const providerModule = load('../src/lib/action-cases/sharePointFiles.ts', { 'server-only': {}, './projectFileLibrary': domain })
const binding = { orgId: id(1), caseId: id(2), userIds: [id(3)], tenantId: id(4), clientId: id(5),
  siteHost: 'fictional.sharepoint.com', siteId: `fictional.sharepoint.com,${id(6)},${id(7)}`, driveId: 'drive', rootId: 'root', clientSecret: 'synthetic-not-a-credential' }
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } })

test('pilot fails closed and binds a single organization, project, tenant and explicit users', () => {
  assert.throws(() => config.sharePointPilotBinding({}), /DISABLED/)
  const env = { GIZMO_SHAREPOINT_PILOT_ENABLED: 'true', GIZMO_SHAREPOINT_PILOT_BINDING: JSON.stringify(binding), GIZMO_SHAREPOINT_CLIENT_SECRET: binding.clientSecret }
  assert.deepEqual(config.sharePointPilotBinding(env), binding)
  assert.throws(() => config.sharePointPilotBinding({ ...env, VERCEL_ENV: 'production' }), /DISABLED/)
  for (const patch of [{ tenantId: 'common' }, { siteHost: 'fictional.sharepoint.com.evil.invalid' }, { siteId: `other.sharepoint.com,${id(6)},${id(7)}` }, { driveId: '../other' }, { userIds: [] }, { caseId: 'all' }]) {
    assert.throws(() => config.sharePointPilotBinding({ ...env, GIZMO_SHAREPOINT_PILOT_BINDING: JSON.stringify({ ...binding, ...patch }) }), /CONFIG/)
  }
  assert.throws(() => config.sharePointPilotBinding({ ...env, GIZMO_SHAREPOINT_CLIENT_SECRET: '' }), /CONFIG/)
})

test('file names, upload types, amounts and operation fields are validated independently of business data', () => {
  assert.equal(domain.libraryName('Ritning åäö.pdf'), 'Ritning åäö.pdf')
  for (const value of ['../test', 'bad/name', 'CON.pdf', 'test.', ' test', 'a:folder', '.hidden', '~$lock.docx', 'bad\nname', 'x'.repeat(181)]) assert.throws(() => domain.libraryName(value), /NAME/)
  for (const value of ['', '../id', 'id?another', '%2f', 'id/path']) assert.throws(() => domain.libraryId(value), /INVALID/)
  assert.equal(domain.libraryUpload('Foto.jpg', 10, '').contentType, 'image/jpeg')
  assert.equal(domain.libraryUpload('Foto.jpg', domain.PROJECT_FILE_MAX_BYTES, 'image/jpeg').size, domain.PROJECT_FILE_MAX_BYTES)
  for (const args of [['test.exe', 10, ''], ['test.pdf', 0, 'application/pdf'], ['test.pdf', domain.PROJECT_FILE_MAX_BYTES + 1, 'application/pdf'], ['test.pdf', 10, 'text/html']]) assert.throws(() => domain.libraryUpload(...args), /UPLOAD/)
  const rename = { operation: 'rename', id: 'one', name: 'Nytt.pdf', etag: '"v1"' }
  assert.deepEqual(domain.libraryCommand(rename), rename)
  for (const patch of [{ customerPrice: 1 }, { shared: true }, { orgId: id(100) }, { etag: '' }, { etag: 'bad\nheader' }, { operation: 'delete', confirmed: false }]) assert.throws(() => domain.libraryCommand({ ...rename, ...patch }), /INVALID|CONFIRM/)
  assert.throws(() => domain.libraryCommand({ operation: 'delete', id: 'one', etag: 'v1' }), /CONFIRM/)
  assert.throws(() => domain.libraryCommand({ operation: 'constructor' }), /INVALID/)
  assert.throws(() => domain.libraryUpload('test.constructor', 10, ''), /UPLOAD/)
})

function fixture(credential = { clientSecret: binding.clientSecret }, projectId, sitePath = projectId ? 'GizmoProjektfiler' : 'GizmoFilpilot') {
  const calls = [], writes = [], host = `https://${binding.siteHost}`, siteUrl = host + '/sites/' + sitePath
  let nextStatus = 0, nextLink = '', contentLocation = host + '/download/test', contentBytes = new Uint8Array([1, 2, 3])
  const entry = (itemId, name, parent, folder = false) => ({ id: itemId, name, eTag: '"v1"', webUrl: siteUrl + '/Documents/' + encodeURIComponent(name), size: folder ? 0 : 3,
    parentReference: { id: parent, driveId: binding.driveId }, lastModifiedDateTime: '2026-12-02T10:00:00Z', ...(folder ? { folder: { childCount: 0 } } : { file: { mimeType: 'application/pdf' } }) })
  const rows = new Map([['drive-root', entry('drive-root', 'Documents', '', true)], ['root', entry('root', 'Testprojekt', 'drive-root', true)], ['folder', entry('folder', 'Underlag', 'root', true)], ['file', entry('file', 'Ritning.pdf', 'root')], ['outside', entry('outside', 'Hemligt.pdf', 'drive-root')]])
  const fetch = async (target, options = {}) => {
    const url = new URL(target), headers = new Headers(options.headers), method = options.method || 'GET'
    calls.push({ url: url.href, method, headers })
    if (url.hostname === 'login.microsoftonline.com') {
      assert.equal(options.body.get('client_secret'), binding.clientSecret)
      assert.equal(options.body.get('scope'), 'https://graph.microsoft.com/.default')
      return json({ access_token: 'synthetic-access-token', token_type: 'Bearer' })
    }
    if (url.hostname === binding.siteHost) { assert.equal(headers.has('Authorization'), false); return new Response(contentBytes) }
    assert.equal(url.origin, 'https://graph.microsoft.com')
    assert.equal(headers.get('Authorization'), 'Bearer synthetic-access-token')
    if (nextStatus) { const status = nextStatus; nextStatus = 0; return json({ error: 'Do not expose provider details or credentials' }, status) }
    if (url.pathname.startsWith('/v1.0/sites/')) return json({ id: binding.siteId, webUrl: siteUrl })
    if (url.pathname === '/v1.0/drives/drive') return json({ id: 'drive', driveType: 'documentLibrary', webUrl: siteUrl + '/Documents' })
    const match = /\/items\/([^/:]+)(.*)/.exec(url.pathname)
    assert.ok(match, url.href)
    const itemId = decodeURIComponent(match[1]), suffix = match[2], row = rows.get(itemId)
    if (!row) return json({}, 404)
    if (suffix.startsWith(':/') && method === 'GET') {
      const child = [...rows.values()].find(r => r.parentReference.id === itemId && r.name === decodeURIComponent(suffix.slice(2)))
      return child ? json(child) : json({}, 404)
    }
    if (suffix === '/children' && method === 'GET') return json({ value: [...rows.values()].filter(r => r.parentReference.id === itemId), ...(nextLink ? { '@odata.nextLink': nextLink } : {}) })
    if (method === 'POST' && suffix.endsWith('/createUploadSession')) { writes.push(['upload', JSON.parse(options.body)]); return json({ uploadUrl: host + '/upload/session', expirationDateTime: '2026-12-02T11:00:00Z' }) }
    if (suffix === '/children' && method === 'POST') {
      const body = JSON.parse(options.body); assert.equal(body['@microsoft.graph.conflictBehavior'], 'fail')
      if ([...rows.values()].some(entry => entry.parentReference.id === itemId && entry.name === body.name)) return json({}, 409)
      const created = entry(`new-folder-${rows.size}`, body.name, itemId, true); rows.set(created.id, created); writes.push(['folder', body]); return json(created, 201)
    }
    if (suffix === '/content') return new Response(null, { status: 302, headers: { location: contentLocation } })
    if (method === 'PATCH') {
      assert.equal(headers.get('If-Match'), row.eTag)
      const body = JSON.parse(options.body); writes.push(['patch', body]); row.name = body.name ?? row.name; row.parentReference.id = body.parentReference?.id ?? row.parentReference.id; row.eTag = '"v2"'
      return json(row)
    }
    if (method === 'DELETE') { writes.push(['delete', itemId]); rows.delete(itemId); return new Response(null, { status: 204 }) }
    return json(row)
  }
  const { clientSecret: _secret, ...location } = binding
  const getProvider = (forProject = projectId) => providerModule.createSharePointFiles({ ...location, ...credential, projectId: forProject }, { fetch })
  return { provider: getProvider(), getProvider, calls, rows, writes,
    setStatus: value => { nextStatus = value }, setNextLink: value => { nextLink = value }, setDownload: value => { contentLocation = value }, setBytes: value => { contentBytes = value } }
}

test('hosted bindings use a different credential, one account, and no global or project-specific fallback', () => {
  const { caseId, ...location } = binding
  const env = { VERCEL_ENV: 'production', GIZMO_SHAREPOINT_PROJECTS_ENABLED: 'true', GIZMO_SHAREPOINT_PROJECTS_BINDING: JSON.stringify(location), GIZMO_SHAREPOINT_PROJECTS_CLIENT_SECRET: binding.clientSecret }
  assert.equal(config.sharePointProjectsBinding(env).mode, 'projects')
  for (const patch of [{ ...location, caseId }, { ...location, userIds: [id(4), id(5)] }]) {
    assert.throws(() => config.sharePointProjectsBinding({ ...env, GIZMO_SHAREPOINT_PROJECTS_BINDING: JSON.stringify(patch) }), /CONFIG/)
  }
  assert.throws(() => config.sharePointProjectsBinding({ ...env, GIZMO_SHAREPOINT_PROJECTS_CLIENT_SECRET: '', GIZMO_SHAREPOINT_CLIENT_SECRET: 'test-secret' }), /CONFIG/)
})

test('new project folders are created only by initialization and never share another project root', async () => {
  const f = fixture(undefined, id(10)), a = f.provider, b = f.getProvider(id(11))
  await assert.rejects(a.list(null), /UNINITIALIZED/)
  assert.equal(f.writes.length, 0)
  await Promise.all([a.initialize(), f.getProvider(id(10)).initialize(), b.initialize()])
  assert.equal(f.writes.length, 2)
  const first = (await a.list(null)).folder, second = (await b.list(null)).folder
  assert.notEqual(first.id, second.id)
  assert.deepEqual((await b.list(null)).breadcrumbs.map(folder => folder.id), [second.id])
  f.rows.set('project-a-pdf', { ...f.rows.get('file'), id: 'project-a-pdf', parentReference: { id: first.id, driveId: 'drive' } })
  await assert.rejects(b.content('project-a-pdf'), /FORBIDDEN/)
  await assert.rejects(a.list(second.id), /FORBIDDEN/)
  await assert.rejects(a.command({ operation: 'move', id: 'project-a-pdf', etag: '"v1"', parentId: second.id }), /FORBIDDEN/)
  await assert.rejects(a.command({ operation: 'rename', id: first.id, etag: '"v1"', name: 'Fel' }), /FORBIDDEN/)
  assert.equal(f.writes.length, 2)
  assert.equal((await a.content('project-a-pdf')).file.id, 'project-a-pdf')
  f.rows.get('project-a-pdf').parentReference.id = second.id
  await assert.rejects(a.content('project-a-pdf'), /FORBIDDEN/)
  await assert.rejects(fixture(undefined, id(10), 'GizmoFilpilot').provider.list(null), /FORBIDDEN/)
})

test('list resolves project ancestry and excludes external shortcuts without leaking application credentials', async () => {
  const f = fixture()
  f.rows.set('shortcut', { ...f.rows.get('file'), id: 'shortcut', remoteItem: {} })
  const listing = await f.provider.list('root')
  assert.deepEqual(listing.entries.map(e => e.id), ['folder', 'file'])
  assert.deepEqual(listing.breadcrumbs.map(e => e.id), ['root'])
  assert.equal(JSON.stringify(listing).includes(binding.clientSecret), false)
  await assert.rejects(f.provider.list('outside'), /FORBIDDEN/)
  assert.equal(f.writes.length, 0)
})

test('rename and move keep the same ID; stale writes, root changes and cross-project moves fail before mutation', async () => {
  const f = fixture()
  const renamed = await f.provider.command({ operation: 'rename', id: 'file', name: 'Ändrad.pdf', etag: '"v1"' })
  assert.equal(renamed.entry.id, 'file')
  await assert.rejects(f.provider.command({ operation: 'rename', id: 'file', name: 'Äldre.pdf', etag: '"v1"' }), /CONFLICT/)
  await assert.rejects(f.provider.command({ operation: 'move', id: 'file', parentId: 'outside', etag: '"v2"' }), /FORBIDDEN/)
  await assert.rejects(f.provider.command({ operation: 'rename', id: 'root', name: 'Nytt', etag: '"v1"' }), /FORBIDDEN/)
  await assert.rejects(f.provider.command({ operation: 'move', id: 'folder', parentId: 'folder', etag: '"v1"' }), /INVALID/)
  const moved = await f.provider.command({ operation: 'move', id: 'file', parentId: 'folder', etag: '"v2"' })
  assert.equal(moved.entry.id, 'file')
  assert.deepEqual((await f.provider.list('folder')).entries.map(e => e.id), ['file'])
  assert.equal(f.writes.length, 2)
})

test('a file moved out through Explorer is no longer accessible via its previously known ID', async () => {
  const f = fixture()
  await f.provider.list('root')
  f.rows.get('file').parentReference.id = 'drive-root'
  await assert.rejects(f.provider.content('file'), /FORBIDDEN|NOT_FOUND/)
  await assert.rejects(f.provider.command({ operation: 'delete', id: 'file', etag: '"v1"', confirmed: true }), /FORBIDDEN|NOT_FOUND/)
  assert.equal(f.writes.length, 0)
})

test('a server-side certificate token is used without a client secret or a second auth request', async () => {
  let acquisitions = 0
  const f = fixture({ acquireAccessToken: async () => { acquisitions++; return 'synthetic-access-token' } })
  await f.provider.list('root')
  assert.equal(acquisitions, 1)
  assert.equal(f.calls.some(call => call.url.includes('login.microsoftonline.com')), false)
  const invalid = fixture({ acquireAccessToken: async () => 'invalid token' })
  await assert.rejects(invalid.provider.list('root'), /FILE_LIBRARY_AUTH/)
  assert.equal(invalid.calls.length, 0)
})

test('folder creation and upload preparation never overwrite a namesake or write a customer grant', async () => {
  const f = fixture()
  await f.provider.command({ operation: 'folder', parentId: 'root', name: 'Instruktioner' })
  const result = await f.provider.command({ operation: 'upload', parentId: 'folder', name: 'Bild.png', size: 12, contentType: 'image/png' })
  assert.equal(result.upload.url, `https://${binding.siteHost}/upload/session`)
  assert.deepEqual(f.writes[1][1], { item: { '@microsoft.graph.conflictBehavior': 'fail' } })
  assert.equal(JSON.stringify(f.writes).includes('grant'), false)
  await assert.rejects(f.provider.command({ operation: 'delete', id: 'folder', etag: '"v1"', confirmed: true }), /FOLDER_DELETE/)
  await f.provider.command({ operation: 'delete', id: 'file', etag: '"v1"', confirmed: true })
  assert.equal(f.rows.has('file'), false)
})

test('download uses a scoped item and never forwards the bearer token to preauthenticated URLs', async () => {
  const f = fixture(), content = await f.provider.content('file')
  assert.equal((await new Response(content.stream).arrayBuffer()).byteLength, 3)
  assert.equal(content.file.id, 'file')
  f.setDownload('https://evil.invalid/collect')
  await assert.rejects(f.provider.content('file'), /PROVIDER/)
  assert.equal(f.calls.some(c => c.url.includes('evil.invalid')), false)
  f.setDownload(`https://${binding.siteHost}/download/test`); f.setBytes(new Uint8Array([1, 2]))
  await assert.rejects(async () => new Response((await f.provider.content('file')).stream).arrayBuffer(), /DOWNLOAD/)
})

test('foreign pagination URLs and cyclic pagination fail instead of following arbitrary URLs with credentials', async () => {
  for (const next of ['https://evil.invalid/steal', 'https://graph.microsoft.com/v1.0/drives/other/items/root/children?$skiptoken=x', 'https://graph.microsoft.com/v1.0/drives/drive/items/root/children?$select=id,name,size,eTag,webUrl,lastModifiedDateTime,folder,file,parentReference,remoteItem,deleted,malware&$top=200']) {
    const f = fixture(); f.setNextLink(next)
    await assert.rejects(f.provider.list('root'), /PROVIDER/)
    assert.equal(f.calls.some(call => call.url.includes('evil.invalid') || call.url.includes('/drives/other/')), false)
  }
})

test('throttling and lost authorization do not silently retry mutations', async () => {
  for (const [status, error] of [[429, /BUSY/], [403, /AUTH/], [412, /CONFLICT/]]) {
    const f = fixture(); await f.provider.list('root'); f.setStatus(status)
    await assert.rejects(f.provider.command({ operation: 'rename', id: 'file', name: 'Nytt.pdf', etag: '"v1"' }), error)
    assert.equal(f.writes.length, 0)
  }
})

test('server requires active administrator, explicit binding and exact fictional project; only business-table reads occur', async () => {
  const ctx = { orgId: binding.orgId, userId: binding.userIds[0] }, calls = []
  let title = domain.FILE_PILOT_PROJECT_TITLE, status = 'in_progress', role = 'admin'
  const db = { from(table) {
    assert.ok(['org_members', 'action_cases'].includes(table), `Unexpected table ${table}`)
    const filters = [], query = { select(columns) { calls.push([table, 'read', columns]); return query }, eq(key, value) { filters.push([key, value]); return query }, async maybeSingle() {
      assert.ok(filters.some(([key, value]) => key === 'org_id' && value === ctx.orgId))
      if (table === 'org_members') assert.ok(filters.some(([key, value]) => key === 'is_active' && value === true))
      return { data: table === 'org_members' ? { role } : { id: binding.caseId, title, status }, error: null }
    } }; return query
  } }
  const f = fixture()
  const server = load('../src/lib/action-cases/projectFileLibraryServer.ts', { 'server-only': {}, '@/lib/supabase/admin': { createSupabaseAdminClient: () => db },
    './sharePointPilotConfig': { sharePointPilotBinding: () => binding }, './sharePointFiles': { createSharePointFiles: () => f.provider }, './projectFileLibrary': domain })
  for (const [actor, caseId] of [[{ ...ctx, orgId: id(100) }, binding.caseId], [{ ...ctx, userId: id(100) }, binding.caseId], [ctx, id(100)]]) await assert.rejects(server.projectFileLibrary(actor, caseId), /FORBIDDEN/)
  role = 'inspector'; await assert.rejects(server.projectFileLibrary(ctx, binding.caseId), /FORBIDDEN/); role = 'admin'
  title = 'Gåshaga brygga'; await assert.rejects(server.projectFileLibrary(ctx, binding.caseId), /FORBIDDEN/); title = domain.FILE_PILOT_PROJECT_TITLE
  const library = await server.projectFileLibrary(ctx, binding.caseId)
  assert.equal((await library.list(null)).readOnly, false)
  status = 'completed'
  const closed = await server.projectFileLibrary(ctx, binding.caseId)
  assert.equal((await closed.list(null)).readOnly, true)
  await assert.rejects(closed.command({ operation: 'folder', parentId: 'root', name: 'Test' }), /CLOSED/)
  assert.ok(calls.every(call => call[1] === 'read'))
})

test('hosted actions resolve the actual project from the authorized organization and prohibit deletion', async t => {
  const flag = 'GIZMO_SHAREPOINT_PROJECTS_ENABLED', previous = process.env[flag]
  process.env[flag] = 'true'
  t.after(() => { if (previous === undefined) delete process.env[flag]; else process.env[flag] = previous })
  const ctx = { orgId: binding.orgId, userId: binding.userIds[0] }, seen = []
  const db = { from(table) {
    const filters = new Map(), query = { select() { return query }, eq(key, value) { filters.set(key, value); return query }, async maybeSingle() {
      assert.equal(filters.get('org_id'), ctx.orgId)
      if (table === 'org_members') return { data: { role: 'admin' } }
      const projectId = filters.get('id')
      return { data: [id(10), id(11)].includes(projectId) ? { id: projectId, title: 'Ordinary project', status: projectId === id(10) ? 'in_progress' : 'completed' } : null }
    } }; return query
  } }
  const { caseId: _testCase, ...hosted } = binding
  const f = fixture(undefined, id(10)), server = load('../src/lib/action-cases/projectFileLibraryServer.ts', {
    'server-only': {}, '@/lib/supabase/admin': { createSupabaseAdminClient: () => db },
    './sharePointPilotConfig': { sharePointProjectsBinding: () => ({ ...hosted, mode: 'projects' }) },
    './sharePointFiles': { createSharePointFiles: location => { seen.push(location.projectId); return f.getProvider(location.projectId) } }, './projectFileLibrary': domain,
  })
  await assert.rejects(server.projectFileLibrary({ ...ctx, orgId: id(90) }, id(10)), /FORBIDDEN/)
  await assert.rejects(server.projectFileLibrary({ ...ctx, userId: id(90) }, id(10)), /FORBIDDEN/)
  await assert.rejects(server.projectFileLibrary(ctx, id(99)), /FORBIDDEN/)
  const active = await server.projectFileLibrary(ctx, id(10)), closed = await server.projectFileLibrary(ctx, id(11))
  assert.deepEqual(seen, [id(10), id(11)])
  assert.deepEqual(await active.list(null), { setupRequired: true, readOnly: false })
  assert.deepEqual(await closed.list(null), { setupRequired: true, readOnly: true })
  await assert.rejects(closed.command({ operation: 'initialize' }), /CLOSED/)
  await assert.rejects(active.command({ operation: 'initialize', projectId: id(11) }), /INVALID/)
  await active.command({ operation: 'initialize' })
  const listing = await active.list(null)
  assert.equal(listing.canDelete, false)
  await assert.rejects(active.command({ operation: 'delete', id: listing.folder.id, etag: '"v1"', confirmed: true }), /DELETE_DISABLED/)
  assert.equal(f.writes.length, 1)
})

test('API bounds input, enforces origin and does not expose provider errors or cross-project selectors', async () => {
  const calls = [], library = { list: async folder => ({ folder }), command: async body => { calls.push(body); domain.libraryCommand(body); return { ok: true } }, content: async () => ({ stream: new ReadableStream({ start(c) { c.enqueue(new Uint8Array([1, 2, 3])); c.close() } }), file: { name: 'Test.pdf', contentType: 'application/pdf', size: 3 } }) }
  const route = load('../src/app/api/action-cases/[caseId]/file-library/route.ts', {
    'next/server': { NextResponse: { json: (body, options) => json(body, options.status, options.headers) } },
    '@/lib/action-cases/customerOffersHttp': { customerOfferContext: async () => ({ orgId: binding.orgId, userId: id(3) }) },
    '@/lib/action-cases/projectFileLibraryServer': { projectFileLibrary: async () => library },
  })
  const context = { params: Promise.resolve({ caseId: binding.caseId }) }, base = `https://hushub.se/api/action-cases/${binding.caseId}/file-library`
  const post = (body, headers = {}) => route.POST(new Request(base, { method: 'POST', headers: { origin: 'https://hushub.se', 'content-type': 'application/json', ...headers }, body }), context)
  assert.equal((await post('{}', { origin: 'https://evil.invalid' })).status, 403)
  assert.equal((await post('x'.repeat(16001))).status, 400)
  assert.equal((await post('{')).status, 400)
  assert.equal((await post(JSON.stringify({ operation: 'folder', parentId: 'root', name: 'Test', shared: true }))).status, 400)
  assert.equal((await post(JSON.stringify({ operation: 'folder', parentId: 'root', name: 'Test' }))).status, 200)
  const preview = await route.GET(new Request(base + '?file=file'), context)
  assert.equal(preview.headers.get('cache-control'), 'private, no-store')
  assert.equal(preview.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(preview.headers.get('content-type'), 'application/pdf')
  assert.match(preview.headers.get('content-disposition'), /^inline;/)
  assert.match(preview.headers.get('content-security-policy'), /sandbox/)
  const download = await route.GET(new Request(base + '?file=file&download=1'), context)
  assert.match(download.headers.get('content-disposition'), /^attachment;/)
  assert.deepEqual(await download.bytes(), await preview.bytes())
})
