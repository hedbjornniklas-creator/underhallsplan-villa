import type { ActionCaseAttachmentView, ActionCaseCostLineView, ActionCaseView, ActionCaseWorkspace } from '@/lib/action-cases/contracts'

export const caseId = 'c0d0e0a0-0000-4000-8000-000000000001'
export const participantId = 'c0d0e0a0-0000-4000-8000-000000000006'
export const itemId = 'c0d0e0a0-0000-4000-8000-000000000007'
const attachments: ActionCaseAttachmentView[] = ['A', 'B'].map((revision, n) => ({
  id: `c0d0e0a0-0000-4000-8000-00000000000${n + 2}`, actionCaseItemId: null,
  title: null, type: 'document', fileName: `Koksritning-${revision}.pdf`, contentType: 'application/pdf',
  fileSizeBytes: 1200, grantedParticipantIds: [], createdAt: `2026-12-0${n + 1}T12:00:00Z`,
}))
attachments.push({
  id: 'c0d0e0a0-0000-4000-8000-000000000004', actionCaseItemId: null,
  type: 'document', fileName: 'Koksritning-Material.docx', title: null, contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  fileSizeBytes: 1200, grantedParticipantIds: [], createdAt: '2026-12-01T16:00:00Z',
}, {
  id: 'c0d0e0a0-0000-4000-8000-000000000005', actionCaseItemId: null,
  type: 'image', fileName: 'Z-Detaljbild.png', title: null, contentType: 'image/png',
  fileSizeBytes: 1200, grantedParticipantIds: [], createdAt: '2026-12-01T08:00:00Z',
})
const workLine: ActionCaseCostLineView = {
  id: 'c0d0e0a0-0000-4000-8000-000000000008',
  category: 'material', description: 'Köksmaterial', quantity: 1, unit: 'st', unitCost: 1000, markupPercent: 15, reservePercent: 5, vatRate: 25,
  priceSource: 'manual', sourceUrl: null, sourceCheckedAt: null, verified: false, sortOrder: 1, quantityBasis: 'provided', notes: null,
}
const project: ActionCaseView = {
  id: caseId, title: 'Fiktivt köksprojekt', customerName: 'Testbeställare', customerEmail: null, customerPhone: null,
  projectNumber: 1, isBuildingProject: true,
  propertyAddress: 'Fiktiv adress', sourceKind: 'manual', sourceReference: null, description: null, status: 'in_progress', siteVisitAt: null,
  createdAt: attachments[0].createdAt, updatedAt: attachments[1].createdAt,
  items: [{
    id: itemId, title: 'Köksmontage', scope: null, status: 'scope_needed', sortOrder: 1, updatedAt: '2026-12-02T12:00:00Z',
    ownLaborReady: false, materialPriceReady: false, subcontractorPriceReady: false, wasteSolutionReady: false,
    requiresSubcontractor: false, estimatedCost: null, customerPrice: null,
    costLines: [workLine, { ...workLine, id: 'c0d0e0a0-0000-4000-8000-000000000009', description: 'Oprisat material', unitCost: null, sortOrder: 2 }],
    costSuggestion: null,
  }],
  participants: [{ id: participantId, role: 'customer', name: 'Testbeställare', companyName: null, email: null, phone: null }],
  attachments,
}
export const workspace: ActionCaseWorkspace = { cases: [project], summary: {
  active: 1, pricingNeeded: 0, waitingSubcontractor: 0, awaitingCustomer: 0, readyToSchedule: 0, readyToInvoice: 0,
} }
