'use client'
import { Check, CircleAlert, Loader2, RefreshCw } from 'lucide-react'
import type { CalculationEntry } from './useActionCalculationAutosave'

export default function CalculationSaveStatus({ entry, onRetry, compact = false }: { entry?: CalculationEntry; onRetry: () => void; compact?: boolean }) {
  if (compact) {
    if (!entry || entry.status === 'saved') return null
    const message = entry.status === 'error' ? 'Kunde inte spara' : entry.status === 'invalid' ? 'Komplettera raden. Inte sparat.' : 'Sparar…'
    return <span className="gizmo-cost-compact-status" role="status" aria-live="polite" title={message}>
      <span className="sr-only">{message}</span>
      {entry.status === 'error' ? <button type="button" className="gizmo-cost-retry" onClick={onRetry} title={entry.error || 'Försök igen'} aria-label="Försök spara kalkylraden igen"><RefreshCw size={15} aria-hidden="true" /></button>
        : entry.status === 'invalid' ? <CircleAlert size={15} aria-hidden="true" /> : <Loader2 size={15} className="animate-spin" aria-hidden="true" />}
    </span>
  }
  return <span className="inline-flex min-h-6 max-w-full flex-wrap items-center gap-1.5 text-xs text-[#596368]" role="status" aria-live="polite">
    {!entry || entry.status === 'saved' ? <><Check size={13} />Sparat</> : entry.status === 'invalid' ? 'Komplettera raden · Inte sparat' : entry.status === 'error' ? <>
      <span className="text-rose-700" title={entry.error}>Kunde inte spara</span><button type="button" className="inline-flex min-h-8 items-center gap-1 underline" onClick={onRetry} title={entry.error}><RefreshCw size={13} />Försök igen</button>
    </> : <><Loader2 size={13} className="animate-spin" />Sparar…</>}
  </span>
}
