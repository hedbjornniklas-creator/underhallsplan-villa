import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import NativeProjectFiles from '@/components/tasks/NativeProjectFiles'
import UppdragScope from '@/components/tasks/UppdragScope'
import type { ActionCaseAttachmentView, ActionCaseView } from '@/lib/action-cases/contracts'

const caseId = 'c0d0e0a0-0000-4000-8000-000000000001'
const attachments: ActionCaseAttachmentView[] = ['A', 'B'].map((revision, n) => ({
  id: `c0d0e0a0-0000-4000-8000-00000000000${n + 2}`, actionCaseItemId: null,
  title: null, type: 'document', fileName: `Koksritning-${revision}.pdf`, contentType: 'application/pdf',
  fileSizeBytes: 1200, grantedParticipantIds: [], createdAt: `2026-12-0${n + 1}T12:00:00Z`,
}))
attachments.push({
  id: 'c0d0e0a0-0000-4000-8000-000000000004', actionCaseItemId: null, title: null,
  type: 'document', fileName: 'Koksritning-Material.docx', contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  fileSizeBytes: 1200, grantedParticipantIds: [], createdAt: '2026-12-01T16:00:00Z',
}, {
  id: 'c0d0e0a0-0000-4000-8000-000000000005', actionCaseItemId: null, title: null,
  type: 'image', fileName: 'Z-Detaljbild.png', contentType: 'image/png',
  fileSizeBytes: 1200, grantedParticipantIds: [], createdAt: '2026-12-01T08:00:00Z',
})
const project: ActionCaseView = {
  id: caseId, title: 'Fiktivt köksprojekt', customerName: 'Testbeställare', customerEmail: null, customerPhone: null,
  propertyAddress: 'Fiktiv adress', sourceKind: 'manual', sourceReference: null, description: null, status: 'in_progress', siteVisitAt: null,
  createdAt: attachments[0].createdAt, updatedAt: attachments[1].createdAt, items: [], participants: [], attachments,
}
function View() {
  const [folder, setFolder] = useState<string | null>(null)
  return <UppdragScope><main className="gizmo-workspace mx-auto max-w-5xl px-4 py-6"><div className="gizmo-section-heading"><h1 className="text-xl font-semibold">Bilder och filer</h1></div><NativeProjectFiles project={project} active busy={false} folderId={folder} refreshKey={0}
    onFolder={setFolder} onAccess={() => {}} onDelete={() => {}} /></main></UppdragScope>
}
createRoot(document.getElementById('root')!).render(<View />)
