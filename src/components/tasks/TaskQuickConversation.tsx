'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUpRight, LockKeyhole, MessageSquare, Send, X } from 'lucide-react'
import type { TaskView, TaskWorkspace } from '@/lib/tasks/contracts'
import { questionStatuses } from '@/lib/action-cases/projectQuestions'
import { questionSharingLabel, questionReplyLabel } from '@/lib/action-cases/questionActivity'
import { formatTaskDateTime } from '@/lib/tasks/dateTime'
import { conversationLines, postInbox, quickRecipient, readDialogue, visibleReceipts, type QuickConversation } from '@/lib/tasks/quickActions'
import { taskStatusLabel } from './TaskStatusBadge'

type Audience = 'note' | 'direct' | 'shared'
type Props = {
  task: TaskView; raw: TaskWorkspace; onOpen: () => void; onClose: () => void
  onRead: (ids: string[], cursors: Map<string, string>) => void
  onSaved: (text: string) => void; onBusy: (busy: boolean) => void
  drafts: Map<string, { text: string; requestId: string }>
}

export default function TaskQuickConversation({ task, raw, onOpen, onClose, onRead, onSaved, onBusy, drafts }: Props) {
  const q = task.projectQuestion
  const member = Boolean(q || task.issuerId === raw.currentUser.id || (task.assignee.kind === 'profile' && task.assignee.id === raw.currentUser.id))
  // Opening the panel takes a snapshot: a read receipt must not switch to a different message mid-reply.
  const [initial] = useState(() => ({
    task, sources: q ? raw.tasks.filter(t => q.taskIds.includes(t.id)) : [task], unreadId: q?.unreadReplyIds?.at(-1),
  }))
  const [detail, setDetail] = useState<QuickConversation | undefined>(() => !q && member ? {} : undefined)
  const [expand, setExpand] = useState(false)
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  const [choice, setChoice] = useState<Audience>()
  const [retry, setRetry] = useState(0)
  const [, rerender] = useState(0)
  const direct = quickRecipient(task, raw)
  const dialogue = detail?.dialogue
  const recipients = dialogue?.sharedAt ? dialogue.participants.filter(p => p.shared && p.id !== dialogue.viewerId) : []
  const shared = recipients.length > 0
  const history = useMemo(() => detail ? conversationLines(initial.task, initial.sources, raw.currentUser.name, detail) : [],
    [initial, raw.currentUser.name, detail])
  const sharedPreview = dialogue?.messages.some(m => m.id === history.at(-1)?.id)
  const audience = choice || (shared && sharedPreview ? 'shared' : direct ? 'direct' : shared ? 'shared' : 'note')
  const key = [task.id, audience, audience === 'direct' ? direct?.taskId + ':' + direct?.recipient.id :
    audience === 'shared' ? recipients.map(p => p.id).sort().join(',') : ''].join(':')
  const draft = drafts.get(key)
  const closed = ['approved','cancelled'].includes(task.status) || dialogue?.status === 'closed'
  const path = '/api/tasks/quick?id=' + task.id + (q ? '&caseId=' + q.caseId : '')
  const acknowledged = useRef<QuickConversation | undefined>(undefined)
  const thread = useRef<HTMLDivElement>(null)
  const loadingHistory = expand && !detail?.full && !error

  useEffect(() => {
    const question = initial.task.projectQuestion
    if (!member || (!expand && !question)) return
    const controller = new AbortController()
    const preview = '&view=latest' + (initial.unreadId ? '&unreadId=' + initial.unreadId : '')
    fetch(expand ? path : path + preview, { cache: 'no-store', signal: controller.signal }).then(async r => {
      const result = await r.json()
      if (!r.ok || (question && !result.dialogue) || (expand && !result.notes)) throw new Error(result.error || 'Kunde inte öppna dialogen.')
      if (!controller.signal.aborted) setDetail({ ...result, full: expand })
    }).catch(e => { if (!controller.signal.aborted) setError(e.message) })
    return () => controller.abort()
  }, [path, retry, member, expand, initial])

  useEffect(() => {
    if (!detail || acknowledged.current === detail) return
    if (thread.current && detail.full) thread.current.scrollTop = thread.current.scrollHeight
    acknowledged.current = detail
    const { replies, cursors } = visibleReceipts(task, initial.sources, detail, new Set(history.map(m => m.id)))
    if (!replies.length && !cursors.size) return
    void Promise.all([
      ...(q && replies.length ? [readDialogue(q.caseId, q.id, replies)] : []),
      ...Array.from(cursors, ([id, throughEventId]) => postInbox({ action: 'read_task', id, throughEventId })),
    ]).then(() => onRead(replies, cursors)).catch(() => setError('Läsmarkeringen kunde inte sparas. Öppna dialogen igen.'))
  }, [detail, history, task, q, initial, onRead])

  async function save() {
    if (sending || closed || !draft?.text.trim() || !detail) return
    const { requestId } = draft
    const text = draft.text.trim()
    setSending(true); onBusy(true); setError('')
    try {
      if (q) {
        const base = '/api/action-cases/' + q.caseId + '/questions'
        if (audience === 'note') {
          const result = await postInbox({ operation: 'note', questionId: task.id, requestId, revision: q.revision,
            text, fileIds: [], reportedBy: '' }, base)
          if (result.questionId !== task.id) throw new Error('Kunde inte bekräfta sparningen.')
        } else {
          if (!dialogue || (audience === 'direct' ? !direct : !shared)) throw new Error('Kontrollera mottagaren i frågan.')
          const result = await postInbox({ operation: audience === 'direct' ? 'task_reply' : 'reply',
            requestId, text, fileIds: [], version: dialogue.version,
            ...(audience === 'direct' ? { taskId: direct!.taskId, recipient: direct!.recipient } : {}),
          }, base + '/' + task.id + '/dialogue')
          if (result.questionId !== task.id || result.messageId !== requestId) throw new Error('Kunde inte bekräfta svaret.')
        }
      } else {
        const result = await postInbox({ action: audience === 'note' ? 'note' : 'reply', id: task.id,
          message: text, requestId, version: task.version, ...(audience === 'direct' ? { recipientId: direct?.recipient.id } : {}) })
        if (result.saved !== requestId) throw new Error('Kunde inte bekräfta sparningen.')
      }
      drafts.delete(key)
      onSaved(audience === 'note' ? 'Sparat internt' : 'Svar sparat')
    } catch (e) { setError(e instanceof Error ? e.message : 'Kunde inte spara. Texten är kvar.') }
    finally { setSending(false); onBusy(false) }
  }

  return <section className="gq-panel" aria-label={'Kommunikation: ' + task.title}>
    <div className="gq-flex">
      <strong>{task.title}</strong>
      {detail && !detail.full && <button className="gq-link" disabled={sending || loadingHistory}
        onClick={() => { setChoice(audience); setError(''); setExpand(true); setRetry(n => n + 1) }}>
        {loadingHistory ? 'Hämtar historik…' : 'Visa historik'}
        {!loadingHistory && task.unreadMessageCount > 0 && ' (' + task.unreadMessageCount + ' olästa)'}
      </button>}
      <button className="gq-link" disabled={sending} onClick={onOpen}>Öppna {q ? 'fråga' : 'uppgift'} <ArrowUpRight size={16}/></button>
      <button className="gq-icon" disabled={sending} title="Stäng snabbsvar" aria-label="Stäng snabbsvar" onClick={onClose}><X size={17}/></button>
    </div>
    <p className="gq-meta">{[task.contextLabel, task.assignee.name, q ? questionStatuses[q.body.status] : taskStatusLabel(task.status),
      q && questionSharingLabel(q.activity), q && questionReplyLabel(q.activity),
      task.dueAt && formatTaskDateTime(task.dueAt,task.dueTimeZone,'compact')].filter(Boolean).join(' · ')}</p>
    {task.description && (detail?.full || (detail && !history.length)) && <p className="gq-description">{task.description}</p>}
    {!member ? <p>Öppna uppgiften för mer information.</p> : !detail && !error ? <p role="status">Hämtar dialog…</p> : null}
    {error && <p role="alert">{error} {!detail && <button className="gq-link" onClick={() => { setError(''); setRetry(retry + 1) }}>Försök igen</button>}</p>}
    {detail && history.length > 0 && <div ref={thread} className="gq-history" tabIndex={0}>
      {history.map(m => <article key={m.id} data-note={m.label === 'Internt'}>
        <span className="gq-meta"><b>{m.actor}</b> · {formatTaskDateTime(m.at,'Europe/Stockholm','compact')} {m.label && ' · ' + m.label}</span>
        <p>{m.text}</p>{!!m.files && <button onClick={onOpen} className="gq-link">Visa bilagor ({m.files})</button>}
      </article>)}
    </div>}
    {detail && !closed && <>
      <div className="gq-flex gq-audience">
        {direct && <button disabled={sending} aria-pressed={audience === 'direct'} onClick={() => setChoice('direct')}><MessageSquare size={15}/>Svar till {direct.name}</button>}
        {shared && <button disabled={sending} aria-pressed={audience === 'shared'} onClick={() => setChoice('shared')}>Svar till deltagare ({recipients.length})</button>}
        <button disabled={sending} aria-pressed={audience === 'note'} onClick={() => setChoice('note')}><LockKeyhole size={15}/>Intern kommentar</button>
      </div>
      <div className="gq-compose">
        <textarea disabled={sending} rows={2} maxLength={4000} value={draft?.text || ''}
          aria-label={audience === 'note' ? 'Intern kommentar' : 'Snabbsvar'}
          placeholder={audience === 'note' ? 'Skriv en intern kommentar…' : 'Skriv ett svar…'}
          onChange={event => {
            if (event.target.value) drafts.set(key, { text: event.target.value, requestId: crypto.randomUUID() })
            else drafts.delete(key)
            rerender(n => n + 1)
          }}/>
        <button className="gq-primary" disabled={sending || loadingHistory || !draft?.text.trim()} onClick={save}>
          {audience === 'note' ? <LockKeyhole size={16}/> : <Send size={16}/>}
          {sending ? 'Sparar…' : audience === 'note' ? 'Spara internt' : 'Skicka svar'}
        </button>
      </div>
      <p className="gq-meta">{audience === 'note' ? q ? 'Bara internt i frågan. Ingen avisering.' : 'Bara synlig för dig. Ingen avisering.'
        : 'Till: ' + (audience === 'shared' ? recipients.map(p => p.name).join(', ') : direct?.name)}</p>
    </>}
  </section>
}
