import type { Command, Work } from './time'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const workKeys = ['projectId', 'task']

function invalid(): never {
  throw new Error('GIZMO_TIME_INVALID')
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid()
  const proto = Object.getPrototypeOf(value)
  if (proto !== Object.prototype && proto !== null) invalid()
  return value as Record<string, unknown>
}

function fields(value: Record<string, unknown>, required: string[], optional: string[] = []) {
  if (!required.every(key => Object.hasOwn(value, key))) invalid()
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string' || (!required.includes(key) && !optional.includes(key))) invalid()
  }
}

function uuid(value: unknown) {
  if (typeof value !== 'string' || !UUID.test(value)) invalid()
  return value
}

function day(value: unknown) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) invalid()
  const stamp = Date.parse(value)
  if (!Number.isFinite(stamp) || new Date(stamp).toISOString().slice(0, 10) !== value) invalid()
  return value
}

function integer(value: unknown, min: number, max: number) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) invalid()
  return value
}

function work({ projectId, task }: Record<string, unknown>): Work {
  if (typeof task !== 'string' || !task || task.length > 80 || task !== task.trim() || /\p{Cc}/u.test(task)) invalid()
  return { projectId: uuid(projectId), task }
}

// Only accept client input. The authenticated context and change() supply ownership,
// project access, timestamps, entry IDs and source. Reopening is demo-only.
function parseCommand(value: unknown): Command {
  const input = record(value)
  const kind = input.kind
  switch (kind) {
    case 'start':
    case 'choose': {
      fields(input, ['kind', 'work'])
      const selection = record(input.work)
      fields(selection, workKeys)
      return { kind, work: work(selection) }
    }
    case 'stop':
    case 'resume':
    case 'discard':
      fields(input, ['kind'])
      return { kind }
    case 'remove':
      fields(input, ['kind', 'id'])
      return { kind, id: uuid(input.id) }
    case 'submit':
      fields(input, ['kind', 'day'])
      return { kind, day: day(input.day) }
    case 'save': {
      fields(input, ['kind', 'period'], ['editId', 'fromTimer'])
      const p = record(input.period)
      fields(p, [...workKeys, 'day', 'start', 'end', 'pause'])
      const command: Extract<Command, { kind: 'save' }> = {
        kind,
        period: {
          ...work(p),
          day: day(p.day),
          start: integer(p.start, 0, 1439),
          end: integer(p.end, 1, 1440),
          pause: integer(p.pause, 0, 1439),
        },
      }
      if (Object.hasOwn(input, 'editId')) command.editId = uuid(input.editId)
      if (Object.hasOwn(input, 'fromTimer')) {
        if (typeof input.fromTimer !== 'boolean' || (input.fromTimer && command.editId)) invalid()
        command.fromTimer = input.fromTimer
      }
      return command
    }
    default:
      return invalid()
  }
}

export function parseWrite(input: unknown): { revision: number; command: Command } {
  const body = record(input)
  fields(body, ['revision', 'command'])
  const revision = integer(body.revision, 0, Number.MAX_SAFE_INTEGER - 1)
  return { revision, command: parseCommand(body.command) }
}
