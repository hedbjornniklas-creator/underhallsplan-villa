import 'server-only'
import { libraryCommand, libraryId, sortedLibraryEntries, PROJECT_FILE_MAX_BYTES, type LibraryCommand, type LibraryEntry } from './projectFileLibrary'
import type { SharePointPilotBinding } from './sharePointPilotConfig'

type DriveItem = {
  id: string; name: string; size?: number; eTag?: string; webUrl?: string; lastModifiedDateTime?: string
  folder?: { childCount: number }; file?: { mimeType: string }; remoteItem?: unknown; deleted?: unknown
  parentReference?: { id?: string; driveId?: string }; malware?: unknown
}
const GRAPH = 'https://graph.microsoft.com/v1.0'
const SELECT = 'id,name,size,eTag,webUrl,lastModifiedDateTime,folder,file,parentReference,remoteItem,deleted,malware'
const fail = (code: string): never => { throw new Error(code) }
export function trustedSharePointUrl(value: unknown, host: string) {
  if (typeof value !== 'string') return fail('FILE_LIBRARY_PROVIDER')
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.hostname !== host || url.port || url.username || url.password) return fail('FILE_LIBRARY_PROVIDER')
  return url.href
}
type SharePointLocation = Pick<SharePointPilotBinding, 'tenantId' | 'clientId' | 'siteId' | 'siteHost' | 'driveId' | 'rootId'> & { projectId?: string }
type SharePointCredential = { clientSecret: string } | { acquireAccessToken: () => Promise<string> }
export function createSharePointFiles(binding: SharePointLocation & SharePointCredential, deps: { fetch?: typeof fetch } = {}) {
  const transport = deps.fetch ?? fetch
  if (binding.projectId !== undefined && !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(binding.projectId)) return fail('FILE_LIBRARY_INVALID')
  const projectFolder = binding.projectId ? `projekt-${binding.projectId.toLowerCase()}` : null
  let token: string | null = null, verified = false
  async function accessToken() {
    if (token) return token
    if ('acquireAccessToken' in binding) {
      const acquired = await binding.acquireAccessToken()
      if (!acquired || /\s/.test(acquired)) return fail('FILE_LIBRARY_AUTH')
      token = acquired
      return token
    }
    const response = await transport(`https://login.microsoftonline.com/${binding.tenantId}/oauth2/v2.0/token`, {
      method: 'POST', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(20000),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: binding.clientId, client_secret: binding.clientSecret, grant_type: 'client_credentials', scope: 'https://graph.microsoft.com/.default' }),
    })
    if (!response.ok) return fail('FILE_LIBRARY_AUTH')
    const body = await response.json()
    if (typeof body.access_token !== 'string' || body.token_type?.toLowerCase() !== 'bearer') return fail('FILE_LIBRARY_AUTH')
    token = body.access_token
    return token!
  }
  async function request(path: string, init: RequestInit = {}) {
    const url = path.startsWith(GRAPH + '/') ? path : GRAPH + path
    if (new URL(url).origin !== 'https://graph.microsoft.com' || !url.startsWith(GRAPH + '/')) return fail('FILE_LIBRARY_PROVIDER')
    const response = await transport(url, { ...init, cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(30000),
      headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json', ...init.headers } })
    if (response.status === 401 || response.status === 403) return fail('FILE_LIBRARY_AUTH')
    if (response.status === 404) return fail('FILE_LIBRARY_NOT_FOUND')
    if (response.status === 409 || response.status === 412) return fail('FILE_LIBRARY_CONFLICT')
    if (response.status === 429 || response.status === 503) return fail('FILE_LIBRARY_BUSY')
    if (!response.ok && response.status !== 302) return fail('FILE_LIBRARY_PROVIDER')
    return response
  }
  const itemPath = (id: string) => `/drives/${encodeURIComponent(binding.driveId)}/items/${encodeURIComponent(libraryId(id))}`
  function checkedItem(result: DriveItem, id: string): DriveItem {
    if (result.id !== id || !result.name || result.remoteItem || result.deleted || result.malware
      || (result.parentReference?.driveId && result.parentReference.driveId !== binding.driveId)) return fail('FILE_LIBRARY_FORBIDDEN')
    trustedSharePointUrl(result.webUrl, binding.siteHost)
    return result
  }
  async function item(id: string): Promise<DriveItem> {
    return checkedItem(await (await request(`${itemPath(id)}?$select=${SELECT}`)).json(), id)
  }
  async function verify() {
    if (verified) return
    const site = await (await request(`/sites/${encodeURIComponent(binding.siteId)}?$select=id,webUrl`)).json()
    const drive = await (await request(`/drives/${encodeURIComponent(binding.driveId)}?$select=id,webUrl,driveType`)).json()
    const siteUrl = trustedSharePointUrl(site.webUrl, binding.siteHost).replace(/\/$/, '')
    if (site.id !== binding.siteId || drive.id !== binding.driveId || drive.driveType !== 'documentLibrary'
      || new URL(siteUrl).pathname.toLowerCase() !== (projectFolder ? '/sites/gizmoprojektfiler' : '/sites/gizmofilpilot')
      || !trustedSharePointUrl(drive.webUrl, binding.siteHost).startsWith(siteUrl + '/')) return fail('FILE_LIBRARY_FORBIDDEN')
    const root = await item(binding.rootId)
    const driveUrl = trustedSharePointUrl(drive.webUrl, binding.siteHost).replace(/\/$/, '')
    const rootUrl = trustedSharePointUrl(root.webUrl, binding.siteHost).replace(/\/$/, '')
    if (!root.folder || (rootUrl !== driveUrl && !rootUrl.startsWith(driveUrl + '/'))) return fail('FILE_LIBRARY_FORBIDDEN')
    verified = true
  }

  function verifyProjectFolder(row: DriveItem) {
    if (!row.folder || row.name !== projectFolder || row.parentReference?.id !== binding.rootId || row.parentReference.driveId !== binding.driveId) return fail('FILE_LIBRARY_FORBIDDEN')
    return row
  }
  async function projectRoot() {
    await verify()
    if (!projectFolder) return null
    try {
      const row = await (await request(`${itemPath(binding.rootId)}:/${encodeURIComponent(projectFolder)}?$select=${SELECT}`)).json() as DriveItem
      return verifyProjectFolder(checkedItem(row, libraryId(row.id)))
    } catch (error) {
      if (error instanceof Error && error.message === 'FILE_LIBRARY_NOT_FOUND') return null
      throw error
    }
  }
  async function initialize() {
    if (!projectFolder) return fail('FILE_LIBRARY_FORBIDDEN')
    if (await projectRoot()) return
    try {
      await request(`${itemPath(binding.rootId)}/children`, { method: 'POST', body: JSON.stringify({ name: projectFolder, folder: {}, '@microsoft.graph.conflictBehavior': 'fail' }) })
    } catch (error) {
      if (!(error instanceof Error) || error.message !== 'FILE_LIBRARY_CONFLICT') throw error
    }
    if (!await projectRoot()) return fail('FILE_LIBRARY_PROVIDER')
  }
  // Resolve ancestry for every operation: a known ID may have moved outside the pilot since the last read.
  async function scoped(id: string | null): Promise<DriveItem[]> {
    const root = await projectRoot()
    if (projectFolder && !root) return fail('FILE_LIBRARY_UNINITIALIZED')
    const rootId = root?.id ?? binding.rootId
    const chain: DriveItem[] = [], seen = new Set<string>()
    let current = libraryId(id ?? rootId)
    for (let depth = 0; depth < 40; depth++) {
      if (seen.has(current)) return fail('FILE_LIBRARY_FORBIDDEN')
      seen.add(current)
      const entry = await item(current)
      chain.unshift(entry)
      if (entry.id === rootId) {
        if (projectFolder) verifyProjectFolder(entry)
        return chain
      }
      if (entry.id === binding.rootId) return fail('FILE_LIBRARY_FORBIDDEN')
      if (!entry.parentReference?.id) return fail('FILE_LIBRARY_FORBIDDEN')
      current = entry.parentReference.id
    }
    return fail('FILE_LIBRARY_FORBIDDEN')
  }
  function view(row: DriveItem): LibraryEntry {
    return { id: row.id, name: row.name, kind: row.folder ? 'folder' : 'file', size: row.size ?? 0,
      contentType: row.file?.mimeType ?? '', etag: row.eTag ?? '', webUrl: trustedSharePointUrl(row.webUrl, binding.siteHost), modifiedAt: row.lastModifiedDateTime ?? '' }
  }
  async function list(id: string | null) {
    const chain = await scoped(id), folder = chain.at(-1)!, folderId = folder.id
    if (!folder.folder) return fail('FILE_LIBRARY_INVALID')
    const entries = new Map<string, LibraryEntry>()
    let next = `${GRAPH}${itemPath(folderId)}/children?$select=${SELECT}&$top=200`
    const visited = new Set<string>()
    while (next) {
      if (!next.startsWith(`${GRAPH}${itemPath(folderId)}/children?`) || visited.has(next) || visited.size >= 25) return fail('FILE_LIBRARY_PROVIDER')
      visited.add(next)
      const page = await (await request(next)).json()
      if (!Array.isArray(page.value)) return fail('FILE_LIBRARY_PROVIDER')
      for (const row of page.value as DriveItem[]) {
        if (row.remoteItem || row.deleted || row.malware || row.parentReference?.id !== folderId || row.parentReference.driveId !== binding.driveId) continue
        libraryId(row.id)
        entries.set(row.id, view(row))
      }
      next = page['@odata.nextLink'] ?? ''
    }
    return { folder: view(folder), breadcrumbs: chain.map(view), entries: sortedLibraryEntries([...entries.values()]), checkedAt: new Date().toISOString() }
  }
  async function command(data: LibraryCommand) {
    const action = libraryCommand(data)
    if (action.operation === 'folder' || action.operation === 'upload') {
      const parent = (await scoped(action.parentId)).at(-1)!
      if (!parent.folder) return fail('FILE_LIBRARY_INVALID')
      if (action.operation === 'folder') {
        const row = await (await request(`${itemPath(parent.id)}/children`, { method: 'POST', body: JSON.stringify({ name: action.name, folder: {}, '@microsoft.graph.conflictBehavior': 'fail' }) })).json()
        return { entry: view(row) }
      }
      const session = await (await request(`${itemPath(parent.id)}:/${encodeURIComponent(action.name)}:/createUploadSession`, {
        method: 'POST', body: JSON.stringify({ item: { '@microsoft.graph.conflictBehavior': 'fail' } }),
      })).json()
      return { upload: { url: trustedSharePointUrl(session.uploadUrl, binding.siteHost), expiresAt: session.expirationDateTime } }
    }
    const chain = await scoped(action.id), target = chain.at(-1)!
    if (chain.length === 1) return fail('FILE_LIBRARY_FORBIDDEN')
    if (!target.eTag || target.eTag !== action.etag) return fail('FILE_LIBRARY_CONFLICT')
    if (action.operation === 'delete') {
      // The pilot never recursively deletes folders or alters shared/contract originals.
      if (target.folder) return fail('FILE_LIBRARY_FOLDER_DELETE')
      await request(itemPath(target.id), { method: 'DELETE', headers: { 'If-Match': action.etag } })
      return { deleted: target.id }
    }
    if (action.operation === 'move') {
      const parents = await scoped(action.parentId)
      if (!parents.at(-1)!.folder || parents.some(parent => parent.id === target.id)) return fail('FILE_LIBRARY_INVALID')
    }
    const body = action.operation === 'rename' ? { name: action.name } : { parentReference: { id: action.parentId } }
    const result = await request(itemPath(target.id), { method: 'PATCH', headers: { 'If-Match': action.etag }, body: JSON.stringify({ ...body, '@microsoft.graph.conflictBehavior': 'fail' }) })
    return { entry: view(await result.json()) }
  }
  async function content(id: string) {
    const row = (await scoped(id)).at(-1)!
    if (!row.file || !row.size || row.size > PROJECT_FILE_MAX_BYTES) return fail('FILE_LIBRARY_UPLOAD')
    let response = await request(`${itemPath(id)}/content`)
    if (response.status === 302) {
      const downloadUrl = trustedSharePointUrl(response.headers.get('location'), binding.siteHost)
      // A preauthenticated download URL must never receive the application's bearer token.
      response = await transport(downloadUrl, { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(30000) })
    }
    if (!response.ok || !response.body) return fail('FILE_LIBRARY_PROVIDER')
    const reader = response.body.getReader()
    let size = 0
    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const part = await reader.read()
          if (part.done) {
            if (size !== row.size) throw new Error('FILE_LIBRARY_CONFLICT')
            controller.close(); return
          }
          size += part.value.byteLength
          if (size > PROJECT_FILE_MAX_BYTES || size > row.size!) throw new Error('FILE_LIBRARY_UPLOAD')
          controller.enqueue(part.value)
        } catch { await reader.cancel(); controller.error(new Error('FILE_LIBRARY_DOWNLOAD')) }
      },
      cancel(reason) { return reader.cancel(reason) },
    })
    return { file: view(row), stream }
  }
  return { list, command, content, initialize }
}
