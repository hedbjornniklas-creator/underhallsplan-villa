import { change, initialLedger, type Ledger, type Command } from './time'

function openDatabase() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('gizmo-mobile-time', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('ledgers')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve(request.result)
  })
}

// Check and write in the same transaction. Two tabs starting a clock at
// the same instant must never create two timers or overwrite each other.
export async function transact(
  scope: string,
  demo: boolean,
  write?: { command: Command; revision: number; projectIds: string[] },
) {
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
          const ledger: Ledger = request.result ?? initialLedger(demo, now)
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
