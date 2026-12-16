import { change, initialLedger, type Ledger, type Command } from './time'

type Write = { command: Command; revision: number; projectIds: string[] }

export class TimeRequestError extends Error {
  reload: boolean

  constructor(message: string, reload = true) {
    super(message)
    this.reload = reload
  }
}

async function serverTime(scope: string, write?: Write): Promise<Ledger> {
  try {
    const response = await fetch('/api/gizmo-mobil/tid', {
      method: write ? 'POST' : 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { 'X-Gizmo-Time-Scope': scope, 'Content-Type': 'application/json' },
      body: write && JSON.stringify({ revision: write.revision, command: write.command }),
    })
    const result = await response.json()
    if (!response.ok) throw new TimeRequestError(result.error, ![400, 422].includes(response.status))
    if (!result.ledger) throw new Error()
    return result.ledger
  } catch (error) {
    if (error instanceof TimeRequestError) throw error
    throw new TimeRequestError('Ingen bekräftelse från Gizmo. Kontrollera anslutningen och ladda om för att se sparade tider.')
  }
}

function openDatabase() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('gizmo-mobile-time', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('ledgers')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve(request.result)
  })
}

export async function transact(scope: string, demo: boolean, write?: Write) {
  // Server failures must never fall back to local entries or a previous test profile.
  if (!demo) return serverTime(scope, write)
  if (!scope.startsWith('demo:')) throw new Error('Ogiltigt demoläge.')

  // Check and write in the same transaction, including across tabs.
  const db = await openDatabase()
  try {
    return await new Promise<Ledger>((resolve, reject) => {
      const transaction = db.transaction('ledgers', 'readwrite')
      const store = transaction.objectStore('ledgers')
      const request = store.get(scope)
      let result: Ledger
      transaction.onabort = () => reject(transaction.error)
      transaction.oncomplete = () => resolve(result)
      request.onsuccess = () => {
        try {
          const now = Date.now()
          const ledger: Ledger = request.result ?? initialLedger(true, now)
          if (write && ledger.revision !== write.revision) {
            throw new Error('Tiden har ändrats i ett annat fönster. Ladda om sidan.')
          }
          result = write ? change(ledger, write.command, write.projectIds, now) : ledger
          if (write || !request.result) store.put(result, scope)
        } catch (error) {
          reject(error)
          transaction.abort()
        }
      }
    })
  } finally {
    db.close()
  }
}
