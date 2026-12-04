export const PROJECT_FILE_MAX_BYTES = 25 * 1024 * 1024
export const PROJECT_FILE_CHUNK_BYTES = 10 * 320 * 1024
export const FILE_PILOT_PROJECT_TITLE = 'TEST - Gizmo projektfiler'
export type LibraryEntry = {
  id: string; name: string; kind: 'folder' | 'file'; size: number
  contentType: string; modifiedAt: string; etag: string; webUrl: string
}
export type LibraryListing = {
  folder: LibraryEntry; breadcrumbs: LibraryEntry[]; entries: LibraryEntry[]
  readOnly: boolean; checkedAt: string; canDelete?: boolean
}
export type LibrarySetup = { setupRequired: true; readOnly: boolean }
export type LibraryCommand =
  | { operation: 'folder'; parentId: string; name: string }
  | { operation: 'rename'; id: string; name: string; etag: string }
  | { operation: 'move'; id: string; parentId: string; etag: string }
  | { operation: 'delete'; id: string; etag: string; confirmed: true }
  | { operation: 'upload'; parentId: string; name: string; size: number; contentType: string }

export function libraryId(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9!_-]{1,200}$/.test(value)) throw new Error('FILE_LIBRARY_INVALID')
  return value
}
export function libraryName(value: unknown): string {
  if (typeof value !== 'string' || value !== value.trim() || !value || value.length > 180
    || /[\u0000-\u001f\u007f"*:<>?\/\\|]/.test(value) || /[. ]$/.test(value)
    || /^\.|^~\$|^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(value)) throw new Error('FILE_LIBRARY_NAME')
  return value
}
const allowedTypes: Record<string, string[]> = {
  pdf: ['application/pdf'], jpg: ['image/jpeg'], jpeg: ['image/jpeg'], png: ['image/png'], webp: ['image/webp'],
  heic: ['image/heic'], heif: ['image/heif'], txt: ['text/plain'], doc: ['application/msword'],
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  xls: ['application/vnd.ms-excel'], xlsx: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
}
export function libraryUpload(name: unknown, size: unknown, type: unknown) {
  const fileName = libraryName(name), extension = fileName.split('.').at(-1)!.toLowerCase()
  const types = Object.hasOwn(allowedTypes, extension) ? allowedTypes[extension] : undefined
  if (!types || typeof size !== 'number' || !Number.isSafeInteger(size) || size <= 0 || size > PROJECT_FILE_MAX_BYTES
    || typeof type !== 'string' || (type && type !== 'application/octet-stream' && !types.includes(type.split(';')[0].toLowerCase()))) throw new Error('FILE_LIBRARY_UPLOAD')
  return { name: fileName, size, contentType: types[0] }
}
export function libraryCommand(value: Record<string, unknown>): LibraryCommand {
  const operation = value.operation
  const keys: Record<string, string[]> = {
    folder: ['operation', 'parentId', 'name'], rename: ['operation', 'id', 'name', 'etag'],
    move: ['operation', 'id', 'parentId', 'etag'], delete: ['operation', 'id', 'etag', 'confirmed'],
    upload: ['operation', 'parentId', 'name', 'size', 'contentType'],
  }
  if (typeof operation !== 'string' || !Object.hasOwn(keys, operation) || Object.keys(value).some(key => !keys[operation].includes(key))) throw new Error('FILE_LIBRARY_INVALID')
  if (operation === 'upload') return { operation, parentId: libraryId(value.parentId), ...libraryUpload(value.name, value.size, value.contentType) }
  if (operation === 'folder') return { operation, parentId: libraryId(value.parentId), name: libraryName(value.name) }
  const id = libraryId(value.id)
  if (typeof value.etag !== 'string' || !value.etag || value.etag.length > 400 || /[\r\n]/.test(value.etag)) throw new Error('FILE_LIBRARY_INVALID')
  const etag = value.etag
  if (operation === 'rename') return { operation, id, etag, name: libraryName(value.name) }
  if (operation === 'move') return { operation, id, etag, parentId: libraryId(value.parentId) }
  if (value.confirmed !== true) throw new Error('FILE_LIBRARY_CONFIRM')
  return { operation: 'delete', id, etag, confirmed: true }
}
export function sortedLibraryEntries(entries: LibraryEntry[]) {
  return [...entries].sort((a, b) => Number(b.kind === 'folder') - Number(a.kind === 'folder') || a.name.localeCompare(b.name, 'sv', { numeric: true }) || a.id.localeCompare(b.id))
}
