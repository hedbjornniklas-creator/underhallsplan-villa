export const maxTaskMessageFiles = 20
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function taskMessageFileIds(value: unknown): string[] | null {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > maxTaskMessageFiles ||
      value.some(id => typeof id !== 'string' || !idPattern.test(id))) return null
  const ids = value.map(id => id.toLowerCase())
  return new Set(ids).size === ids.length ? ids : null
}

export function taskEventFileIds(type: string, value: unknown) {
  if (!value || typeof value !== 'object') return []
  const metadata = value as Record<string, unknown>
  if (type === 'comment') return taskMessageFileIds(metadata.taskMessageAttachmentIds) ?? []
  if (type === 'attachment_added') return taskMessageFileIds([metadata.attachmentId]) ?? []
  return []
}
