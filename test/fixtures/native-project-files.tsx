import { createRoot } from 'react-dom/client'
import { AppToastProvider } from '@/components/ui/AppToastProvider'
import ActionCaseProject from '@/components/tasks/ActionCaseProject'
import UppdragScope from '@/components/tasks/UppdragScope'
import { caseId, workspace } from './native-project-files-data'

const fixture = window as typeof window & { gizmoUpload: (bucket: string, path: string, file: File) => Promise<{ error: unknown }> }
fixture.gizmoUpload = async (bucket, path, file) => {
  const res = await fetch('/fixture-upload', { method: 'PUT', body: file, headers: { 'X-Fixture-Bucket': bucket, 'X-Fixture-Path': path } })
  return { error: res.ok ? null : 'Isolated upload failed' }
}

const project = workspace.cases[0]
createRoot(document.getElementById('root')!).render(<AppToastProvider><UppdragScope><div className="gizmo-workspace">
  <ActionCaseProject caseId={caseId} initialWorkspace={workspace} initialOffer={null} issuerName="Fiktivt bolag" replyEmail=""
    initialView="files" fileLibraryPilot projectOptions={[project, { id: 'test-other', title: 'Annat fiktivt projekt', status: 'pricing' }]} />
</div></UppdragScope></AppToastProvider>)
