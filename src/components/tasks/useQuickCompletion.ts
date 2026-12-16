'use client'

import { useEffect, useRef, useState } from 'react'
import { completionChoice, postInbox } from '@/lib/tasks/quickActions'
import type { TaskView, TaskWorkspace } from '@/lib/tasks/contracts'

type Picked = ReturnType<typeof completionChoice>
export function useQuickCompletion(raw: TaskWorkspace | null, onSettled: (saved: Picked[]) => void, onError: (text: string) => void) {
  const [pending, setPending] = useState<Picked[]>([])
  const [confirmation, setConfirmation] = useState<Picked[]>([])
  const [saving, setSaving] = useState<Picked[]>([])
  const [selection, setSelection] = useState<Set<string> | null>(null)
  const latest = useRef({ onSettled, onError })
  useEffect(() => { latest.current = { onSettled, onError } }, [onSettled, onError])
  useEffect(() => {
    if (!pending.length) return
    const timer = window.setTimeout(async () => {
      // Move only this batch out of the undo window. Later clicks keep their own timer.
      setPending(current => current.filter(p => !pending.includes(p)))
      setSaving(current => [...current, ...pending])
      let saved = false
      try {
        const result = await postInbox({ action: 'complete', items: pending.map(p => p.item), confirmNotifications: pending.some(p => p.notify) })
        if (result.completed !== pending.length) throw new Error('Klarmarkeringen kunde inte bekräftas.')
        saved = true
      } catch (e) {
        latest.current.onError('Kunde inte bekräfta klarmarkeringen. ' + (e instanceof Error ? e.message : 'Kontrollera listan.'))
      } finally {
        latest.current.onSettled(saved ? pending : [])
        setSaving(current => current.filter(p => !pending.includes(p)))
      }
    }, 4000)
    return () => window.clearTimeout(timer)
  }, [pending])

  function stage(choices: Picked[]) {
    setPending(previous => [...previous, ...choices])
    setConfirmation([]); setSelection(null)
  }
  function complete(rows: TaskView[]) {
    if (!raw || !rows.length || confirmation.length) return
    const picks = rows.map(row => completionChoice(row, raw))
    const blocked = picks.find(p => p.reason)
    if (blocked) return onError(blocked.reason)
    if (picks.length + pending.length > 100) return onError('Markera högst 100 åt gången.')
    if (picks.some(p => p.notify)) setConfirmation(picks)
    else stage(picks)
  }
  return { selection, setSelection, complete, pending, saving, confirmation,
    cancel: () => setConfirmation([]), confirm: () => stage(confirmation), undo: () => setPending([]) }
}
