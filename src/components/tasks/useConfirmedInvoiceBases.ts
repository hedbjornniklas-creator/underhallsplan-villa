'use client'

import { useEffect, useState } from 'react'

const empty = new Set<string>()

// Several purchases can share a basis. Read each once per list refresh, never per row.
export function useConfirmedInvoiceBases(keys: string[], snapshot: object | null | undefined) {
  const targets = [...new Set(keys)].sort().join(',')
  const [result, setResult] = useState<{ snapshot: typeof snapshot; ids: Set<string> }>()
  useEffect(() => {
    if (!targets || !snapshot) return
    const controller = new AbortController()
    async function read() {
      const ids = new Set<string>()
      for (const key of targets.split(',')) {
        if (controller.signal.aborted) return
        const [project, basis] = key.split(':')
        try {
          const response = await fetch(`/api/action-cases/${encodeURIComponent(project)}/billing-flow/${encodeURIComponent(basis)}/fortnox-draft`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ operation: 'status' }),
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]),
          })
          if (response.status === 429) break
          if (response.ok && (await response.json()).completed === true) ids.add(key)
        } catch { /* No confirmation: keep the reservation visible. */ }
      }
      if (!controller.signal.aborted) setResult({ snapshot, ids })
    }
    void read()
    return () => controller.abort()
  }, [targets, snapshot])
  return targets && result && result.snapshot === snapshot ? result.ids : empty
}
