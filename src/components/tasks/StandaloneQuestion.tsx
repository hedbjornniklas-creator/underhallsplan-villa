'use client'

import { useMemo } from 'react'
import { useRouter } from 'next/navigation'
import UppdragScope from './UppdragScope'
import ProjectQuestions from './ProjectQuestions'
import { ProjectSaveProtectionProvider } from './ProjectSaveProtection'
import { standaloneQuestionDraftUrl, standaloneQuestionUrl } from '@/lib/action-cases/questionActivity'

const noop = () => {}

export default function StandaloneQuestion({ caseId, questionId, draftId, returnProject }: { caseId: string; questionId: string | null; draftId?: string; returnProject?: string }) {
  const router = useRouter()
  const request = useMemo(() => ({ id: questionId, draftId, token: 1 }), [questionId, draftId])
  const backHref = returnProject ? `/uppdrag/${encodeURIComponent(returnProject)}?view=questions` : '/uppdrag?view=current'
  const close = () => router.push(backHref)
  return <ProjectSaveProtectionProvider onLocate={noop}><UppdragScope><main className="gizmo-workspace gizmo-index">
    <div className="gizmo-index-inner"><h1>Att göra</h1>
      <a className="gizmo-button" href={backHref}>{returnProject ? 'Tillbaka till projektets frågor' : 'Tillbaka till Att göra'}</a>
      <ProjectQuestions caseId={caseId} active openRequest={request} standalone returnToTodo={!returnProject} files={[]} onFiles={noop} onDirty={noop}
        onOpened={(id) => window.history.replaceState(null, '', standaloneQuestionUrl(caseId, id, returnProject))}
        onNewDraft={(id) => window.history.replaceState(null, '', standaloneQuestionDraftUrl(caseId, id))} onClosed={close} />
    </div>
  </main></UppdragScope></ProjectSaveProtectionProvider>
}
