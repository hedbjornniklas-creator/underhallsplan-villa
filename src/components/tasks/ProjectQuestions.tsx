'use client'

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { createQuestionListLoader, type ProjectQuestionList, type QuestionListLoader } from '@/lib/action-cases/projectQuestionList'
import { incomingReplyIds, readDialogue } from '@/lib/tasks/quickActions'
import { ArrowLeft, CalendarClock, ClipboardList, ExternalLink, History, Loader2, MessageSquare, Plus, RefreshCw, Save, Search, Send, Users, X } from 'lucide-react'
import { questionSharingLabel, questionReplyLabel, standaloneQuestionUrl } from '@/lib/action-cases/questionActivity'
import type { ProjectSwitchOption } from '@/lib/action-cases/projectSwitcher'
import { supabase } from '@/lib/supabaseClient'
import { taskDateTimeInputToIso, taskIsoToDateTimeInput, formatTaskDateTime } from '@/lib/tasks/dateTime'
import { emptyQuestion, questionAttachmentIds, questionAssigneeOptions, questionStatuses, questionSendRequirements, questionTaskEventText, questionDeliveryLabels, type ProjectQuestion, type QuestionBody, type QuestionWorkspace } from '@/lib/action-cases/projectQuestions'
import type { ActionCaseAttachmentView } from '@/lib/action-cases/contracts'
import './project-questions.css'
import QuestionDialogue from './QuestionDialogue'
import QuestionAttachments from './QuestionAttachments'
import QuestionReminderSchedule from './QuestionReminderSchedule'
import QuestionProjectField from './QuestionProjectField'
import { useQuestionAutosave } from './useQuestionAutosave'
import { useProjectSaveProtection } from './ProjectSaveProtection'
import { runQuestionUploadBatch, type QuestionUploadEntry } from '@/lib/action-cases/questionUploadBatch'
import { readStandaloneQuestionDrafts, type StandaloneLocalDraft } from '@/lib/action-cases/standaloneQuestionDrafts'
import type { ContractSigningVersion } from '@/lib/action-cases/customerOffers'

const labels: Record<string, string> = { create: 'Fråga registrerad', update: 'Fråga / tilldelning ändrad', answer: 'Svar registrerat', note: 'Intern anteckning', close: 'Fråga avslutad', reopen: 'Fråga återöppnad', send: 'Skickad som uppgift' }
const taskLabels: Record<string, string> = { draft: 'Utkast', assigned: 'Tilldelad', in_progress: 'Pågår', waiting: 'Väntar', ready_for_review: 'Svar inväntar granskning', returned: 'Återlämnad', approved: 'Hantering klar', cancelled: 'Avbruten' }
const button = 'gizmo-button', field = 'gizmo-question-field'
const stamp = (value: string) => formatTaskDateTime(value, 'Europe/Stockholm', 'compact')
export type QuestionOpenRequest = { id: string | null; token: number; draftId?: string }
type StandaloneDraftContext = { id?: string; userId: string; drafts: StandaloneLocalDraft[] }
function localStandaloneDrafts(userId: string, caseId: string, includeLegacy = false) {
  try { return readStandaloneQuestionDrafts(window.localStorage, userId, caseId, includeLegacy) }
  catch { return [] }
}

export default function ProjectQuestions({ caseId, active, loadQuestionList, refreshKey = 0, openRequest, files, onDirty, onWorkspaceChanged, projectClosed = false, contractVersions = [], onOpenContract, projectTitle, standalone = false, returnToTodo = false, onOpened, onNewDraft, onClosed }: {
  caseId: string; active: boolean; refreshKey?: number; openRequest?: QuestionOpenRequest | null; files: ActionCaseAttachmentView[]; onFiles: (files: ActionCaseAttachmentView[]) => void; onDirty: (dirty: boolean) => void
  projectClosed?: boolean
  loadQuestionList?: QuestionListLoader
  onWorkspaceChanged?: () => void
  contractVersions?: ContractSigningVersion[]; onOpenContract?: () => void
  projectTitle?: string; standalone?: boolean; returnToTodo?: boolean; onOpened?: (id: string) => void; onNewDraft?: (id: string) => void; onClosed?: () => void
}) {
  const [data, setData] = useState<QuestionWorkspace | null>(null), [error, setError] = useState(''), [loading, setLoading] = useState(false)
  const [refreshError, setRefreshError] = useState('')
  const [register, setRegister] = useState<ProjectQuestionList | null>(null)
  const [listLoading, setListLoading] = useState(false)
  const [opening, setOpening] = useState<string | null>(null)
  const listLoader = useMemo(() => loadQuestionList ?? createQuestionListLoader(caseId), [caseId, loadQuestionList])
  const listSequence = useRef(0), openingRequest = useRef<AbortController | null>(null)
  const currentId = useRef<string | null>(null)
  const refreshList = useCallback(async (fresh = true) => {
    if (standalone) return
    const sequence = ++listSequence.current
    setListLoading(true)
    try {
      const result = await listLoader(fresh)
      if (sequence !== listSequence.current) return
      setRegister(result)
      setRefreshError('')
    } catch (e) {
      if (sequence !== listSequence.current) return
      setRegister(null)
      setRefreshError(e instanceof Error ? e.message : 'Frågorna kunde inte hämtas.')
    } finally { if (sequence === listSequence.current) setListLoading(false) }
  }, [listLoader, standalone])
  const [selected, setSelected] = useState<string | null>(null), [search, setSearch] = useState(''), [filter, setFilter] = useState('active')
  const [draft, setDraft] = useState<QuestionBody>(emptyQuestion), [fileIds, setFileIds] = useState<string[]>([])
  const [standaloneDrafts, setStandaloneDrafts] = useState<StandaloneLocalDraft[]>([])
  const [mode, setMode] = useState('details'), [message, setMessage] = useState(''), [reportedBy, setReportedBy] = useState('')
  const [due, setDue] = useState(''), [followup, setFollowup] = useState(''), [confirmed, setConfirmed] = useState(false)
  const [dueTime, setDueTime] = useState('16:00'), [followupTime, setFollowupTime] = useState('09:00')
  const [replacement, setReplacement] = useState(''), [assignmentConfirmed, setAssignmentConfirmed] = useState(false)
  const [busy, setBusy] = useState(false), [notice, setNotice] = useState('')
  const [uploadEntries, setUploadEntries] = useState<QuestionUploadEntry[]>([])
  const failedUploads = uploadEntries.filter(entry => entry.status === 'error')
  const [dialogueDirty, setDialogueDirty] = useState(false)
  const [dialogueSaveStatus, setDialogueSaveStatus] = useState('')
  const [dialogueFooter, setDialogueFooter] = useState<HTMLDivElement | null>(null)
  const [localError, setLocalError] = useState('')
  const compositionEdited = useRef(false)
  const dialogueFlush = useRef<(() => Promise<boolean>) | null>(null)
  const registerDialogueFlush = useCallback((flush: (() => Promise<boolean>) | null) => { dialogueFlush.current = flush }, [])
  const running = useRef(false), dialog = useRef<HTMLDivElement>(null), pending = useRef<{ key: string; id: string } | null>(null)
  const backdrop = useRef(false)
  const titleInput = useRef<HTMLInputElement>(null)
  const headingId = useId(), focusBefore = useRef<HTMLElement | null>(null)
  const handledOpen = useRef<number | null>(null)
  const readSequence = useRef(0), canBackgroundRefresh = useRef(false)
  const readReplies = useRef(new Set<string>())
  const question = data?.questions.find(q => q.id === selected)
  const acknowledgeTaskReplies = useCallback((dialogue: import('@/lib/action-cases/questionDialogue').QuestionDialogue) => {
    if (!question || dialogue.questionId !== question.id) return
    const ids = incomingReplyIds(dialogue).filter(id => !readReplies.current.has(id))
    if (ids.length) {
      ids.forEach(id => readReplies.current.add(id))
      void readDialogue(caseId, question.id, ids).catch(() => {
        ids.forEach(id => readReplies.current.delete(id))
        setRefreshError('Läskvittensen kunde inte sparas. Hämta kommunikationen igen för att försöka på nytt.')
      })
    }
    for (const task of question?.tasks || []) {
      if (!task.readThroughEventId) continue
      const key = `${task.id}:${task.readThroughEventId}`
      if (readReplies.current.has(key)) continue
      readReplies.current.add(key)
      void fetch('/api/tasks', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'mark_messages_read', payload: { taskId: task.id, throughEventId: task.readThroughEventId } }) })
        .then(r => { if (!r.ok) throw new Error('READ_FAILED') })
        .catch(() => { readReplies.current.delete(key); setRefreshError('Läskvittensen kunde inte sparas. Hämta kommunikationen igen för att försöka på nytt.') })
    }
  }, [caseId, question])
  const openSaved = useRef<string | null>(null)
  openSaved.current = question?.id || null
  currentId.current = selected
  const autosave = useQuestionAutosave<{ questionId: string; body: QuestionBody; fileIds: string[]; attachmentSelection?: 1 }>({
    valid: value => Boolean(value.body.title.trim() && value.body.description.trim()),
    upgradeStoredValue: (stored, current) => stored.attachmentSelection === 1 ? stored : { ...stored, fileIds: current.fileIds, attachmentSelection: 1 },
    save: async attempt => {
      const response = await fetch(`/api/action-cases/${caseId}/questions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...attempt.value, requestId: attempt.requestId, revision: attempt.revision, operation: attempt.revision ? 'update' : 'create', text: '', reportedBy: '' }) })
      const result = await response.json()
      if (!response.ok || result.questionId !== attempt.value.questionId) throw new Error(result.error || 'Sparningen kunde inte bekräftas. Utkastet finns kvar.')
    },
    onSaved: (value, revision) => {
      if (standalone && revision === 1 && selected === value.questionId) onOpened?.(value.questionId)
      try { if (localStorage.getItem(draftKey('new', 'identity')) === value.questionId) localStorage.removeItem(draftKey('new', 'identity')) } catch { /* Server acknowledgement is authoritative. */ }
      setData(current => {
        if (!current) return current
        const existing = current.questions.find(q => q.id === value.questionId)
        const saved = { ...(existing || { id: value.questionId, number: 0, createdAt: new Date().toISOString(), events: [], tasks: [], participants: [] }), body: value.body, attachmentIds: value.attachmentSelection === 1 ? value.fileIds : questionAttachmentIds(existing), revision, updatedAt: new Date().toISOString() }
        return { ...current, questions: existing ? current.questions.map(q => q.id === saved.id ? saved : q) : [...current.questions, saved] }
      })
      void refresh()
    },
  })
  canBackgroundRefresh.current = active && !busy && !autosave.busy
  const dirty = Boolean(selected && (dialogueDirty || autosave.dirty || localError || failedUploads.length))
  const refresh = useCallback(async (signal?: AbortSignal, background = false, id = currentId.current) => {
    const sequence = ++readSequence.current
    if (!background) setLoading(true)
    try {
      const r = await fetch(`/api/action-cases/${caseId}/questions?questionId=${encodeURIComponent(id ?? 'new')}`, { signal, cache: 'no-store' }), next = await r.json()
      if (!r.ok) throw new Error(next.error || 'Frågorna kunde inte hämtas.')
      if (signal?.aborted || sequence !== readSequence.current) return
      if (openSaved.current === id && id && !next.questions.some((q: ProjectQuestion) => q.id === id)) {
        setSelected(null); setDraft(emptyQuestion()); setMessage(''); setFileIds([]); setDialogueDirty(false)
        setRegister(null); void refreshList()
      }
      setData(current => ({ ...next, questions: next.questions.map((q: ProjectQuestion) => { const old = current?.questions.find(p => p.id === q.id); return old && old.revision > q.revision ? old : q }) })); setRefreshError('')
      onWorkspaceChanged?.()
      return next as QuestionWorkspace
    } catch (e) { if (!signal?.aborted && sequence === readSequence.current) setRefreshError(e instanceof Error ? e.message : 'Frågorna kunde inte hämtas.') }
    finally { if (sequence === readSequence.current) setLoading(false) }
  }, [caseId, onWorkspaceChanged, refreshList])
  const dialogueChanged = useCallback(() => { void refresh() }, [refresh])
  const refreshLinkedTasks = useCallback(async () => { await refresh(undefined, true) }, [refresh])
  useEffect(() => {
    if (!active) { setOpening(null); setLoading(false); setListLoading(false); return }
    if (!standalone && !openRequest && !currentId.current) void refreshList(false)
    const lists = listSequence, details = readSequence
    return () => {
      ++lists.current
      ++details.current
      openingRequest.current?.abort()
    }
  }, [active, refreshList, refreshKey, openRequest, standalone])
  useEffect(() => {
    if (!active || !selected) return
    const controller = new AbortController()
    let reading = false
    const update = async () => {
      if (reading || document.visibilityState !== 'visible' || !canBackgroundRefresh.current) return
      reading = true
      try { await refresh(controller.signal, true) } finally { reading = false }
    }
    const timer = window.setInterval(() => void update(), 20000)
    window.addEventListener('focus', update)
    return () => { controller.abort(); window.clearInterval(timer); window.removeEventListener('focus', update) }
  }, [active, selected, refresh])
  useEffect(() => { onDirty(busy || failedUploads.length > 0 || Boolean(localError) || dialogueDirty || (autosave.dirty && !autosave.local)) }, [busy, failedUploads.length, localError, dialogueDirty, autosave.dirty, autosave.local, onDirty])
  useProjectSaveProtection({ label: `Frågor och beslut${draft.title ? ` · ${draft.title}` : ''}`, pending: dirty || busy || autosave.busy,
    lossRisk: busy || Boolean(localError) || dialogueDirty || failedUploads.length > 0 || !autosave.local,
    detail: failedUploads.length ? `${failedUploads.length} filer har inte laddats upp.` : localError || autosave.error || (busy ? 'Åtgärden är inte bekräftad.' : 'Frågeutkastet finns på den här enheten.'), view: 'questions',
    flush: async () => !running.current && await autosave.flush() })
  useEffect(() => {
    if (!selected || !active) return
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'; dialog.current?.focus()
    return () => { document.body.style.overflow = overflow; focusBefore.current?.focus() }
  }, [selected, active])
  useEffect(() => {
    if (selected && active && !dialog.current?.contains(document.activeElement)) dialog.current?.focus()
  }, [busy, selected, active])
  useEffect(() => { if (selected && active && !question && !busy) titleInput.current?.focus() }, [selected, active, question, busy])
  function reset(next: QuestionBody) { compositionEdited.current = false; setUploadEntries([]); setDraft(next); setFileIds([]); setMessage(''); setReportedBy(''); setDue(''); setFollowup(''); setDueTime('16:00'); setFollowupTime('09:00'); setConfirmed(false); setReplacement(''); setAssignmentConfirmed(false); setMode('details'); setDialogueDirty(false); pending.current = null }
  const draftKey = (id: string, section: string, userId = data?.userId) => `gizmo-question:${userId}:${caseId}:${id}:${section}`
  function rememberMode() {
    if (!selected || ['details', 'history', 'dialogue', 'participants'].includes(mode)) return true
    if (!compositionEdited.current && !pending.current) return true
    try { localStorage.setItem(draftKey(selected, mode), JSON.stringify({ message, reportedBy, due, followup, dueTime, followupTime, replacement, fileIds, pending: pending.current })); setLocalError(''); return true }
    catch { setLocalError('Utkastet kan inte sparas på den här enheten. Lämna inte vyn innan texten är omhändertagen.'); return false }
  }
  function restoreMode(id: string, section: string) {
    compositionEdited.current = false
    setReplacement(''); setAssignmentConfirmed(false)
    setMessage(''); setReportedBy(''); setDue(''); setFollowup(''); setDueTime('16:00'); setFollowupTime('09:00'); setConfirmed(false); pending.current = null; setLocalError('')
    const deadline = section === 'reschedule' ? activeTask?.dueAt : section === 'send' ? question?.activity?.internalDueAt : null
    if (deadline) {
      const current = taskIsoToDateTimeInput(deadline, 'Europe/Stockholm')
      setDue(current?.date || ''); setDueTime(current?.time || '16:00')
    }
    if (['details', 'history', 'dialogue', 'participants'].includes(section)) return
    try {
      const stored = JSON.parse(localStorage.getItem(draftKey(id, section)) || 'null')
      if (!stored) return
      if (typeof stored.message === 'string') setMessage(stored.message)
      if (typeof stored.reportedBy === 'string') setReportedBy(stored.reportedBy)
      if (typeof stored.due === 'string') setDue(stored.due)
      if (typeof stored.followup === 'string') setFollowup(stored.followup)
      if (typeof stored.dueTime === 'string') setDueTime(stored.dueTime)
      if (typeof stored.followupTime === 'string') setFollowupTime(stored.followupTime)
      if (typeof stored.replacement === 'string') setReplacement(stored.replacement)
      if (stored.pending && typeof stored.pending.id === 'string' && typeof stored.pending.key === 'string') pending.current = stored.pending
    } catch { setLocalError('Det lokala utkastet kunde inte läsas.') }
  }
  useEffect(() => { rememberMode() }, [selected, mode, message, reportedBy, due, followup, dueTime, followupTime, replacement, fileIds]) // eslint-disable-line react-hooks/exhaustive-deps
  function open(q?: ProjectQuestion, draftContext?: StandaloneDraftContext) {
    if (!q && projectClosed) { setError('Projektet är avslutat. Återöppna projektet innan du skapar en fråga.'); return }
    if (autosave.busy) return
    focusBefore.current = document.activeElement as HTMLElement
    let id = q?.id || draftContext?.id || crypto.randomUUID()
    if (!q && !standalone) try { const previous = localStorage.getItem(draftKey('new', 'identity', draftContext?.userId)); if (previous && /^[0-9a-f-]{36}$/i.test(previous)) id = previous; localStorage.setItem(draftKey('new', 'identity', draftContext?.userId), id) } catch { /* The autosave hook reports storage failures for the draft. */ }
    const body = q ? structuredClone(q.body) : emptyQuestion()
    currentId.current = id
    reset(body); setSelected(id); setNotice(''); setError('')
    if (q) onOpened?.(q.id)
    else {
      if (standalone) {
        const userId = draftContext?.userId ?? data?.userId
        setStandaloneDrafts(draftContext?.drafts ?? (userId ? localStandaloneDrafts(userId, caseId) : []))
      }
      onNewDraft?.(id)
    }
    const attached = questionAttachmentIds(q); setFileIds(attached)
    const restored = autosave.seed(draftContext?.drafts.find(item => item.id === id)?.key ?? draftKey(id, 'details', draftContext?.userId),
      { questionId: id, body, fileIds: attached, attachmentSelection: 1 }, q?.revision || 0)
    if (restored) { setDraft(restored.body); setFileIds(restored.fileIds) }
  }
  async function openItem(id: string | null, localDraft?: StandaloneDraftContext) {
    if (busy || autosave.busy) return
    openingRequest.current?.abort()
    const controller = new AbortController()
    openingRequest.current = controller
    setOpening(id ?? 'new'); setError(''); setRefreshError('')
    const next = await refresh(controller.signal, false, id)
    if (controller.signal.aborted) return
    setOpening(null)
    if (!next) return
    const item = next.questions.find(q => q.id === id)
    if (id && !item && !localDraft) {
      setError('Frågan är inte längre tillgänglig för dig.')
      void refreshList()
      return
    }
    open(item, localDraft ?? { userId: next.userId, drafts: [] })
  }
  const openContext = useRef({ open, dirty, busy })
  openContext.current = { open, dirty, busy }
  useEffect(() => {
    if (!active || !openRequest || handledOpen.current === openRequest.token) return
    if (openContext.current.dirty || openContext.current.busy) {
      handledOpen.current = openRequest.token
      setError('Stäng eller spara den öppna frågan innan du öppnar en annan.')
      return
    }
    const controller = new AbortController()
    // Recheck membership before opening a question reached from the overview.
    void refresh(controller.signal, false, openRequest.id ?? openRequest.draftId ?? null).then(next => {
      if (!next || controller.signal.aborted) return
      handledOpen.current = openRequest.token
      if (openContext.current.dirty || openContext.current.busy) return
      const startingStandalone = standalone && openRequest.id === null
      const draftId = startingStandalone ? openRequest.draftId : undefined
      const requested = next.questions.find(q => q.id === (openRequest.id ?? draftId))
      const linked = next.linkedQuestions?.find(q => q.id === openRequest.id)
      if (linked) { window.location.replace(standaloneQuestionUrl(linked.caseId, linked.id, caseId)); return }
      if (openRequest.id && !requested) { setError('Frågan är inte längre tillgänglig för dig.'); void refreshList(); return }
      openContext.current.open(requested, startingStandalone
        ? { id: draftId, userId: next.userId, drafts: localStandaloneDrafts(next.userId, caseId, true) }
        : { userId: next.userId, drafts: [] })
    })
    return () => controller.abort()
  }, [active, caseId, openRequest, refresh, refreshList, standalone])
  async function close() { if (running.current || busy || !rememberMode()) return; if (failedUploads.length && !window.confirm('Några filer har inte laddats upp. Stäng ändå? Dessa filer behöver väljas igen.')) return; if (dialogueFlush.current && !await dialogueFlush.current()) return; await autosave.flush(); if (!autosave.isLocal()) return; setUploadEntries([]); currentId.current = null; ++readSequence.current; setLoading(false); setSelected(null); setData(null); setError(''); onClosed?.(); void refreshList() }
  function patch(value: Partial<QuestionBody>) { const next = { ...draft, ...value }; setDraft(next); if (selected) autosave.change({ questionId: selected, body: next, fileIds, attachmentSelection: 1 }) }
  function changeFiles(next: string[]) { setFileIds(next); if (selected) autosave.change({ questionId: selected, body: draft, fileIds: next, attachmentSelection: 1 }) }
  function compose(set: (value: string) => void, value: string) { compositionEdited.current = true; set(value) }
  async function switchMode(next: string) {
    if (running.current || busy) return
    if (!rememberMode()) return
    if (dialogueFlush.current && !await dialogueFlush.current()) return
    if (['details', 'send'].includes(mode)) { await autosave.flush(); if (!autosave.isLocal()) return }
    if (selected) restoreMode(selected, next)
    if (next === 'details') { const current = autosave.value(); if (current) { setDraft(current.body); setFileIds(current.fileIds) } }
    setMode(next); setError(''); setNotice('')
  }
  async function write(operation: string, createNext = false) {
    if (running.current || autosave.isBusy() || !selected) return
    if (failedUploads.length) { setError('Några valda filer har inte laddats upp. Försök igen eller ta bort dem från uppladdningskön innan du fortsätter.'); return }
    if (['create', 'update'].includes(operation)) {
      if (!await (autosave.error ? autosave.retry() : autosave.flush())) { setError('Komplettera rubrik och fråga, eller återförsök sparningen.'); return }
      if (createNext) { open(); setNotice('Frågan är sparad. Nästa fråga är tom.'); await refresh() }
      else { setNotice('Frågan är sparad internt. Inget utskick har gjorts.'); await refresh() }
      return
    }
    if (!await autosave.flush()) { setError('Frågans uppgifter behöver sparas innan du fortsätter.'); return }
    const dueAt = ['send', 'reschedule'].includes(mode) ? taskDateTimeInputToIso(due, dueTime, 'Europe/Stockholm') : null
    const followupAt = mode === 'send' ? taskDateTimeInputToIso(followup, followupTime, 'Europe/Stockholm') : null
    if (operation === 'send' && !pending.current && (!confirmed || !dueAt || (followup && !followupAt) || (followupAt && followupAt > dueAt))) { setError('Ange svarsdatum och bekräfta utskicket. Om uppföljning väljs behöver den vara giltig och senast vid svarstiden.'); return }
    const assignment = operation === 'reassign' || operation === 'dispatch_reassignment'
    const reschedule = operation === 'reschedule'
    const sharing = operation === 'share_files'
    const linkedChange = assignment || reschedule || sharing
    if (reschedule && !pending.current && (!activeTask?.version || !data?.canManageParticipants || !dueAt || Date.parse(dueAt) === Date.parse(activeTask.dueAt))) { setError('Välj ett nytt giltigt färdigdatum och klockslag.'); return }
    if (assignment && !pending.current && (!activeTask?.version || !data?.canManageParticipants || (operation === 'reassign' && (!replacement || !assignmentConfirmed)) || (operation === 'dispatch_reassignment' && !confirmed))) { setError('Välj den nya ansvariga och bekräfta åtgärden.'); return }
    if (sharing && !pending.current && (!activeTask?.version || !data?.canManageParticipants || awaitingDispatch || !newFileIds.length)) return
    const body = pending.current ? JSON.parse(pending.current.key) : sharing ? { questionId: selected, revision: autosave.revision(), operation, taskId: activeTask!.id, taskVersion: activeTask!.version, fileIds, confirmed: true }
      : reschedule ? { questionId: selected, revision: autosave.revision(), operation, taskId: activeTask!.id, taskVersion: activeTask!.version, dueAt }
      : assignment ? { questionId: selected, revision: autosave.revision(), operation, taskId: activeTask!.id, taskVersion: activeTask!.version,
      confirmed: true, fileIds: operation === 'reassign' ? [] : fileIds, ...(operation === 'reassign' ? { assignee: assignees.find(a => `${a.kind}:${a.id}` === replacement) } : {}) }
      : { questionId: selected, revision: autosave.revision(), operation, body: draft, text: message, reportedBy: mode === 'answer' ? reportedBy : '', fileIds, dueAt, followupAt, confirmed, ...(operation === 'send' ? { attachmentSelection: 1 } : {}) }
    const key = JSON.stringify(body)
    if (!pending.current || pending.current.key !== key) pending.current = { key, id: crypto.randomUUID() }
    if (!rememberMode()) return
    running.current = true; setBusy(true); setError(''); setNotice('')
    try {
      const r = await fetch(`/api/action-cases/${caseId}/questions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, requestId: pending.current.id }) }), result = await r.json()
      if (!r.ok && linkedChange && r.status === 409) {
        const next = await refresh(), saved = next?.questions.find(q => q.id === selected)
        if (saved) {
          localStorage.removeItem(draftKey(selected, mode))
          reset(saved.body); setSelected(saved.id)
          const attached = questionAttachmentIds(saved); setFileIds(attached)
          autosave.seed(draftKey(saved.id, 'details'), { questionId: saved.id, body: saved.body, fileIds: attached, attachmentSelection: 1 }, saved.revision, true)
          if (saved.body.status !== 'closed') { setMode(sharing ? 'details' : reschedule ? 'reschedule' : operation === 'reassign' ? 'reassign' : 'send'); setReplacement(replacement); if (reschedule) { compositionEdited.current = true; setDue(due); setDueTime(dueTime) } }
        }
        throw new Error(`${result.error || 'Uppgifterna har ändrats.'}${saved ? ' Aktuella uppgifter har hämtats. Granska och bekräfta på nytt.' : ''}`)
      }
      if (!r.ok) throw new Error(result.error || 'Åtgärden kunde inte bekräftas.')
      if (result.questionId !== selected) throw new Error('Sparningen kunde inte bekräftas. Din text är kvar.')
      try { localStorage.removeItem(draftKey(selected, mode)) } catch { /* The acknowledged action remains authoritative. */ }
      // The mutation result is authoritative even if the following refresh fails.
      setNotice(createNext ? 'Frågan är sparad. Nästa fråga är tom.' : sharing ? 'Bilagorna är delade. Aviseringen är sparad i utskickskön. Samma fråga och uppgiftslänk behålls.' : reschedule ? 'Färdigdatumet är ändrat. Påminnelserna följer den nya tiden. Ingen ny tilldelning har skickats.' : operation === 'reassign' ? 'Ansvarig har bytts. Inget nytt utskick har gjorts.' : operation === 'send' || operation === 'dispatch_reassignment' ? 'Uppgiften är sparad i utskickskön. Leveransstatus finns i Gizmo.' : 'Sparat i historiken.')
      if (createNext) { reset(emptyQuestion()); setSelected(crypto.randomUUID()) }
      else { reset({ ...draft, status: operation === 'close' ? 'closed' : operation === 'reopen' ? 'open' : draft.status }); setSelected(null) }
      const next = linkedChange ? await refresh(undefined, false, selected) : undefined
      if (!linkedChange) {
        if (!createNext) { setData(null); onClosed?.() }
        onWorkspaceChanged?.()
        void refreshList()
      }
      if (linkedChange) {
        const saved = next?.questions.find(q => q.id === selected)
        if (saved) { reset(saved.body); setSelected(saved.id); const attached = questionAttachmentIds(saved); setFileIds(attached); autosave.seed(draftKey(saved.id, 'details'), { questionId: saved.id, body: saved.body, fileIds: attached, attachmentSelection: 1 }, saved.revision, true) }
      }
      if (!createNext) requestAnimationFrame(() => focusBefore.current?.focus())
    } catch (e) { setError(e instanceof Error ? e.message : 'Åtgärden kunde inte bekräftas. Din text är kvar.') }
    finally { running.current = false; setBusy(false) }
  }
  async function upload(chosen: File[], retry = false) {
    if (!chosen.length || running.current) return
    if (fileIds.length + chosen.length + (retry ? 0 : failedUploads.length) > 20) { setError('Högst 20 filer kan bifogas. Välj färre filer eller ta bort en bilaga från frågan först.'); return }
    const entries: QuestionUploadEntry[] = retry ? failedUploads : chosen.map(file => ({ id: crypto.randomUUID(), file, status: 'pending' }))
    running.current = true; setBusy(true); setError('')
    if (!retry) setUploadEntries(current => [...current, ...entries])
    try {
      if (!await autosave.flush()) throw new Error('Ange rubrik och frågetext och återförsök sparningen före uppladdning.')
      let attached = [...fileIds]
      const post = async (action: string, payload: Record<string, unknown>) => {
        const r = await fetch('/api/action-cases', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, payload: { ...payload, caseId, questionId: selected } }) }), v = await r.json()
        if (!r.ok) throw new Error(v.error || 'Uppladdningen kunde inte bekräftas.'); return v
      }
      await runQuestionUploadBatch(entries, async entry => {
        const file = entry.file
        if (!entry.upload) entry.upload = (await post('create_signed_upload', { fileName: file.name, contentType: file.type, fileSize: file.size })).upload
        const signed = entry.upload!
        if (!entry.uploaded) {
          const result = await supabase.storage.from(signed.bucket).uploadToSignedUrl(signed.filePath, signed.token, file, { contentType: signed.contentType })
          if (result.error) {
            try {
              const complete = await post('complete_upload', { filePath: signed.filePath, fileName: file.name, contentType: file.type, fileSize: file.size, participantIds: [] })
              if (typeof complete.attachmentId !== 'string') throw new Error()
              entry.attachmentId = complete.attachmentId
            } catch { throw new Error('Uppladdningen kunde inte bekräftas. Försök igen.') }
          }
          entry.uploaded = true
        }
        const result = entry.attachmentId ? { attachmentId: entry.attachmentId } : await post('complete_upload', { filePath: signed.filePath, fileName: file.name, contentType: file.type, fileSize: file.size, participantIds: [] })
        if (typeof result.attachmentId !== 'string') throw new Error('Filen kunde inte kopplas till frågan. Försök igen.')
        attached = [...new Set([...attached, result.attachmentId])]; changeFiles(attached)
        return result.attachmentId
      }, updated => setUploadEntries(current => current.map(entry => updated.find(value => value.id === entry.id) || entry)))
      await autosave.flush()
      const failed = entries.filter(entry => entry.status === 'error').length
      setNotice(`${entries.length - failed} av ${entries.length} filer bifogade.${failed ? ` ${failed} kunde inte laddas upp. Försök igen nedan.` : ''}`)
      await refresh()
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Filen kunde inte laddas upp.'
      for (const entry of entries) if (entry.status !== 'done') { entry.status = 'error'; entry.error = message }
      setUploadEntries(current => current.map(entry => entries.find(value => value.id === entry.id) || entry))
      setError(message)
    }
    finally { running.current = false; setBusy(false) }
  }
  const rows = [...register?.questions || [], ...register?.linkedQuestions || []].filter(q => (filter === 'all' || (filter === 'closed' ? q.body.status === 'closed' : q.body.status !== 'closed')) && `${q.number} ${q.body.title} ${q.body.description} ${q.body.assignee?.name || ''}`.toLocaleLowerCase('sv').includes(search.toLocaleLowerCase('sv')))
  const linkEndpoint = question ? `/api/action-cases/${caseId}/questions/${question.id}/project` : ''
  async function linkQuestion(project: ProjectSwitchOption) {
    if (!standalone || !question || !data?.canManageParticipants || running.current || pending.current || question.projectLink) return
    running.current = true; setBusy(true); setNotice('')
    try {
      if (!await autosave.flush()) throw new Error('Frågan behöver sparas innan den kan kopplas till ett projekt.')
      const response = await fetch(linkEndpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ projectId: project.id }) })
      const result = await response.json().catch(() => null)
      if (!response.ok || result?.questionId !== question.id || result.projectId !== project.id) {
        if (response.status === 409) void refresh(undefined, true)
        throw new Error(result?.error || 'Projektkopplingen kunde inte bekräftas.')
      }
      const projectLink = { projectId: project.id, projectTitle: project.title, linkedAt: result.linkedAt, actorName: result.actorName }
      setData(current => current ? { ...current, questions: current.questions.map(q => q.id === question.id ? { ...q, projectLink } : q) } : current)
      setNotice('Frågan är kopplad till projektet. Inget utskick har gjorts.')
      await refresh(undefined, true)
    } finally { running.current = false; setBusy(false) }
  }
  const historicalFiles = [...new Map((question?.events.flatMap(e => e.files) || []).map(f => [f.id, f])).values()]
  const questionFiles = [...files, ...(data?.privateFiles || []).filter(f => f.questionId === selected)]
  const closed = question?.body.status === 'closed'
  const taskOpen = Boolean(question?.tasks.some(t => t.active ?? !['approved', 'cancelled'].includes(t.status)))
  const activeTask = question?.tasks.find(t => t.active ?? !['approved', 'cancelled'].includes(t.status))
  const [cancelTaskDraft, setCancelTaskDraft] = useState<{ id: string; version: number; reason: string } | null>(null)
  useEffect(() => { setCancelTaskDraft(null) }, [selected, activeTask?.id])
  async function cancelLinkedTask() {
    if (!activeTask?.canCancel || !cancelTaskDraft?.reason.trim() || cancelTaskDraft.id !== activeTask.id || running.current) return
    running.current = true; setBusy(true); setError('')
    try {
      const response = await fetch('/api/tasks', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'transition', payload: { taskId: cancelTaskDraft.id, status: 'cancelled', version: cancelTaskDraft.version, message: cancelTaskDraft.reason.trim() } }) })
      const result = await response.json().catch(() => null)
      if (!response.ok) throw new Error(result?.error || 'Uppdraget kunde inte avbrytas.')
      setCancelTaskDraft(null); setNotice('Uppdraget är avbrutet. Frågan och historiken finns kvar.')
      await refresh(undefined, true)
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Uppdraget kunde inte avbrytas.') }
    finally { running.current = false; setBusy(false) }
  }
  const awaitingDispatch = Boolean(activeTask?.awaitingDispatch)
  const sharedFileIds = new Set(activeTask?.files.flatMap(file => file.sourceAttachmentId ? [file.sourceAttachmentId] : []) || [])
  const newFileIds = fileIds.filter(id => !sharedFileIds.has(id))
  const taskReply = awaitingDispatch ? undefined : (question?.tasks.find(t => t.active && t.replyTarget) || question?.tasks.filter(t => t.replyTarget).at(-1))?.replyTarget || undefined
  const detailsDisabled = busy || autosave.busy || !draft.title.trim() || !draft.description.trim()
  const recoverableDrafts = standalone && !question && mode === 'details' ? standaloneDrafts.filter(item => item.id !== selected) : []
  const sendRequirements = questionSendRequirements({ assignee: draft.assignee, dueAt: awaitingDispatch ? activeTask!.dueAt : taskDateTimeInputToIso(due, dueTime, 'Europe/Stockholm'), followupAt: awaitingDispatch ? null : taskDateTimeInputToIso(followup, followupTime, 'Europe/Stockholm'), hasFollowup: !awaitingDispatch && Boolean(followup), confirmed })
  const projectLink = question?.projectLink
  const history = [...question?.events || [], ...question?.dialogueHistory || [],
    ...(projectLink ? [{ ...projectLink, id: question!.id, createdAt: projectLink.linkedAt }] : [])].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
  const availablePeople = (data?.assignees || []).filter(p => data?.canManageParticipants || (p.kind === 'profile' && [data?.userId, data?.managerId].includes(p.id)) || question?.participants?.some(m => m.kind === p.kind && m.personId === p.id))
  const assignees = questionAssigneeOptions(availablePeople, draft.assignee)
  const selectedTab = ['send', 'close', 'reopen', 'reassign', 'reschedule'].includes(mode) ? 'details' : mode
  const editedDueAt = mode === 'reschedule' ? taskDateTimeInputToIso(due, dueTime, 'Europe/Stockholm') : null
  const canSaveDue = Boolean(data?.canManageParticipants && activeTask?.version && !projectClosed && !closed && editedDueAt && Date.parse(editedDueAt) !== Date.parse(activeTask.dueAt))
  const tabs = [['details', 'Fråga', ClipboardList], ['dialogue', 'Kommunikation', MessageSquare], ['participants', 'Deltagare', Users], ['history', 'Historik', History]] as const
  const panel = selected && active && typeof document !== 'undefined' ? createPortal(<div className="uppdrag-scope gizmo-dialog-scope gizmo-questions-overlay" onPointerDown={e => { backdrop.current = e.target === e.currentTarget }} onClick={e => { if (e.target === e.currentTarget && backdrop.current) close(); backdrop.current = false }}>
    <div ref={dialog} className="gizmo-question-panel" role="dialog" aria-modal="true" aria-labelledby={headingId} aria-busy={busy} tabIndex={-1} onKeyDown={e => {
      if (e.key === 'Escape') { e.preventDefault(); close() }
      if (e.key !== 'Tab') return
      const controls = Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),a[href],summary') || []).filter(n => n.tabIndex >= 0 && n.getClientRects().length)
      if (!controls.length) { e.preventDefault(); return }
      if (e.shiftKey && (document.activeElement === controls[0] || document.activeElement === dialog.current)) { e.preventDefault(); controls.at(-1)?.focus() }
      else if (!e.shiftKey && document.activeElement === controls.at(-1)) { e.preventDefault(); controls[0]?.focus() }
    }}>
      <header><div className="flex min-w-0 items-center gap-4"><button className={`${button} gizmo-icon-button`} title={returnToTodo ? 'Tillbaka till Att göra' : 'Tillbaka till projektets frågor'} aria-label={returnToTodo ? 'Tillbaka till Att göra' : 'Tillbaka till projektets frågor'} disabled={busy} onClick={close}><ArrowLeft size={18} /></button><div className="min-w-0"><p className="gizmo-secondary">Gizmo · {projectLink?.projectTitle ?? (standalone ? 'Fristående fråga' : projectTitle || 'Projektfråga')} · {question?.number ? `F-${String(question.number).padStart(3, '0')} · ${questionStatuses[question.body.status]}` : question ? 'Fråga' : 'Ny fråga · Intern'}</p><h2 id={headingId}>{question?.body.title || 'Ny fråga'}</h2></div></div><button className={`${button} gizmo-icon-button`} title="Stäng" aria-label="Stäng fråga" disabled={busy} onClick={close}><X size={18} /></button></header>
      {question && <div className="gizmo-register-tabs gizmo-question-tabs" role="tablist" aria-label="Frågans innehåll" onKeyDown={event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
        event.preventDefault()
        const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]:not(:disabled)')), index = buttons.indexOf(document.activeElement as HTMLButtonElement)
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowLeft' ? -1 : 1) + buttons.length) % buttons.length
        buttons[next]?.focus(); buttons[next]?.click()
      }}>{tabs.map(([key, label, Icon]) => <button type="button" role="tab" className="gizmo-register-tab" key={key} id={`${headingId}-${key}`} aria-controls={`${headingId}-panel`} aria-selected={selectedTab === key} tabIndex={selectedTab === key ? 0 : -1} disabled={busy} onClick={() => void switchMode(key)}><Icon size={17} aria-hidden="true" />{label}</button>)}</div>}
      <div className="gizmo-question-panel-body" role={question ? 'tabpanel' : undefined} id={`${headingId}-panel`} aria-labelledby={question ? `${headingId}-${selectedTab}` : undefined}>
        {question?.activity && <section className="gizmo-question-summary" aria-label="Ansvarig, delning och svarsstatus">
          <div><span>Ansvarig</span><strong>{question.body.assignee?.name || 'Ej tilldelad'}</strong><small>{question.body.assignee?.email}</small></div>
          <div><span>Delning</span><strong>{questionSharingLabel(question.activity)}</strong></div>
          {question.activity.internalDueAt
            ? <div><span>Intern slutdag</span><strong>{stamp(question.activity.internalDueAt)}</strong></div>
            : <div><span>Svar senast</span><strong>{question.activity.dueAt ? stamp(question.activity.dueAt) : 'Inte angivet'}</strong></div>}
          <div><span>Senaste inkomna svar</span><strong>{questionReplyLabel(question.activity)}</strong>{question.activity.latestReply && <small>{stamp(question.activity.latestReply.createdAt)}{question.activity.latestReply.source === 'recorded' ? ' · registrerat internt' : ''}</small>}<button type="button" className="gizmo-text-button" onClick={() => void switchMode('dialogue')} disabled={busy}>Visa kommunikation</button></div>
        </section>}
        {activeTask && <section className="gizmo-question-callout" aria-label="Uppdrag kopplat till frågan">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0"><h3>Uppdrag till {activeTask.assigneeName || 'ansvarig'}</h3>
              <p>{awaitingDispatch ? 'Väntar på utskick' : taskLabels[activeTask.status] || activeTask.status}</p>
              {!closed && <p className="gizmo-secondary" id={`${headingId}-active-task`}>Uppdraget behöver bli klart eller avbrytas innan frågan kan avslutas.</p>}
            </div>
            {activeTask.canCancel && activeTask.version && !closed && !cancelTaskDraft && <button type="button" className={button} disabled={busy} onClick={() => setCancelTaskDraft({ id: activeTask.id, version: activeTask.version!, reason: '' })}>Avbryt uppdrag</button>}
          </div>
          {cancelTaskDraft?.id === activeTask.id && <div className="mt-3 space-y-2">
            <label>Orsak till avbrott<textarea className={field} rows={2} value={cancelTaskDraft.reason} disabled={busy} onChange={event => setCancelTaskDraft({ ...cancelTaskDraft, reason: event.target.value })} /></label>
            <div className="flex flex-wrap gap-2"><button type="button" className={`${button} gizmo-question-primary`} disabled={busy || !cancelTaskDraft.reason.trim()} onClick={() => void cancelLinkedTask()}>Bekräfta avbrott</button>
              <button type="button" className={button} disabled={busy} onClick={() => setCancelTaskDraft(null)}>Behåll uppdraget</button></div>
          </div>}
        </section>}
        {error && <p role="alert" className="gizmo-question-error">{error}</p>}
        {refreshError && <p role="alert" className="gizmo-question-error">{refreshError}</p>}
        {autosave.error && <div role="alert" className="gizmo-question-error"><p>{autosave.error}</p><button type="button" className={button} disabled={autosave.busy} onClick={() => void autosave.retry()}><RefreshCw size={16} />Försök spara igen</button><button type="button" className={button} disabled={autosave.busy} onClick={() => { if (!selected || !window.confirm('Ersätt det lokala frågeutkastet med den sparade frågan?')) return; const body = question?.body || emptyQuestion(), attached = questionAttachmentIds(question); autosave.discard({ questionId: selected, body, fileIds: attached, attachmentSelection: 1 }, question?.revision || 0); setDraft(body); setFileIds(attached) }}>Hämta sparad fråga</button></div>}
        {recoverableDrafts.length > 0 && <details className="gizmo-question-previous-files">
          <summary>Tidigare lokala utkast ({recoverableDrafts.length})</summary>
          <ul>{recoverableDrafts.map(item => <li key={item.id}>
            <button type="button" className={button} disabled={busy || dirty || autosave.busy}
              onClick={() => { if (data) void openItem(item.id, { id: item.id, userId: data.userId, drafts: standaloneDrafts }) }}>
              Öppna: {item.title || 'Utkast utan rubrik'}
            </button>
          </li>)}</ul>
        </details>}
        {localError && <p role="alert" className="gizmo-question-error">{localError}</p>}
        {notice && <p role="status">{notice}</p>}
        <fieldset className="gizmo-question-form" disabled={busy || Boolean(pending.current)}>
          {mode === 'details' && standalone && question && <QuestionProjectField key={question.id} endpoint={linkEndpoint} link={projectLink} canLink={Boolean(data?.canManageParticipants)} busy={busy || autosave.busy} onLink={linkQuestion} />}
          {['details', 'send'].includes(mode) && <>
            <label>Rubrik<input ref={titleInput} className={field} value={draft.title} maxLength={250} readOnly={closed} onChange={e => patch({ title: e.target.value })} /></label>
            <label>Fråga<textarea className={field} rows={5} value={draft.description} maxLength={12000} readOnly={closed} onChange={e => patch({ description: e.target.value })} /></label>
            <div className="gizmo-question-pair"><label>Sammanhang / möte<input className={field} value={draft.source} maxLength={500} readOnly={closed} onChange={e => patch({ source: e.target.value })} /></label><label>Mötesdatum (valfritt)<input className={field} type="date" min="0001-01-01" max="9999-12-31" value={draft.meetingDate} readOnly={closed} onChange={e => patch({ meetingDate: e.target.value })} /></label></div>
            <label>Ansvarig<select className={field} disabled={closed || taskOpen} title={taskOpen ? 'Byt ansvarig med knappen nedan' : undefined} value={draft.assignee ? `${draft.assignee.kind}:${draft.assignee.id}` : ''} onChange={e => patch({ assignee: assignees.find(a => `${a.kind}:${a.id}` === e.target.value) || null })}><option value="">Ej tilldelad</option>{draft.assignee && !assignees.some(a => a.id === draft.assignee?.id && a.kind === draft.assignee.kind) && <option value={`${draft.assignee.kind}:${draft.assignee.id}`}>{draft.assignee.name} (inte tillgänglig)</option>}{assignees.map(a => <option value={`${a.kind}:${a.id}`} key={`${a.kind}:${a.id}`}>{a.name}{a.email ? ` (${a.email})` : ''}{a.kind === 'customer' ? ' · Beställare' : a.kind === 'profile' ? ' · Intern' : ' · Kontakt'}</option>)}</select></label>
            {taskOpen && !closed && data?.canManageParticipants && <button type="button" className={button} onClick={() => void switchMode('reassign')}><Users size={16} />Byt ansvarig</button>}
            {activeTask && <div className="flex flex-wrap items-center gap-3"><p className="gizmo-secondary">Färdigdatum: {stamp(activeTask.dueAt)}</p>{!closed && !projectClosed && data?.canManageParticipants && <button type="button" className={button} onClick={() => void switchMode('reschedule')}><CalendarClock size={16} />Ändra färdigdatum</button>}</div>}
            {data?.customersAvailable === false && <p role="status" className="gizmo-secondary">Beställare i ansvariglistan behöver aktiveras i databasen.</p>}
            {!closed && <label>Status<select className={field} value={draft.status} onChange={e => patch({ status: e.target.value as QuestionBody['status'] })}>{Object.entries(questionStatuses).filter(([key]) => key !== 'closed').map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>}
          </>}
          {mode === 'reschedule' && <section className="gizmo-question-callout">
            <h3>Ändra färdigdatum</h3><p>Nuvarande färdigdatum: {activeTask ? stamp(activeTask.dueAt) : 'Uppgiften är inte längre aktiv'}</p>
            <div className="gizmo-question-pair"><label>Nytt färdigdatum<input className={field} type="date" min="0001-01-01" max="9999-12-31" value={due} onChange={e => compose(setDue, e.target.value)} required /></label><label>Klockslag (Stockholm)<input className={field} type="time" value={dueTime} onChange={e => compose(setDueTime, e.target.value)} required /></label></div>
            <p>Ansvarig, status, bilagor och befintlig uppgiftslänk behålls. Ändringen sparas i historiken och påminnelserna följer den nya tiden. Ingen ny tilldelning skickas.</p>
          </section>}
          {['answer', 'note', 'close', 'reopen'].includes(mode) && <>
            {mode === 'answer' && <label>Återgivet svar från (lämnas tomt för eget svar)<input className={field} maxLength={250} value={reportedBy} onChange={e => compose(setReportedBy, e.target.value)} /></label>}
            <label>{mode === 'answer' ? 'Svar' : mode === 'note' ? 'Intern anteckning' : mode === 'close' ? 'Avslutningsanteckning' : 'Skäl till återöppning'}<textarea className={field} rows={6} maxLength={12000} value={message} onChange={e => compose(setMessage, e.target.value)} /></label>
          </>}
          {mode === 'reassign' && <section className="gizmo-question-callout"><h3>Byt ansvarig</h3><p>Nuvarande ansvarig: {question?.body.assignee?.name || 'Ej tilldelad'}</p><label>Ny ansvarig<select className={field} value={replacement} onChange={e => { compose(setReplacement, e.target.value); setAssignmentConfirmed(false) }}><option value="">Välj person</option>{assignees.filter(a => a.id !== question?.body.assignee?.id || a.kind !== question.body.assignee.kind).map(a => <option key={`${a.kind}:${a.id}`} value={`${a.kind}:${a.id}`}>{a.name}{a.email ? ` (${a.email})` : ''}</option>)}</select></label><p>Historik, bilagor, status och svarstid behålls. Den gamla uppgiftslänken spärras. Ett nytt utskick görs separat. Deltagandet i gruppdialogen ändras inte för den tidigare ansvariga.</p><label className="gizmo-question-confirm"><input type="checkbox" checked={assignmentConfirmed} onChange={e => setAssignmentConfirmed(e.target.checked)} />Jag bekräftar bytet av ansvarig.</label></section>}
          {question && ['details', 'send'].includes(mode) && data?.canManageParticipants && !closed && (!taskOpen || awaitingDispatch) && <details className="gizmo-question-dispatch" open={mode === 'send'}><summary onClick={event => { event.preventDefault(); void switchMode(mode === 'send' ? 'details' : 'send') }}>{awaitingDispatch ? 'Skicka till ny ansvarig' : 'Skicka till ansvarig'}</summary><>
            <section className="gizmo-question-callout"><h3>{draft.assignee ? `Skickas till ${draft.assignee.name}` : 'Ingen ansvarig vald'}</h3>{!draft.assignee && <p>Välj ansvarig ovan under Fråga → Ansvarig. Valet sparas automatiskt.</p>}{draft.assignee?.email && <p>{draft.assignee.email}</p>}</section>
            {awaitingDispatch ? <p>Den nya ansvariga är sparad men uppgiften är inte skickad. Befintlig status och svarstid behålls: {stamp(activeTask!.dueAt)}. Tidigare uppgiftsbilagor finns kvar.</p> : <div className="gizmo-question-pair"><label>Svar senast<input className={field} type="date" min="0001-01-01" max="9999-12-31" value={due} onChange={e => compose(setDue, e.target.value)} required /></label><label>Klockslag för svar (Stockholm)<input className={field} type="time" value={dueTime} onChange={e => compose(setDueTime, e.target.value)} required /></label><label>Första uppföljning (valfritt)<input className={field} type="date" min="0001-01-01" max={due || '9999-12-31'} value={followup} onChange={e => compose(setFollowup, e.target.value)} /></label><label>Klockslag för uppföljning (Stockholm)<input className={field} type="time" value={followupTime} disabled={!followup} onChange={e => compose(setFollowupTime, e.target.value)} required={Boolean(followup)} /></label></div>}
            <QuestionReminderSchedule />
          </></details>}
          {['details', 'send'].includes(mode) && <QuestionAttachments caseId={caseId} questionId={question?.id || null} standalone={standalone} attachedIds={fileIds} files={questionFiles} historicalFiles={historicalFiles} projectFiles={files} task={activeTask} disabled={busy || Boolean(pending.current) || !draft.title.trim() || !draft.description.trim()} readOnly={Boolean(closed)} onChange={changeFiles} onUpload={upload} onWorking={value => { running.current = value; setBusy(value) }} onAttached={added => {
            if (!question) return
            setData(current => current ? { ...current, privateFiles: [...new Map([...(current.privateFiles || []), ...added.map(file => ({ ...file, questionId: question.id }))].map(file => [file.id, file])).values()] } : current)
            changeFiles([...new Set([...fileIds, ...added.map(file => file.id)])])
          }} />}
          {uploadEntries.length > 0 && <div className="mt-3 text-sm" aria-label="Uppladdning av bilagor"><p role="status" aria-live="polite">{uploadEntries.filter(entry => entry.status === 'done').length} av {uploadEntries.length} filer bifogade</p>
            <ul className="mt-2 space-y-2">{uploadEntries.filter(entry => entry.status !== 'done').map(entry => <li key={entry.id} className="flex min-w-0 flex-wrap items-center gap-2"><span className="min-w-0 break-all">{entry.file.name}</span><span className={entry.status === 'error' ? 'text-red-800' : ''}>{entry.status === 'uploading' ? 'Laddar upp…' : entry.error || 'Väntar'}</span>{entry.status === 'error' && <button type="button" className={`${button} gizmo-icon-button`} aria-label={`Ta bort misslyckad uppladdning: ${entry.file.name}`} title="Ta bort från uppladdningskön" disabled={busy} onClick={() => setUploadEntries(current => current.filter(value => value.id !== entry.id))}><X size={16} /></button>}</li>)}</ul>
            {failedUploads.length > 0 && <button type="button" className={`${button} mt-2`} disabled={busy} onClick={() => void upload(failedUploads.map(entry => entry.file), true)}><RefreshCw size={16} />Försök igen med misslyckade filer</button>}
          </div>}
          {mode === 'details' && activeTask && !awaitingDispatch && !closed && <section className="gizmo-question-attachment-update" aria-label="Uppdatera mottagaren"><h3>Uppdatera mottagaren</h3><p>{sharedFileIds.size ? `${sharedFileIds.size} ${sharedFileIds.size === 1 ? 'fil är delad' : 'filer är delade'} med ${activeTask.assigneeName}.` : `${activeTask.assigneeName} har fått frågan, men inga filer.`}</p><p>{newFileIds.length ? `${newFileIds.length} ${newFileIds.length === 1 ? 'ny bilaga är ännu inte delad' : 'nya bilagor är ännu inte delade'}.` : fileIds.length ? 'Alla aktuella bilagor är redan delade.' : 'Inga nya bilagor att dela.'}</p></section>}
          {mode === 'send' && <label className="gizmo-question-confirm"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />Jag har granskat mottagaren, frågetexten och de valda bilagorna inför utskick.</label>}
          {mode === 'send' && !taskOpen && !pending.current && sendRequirements.length > 0 && <section className="gizmo-question-callout" aria-label="Kvar inför utskick" id={`${headingId}-send-requirements`}><h3>Kvar inför utskick</h3><ul className="gizmo-question-requirements">{sendRequirements.map(item => <li key={item.field}>{item.message}</li>)}</ul></section>}
        </fieldset>
        {question && ['dialogue', 'participants'].includes(mode) && <QuestionDialogue key={`${question.id}:${mode}`}
          project={{ caseId, questionId: question.id, standalone }}
          endpoint={`/api/action-cases/${caseId}/questions/${question.id}/dialogue`} fileBase={`/api/action-cases/${caseId}/questions/${question.id}/files`}
          mode={mode as 'dialogue' | 'participants'} footerTarget={mode === 'participants' ? dialogueFooter : undefined} onRead={acknowledgeTaskReplies}
          storageKey={draftKey(question.id, 'dialogue')} onFlush={registerDialogueFlush} onRefresh={refreshLinkedTasks}
          taskReply={taskReply} hasSharedDialogue={question.dialogueHistory?.some(e => e.operation === 'share')}
          people={questionAssigneeOptions(data?.assignees || [], question.body.assignee)} files={questionFiles} responsible={question.body.assignee}
          internalNoteFileIds={question.events.filter(event => event.operation === 'note').flatMap(event => event.files.map(file => file.id))}
          preview={{ title: question.body.title, description: question.body.description }} internalEvents={[
            ...question.events.filter(e => e.operation === 'note').map(e => ({ id: e.id, actorName: e.actorName, text: e.text, createdAt: e.createdAt, label: 'Intern anteckning', files: e.files.map(f => ({ ...f, href: `/api/action-cases/${caseId}/attachments/${f.id}` })) })),
            ...question.tasks.flatMap(task => task.events.map(e => ({
              id: e.id, actorName: e.actorName, text: questionTaskEventText(e), createdAt: e.createdAt, label: 'Enskild uppdragsdialog · inte delad med övriga deltagare',
              files: (e.fileIds || []).flatMap(id => {
                const file = task.files.find(f => f.id === id)
                return file ? [{ id, name: file.name, image: file.image, href: `/api/action-cases/${caseId}/questions/tasks/${task.id}/files/${id}` }] : []
              }),
            }))),
          ]} noteRevision={question.revision} onNote={async attempt => {
          if (!await autosave.flush()) throw new Error('Frågan behöver sparas före anteckningen.')
          const response = await fetch(`/api/action-cases/${caseId}/questions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ operation: 'note', questionId: question.id, requestId: attempt.requestId, revision: attempt.revision, text: attempt.text, fileIds: attempt.fileIds, reportedBy: '' }) })
          const result = await response.json()
          if (!response.ok || result.questionId !== question.id) throw new Error(result.error || 'Anteckningen kunde inte bekräftas sparad.')
          autosave.acknowledge(attempt.revision + 1)
          await refresh()
        }} onBusy={setBusy} onDirty={setDialogueDirty} onChanged={dialogueChanged} onStatus={setDialogueSaveStatus} />}
        {mode === 'history' && <>
          {question?.dialogueHistory?.some(e => e.operation === 'participants') && <p className="gizmo-secondary gizmo-question-notice">Äldre deltagarurval sparades med personreferenser. Namnen visas enligt kontaktregistret.</p>}
          <ol className="gizmo-question-history">{history.map(e => 'projectTitle' in e ? <li key={e.id}><h3>Kopplad till {e.projectTitle}</h3><p className="gizmo-secondary">{e.actorName} · {stamp(e.createdAt)}</p></li> : 'revision' in e ? <li key={e.id}><h3>{labels[e.operation] || e.operation}</h3><p className="gizmo-secondary">{e.actorName} · {stamp(e.createdAt)}</p>{e.reportedBy && <p>Återgivet svar från {e.reportedBy}, registrerat av {e.actorName}</p>}{e.text && <p className="whitespace-pre-wrap">{e.text}</p>}<details><summary>Frågans version {e.revision}</summary><p><strong>{e.body.title}</strong></p><p className="whitespace-pre-wrap">{e.body.description}</p><p>{e.body.source} {e.body.meetingDate}</p><p>Ansvarig: {e.body.assignee?.name || 'Ej tilldelad'} · {questionStatuses[e.body.status]}</p></details>{e.files.map(f => <a key={f.id} className="gizmo-question-file-link" target="_blank" rel="noreferrer" href={`/api/action-cases/${caseId}/attachments/${f.id}`}><ExternalLink size={16} />{f.name}</a>)}</li> : <li key={e.id}>
            <h3>{e.operation === 'participants' ? 'Deltagarurval sparat' : 'Frågan delad med deltagarna'}</h3><p className="gizmo-secondary">{e.actorName} · {stamp(e.createdAt)}</p>
            {e.operation === 'participants' ? <>
              {e.added === null || e.removed === null ? <p>Tidigare urval saknas som jämförelseunderlag.</p> : <>{e.added.length > 0 && <p>Tillagda i urvalet: {e.added.map(p => p.name).join(', ')}</p>}{e.removed.length > 0 && <p>Borttagna ur urvalet: {e.removed.map(p => p.name).join(', ')}</p>}{!e.added.length && !e.removed.length && <p>Oförändrat urval.</p>}</>}
              <details><summary>Sparat deltagarurval</summary><ul>{e.selected.map(p => <li key={p.key}>{p.name}</li>)}</ul></details>
            </> : <>
              {e.snapshot && <details><summary>Underlaget som delades</summary><strong>{e.snapshot.title}</strong><p className="whitespace-pre-wrap">{e.snapshot.description}</p></details>}
              {e.files.map(f => <a key={f.id} className="gizmo-question-file-link" target="_blank" rel="noreferrer" href={`/api/action-cases/${caseId}/questions/${question?.id}/files/${f.id}`}><ExternalLink size={16} />{f.name}</a>)}
              <ul className="gizmo-question-deliveries">{e.deliveries.map(d => <li key={d.id}><strong>{d.name}</strong>: {questionDeliveryLabels[d.status] || d.status}{d.sentAt && <> · {stamp(d.sentAt)}</>}</li>)}</ul>
              {!e.deliveries.length && <p>Inga mejlutskick registrerade för delningen.</p>}
            </>}
          </li>)}</ol>
        </>}
        {['details', 'send'].includes(mode) && question?.tasks.map(task => <details className="gizmo-question-task" key={task.id}><summary>Uppgift till {task.assigneeName} · {taskLabels[task.status] || task.status}</summary><p>Svar senast {stamp(task.dueAt)}</p>{task.files.filter(f => !f.sourceAttachmentId).map(f => f.text !== null ? <div className="gizmo-question-task-event" key={f.id}><h4>{f.name}</h4><p className="whitespace-pre-wrap">{f.text}</p></div> : <a className="gizmo-question-file-link" key={f.id} target="_blank" rel="noreferrer" href={`/api/action-cases/${caseId}/questions/tasks/${task.id}/files/${f.id}`}><ExternalLink size={16} />{f.name}</a>)}</details>)}
      </div>
      <footer>
        <span role="status">{busy ? 'Arbetar…' : autosave.busy ? 'Sparar…' : autosave.error || localError ? 'Sparfel · utkastet finns kvar' : ['dialogue', 'participants'].includes(mode) && dialogueSaveStatus ? dialogueSaveStatus : mode === 'send' ? pending.current ? 'Utskicket kunde inte bekräftas' : 'Inte skickat · utkast på den här enheten' : autosave.dirty || !['details', 'history', 'participants', 'dialogue'].includes(mode) ? 'Utkast sparat på den här enheten' : question ? 'Sparat internt' : 'Ny fråga'}</span>
        <div className="flex flex-wrap gap-2">
          {question && mode === 'details' && <button className={button} disabled={busy || dirty || (closed ? projectClosed : taskOpen)} aria-describedby={!closed && taskOpen ? `${headingId}-active-task` : undefined} title={closed && projectClosed ? 'Återöppna projektet först' : undefined} onClick={() => switchMode(closed ? 'reopen' : 'close')}>{closed ? 'Återöppna' : 'Avsluta fråga'}</button>}
          <button className={button} onClick={close} disabled={busy}>Stäng</button>
          {mode === 'participants' && <div ref={setDialogueFooter} className="gizmo-question-footer-actions" />}
          {mode === 'details' && !question && <button className={`${button} gizmo-question-primary`} disabled={detailsDisabled} onClick={() => void write('create')}><Save size={16} />{autosave.busy ? 'Skapar…' : autosave.error ? 'Försök skapa igen' : 'Skapa fråga'}</button>}
          {mode === 'details' && !closed && (!standalone || returnToTodo) && <button className={`${button}${activeTask ? ' gizmo-icon-button' : ''}`} title="Spara och skapa nästa" aria-label="Spara och skapa nästa" disabled={detailsDisabled || Boolean(pending.current)} onClick={() => void write(question ? 'update' : 'create', true)}><Plus size={16} />{!activeTask && 'Spara och skapa nästa'}</button>}
          {mode === 'details' && activeTask && !awaitingDispatch && !closed && data?.canManageParticipants && <button className={`${button} gizmo-question-primary`} disabled={busy || autosave.busy || autosave.dirty || !activeTask.version || (!pending.current && !newFileIds.length)} onClick={() => void write('share_files')}><Send size={16} />{busy ? pending.current ? 'Skickar uppdateringen…' : 'Arbetar…' : pending.current ? 'Försök skicka uppdateringen igen' : `Skicka uppdatering till ${activeTask.assigneeName}`}</button>}
          {mode === 'send' && !taskOpen && !pending.current && sendRequirements.length > 0 && <span className="gizmo-secondary">{sendRequirements.length} {sendRequirements.length === 1 ? 'uppgift' : 'uppgifter'} kvar inför utskick</span>}
          {mode === 'reassign' && !pending.current && <button className={button} disabled={busy} onClick={() => void switchMode('details')}>Avbryt byte</button>}
          {mode === 'reschedule' && !pending.current && <button className={button} disabled={busy} onClick={() => void switchMode('details')}>Avbryt datumändring</button>}
          {!['details', 'history', 'dialogue', 'participants'].includes(mode) && !(mode === 'send' && taskOpen && !awaitingDispatch) && <button className={`${button} gizmo-question-primary`} aria-describedby={mode === 'send' && sendRequirements.length && !pending.current ? `${headingId}-send-requirements` : undefined} disabled={busy || autosave.busy || (!pending.current && (mode === 'reschedule' ? !canSaveDue : mode === 'send' ? sendRequirements.length > 0 : mode === 'reassign' ? !replacement || !assignmentConfirmed : !message.trim()))} onClick={() => void write(mode === 'send' && awaitingDispatch ? 'dispatch_reassignment' : mode)}>{busy ? <Loader2 size={16} className="animate-spin" /> : mode === 'send' ? <Send size={16} /> : <Save size={16} />}{busy ? mode === 'send' ? 'Skickar…' : 'Sparar…' : pending.current ? 'Försök igen' : mode === 'reschedule' ? 'Spara färdigdatum' : mode === 'reassign' ? 'Bekräfta byte' : mode === 'send' ? awaitingDispatch ? 'Skicka till ny ansvarig' : 'Skicka uppgift' : mode === 'note' ? 'Publicera intern anteckning' : mode === 'close' ? 'Avsluta fråga' : mode === 'reopen' ? 'Återöppna fråga' : 'Skicka svar'}</button>}
        </div>
      </footer>
    </div>
  </div>, document.body) : null
  if (standalone) return <>{!selected && (error || refreshError) && <p role="alert" className="gizmo-question-error">{error || refreshError}</p>}
    {!selected && loading && <p role="status" className="gizmo-secondary">Hämtar frågan…</p>}{panel}</>
  return <section className="gizmo-questions" aria-label="Frågor och beslut" hidden={!active}>
    <div className="gizmo-section-heading"><h2>Frågor och beslut</h2><div className="flex gap-2"><button className={`${button} gizmo-icon-button`} disabled={listLoading || loading || busy} title="Hämta sparade frågor och svar" aria-label="Hämta sparade frågor och svar" onClick={() => void refreshList()}><RefreshCw size={17} /></button><button className={button} disabled={!register || loading || projectClosed} title={projectClosed ? 'Återöppna projektet först' : undefined} onClick={() => void openItem(null)}><Plus size={17} />Ny fråga</button></div></div>
    {register && onOpenContract && contractVersions.some(version => version.signedCopyTask && !version.releasedAt && (register.canManageParticipants || version.signedCopyTask.assigneeProfileId === register.userId)) && <section className="mb-5 border-b border-slate-200 pb-4" aria-label="Interna projektuppgifter"><h3 className="mb-2 font-semibold">Interna projektuppgifter</h3>
      {contractVersions.filter(version => version.signedCopyTask && !version.releasedAt && (register.canManageParticipants || version.signedCopyTask.assigneeProfileId === register.userId)).map(version => <div key={version.id} className="flex flex-wrap items-center justify-between gap-3 py-2"><div><strong>Ladda upp signerat avtal</strong><p className="text-sm text-slate-600">Avtalsversion {version.version} · {version.delivery?.signedCopy ? 'Klar · Underskriven kopia registrerad' : 'Återstår att registrera'}{!version.delivery?.signedCopy && version.signedCopyTask?.dueAt ? ` · Senast ${stamp(version.signedCopyTask.dueAt)}` : ''}</p></div><button type="button" className={button} disabled={busy} onClick={onOpenContract}>{version.delivery?.signedCopy ? 'Visa underskriven kopia' : 'Ladda upp signerad PDF'}</button></div>)}
    </section>}
    {!selected && error && <p role="alert" className="gizmo-question-error">{error}</p>}{!selected && notice && <p role="status">{notice}</p>}
    {!selected && refreshError && <p role="alert" className="gizmo-question-error">{refreshError}</p>}
    <div className="gizmo-question-toolbar"><label className="gizmo-question-search"><Search size={17} /><input className={field} placeholder="Sök frågor" aria-label="Sök frågor" value={search} onChange={e => setSearch(e.target.value)} /></label><label>Visa<select className={field} aria-label="Filtrera frågor" value={filter} onChange={e => setFilter(e.target.value)}><option value="active">Aktiva</option><option value="all">Alla</option><option value="closed">Avslutade</option></select></label><span className="gizmo-secondary" role="status">{opening ? 'Hämtar frågan…' : listLoading ? 'Hämtar…' : `${rows.length} ${rows.length === 1 ? 'fråga' : 'frågor'}`}</span></div>
    <div className="gizmo-question-table" role="table" aria-label="Projektfrågor">
      <div role="row" className="gizmo-question-table-head"><span role="columnheader">Nr / Fråga</span><span role="columnheader">Ansvarig</span><span role="columnheader">Status</span><span role="columnheader">Skapad</span><span role="columnheader">Uppdaterad</span></div>
      {rows.map(q => {
        const href = 'caseId' in q && typeof q.caseId === 'string' ? standaloneQuestionUrl(q.caseId, q.id, caseId) : null
        const title = <><span className="gizmo-secondary">F-{String(q.number).padStart(3, '0')}{href ? ' · Från Att göra' : ''}</span><strong>{q.body.title}</strong></>
        return <div role="row" key={q.id} className="gizmo-question-table-row" onClick={event => {
          if ((event.target as HTMLElement).closest('button,a,input,select,textarea')) return
          if (href) window.location.assign(href)
          else void openItem(q.id)
        }}>
        <div role="cell">{href ? <a className="gizmo-question-open" href={href}>{title}</a> : <button className="gizmo-question-open" onClick={() => void openItem(q.id)}>{title}{opening === q.id && <Loader2 className="animate-spin" size={16} aria-hidden="true" />}</button>}</div>
        <span role="cell">{q.body.assignee?.name || 'Ej tilldelad'}</span><span role="cell">{questionStatuses[q.body.status]}{q.activity && <><small className="gizmo-question-row-status">{questionSharingLabel(q.activity)}</small><small className="gizmo-question-row-status">{questionReplyLabel(q.activity)}</small></>}</span>
        <span role="cell" className="gizmo-secondary gizmo-question-date"><span className="gizmo-question-date-label">Skapad: </span>{q.createdAt ? <time dateTime={q.createdAt}>{stamp(q.createdAt)}</time> : '-'}</span>
        <span role="cell" className="gizmo-secondary gizmo-question-date"><span className="gizmo-question-date-label">Uppdaterad: </span><time dateTime={q.updatedAt}>{stamp(q.updatedAt)}</time></span>
      </div>})}
    </div>
    {register && !listLoading && !rows.length && <div className="gizmo-question-empty"><MessageSquare size={22} /><p>{search || filter === 'closed' ? 'Inga frågor matchar urvalet.' : 'Inga öppna projektfrågor.'}</p></div>}{panel}
  </section>
}
