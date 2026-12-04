import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import ts from 'typescript'

const run = promisify(execFile)
const GRAPH = 'https://graph.microsoft.com/v1.0'
const SITE_PATH = '/sites/GizmoFilpilot'
const TEST_FILE = 'Gizmo-SharePoint-filprov-20261203.txt'
const ACCEPTANCE_FILES = ['Gizmo-test-ritning-20261204.pdf', 'Gizmo-test-bild-20261204.jpg']
const CASE_ID = '00000000-0000-4000-8000-000000000099'
const route = `/api/action-cases/${CASE_ID}/file-library`

async function load(path, imports = {}) {
  const loaded = { exports: {} }
  const source = await readFile(new URL(path, import.meta.url), 'utf8')
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  new Function('require', 'module', 'exports', code)(name => {
    if (!Object.hasOwn(imports, name)) throw Error('Unexpected live preview dependency')
    return imports[name]
  }, loaded, loaded.exports)
  return loaded.exports
}

export async function createGizmoSharePointLivePreview(env = process.env) {
  const { GIZMO_LIVE_TENANT: tenantId, GIZMO_LIVE_APP: clientId, GIZMO_LIVE_SITE: siteId, GIZMO_LIVE_CERT: thumbprint } = env
  const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
  const [siteHost, collectionId, webId, extra] = (siteId ?? '').split(',')
  if (process.platform !== 'win32' || env.VERCEL || extra !== undefined || ![tenantId, clientId, collectionId, webId].every(value => uuid.test(value ?? ''))
    || !/^[a-z0-9-]+\.sharepoint\.com$/.test(siteHost) || !/^[0-9a-f]{40}$/i.test(thumbprint ?? '')) throw Error('Live Windows pilot configuration is invalid')
  const domain = await load('../../src/lib/action-cases/projectFileLibrary.ts')
  const { createSharePointFiles, trustedSharePointUrl } = await load('../../src/lib/action-cases/sharePointFiles.ts', { 'server-only': {}, './projectFileLibrary': domain })
  const acceptance = env.GIZMO_LIVE_ACCEPTANCE_DIR
  const allowed = new Map(await Promise.all((acceptance ? ACCEPTANCE_FILES : [TEST_FILE]).map(async name => {
    const bytes = await readFile(acceptance ? resolve(acceptance, name) : new URL(`../../test/fixtures/${name}`, import.meta.url))
    const metadata = domain.libraryUpload(name, bytes.length, '')
    return [name, metadata]
  })))
  let token, expiry = 0
  async function acquireAccessToken() {
    if (token && Date.now() < expiry) return token
    try {
      const { stdout } = await run(resolve(env.SystemRoot || 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe'),
        ['-NoProfile', '-NonInteractive', '-File', resolve('scripts/windows-sharepoint-pilot-token.ps1'), '-TenantId', tenantId, '-ClientId', clientId, '-Thumbprint', thumbprint],
        { windowsHide: true, timeout: 30000, maxBuffer: 128 * 1024 })
      const result = JSON.parse(stdout)
      if (typeof result.token !== 'string' || !result.token || !Number.isSafeInteger(result.expiresIn) || result.expiresIn < 60) throw Error()
      token = result.token
      expiry = Date.now() + Math.min(result.expiresIn - 45, 600) * 1000
      return token
    } catch (failure) {
      const code = String(failure?.stderr ?? '').match(/(?:AADSTS[0-9]{4,8}|(?:certificate|signature|token-exchange) \([A-Za-z]+\))/g)?.join(' / ')
      throw Error(`Local certificate login failed${code ? ` (${code})` : ''}`)
    }
  }

  async function graphRead(path) {
    const response = await fetch(GRAPH + path, { redirect: 'error', signal: AbortSignal.timeout(20000), headers: { Authorization: `Bearer ${await acquireAccessToken()}` } })
    if (!response.ok) throw Error(`Pilot discovery read returned HTTP ${response.status}`)
    return response.json()
  }
  const site = await graphRead(`/sites/${encodeURIComponent(siteId)}?$select=id,webUrl`)
  const siteUrl = `https://${siteHost}${SITE_PATH}`
  if (site.id !== siteId || trustedSharePointUrl(site.webUrl, siteHost).replace(/\/$/, '') !== siteUrl) throw Error('Unexpected pilot site')
  const drive = await graphRead(`/sites/${encodeURIComponent(siteId)}/drive?$select=id,webUrl,driveType`)
  if (drive.driveType !== 'documentLibrary' || !trustedSharePointUrl(drive.webUrl, siteHost).startsWith(siteUrl + '/')) throw Error('Unexpected pilot drive')
  const root = await graphRead(`/drives/${encodeURIComponent(domain.libraryId(drive.id))}/root?$select=id,folder,webUrl`)
  if (!root.folder || !trustedSharePointUrl(root.webUrl, siteHost).startsWith(siteUrl + '/')) throw Error('Unexpected pilot root')
  const binding = { tenantId, clientId, siteId, siteHost, driveId: drive.id, rootId: domain.libraryId(root.id), acquireAccessToken }
  const transport = async (target, options) => {
    const response = await fetch(target, options)
    const url = new URL(target)
    if (url.origin === new URL(GRAPH).origin && url.pathname.endsWith('/createUploadSession')) {
      const body = await response.clone().json().catch(() => ({}))
      const detail = response.ok ? (typeof body.uploadUrl === 'string' ? new URL(body.uploadUrl).hostname : '') : body.error?.code
      const message = !response.ok && typeof body.error?.message === 'string'
        ? body.error.message.replace(/https?:\/\/\S+/gi, '[URL]').replace(/[\r\n]/g, ' ').slice(0, 180) : ''
      console.log(`SharePoint upload session: HTTP ${response.status}${typeof detail === 'string' && /^[a-z0-9._-]+$/i.test(detail) ? ` (${detail})` : ''}${message ? ` ${message}` : ''}`)
    }
    return response
  }
  const getLibrary = () => createSharePointFiles(binding, { fetch: transport })
  await getLibrary().list(binding.rootId)

  function send(response, status, data) {
    response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
    response.end(JSON.stringify(data))
  }
  return {
    siteHost,
    async handle(request, response, url) {
      if (url.pathname !== route) return false
      try {
        const library = getLibrary()
        if (request.method === 'POST') {
          if (request.headers.origin !== url.origin || request.headers['content-type'] !== 'application/json') throw Error('FILE_LIBRARY_FORBIDDEN')
          const parts = []
          let length = 0
          for await (const part of request) {
            length += part.length
            if (length > 16000) throw Error('FILE_LIBRARY_INVALID')
            parts.push(part)
          }
          const action = domain.libraryCommand(JSON.parse(Buffer.concat(parts).toString('utf8')))
          const fixture = allowed.get(action.name)
          if (action.operation !== 'upload' || !fixture || action.parentId !== binding.rootId || action.size !== fixture.size) throw Error('FILE_LIBRARY_FORBIDDEN')
          send(response, 200, await library.command(action))
        } else if (request.method === 'GET') {
          const listing = await library.list(binding.rootId)
          const entries = listing.entries.filter(item => item.kind === 'file' && allowed.has(item.name))
          if (url.searchParams.has('file')) {
            const fileId = url.searchParams.get('file')
            if (!entries.some(item => item.id === fileId)) throw Error('FILE_LIBRARY_FORBIDDEN')
            const { file, stream } = await library.content(fileId)
            const fixture = allowed.get(file.name)
            if (!fixture || file.size !== fixture.size) throw Error('FILE_LIBRARY_FORBIDDEN')
            const inline = /^(image\/jpeg|application\/pdf)$/.test(file.contentType) && !url.searchParams.has('download')
            response.writeHead(200, {
              'Content-Type': inline ? file.contentType : 'application/octet-stream',
              'Content-Length': file.size,
              'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${file.name}"`,
              'Content-Security-Policy': "default-src 'none'; sandbox",
            })
            await pipeline(Readable.fromWeb(stream), response)
          } else {
            const folder = url.searchParams.get('folder')
            if (folder && folder !== binding.rootId) throw Error('FILE_LIBRARY_FORBIDDEN')
            send(response, 200, { ...listing, entries, readOnly: !acceptance && entries.length > 0 })
          }
        } else send(response, 405, { error: 'Metoden tillats inte.' })
      } catch (failure) {
        if (response.headersSent) { response.destroy(); return true }
        const known = typeof failure?.message === 'string' && /^FILE_LIBRARY_[A-Z_]+$/.test(failure.message) ? failure.message : 'FILE_LIBRARY_PROVIDER'
        console.error(`Pilot operation: ${known}`)
        const error = known === 'FILE_LIBRARY_CONFLICT'
          ? 'Filen har ändrats eller namnet används redan. Uppdatera listan innan du försöker igen.'
          : `Testet stoppades (${known}).`
        send(response, known === 'FILE_LIBRARY_FORBIDDEN' ? 403 : 409, { error })
      }
      return true
    },
  }
}
