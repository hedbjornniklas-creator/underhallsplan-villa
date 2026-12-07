'use client'

import { useMemo } from 'react'
import { useRouter } from 'next/navigation'
import UppdragScope from './UppdragScope'
import ProjectQuestions from './ProjectQuestions'
import { ProjectSaveProtectionProvider } from './ProjectSaveProtection'
import { standaloneQuestionUrl } from '@/lib/action-cases/questionActivity'

const noop = () => {}

export default function StandaloneQuestion({ caseId, questionId }: { caseId: string; questionId: string | null }) {
  const router = useRouter()
  const request = useMemo(() => ({ id: questionId, token: 1 }), [questionId])
  const close = () => router.push('/uppdrag?view=current')
  return <ProjectSaveProtectionProvider onLocate={noop}><UppdragScope><main className="gizmo-workspace gizmo-index">
    <div className="gizmo-index-inner"><h1>Att göra</h1>
      <a className="gizmo-button" href="/uppdrag?view=current">Tillbaka till Att göra</a>
      <ProjectQuestions caseId={caseId} active openRequest={request} standalone returnToTodo files={[]} onFiles={noop} onDirty={noop}
        onOpened={(id) => window.history.replaceState(null, '', standaloneQuestionUrl(caseId, id))}
        onNewDraft={() => window.history.replaceState(null, '', standaloneQuestionUrl(caseId, null))} onClosed={close} />
    </div>
  </main></UppdragScope></ProjectSaveProtectionProvider>
}
