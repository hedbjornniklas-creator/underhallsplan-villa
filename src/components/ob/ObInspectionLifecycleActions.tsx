'use client'

import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Archive, ArchiveRestore, RefreshCw, Trash2 } from 'lucide-react'
import { useToast } from '@/components/ui/AppToastProvider'
import { inspectionLifecycleAllows, parseInspectionLifecycle, type InspectionLifecycle, type InspectionLifecycleAction } from '@/lib/ob/inspectionLifecycle'
import { useObOrganizationSwitchGuard, withObOrganization } from './ObOrganizationBoundary'
import './ob-inspection-actions.css'

const labels = { delete_draft: 'Radera utkast', archive: 'Arkivera besiktning', restore: 'Återför från arkiv' }
const icons = { delete_draft: Trash2, archive: Archive, restore: ArchiveRestore }
type Props = {
  inspectionId: string; orgId: string; address: string
  onChanged: () => Promise<void>
  onBusyChange?: (busy: boolean) => void
}

export default function ObInspectionLifecycleActions({ inspectionId, orgId, address, onChanged, onBusyChange }: Props) {
  const endpoint = withObOrganization(`/api/ob/inspections/${encodeURIComponent(inspectionId)}/lifecycle`, orgId)
  const [loaded, setLoaded] = useState<{ endpoint: string; state: InspectionLifecycle } | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [action, setAction] = useState<InspectionLifecycleAction>('archive')
  const dialog = useRef<HTMLDialogElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const selected = useRef<{ endpoint: string; state: InspectionLifecycle; action: InspectionLifecycleAction } | null>(null)
  const inFlight = useRef(false)
  const titleId = useId()
  const descriptionId = useId()
  const toast = useToast()
  useObOrganizationSwitchGuard(false, busy)
  const state = loaded?.endpoint === endpoint ? loaded.state : null

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch(endpoint, { cache: 'no-store', signal })
      const result = await response.json()
      const next = parseInspectionLifecycle(result?.lifecycle)
      if (!response.ok || !next) throw new Error(result?.error || 'Besiktningens åtgärder kunde inte hämtas.')
      if (!signal?.aborted) { setLoaded({ endpoint, state: next }); setError('') }
    } catch (failure) {
      if (!signal?.aborted) { setLoaded(null); setError(failure instanceof Error ? failure.message : 'Besiktningens åtgärder kunde inte hämtas.') }
    }
  }, [endpoint])

  useEffect(() => {
    const controller = new AbortController()
    dialog.current?.close()
    selected.current = null
    void load(controller.signal)
    return () => controller.abort()
  }, [load])

  function open(next: InspectionLifecycleAction) {
    if (!state || !inspectionLifecycleAllows(state, next) || inFlight.current) return
    selected.current = { endpoint, state, action: next }
    setAction(next)
    dialog.current?.showModal()
    cancel.current?.focus({ preventScroll: true })
  }

  async function confirm() {
    if (inFlight.current) return
    const target = selected.current
    if (!target || target.endpoint !== endpoint || target.state !== state || !inspectionLifecycleAllows(target.state, target.action)) {
      dialog.current?.close()
      toast.warning('Besiktningen har ändrats. Kontrollera åtgärden igen.')
      return
    }
    inFlight.current = true; setBusy(true); onBusyChange?.(true)
    try {
      const response = await fetch(target.endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: target.action, expectedRevision: target.state.revision,
          expectedStatus: target.state.status, expectedLockedAt: target.state.lockedAt }) })
      const result = await response.json()
      if (!response.ok) throw new Error(result?.error || 'Åtgärden kunde inte genomföras.')
      const next = parseInspectionLifecycle(result?.lifecycle)
      if (target.action === 'delete_draft' ? result?.deleted !== true : result?.deleted !== false || !next) {
        throw new Error('Åtgärdens resultat kunde inte verifieras. Kontrollera listan innan du försöker igen.')
      }
      dialog.current?.close()
      setLoaded(next ? { endpoint: target.endpoint, state: next } : null)
      toast.success(target.action === 'delete_draft' ? 'Utkastet är raderat.'
        : target.action === 'archive' ? 'Besiktningen är arkiverad.' : 'Besiktningen är återförd från arkivet.')
      window.dispatchEvent(new Event('ob-inspection-lifecycle-updated'))
      try { await onChanged() } catch { setError('Åtgärden är genomförd, men listan kunde inte uppdateras. Uppdatera sidan.') }
    } catch (failure) {
      dialog.current?.close()
      toast.error(failure, 'Åtgärden kunde inte genomföras.')
      await load()
    } finally { inFlight.current = false; setBusy(false); onBusyChange?.(false) }
  }

  const isDraft = ['draft', 'utkast'].includes(state?.status?.trim().toLowerCase() || '')
  const isArchived = ['archived', 'arkiverad'].includes(state?.status?.trim().toLowerCase() || '')
  const available: InspectionLifecycleAction[] = isDraft ? ['delete_draft'] : [isArchived ? 'restore' : 'archive']
  return <section className="ob-inspection-actions" aria-label="Besiktningsåtgärder" aria-busy={busy}>
    <h3>Besiktning</h3>
    {error ? <div role="alert"><p>{error}</p><button type="button" disabled={busy} onClick={() => void load()}>
      <RefreshCw size={16} aria-hidden="true" />Försök igen</button></div>
      : !state ? <p role="status">Hämtar besiktningsåtgärder…</p> : <div className="ob-inspection-action-buttons">
        {available.map(option => {
          const Icon = icons[option]
          return <button key={option} type="button" data-danger={option === 'delete_draft'}
            disabled={busy || !inspectionLifecycleAllows(state, option)} onClick={() => open(option)}>
            <Icon size={18} aria-hidden="true" />{labels[option]}
          </button>
        })}
      </div>}
    {state && isDraft && !state.canDeleteDraft && <p>Utkastet kan inte raderas eftersom det är låst eller har kopplad uppdragsbekräftelse eller historik.</p>}
    {state && isArchived && !state.canRestore && <p>Tidigare status saknas för den äldre arkiveringen. Återföring behöver därför kontrolleras manuellt.</p>}
    <dialog ref={dialog} className="ob-inspection-action-dialog" aria-labelledby={titleId} aria-describedby={descriptionId}
      onCancel={event => { if (inFlight.current) event.preventDefault() }}>
      <h3 id={titleId}>{labels[action]}</h3><p>{address}</p>
      <div className="ob-inspection-action-body" tabIndex={0} aria-label="Åtgärdsinformation">
        <p id={descriptionId}>{action === 'delete_draft'
        ? 'Utkastet och dess innehåll raderas permanent. Detta kan inte ångras. Fastigheten raderas inte.'
        : action === 'archive' ? 'Besiktningen flyttas till arkivet och försvinner från aktiva listor och dashboardens att göra-lista. Innehållet bevaras.'
          : 'Besiktningen återfår den status den hade före arkiveringen. En eventuell låsning behålls.'}</p>
        {action !== 'delete_draft' && <p>Tidigare utlåtanden, PDF-filer och kundlänkar ändras inte. Inget skickas till kunden.</p>}
      </div>
      <div className="ob-inspection-action-footer"><button ref={cancel} type="button" autoFocus disabled={busy} onClick={() => dialog.current?.close()}>Avbryt</button>
        <button type="button" data-danger={action === 'delete_draft'} disabled={busy} onClick={() => void confirm()}>
          {busy ? 'Genomför…' : labels[action]}</button></div>
    </dialog>
  </section>
}
