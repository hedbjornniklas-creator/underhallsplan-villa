export type NativeFolder = { id: string; parent_id: string | null; name: string }
export type NativeFilePlacement = { attachment_id: string; folder_id: string | null; drawing_number: string | null; revision: string | null; is_current: boolean }
export type NativeFileIndex = { folders: NativeFolder[]; files: NativeFilePlacement[] }
export type NativeFileCommand =
  | { kind: 'create' | 'rename'; folderId: string | null; name: string }
  | { kind: 'remove-empty'; folderId: string }
  | { kind: 'move'; attachmentId: string; folderId: string | null }
  | { kind: 'drawing'; attachmentId: string; drawingNumber: string; revision: string; isCurrent: boolean; expectedCurrentId: string | null }

export function nativeFileId(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)) throw new Error('NATIVE_FILES_INVALID')
  return value.toLowerCase()
}
const nullableId = (value: unknown) => value === null ? null : nativeFileId(value)
function label(value: unknown, limit: number) {
  if (typeof value !== 'string' || value.length > limit || /[\r\n\t]/.test(value)) throw new Error('NATIVE_FILES_INVALID')
  return value.trim()
}
export function nativeFileCommand(body: Record<string, unknown>): NativeFileCommand {
  switch (body.kind) {
    case 'create': case 'rename': {
      const name = label(body.name, 100)
      if (!name || name === '.' || name === '..' || /[\\/]/.test(name)) throw new Error('NATIVE_FILES_INVALID')
      return { kind: body.kind, folderId: body.kind === 'rename' ? nativeFileId(body.folderId) : nullableId(body.folderId), name }
    }
    case 'remove-empty': return { kind: body.kind, folderId: nativeFileId(body.folderId) }
    case 'move': return { kind: body.kind, attachmentId: nativeFileId(body.attachmentId), folderId: nullableId(body.folderId) }
    case 'drawing': {
      const drawingNumber = label(body.drawingNumber, 80), revision = label(body.revision, 40)
      if (typeof body.isCurrent !== 'boolean' || (!drawingNumber && (revision || body.isCurrent))) throw new Error('NATIVE_FILES_INVALID')
      return { kind: body.kind, attachmentId: nativeFileId(body.attachmentId), drawingNumber, revision, isCurrent: body.isCurrent, expectedCurrentId: nullableId(body.expectedCurrentId) }
    }
    default: throw new Error('NATIVE_FILES_INVALID')
  }
}

export function nativeFolderTrail(folders: ReadonlyMap<string, NativeFolder>, folderId: string | null) {
  const trail: NativeFolder[] = [], seen = new Set<string>()
  while (folderId && !seen.has(folderId)) {
    seen.add(folderId)
    const folder = folders.get(folderId)
    if (!folder) break
    trail.unshift(folder)
    folderId = folder.parent_id
  }
  return trail
}

export const drawingKey = (name: string) => name.trim().toLowerCase()
