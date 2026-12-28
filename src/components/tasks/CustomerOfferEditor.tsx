'use client'
import { useCustomerPriceDisplay } from './CustomerPriceDisplay'

import PendingLink from '@/components/ui/PendingLink'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CalendarClock,
  Check,
  ChevronDown,
  Download,
  Eye,
  FilePlus2,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Send,
  Trash2,
  Undo2,
  WalletCards
} from 'lucide-react'
import type {
  ActionCaseView,
  ActionCasePortal
} from '@/lib/action-cases/contracts'
import { customerOfferBaseAmount, customerPriceLabel, mapCustomerOffer, offerPublishIssues, type CustomerOffer, type CustomerOfferDraft, type CustomerOfferSnapshot, type CustomerOfferWorkspace } from '@/lib/action-cases/customerOffers'
import { standardTermsFor, standardTermsForFile, withAbs18ContractDefaults, withStandardContractTerms } from '@/lib/action-cases/standardContractTerms'
import CustomerContractFormSelect from './CustomerContractFormSelect'
import { useToast } from '@/components/ui/AppToastProvider'
import CustomerOfferDocument from './CustomerOfferDocument'
import ActionCaseCustomerPortal from './ActionCaseCustomerPortal'
import { CustomerPriceInput as PriceInput } from './CustomerOfferPriceInput'
import CustomerOfferCostCalculator from './CustomerOfferCostCalculator'
import type { CustomerOfferCosting } from '@/lib/action-cases/customerOfferCosting'
import CustomerContractFields from './CustomerContractFields'
import CustomerContractPropertyEditor from './CustomerContractPropertyEditor'
import CustomerContractAssignmentEditor from './CustomerContractAssignmentEditor'
import { assignmentForEditing, assignmentPatch } from '@/lib/action-cases/contractAssignment'
import { contractDocumentDraftState, contractDocumentsAcknowledged, readContractDocumentDraft, writeContractDocumentDraft, type ContractDocumentDraft } from '@/lib/action-cases/contractDocumentDraft'
import CustomerPlanningEditor from './CustomerPlanningEditor'
import { contractAdviceForEditing, contractAdviceSummary, contractDetailsForEditing, contractFieldSummary, emptyContractDetails, type ContractFieldKey } from '@/lib/action-cases/customerContract'
import { PaymentPlanDocument, PaymentPlanEditor, PaymentPlanSummary } from './CustomerPaymentPlan'
import { abs18PaymentText, paymentConditionsText, syncPaymentPlan } from '@/lib/action-cases/customerPaymentPlan'
import ProjectEditorRow from './ProjectEditorRow'
import CustomerContractSiteFacilities from './CustomerContractSiteFacilities'
import { retainNewerDraft } from '@/lib/action-cases/draftSave'
import { customerOfferSaveChanges } from '@/lib/action-cases/customerOfferSaveChanges'
import { sharedWorkScopeKey, sharedWorkPricingKey } from '@/lib/action-cases/contractWork'
import type { ProjectScheduleRow } from '@/lib/action-cases/projectSchedule'
import CustomerOfferSourcePicker from './CustomerOfferSourcePicker'
import { ContractCustomerEditor, ContractContractorEditor } from './CustomerContractPartiesEditor'
import { emptyContractParties, type ContractContractor } from '@/lib/action-cases/customerContractParties'
import ProjectBillingFlow from './ProjectBillingFlow'
import type { PurchaseSelection } from '@/lib/action-cases/billingFlow'
import ProjectSupplierInvoices from './ProjectSupplierInvoices'
import ProjectBudget from './ProjectBudget'
import ProjectTime from './ProjectTime'
import { timeTargets, type TimeReport } from '@/lib/action-cases/projectTime'
import { useCustomerOfferAutosave } from './useCustomerOfferAutosave'
import CustomerContractWorkParts from './CustomerContractWorkParts'
import type { CustomerOfferItem } from '@/lib/action-cases/customerOffers'
import CustomerContractDelivery from './CustomerContractDelivery'
import { uploadSignedContract, type SignedContractUploadAttempt } from '@/lib/action-cases/contractSignedUpload'
import { contractPricingForEditing, offerBudgetBreakdown } from '@/lib/action-cases/contractPricing'
import CustomerContractPricing from './CustomerContractPricing'
import CustomerOfferPricingSummary from './CustomerOfferPricingSummary'
import { offerMomentPricing } from '@/lib/action-cases/projectPricingFlow'
import CustomerOfferAlternatives from './CustomerOfferAlternatives'
import CustomerContractChanges from './CustomerContractChanges'
import { changesForEditing, changesDetails, changesSummary } from '@/lib/action-cases/contractChanges'
import { activeSigningVersion } from '@/lib/action-cases/contractSigning'
import { withOfferProjectDetails, type OfferProjectDetails } from '@/lib/action-cases/offerProjectDetails'
import { propertyFields } from '@/lib/properties/identity'
import CustomerContractSigning from './CustomerContractSigning'
import { useProjectSaveProtection } from './ProjectSaveProtection'

const field =
  'mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm disabled:bg-slate-50'
const button =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-md border border-slate-300 px-4 py-2 text-sm font-semibold disabled:opacity-50'
export type CustomerEditorView = 'edit' | 'contract' | 'document' | 'offerDocument' | 'customer' | 'planning' | 'payments'

const paymentTabs = [
  ['budget', 'Översikt'], ['plan', 'Betalningsplan'], ['supplier', 'Inköp'], ['time', 'Tid'], ['basis', 'Underlag och fakturor'],
] as const
type PaymentView = (typeof paymentTabs)[number][0]
function draftForEditing(workspace: CustomerOfferWorkspace): CustomerOfferDraft {
  if (activeSigningVersion(workspace.signingVersions)) return workspace.draft
  const details = workspace.draft.contractDetails ?? emptyContractDetails()
  if (workspace.offers.some((offer) => offer.status === 'accepted')) return { ...workspace.draft, contractDetails: details }
  const editable = contractAdviceForEditing(contractDetailsForEditing(details))
  return withAbs18ContractDefaults({ ...workspace.draft, contractPricing: contractPricingForEditing(workspace.draft), pricingMode: 'total',
    paymentConditions: workspace.draft.paymentConditions ?? { version: 1, days: 30, standardText: workspace.draft.contractForm === 'abs18' ? abs18PaymentText : '' },
    contractDetails: changesDetails(editable, changesForEditing(editable)) })
}
export default function CustomerOfferEditor({
  actionCase,
  initial,
  issuerName,
  replyEmail,
  embedded = false,
  active = true,
  view: controlledView,
  paymentRequest,
  onViewChange,
  onWorkspaceChange,
  onCustomerChanged,
  onDirtyChange,
  sharedSchedule,
  sourcePending = false,
  linkedRevision = 0,
  contractorSource,
  draftTarget = 'contract',
  projectDetails,
  projectOperationPending = false,
  offerItems = [],
  onEditProjectWork
}: {
  actionCase: ActionCaseView
  initial: CustomerOfferWorkspace
  issuerName: string
  replyEmail: string
  embedded?: boolean
  active?: boolean
  view?: CustomerEditorView
  paymentRequest?: { tab: PaymentView }
  onViewChange?: (view: CustomerEditorView) => void
  onWorkspaceChange?: (workspace: CustomerOfferWorkspace) => void
  onCustomerChanged?: () => void
  onDirtyChange?: (dirty: boolean) => void
  sharedSchedule?: ProjectScheduleRow[]
  sourcePending?: boolean
  linkedRevision?: number
  contractorSource?: Partial<ContractContractor>
  draftTarget?: 'contract' | 'offer'
  projectDetails?: OfferProjectDetails
  projectOperationPending?: boolean
  offerItems?: CustomerOfferItem[]
  onEditProjectWork?: (itemId?: string) => void
}) {
  const { text: vatText, money } = useCustomerPriceDisplay()
  const initialCustomer = initial.recipient ?? actionCase.participants.find((p) => p.role === 'customer')
  const [workspace, setWorkspace] = useState(initial),
    [draft, setDraft] = useState<CustomerOfferDraft>(() => draftTarget === 'offer' ? !active || initial.offers.some(offer => offer.status === 'accepted') ? initial.draft : withOfferProjectDetails(initial.draft, projectDetails ?? initial.offerProjectDetails,
      emptyContractParties(initialCustomer?.name ?? actionCase.customerName, initialCustomer?.email ?? '', initialCustomer?.phone ?? '', { companyName: issuerName, email: replyEmail, ...contractorSource })) : ({ ...draftForEditing(initial),
      contractParties: initial.draft.contractParties ?? emptyContractParties(initialCustomer?.name ?? actionCase.customerName,
        initialCustomer?.email ?? '', initialCustomer?.phone ?? '', { companyName: issuerName, email: replyEmail, ...contractorSource })
    }))
  const [costing, setCosting] = useState<CustomerOfferCosting>(initial.costing ?? {})
  const [standardTermsFile, setStandardTermsFile] = useState(initial.standardTermsFile ?? null)
  const [termsState, setTermsState] = useState<'' | 'loading' | 'error'>('')
  const [termsRetry, setTermsRetry] = useState(0)
  const applyStandardTerms = useRef<(file: NonNullable<CustomerOfferWorkspace['standardTermsFile']>) => void>(() => {})
  const currentSnapshot = useRef({ draft, costing })
  const localEdits = useRef(false)
  currentSnapshot.current = { draft, costing }
  const acknowledgedDraft = useRef(initial.draft)
  const recoveryChecked = useRef(false)
  const initialUpgradeQueued = useRef(false)
  const applyDraftUpgrade = useRef<() => void>(() => {})
  const applyProjectDetailsUpgrade = useRef<() => void>(() => {})
  const recoverDocuments = useRef<() => void>(() => {})
  const documentConflict = useRef<ContractDocumentDraft | null>(null)
  const [documentRecovery, setDocumentRecovery] = useState<ContractDocumentDraft | null>(null)
  const customer = workspace.recipient ?? actionCase.participants.find((p) => p.role === 'customer')
  const [internalView, setInternalView] = useState<CustomerEditorView>('edit')
  const view = controlledView ?? internalView
  const setView = (next: CustomerEditorView) => { setInternalView(next); onViewChange?.(next) }
  const [itemView, setItemView] = useState<'included' | 'excluded'>('included')
  const [removeId, setRemoveId] = useState<string | null>(null)
  const [confirmOfferReload, setConfirmOfferReload] = useState(false)
  const [expanded, setExpanded] = useState<string | null>('customer')
  const [planningDirty, setPlanningDirty] = useState(false)
  const [invoiceDirty, setInvoiceDirty] = useState(false)
  const [supplierDirty, setSupplierDirty] = useState(false)
  const [basisRefresh, setBasisRefresh] = useState(0)
  const [paymentOrder,setPaymentOrder] = useState<string>()
  const [timeDirty, setTimeDirty] = useState(false)
  const [timeReport, setTimeReport] = useState<TimeReport | null>(null)
  const paymentDirty = invoiceDirty || supplierDirty || timeDirty
  const [paymentView, setPaymentView] = useState<PaymentView>(() => {
    if (paymentRequest) return paymentRequest.tab
    if (typeof window === 'undefined' || draftTarget !== 'contract') return 'budget'
    const query = new URLSearchParams(window.location.search)
    return query.get('view') === 'payments' && query.has('supplierInvoice') ? 'supplier' : 'budget'
  })
  const [billingSupplierId, setBillingSupplierId] = useState<string | undefined>()
  const [purchases, setPurchases] = useState<PurchaseSelection>()
  const [supplierToOpen, setSupplierToOpen] = useState<string>()
  const [billingBasisId, setBillingBasisId] = useState<string | string[] | undefined>()
  useEffect(() => {
    if (!paymentRequest) return
    setPaymentOrder(undefined)
    setPaymentView(paymentRequest.tab)
  }, [paymentRequest])
  const showTimeWarning = timeDirty && (paymentView !== 'time' || view !== 'payments')
  const planningDirtyRef = useRef(planningDirty)
  planningDirtyRef.current = planningDirty
  const [planning, setPlanning] = useState(initial.planning)
  const timeParts = useMemo(() => timeTargets(actionCase.items, planning), [actionCase.items, planning])
  const [planningReset, setPlanningReset] = useState(0)
  const heading = useRef<HTMLHeadingElement>(null)
  const previousView = useRef(view)
  const [actionBusy, setBusy] = useState(''),
    running = useRef(false),
    toast = useToast()
  const senderPending = projectOperationPending
  const senderOperation = useRef(false)
  useEffect(() => { senderOperation.current = projectOperationPending }, [projectOperationPending])
  const busy = senderPending ? 'sender_profile' : actionBusy
  const [confirmed, setConfirmed] = useState(false)
  const appliedProjectDetails = useRef<string | null>(null)
  const offerDetailsSource = projectDetails && projectDetails.revision >= (workspace.offerProjectDetails?.revision ?? 0)
    ? projectDetails : workspace.offerProjectDetails
  const offerDetailsKey = JSON.stringify(offerDetailsSource ?? null)
  const [confirmItemized, setConfirmItemized] = useState(false)
  const parties = draft.contractParties ?? emptyContractParties(customer?.name ?? actionCase.customerName, customer?.email ?? '', customer?.phone ?? '', { companyName: issuerName, email: replyEmail, ...contractorSource })
  const contractView = view === 'contract'
  const apiUrl = `/api/action-cases/${actionCase.id}/customer-offers${draftTarget === 'offer' ? '?draftTarget=offer' : ''}`
  const editableDraft = (result: CustomerOfferWorkspace) => draftTarget === 'offer' ? result.draft : draftForEditing(result)
  // Prepared contract defaults are not user edits while that editor is hidden.
  const dirty = (draftTarget === 'offer' || localEdits.current || initialUpgradeQueued.current) &&
    (JSON.stringify(draft) !== JSON.stringify(workspace.draft) || JSON.stringify(costing) !== JSON.stringify(workspace.costing ?? {}))
  const pendingChanges = dirty ? customerOfferSaveChanges(draft, workspace.draft, costing, workspace.costing) : []
  const recipientChanged = Boolean(draft.contractParties && (
    parties.customers[0].name.trim() !== (customer?.name ?? '') ||
    parties.email.trim().toLowerCase() !== (customer?.email ?? '').trim().toLowerCase() ||
    (parties.mobile.trim() || parties.phone.trim()) !== (customer?.phone ?? '').trim()
  ))
  const autosave = useCustomerOfferAutosave({
    initialRevision: initial.revision,
    save: async (submitted, revision) => {
      const response = await fetch(apiUrl, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(45000),
        body: JSON.stringify({ operation: 'autosave', draftTarget, draft: submitted.draft,
          ...(workspace.costingAvailable ? { costing: submitted.costing } : {}), revision }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Utkastet kunde inte sparas. Dina ändringar är kvar.')
      if (!contractDocumentsAcknowledged(submitted.draft, result.draft, result.standardTermsFile?.id ?? standardTermsFile?.id))
        throw new Error('Sparningen av handlingarna kunde inte bekräftas. Dina ändringar är kvar.')
      return result as CustomerOfferWorkspace
    },
    onSaved: (result, submitted) => {
      acknowledgedDraft.current = result.draft
      setWorkspace(result)
      if (result.standardTermsFile) {
        setStandardTermsFile(result.standardTermsFile)
        if (result.draft.termsAttachmentId === result.standardTermsFile.id) setTermsState('')
      }
      const current = currentSnapshot.current
      const next = { draft: retainNewerDraft(current.draft, submitted.draft, editableDraft(result)),
        costing: retainNewerDraft(current.costing, submitted.costing, result.costing ?? {}) }
      currentSnapshot.current = next
      if (JSON.stringify(next.draft) === JSON.stringify(editableDraft(result)) && JSON.stringify(next.costing) === JSON.stringify(result.costing ?? {})) localEdits.current = false
      persistDocuments(next.draft)
      setDraft(next.draft)
      setCosting(next.costing)
    },
    onError: (error) => toast.error(error, 'Utkastet kunde inte sparas. Dina ändringar är kvar.'),
  })
  useEffect(() => { onDirtyChange?.(dirty || planningDirty || paymentDirty || Boolean(documentRecovery) || Boolean(busy) || autosave.isSaving || autosave.state?.status === 'error') }, [dirty, planningDirty, paymentDirty, documentRecovery, busy, autosave.isSaving, autosave.state?.status, onDirtyChange])
  useEffect(() => { onWorkspaceChange?.({ ...workspace, planning }) }, [workspace, planning, onWorkspaceChange])
  const accepted = workspace.offers.some((o) => o.status === 'accepted')
  const signingVersion = draftTarget === 'contract' ? activeSigningVersion(workspace.signingVersions) : undefined
  const signingMethod = signingVersion ? 'external' : draft.signingMethod ?? (workspace.offers.length ? 'email_code' : 'external')
  const [customerPortalUrl, setCustomerPortalUrl] = useState('')
  const locked = accepted || Boolean(signingVersion)
  useEffect(() => {
    // Recover edits made while another action temporarily owned the save path.
    if (!dirty || !localEdits.current || locked || busy || autosave.isPending() || autosave.state?.status === 'error') return
    autosave.change(currentSnapshot.current)
  }, [dirty, draft, costing, locked, busy, autosave])
  const linkedRefresh = useRef<() => void>(() => {})
  const refreshingRevision = useRef(0)
  const linkedScopeKey = sharedWorkScopeKey(actionCase.items) + sharedWorkPricingKey(actionCase.items)
  const refreshedOfferScope = useRef(linkedScopeKey)
  const [linkedScopeError, setLinkedScopeError] = useState(false)
  const refreshOfferScope = useRef<() => Promise<boolean>>(async () => false)
  refreshOfferScope.current = async () => {
    setLinkedScopeError(false)
    const refreshed = await action('refresh', { silent: true })
    setLinkedScopeError(!refreshed)
    return refreshed
  }
  linkedRefresh.current = () => { void action('refresh', { silent: true }) }
  useEffect(() => {
    if (draftTarget !== 'contract' || linkedRevision <= workspace.revision || (dirty && localEdits.current) || planningDirty || sourcePending || busy || autosave.isPending() || (autosave.state?.status === 'error' && localEdits.current) || refreshingRevision.current === linkedRevision) return
    refreshingRevision.current = linkedRevision
    linkedRefresh.current()
  }, [draftTarget, linkedRevision, workspace.revision, dirty, planningDirty, sourcePending, busy, autosave])
  useEffect(() => {
    if (draftTarget !== 'offer' || !active || linkedScopeKey === refreshedOfferScope.current || dirty || sourcePending || busy || autosave.isPending() || autosave.state?.status === 'error') return
    refreshedOfferScope.current = linkedScopeKey
    void refreshOfferScope.current()
  }, [draftTarget, active, linkedScopeKey, dirty, sourcePending, busy, autosave])
  const scopeLocked = (item: CustomerOfferItem) => draftTarget === 'offer' && item.kind !== 'option' && Boolean(
    actionCase.items.find(source => source.id.toLowerCase() === (item.sourceItemId ?? item.id).toLowerCase())?.contractWork?.locked)
  const signingBlockers = [
    ...(documentRecovery ? ['Hantera det lokala handlingsutkastet före låsning.'] : []),
    ...(workspace.offers.some((o) => o.status === 'published') ? ['Återkalla det utskickade avtalet före låsning för underskrift.'] : [])]
  const issues = [
    ...offerPublishIssues(draft),
    ...(documentRecovery ? ['Välj vilka handlingar som ska behållas från det lokala utkastet före utskick.'] : []),
    ...(sourcePending ? ['Kalkylen har ändringar som inte har sparats klart.'] : []),
    ...(!customer?.email?.trim()
      ? ['Ange beställarens e-postadress i uppdraget.']
      : []),
    ...(recipientChanged ? ['Bekräfta mottagaren under Beställare före utskick.'] : [])
  ]
  const files = [...actionCase.attachments.filter((f) => !f.isQuoteDocument),
    ...(standardTermsFile && !actionCase.attachments.some((f) => f.id === standardTermsFile.id)
      ? [{ ...standardTermsFile, type: 'document' as const, title: standardTermsForFile(standardTermsFile)?.name ?? standardTermsFile.fileName }] : [])]
  const baseAmount = customerOfferBaseAmount(draft)
  const offerDetailsPending = draftTarget === 'offer' && !locked && appliedProjectDetails.current !== offerDetailsKey &&
    JSON.stringify(withOfferProjectDetails(draft, offerDetailsSource, parties)) !== JSON.stringify(draft)
  const offerTermsPending = draftTarget === 'offer' && draft.contractForm === 'hf17' && (Boolean(termsState) || !standardTermsFile ||
    standardTermsForFile(standardTermsFile)?.version !== standardTermsFor('hf17')?.version ||
    draft.termsAttachmentId !== standardTermsFile.id || !draft.attachmentIds.includes(standardTermsFile.id))
  const offerPdfBlocked = dirty || Boolean(busy) || autosave.isSaving || autosave.state?.status === 'error' || sourcePending || workspace.revision < 1 || offerDetailsPending || offerTermsPending
  const offerPdfControl = offerPdfBlocked
    ? <button type="button" className={`${button} bg-white`} disabled title="Vänta tills offertens ändringar är sparade"><Download size={17} />Offert (PDF)</button>
    : <a className={`${button} bg-white`} href={`/api/action-cases/${actionCase.id}/customer-offers/pdf?revision=${workspace.revision}`} target="_blank" rel="noopener noreferrer"><Download size={17} />Offert (PDF)</a>
  const legacyChoices = draft.items.filter((i) => i.kind === 'option')
  const missingPriceCount = draft.items.filter(
    (i) => i.kind === 'included' && i.amountOre === null
  ).length
  function persistDocuments(current: CustomerOfferDraft) {
    if (!recoveryChecked.current || documentConflict.current) return
    try {
      writeContractDocumentDraft(window.sessionStorage, actionCase.id,
        assignmentForEditing(acknowledgedDraft.current, files).documents,
        assignmentForEditing(current, files).documents)
    } catch { /* Browser storage may be unavailable; keep the normal server save path. */ }
  }
  const update = (patch: Partial<CustomerOfferDraft>, automatic = false) => {
    if (senderOperation.current) return
    if (!automatic) localEdits.current = true
    const current = currentSnapshot.current
    let nextDraft = { ...current.draft, ...patch }
    if (draftTarget === 'contract' && !locked) {
      nextDraft = withAbs18ContractDefaults(nextDraft)
      if (nextDraft.contractPricing) nextDraft = { ...nextDraft, pricingMode: 'total', baseAmountOre: customerOfferBaseAmount(nextDraft) }
      nextDraft = { ...nextDraft, paymentPlan: syncPaymentPlan(nextDraft.paymentPlan, customerOfferBaseAmount(nextDraft)) }
      const assignment = assignmentForEditing(nextDraft, files)
      nextDraft = { ...nextDraft, ...assignmentPatch(nextDraft, assignment, assignment) }
    }
    let nextCosting = current.costing
    if (patch.items) {
      const ids = new Set(patch.items.map((item) => item.id))
      nextCosting = Object.fromEntries(Object.entries(current.costing).filter(([id]) => ids.has(id)))
    }
    currentSnapshot.current = { draft: nextDraft, costing: nextCosting }
    persistDocuments(nextDraft)
    setDraft(nextDraft)
    setCosting(nextCosting)
    if (!locked && !running.current) autosave.change({ draft: nextDraft, costing: nextCosting })
    setConfirmed(false)
  }
  applyDraftUpgrade.current = () => update(currentSnapshot.current.draft, true)
  applyProjectDetailsUpgrade.current = () => {
    const next = withOfferProjectDetails(currentSnapshot.current.draft, offerDetailsSource, parties)
    if (JSON.stringify(next) !== JSON.stringify(acknowledgedDraft.current)) update(next, true)
  }
  useEffect(() => {
    if (draftTarget !== 'offer' || !active || locked || busy || sourcePending || autosave.isPending() || autosave.state?.status === 'error' ||
      appliedProjectDetails.current === offerDetailsKey) return
    appliedProjectDetails.current = offerDetailsKey
    applyProjectDetailsUpgrade.current()
  }, [draftTarget, active, locked, busy, sourcePending, autosave, offerDetailsKey])
  const updateCosting = (id: string, calculation: CustomerOfferCosting[string]) => {
    if (senderOperation.current) return
    localEdits.current = true
    const current = currentSnapshot.current
    const nextCosting = { ...current.costing, [id]: calculation }
    currentSnapshot.current = { draft: current.draft, costing: nextCosting }
    setCosting(nextCosting)
    if (!locked && !running.current) autosave.change({ draft: current.draft, costing: nextCosting })
    setConfirmed(false)
  }
  const restoreDocuments = (backup: ContractDocumentDraft) => {
    if (locked || backup.documents.some((doc) => !files.some((file) => file.id === doc.fileId))) {
      toast.error('En handling saknas i projektet. Det lokala utkastet har inte ersatt de sparade uppgifterna.')
      return
    }
    documentConflict.current = null
    setDocumentRecovery(null)
    const current = currentSnapshot.current.draft
    const assignment = assignmentForEditing(current, files)
    setExpanded('scope-summary')
    update(assignmentPatch(current, { ...assignment, documents: backup.documents }, assignment))
    toast.info('Osparade handlingar har återställts och sparas på nytt.')
  }
  recoverDocuments.current = () => {
    let backup: ContractDocumentDraft | null = null
    try { backup = readContractDocumentDraft(window.sessionStorage, actionCase.id) } catch { return }
    if (!backup) return
    const state = contractDocumentDraftState(backup,
      assignmentForEditing(acknowledgedDraft.current, files).documents, files.map((file) => file.id))
    if (state === 'saved') persistDocuments(currentSnapshot.current.draft)
    else if (state === 'restore') restoreDocuments(backup)
    else {
      documentConflict.current = backup
      setDocumentRecovery(backup)
      toast.warning('Ett lokalt handlingsutkast finns. De sparade handlingarna har ändrats och har inte skrivits över.')
    }
  }
  useEffect(() => {
    if (!active || !contractView || locked || linkedRevision > workspace.revision || recoveryChecked.current) return
    recoveryChecked.current = true
    recoverDocuments.current()
  }, [active, contractView, locked, linkedRevision, workspace.revision])
  useEffect(() => {
    if (!active || !contractView || draftTarget !== 'contract' || locked || linkedRevision > workspace.revision || !recoveryChecked.current || documentConflict.current || documentRecovery || initialUpgradeQueued.current) return
    initialUpgradeQueued.current = true
    if (JSON.stringify(currentSnapshot.current.draft) !== JSON.stringify(acknowledgedDraft.current))
      applyDraftUpgrade.current()
  }, [active, contractView, draftTarget, locked, documentRecovery, linkedRevision, workspace.revision])
  applyStandardTerms.current = (file) => {
    try {
      const current = currentSnapshot.current.draft
      const next = withStandardContractTerms(current, file, files)
      if (JSON.stringify(next) !== JSON.stringify(current)) update(next, true)
    } catch (error) {
      setTermsState('error')
      toast.error(error, 'Standardvillkoren kunde inte läggas till. Kontrollera antalet bilagor.')
    }
  }
  useEffect(() => {
    if (!active || (!contractView && (draftTarget !== 'offer' || draft.contractForm !== 'hf17')) || locked || linkedRevision > workspace.revision || !standardTermsFor(draft.contractForm) ||
      standardTermsFile && standardTermsForFile(standardTermsFile)?.version === standardTermsFor(draft.contractForm)?.version) return
    let cancelled = false
    setTermsState('loading')
    fetch(`/api/action-cases/${actionCase.id}/customer-offers`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(45000),
      body: JSON.stringify({ operation: 'prepare_standard_terms', contractForm: draft.contractForm }),
    }).then(async (response) => {
      const result = await response.json()
      if (!response.ok || !result.file) throw new Error(result.error || 'Standardvillkoren kunde inte förberedas.')
      if (!cancelled) { setStandardTermsFile(result.file); setTermsState('') }
    }).catch((error) => {
      if (!cancelled) { setTermsState('error'); toast.error(error, 'Standardvillkoren kunde inte förberedas.') }
    })
    return () => { cancelled = true }
  }, [active, contractView, draftTarget, locked, draft.contractForm, standardTermsFile, actionCase.id, termsRetry, toast, linkedRevision, workspace.revision])
  useEffect(() => {
    if (active && (contractView || draftTarget === 'offer' && draft.contractForm === 'hf17') && !locked && linkedRevision <= workspace.revision && standardTermsFile &&
      standardTermsForFile(standardTermsFile)?.version === standardTermsFor(draft.contractForm)?.version) applyStandardTerms.current(standardTermsFile)
  }, [active, contractView, draftTarget, locked, draft.contractForm, standardTermsFile, termsRetry, linkedRevision, workspace.revision])
  useEffect(() => {
    if (embedded || !active || previousView.current === view) return
    previousView.current = view
    heading.current?.focus({ preventScroll: true })
    heading.current?.scrollIntoView({ block: 'start', behavior: 'instant' })
  }, [view, active, embedded])
  useProjectSaveProtection({ label: draftTarget === 'offer' ? 'Offert' : 'Avtalsutkast', pending: dirty || autosave.isSaving || autosave.state?.status === 'error' || Boolean(documentRecovery),
    detail: documentRecovery ? 'Ett lokalt handlingsutkast behöver granskas.' : autosave.state?.errorMessage || pendingChanges.join(', ') || 'Ändringar väntar på sparning.',
    view: draftTarget === 'offer' ? 'offer' : 'contract', flush: async () => !documentRecovery && await autosave.flush() })
  useProjectSaveProtection({ label: 'Projektets avsändarprofil', pending: senderPending, view: embedded ? 'properties' : 'contract', detail: 'Profilbytet är inte bekräftat.' })
  const signedUploadAttempt = useRef<SignedContractUploadAttempt | null>(null)
  async function action(
    operation: string,
    extra: Record<string, unknown> = {}
  ) {
    if (senderOperation.current || running.current || autosave.isPending()) return false
    const signingAction = ['freeze', 'new_draft', 'share', 'withdraw_share', 'upload_signed'].includes(operation)
    if (signingAction && (dirty || autosave.state?.status === 'error')) return false
    if (operation === 'save' && autosave.state?.status === 'error') return autosave.retry()
    if (operation === 'save' && draft.contractParties &&
      (draft.contractParties.customers[0].name.trim() !== customer?.name ||
        draft.contractParties.email.trim().toLowerCase() !== customer?.email?.trim().toLowerCase()) &&
      (sourcePending || planningDirty)) {
      toast.error('Spara pågående ändringar i kalkylen och planeringen innan du ändrar beställarens kontaktuppgifter.')
      return false
    }
    running.current = true
    setBusy(operation)
    try {
      let data
      if (operation === 'upload_signed') {
        if (!(extra.file instanceof File)) throw new Error('Välj en underskriven PDF.')
        if (extra.confirmed !== true) throw new Error('Bekräfta att samtliga parter har skrivit under.')
        if (signedUploadAttempt.current?.file !== extra.file || signedUploadAttempt.current.revision !== workspace.revision)
          signedUploadAttempt.current = { file: extra.file, revision: workspace.revision }
        const { supabase } = await import('@/lib/supabaseClient')
        data = await uploadSignedContract(`/api/action-cases/${actionCase.id}/contract-signing/${extra.id}/signed`, signedUploadAttempt.current, supabase.storage)
        if (!Number.isSafeInteger(data.revision) || !data.draft || !Array.isArray(data.offers)) throw new Error('Registreringen kunde inte bekräftas. Kontrollera avtalsstatus och försök igen.')
        signedUploadAttempt.current = null
      } else {
        const response = await fetch(
          signingAction ? `/api/action-cases/${actionCase.id}/contract-signing` : apiUrl,
          {
            method: operation === 'refresh' ? 'GET' : 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: AbortSignal.timeout(signingAction ? 150000 : 45000),
            body:
              operation === 'refresh'
                ? undefined
                : signingAction ? JSON.stringify({ operation, revision: workspace.revision, ...extra }) : JSON.stringify({
                  operation,
                  draftTarget,
                  draft,
                  ...(workspace.costingAvailable ? { costing } : {}),
                  revision: workspace.revision,
                  confirmed,
                  ...extra
                })
          }
        )
        data = await response.json()
        if (!response.ok)
          throw new Error(data.error || 'Offerten kunde inte hanteras.')
      }
      if (operation === 'refresh' && (JSON.stringify(currentSnapshot.current.draft) !== JSON.stringify(draft) ||
        JSON.stringify(currentSnapshot.current.costing) !== JSON.stringify(costing)))
        throw new Error('Du hann redigera under hämtningen. Din text har behållits; den hämtade versionen har inte lagts in.')
      if (operation === 'save' && !contractDocumentsAcknowledged(draft, data.draft, data.standardTermsFile?.id ?? standardTermsFile?.id))
        throw new Error('Sparningen av handlingarna kunde inte bekräftas. Dina ändringar är kvar.')
      if (operation === 'bind_customer' || operation === 'bind_property' || data.recipient?.name !== workspace.recipient?.name ||
        data.recipient?.email !== workspace.recipient?.email || data.recipient?.phone !== workspace.recipient?.phone) onCustomerChanged?.()
      autosave.reset(data.revision)
      acknowledgedDraft.current = data.draft
      setWorkspace(data)
      if (data.customerUrl) setCustomerPortalUrl(data.customerUrl)
      if (operation === 'withdraw_share' || operation === 'new_draft') setCustomerPortalUrl('')
      if (data.standardTermsFile) setStandardTermsFile(data.standardTermsFile)
      const next = {
        draft: operation === 'save' ? retainNewerDraft(currentSnapshot.current.draft, draft, editableDraft(data)) : editableDraft(data),
        costing: operation === 'save' ? retainNewerDraft(currentSnapshot.current.costing, costing, data.costing ?? {}) : data.costing ?? {},
      }
      currentSnapshot.current = next
      if (operation === 'refresh') { localEdits.current = false; initialUpgradeQueued.current = false; appliedProjectDetails.current = null }
      setDraft(next.draft)
      setCosting(next.costing)
      persistDocuments(next.draft)
      // Edits made while the manual request was running still need a queued save.
      if (operation === 'save' && !locked &&
        (JSON.stringify(next.draft) !== JSON.stringify(editableDraft(data)) || JSON.stringify(next.costing) !== JSON.stringify(data.costing ?? {})))
        autosave.change(next)
      if (operation === 'separate_choices' || operation === 'bind_customer' ||
        ((operation === 'save' || operation === 'refresh') && !planningDirtyRef.current)) {
        setPlanning(data.planning)
        setPlanningReset((value) => value + 1)
      }
      if (operation === 'separate_choices') setView('planning')
      setConfirmed(false)
      if (operation !== 'refresh' || extra.silent !== true) toast.success(
        operation === 'publish' || operation === 'send'
          ? 'Avtalet har skickats.'
          : operation === 'freeze' ? 'Avtalsversionen är låst. PDF och bilagor kan hämtas för signering.'
          : operation === 'new_draft' ? 'Ett nytt utkast är öppet. Den tidigare PDF-versionen är kvar.'
          : operation === 'share' ? 'Versionen är delad. Beställarlänken är klar; inget mejl har skickats.'
          : operation === 'withdraw_share' ? 'Versionen är inte längre synlig för beställaren.'
          : operation === 'upload_signed' ? 'Underskriven kopia registrerad för den låsta avtalsversionen.'
          : operation === 'withdraw'
            ? 'Avtalet återkallades.'
            : operation === 'refresh'
              ? 'Statusen uppdaterades.'
              : operation === 'separate_choices'
                ? 'Valen har flyttats. Grundpriset är oförändrat. Inget har delats eller beställts.'
                : operation === 'bind_customer'
                  ? 'Kunden är kopplad. Avtalsutkastet och mottagaren har sparats.'
                : operation === 'bind_property'
                  ? 'Fastigheten är kopplad i HusHub. Avtalsutkastet har sparats.'
                : 'Ändringarna sparades.'
      )
      return true
    } catch (error) {
      toast.error(error, 'Offerten kunde inte hanteras.')
      // A publication may have committed even when the mail response was lost.
      if (operation === 'publish' || operation === 'send' || signingAction) {
        try {
          const response = await fetch(
            `/api/action-cases/${actionCase.id}/customer-offers`
          )
          if (response.ok) {
            const data = await response.json()
            setWorkspace(data)
            if (signingAction) {
              autosave.reset(data.revision)
              acknowledgedDraft.current = data.draft
              const next = { draft: editableDraft(data), costing: data.costing ?? {} }
              currentSnapshot.current = next
              setDraft(next.draft)
              setCosting(next.costing)
            }
          }
        } catch {
          /* Keep local draft and retry the same version. */
        }
      }
      return false
    } finally {
      running.current = false
      setBusy('')
    }
  }
  function move(index: number, delta: number) {
    const items = [...draft.items]
    const peers = items.map((item, position) => ({ item, position })).filter(({ item }) => item.kind === items[index].kind)
    const other = peers[peers.findIndex(({ position }) => position === index) + delta]?.position
    if (other === undefined) return
    ;[items[index], items[other]] = [items[other], items[index]]
    update({ items })
  }
  const snapshot: CustomerOfferSnapshot = {
    ...draft,
    projectTitle: actionCase.title,
    propertyAddress: actionCase.propertyAddress,
    customerName: customer?.name ?? actionCase.customerName,
    customerEmail: customer?.email ?? '',
    issuerName: draft.senderProfile?.name ?? issuerName,
    replyEmail: draft.senderProfile ? draft.senderProfile.email ?? '' : replyEmail
  }
  const draftOffer: CustomerOffer = {
    id: 'draft',
    version: 0,
    status: 'published',
    snapshot,
    files: files
      .filter((f) => draft.attachmentIds.includes(f.id))
      .map((f) => ({
        id: f.id,
        fileName: f.fileName,
        contentType: f.contentType,
        fileSizeBytes: f.fileSizeBytes
      })),
    publishedAt: '',
    sentAt: null,
    acceptedAt: null,
    acceptedBy: null,
    acceptedOptionIds: [],
    acceptedTotalOre: null
  }
  const previewOffer = workspace.offers.find((o) => o.status === 'accepted') ?? (signingVersion
    ? { ...draftOffer, id: signingVersion.id, version: signingVersion.version, snapshot: signingVersion.snapshot, files: signingVersion.files, publishedAt: signingVersion.createdAt } : draftOffer)
  const paymentSource = locked ? previewOffer.snapshot : draft
  const planOffer = signingVersion ?? previewOffer
  const showSchedule = draftTarget === 'contract' && paymentView === 'plan'
  const billingPanel = showSchedule ? 'plan' : 'basis'
  const portal: ActionCasePortal = {
    accessState: 'open',
    participant: customer ?? {
      id: '',
      role: 'customer',
      name: actionCase.customerName,
      email: null,
      companyName: null,
      phone: null
    },
    customerOffers: { enabled: true, offers: workspace.offers, plannedItems: planning?.sharedItems, plannedChoices: planning?.sharedChoices,
      externalContracts: workspace.signingVersions?.filter((v) => v.delivery?.sharedAt && !v.delivery.withdrawnAt).map((v) => ({
        document: mapCustomerOffer({ id: v.id, version: v.version, snapshot: v.snapshot, files: v.files, status: 'published', published_at: v.delivery!.sharedAt!, accepted_option_ids: [] }),
        createdAt: v.createdAt, sharedAt: v.delivery!.sharedAt!, releasedAt: v.releasedAt, signedCopyRegisteredAt: v.delivery?.signedCopy?.registeredAt || null,
      })) },
    actionCase: {
      schedule: sharedSchedule,
      id: actionCase.id,
      title: workspace.offers[0]?.snapshot.projectTitle ?? actionCase.title,
      propertyAddress:
        workspace.offers[0]?.snapshot.propertyAddress ??
        actionCase.propertyAddress,
      description: null,
      status: actionCase.status,
      items: [],
      attachments: actionCase.attachments.filter(
        (f) => customer && f.grantedParticipantIds.includes(customer.id)
      )
    }
  }
  const Container = embedded ? 'div' : 'main'
  const Heading = embedded ? 'h2' : 'h1'
  const contractSection = (id: string, title: string, keys: ContractFieldKey[], advice = false) => {
    return <ProjectEditorRow title={title} summary={advice ? contractAdviceSummary(draft.contractDetails) : contractFieldSummary(draft.contractDetails, keys)}
      open={expanded === id} onToggle={() => setExpanded(expanded === id ? null : id)}>
      <CustomerContractFields value={draft.contractDetails} fieldKeys={keys} showAdvice={advice} inline
        contractForm={contractView ? draft.contractForm : undefined} disabled={locked || Boolean(busy)} onChange={(contractDetails) => update({ contractDetails })} />
    </ProjectEditorRow>
  }
  const priceSection = <ProjectEditorRow title="Priset" summary={draft.contractPricing ? customerPriceLabel(draft) : `${draft.pricingMode === 'itemized' ? 'Fast pris per arbetsdel' : 'Fast klumpsumma'} · ${money(baseAmount)}`}
    open={expanded === 'price'} onToggle={() => setExpanded(expanded === 'price' ? null : 'price')}>
    {draftTarget === 'offer' ? <CustomerOfferPricingSummary draft={draft} sources={actionCase.items} blocked={locked || Boolean(busy) || sourcePending || dirty || autosave.isSaving}
      onEditWork={onEditProjectWork} onUseMomentPricing={() => update(offerMomentPricing(draft, actionCase.items))}
      onDisplayChange={display => { if (draft.contractPricing) update({ contractPricing: { ...draft.contractPricing, display } }) }} />
    : draft.contractPricing ? <CustomerContractPricing value={draft.contractPricing} sources={actionCase.items} purpose={draftTarget}
      blocked={locked || Boolean(busy)} importBlocked={sourcePending} onChange={(contractPricing) => update({ contractPricing, pricingMode: 'total' })} /> : <>
    <label className="block text-sm">Prissättning av grundåtagandet
      <select className={field} value={draft.pricingMode ?? 'total'} onChange={(e) => {
        const pricingMode = e.target.value as CustomerOfferDraft['pricingMode']
        if (pricingMode === 'itemized' && draft.baseAmountOre !== null) { setConfirmItemized(true); return }
        setConfirmItemized(false); update({ pricingMode, baseAmountOre: baseAmount })
      }}><option value="total">Fast klumpsumma</option><option value="itemized">Fast pris per arbetsdel</option></select>
    </label>
    {confirmItemized && <div role="alert" className="mt-3 border-l-4 border-amber-500 bg-amber-50 p-4 text-sm">
      <p>Klumpsumman {money(draft.baseAmountOre)} ersätts av summan av arbetsdelarnas priser. Beloppet fördelas inte automatiskt.</p>
      <div className="mt-3 flex flex-wrap gap-2"><button className={`${button} bg-white`} onClick={() => { update({ pricingMode: 'itemized' }); setConfirmItemized(false) }}><Check size={17} /> Byt till delpriser</button>
        <button className={button} onClick={() => setConfirmItemized(false)}><ArrowLeft size={17} /> Avbryt</button></div>
    </div>}
    {draft.pricingMode !== 'itemized' ? <PriceInput label={vatText("Grundpris inkl. moms (kr) *")} value={draft.baseAmountOre} onChange={(baseAmountOre) => update({ baseAmountOre })} /> : draft.items.filter((i) => i.kind === 'included').map((item) => <div key={item.id} className="mt-4 border-t border-slate-200 pt-3">
      <PriceInput label={vatText(`${item.title || 'Arbetsdel'} - delpris inkl. moms (kr) *`)} value={item.amountOre} onChange={(amountOre) => update({ items: draft.items.map((i) => i.id === item.id ? { ...i, amountOre } : i) })} />
      {workspace.costingAvailable && <CustomerOfferCostCalculator value={costing[item.id]} customerPrice={item.amountOre}
        onChange={(calculation) => updateCosting(item.id, calculation)}
        onApply={(amountOre) => { update({ items: draft.items.map((i) => i.id === item.id ? { ...i, amountOre } : i) }); toast.success('Kundpriset har uppdaterats i utkastet.') }} />}
    </div>)}
    </>}
  </ProjectEditorRow>
  return (
    <Container className={`gizmo-editor-scroll-scope ${contractView ? 'gizmo-contract-editor' : ''} ${embedded ? 'gizmo-offer-editor break-words' : 'mx-auto max-w-6xl break-words px-4 pb-16 sm:px-6'}`}>
      {(!embedded || ['edit', 'contract', 'document', 'offerDocument'].includes(view)) && <header className="border-b border-slate-200 py-6">
        {!embedded && <PendingLink autoPending pendingLabel="Öppnar projektlistan…" icon={<ArrowLeft size={17} />}
          href="/uppdrag"
          onClick={(e) => {
            if ((dirty || planningDirty || paymentDirty || senderPending) && !window.confirm(senderPending ? 'Profilbytet är inte bekräftat. Vill du ändå lämna uppdraget?' : 'Lämna osparade ändringar?'))
              e.preventDefault()
          }}
          className="inline-flex items-center gap-2 text-sm text-violet-700"
        >
          Till uppdrag
        </PendingLink>}
        {!embedded && <p className="mt-6 text-sm text-slate-500">
          {actionCase.propertyAddress}
        </p>}
        <div className="mt-2 flex flex-wrap items-center justify-between gap-4">
          <Heading ref={heading} tabIndex={-1} className="scroll-mt-6">
            {({ edit: 'Offert', contract: 'Avtal', planning: 'Val och tillval', payments: 'Ekonomi', document: 'Granska avtal', offerDocument: 'Granska offert', customer: 'Visa som beställare' })[view]}
          </Heading>
          <div className="flex h-8 w-60 max-w-full shrink-0 items-center gap-2 text-sm text-slate-500" role="status" data-testid="contract-save-status">
            {autosave.isSaving && <Loader2 size={16} className="shrink-0 animate-spin" />}
            <span className="min-w-0 flex-1 truncate">
            {busy
              ? 'Arbetar…'
              : autosave.state?.status === 'error'
                ? 'Kunde inte spara'
              : autosave.isSaving
                ? 'Sparar utkast…'
              : dirty
                ? 'Osparade ändringar'
              : documentRecovery
                ? 'Lokalt utkast finns'
                : workspace.revision
                  ? 'Sparat'
                  : 'Nytt utkast'}
            </span>
            {autosave.state?.status === 'error' && <button className="gizmo-button h-8 min-h-0 shrink-0 px-2" title="Försök spara utkastet igen" aria-label="Försök spara utkastet igen" disabled={Boolean(busy)} onClick={() => void autosave.retry()}><RefreshCw size={16} /></button>}
            {documentRecovery && !locked && <button className="gizmo-button h-8 min-h-0 shrink-0 px-2" title="Återställ lokalt handlingsutkast" aria-label="Återställ lokalt handlingsutkast" disabled={Boolean(busy) || autosave.isSaving} onClick={() => {
              if (window.confirm('Återställa de lokala handlingarna? Den nuvarande handlingsförteckningen ersätts. Övriga avtalsuppgifter behålls.')) restoreDocuments(documentRecovery)
            }}><Undo2 size={16} /></button>}
            {documentRecovery && !locked && <button className="gizmo-button h-8 min-h-0 shrink-0 px-2" title="Behåll de sparade handlingarna" aria-label="Behåll de sparade handlingarna" disabled={Boolean(busy) || autosave.isSaving} onClick={() => {
              if (!window.confirm('Behålla de sparade handlingarna? Det lokala handlingsutkastet tas bort.')) return
              documentConflict.current = null
              setDocumentRecovery(null)
              persistDocuments(currentSnapshot.current.draft)
            }}><Check size={16} /></button>}
          </div>
        </div>
      </header>}
      {draftTarget === 'offer' && linkedScopeError && <div role="alert" className="mb-4 flex flex-wrap items-center gap-3 border-l-4 border-[#F2D76A] bg-[#FFF7D6] px-3 py-2 text-sm print:hidden">
        <span>Den gemensamma omfattningen kunde inte hämtas. Senast inlästa uppgifter visas.</span>
        <button type="button" className="gizmo-button" disabled={Boolean(busy) || dirty || autosave.isSaving || autosave.state?.status === 'error'} onClick={() => void refreshOfferScope.current()}><RefreshCw size={16} />Försök hämta omfattningen igen</button>
      </div>}
      {(dirty || autosave.state?.status === 'error') && view !== 'customer' && <section className="mb-4 border-l-4 border-[#F2D76A] bg-[#FFF7D6] px-3 py-2 text-sm print:hidden" aria-label="Sparinformation">
        <details><summary className="cursor-pointer font-medium">{autosave.state?.status === 'error' ? 'Vad kunde inte sparas?' : 'Ändringar som väntar på sparning'}</summary>
          <ul className="mt-2 list-inside list-disc">{(pendingChanges.length ? pendingChanges : ['Utkastet']).map(label => <li key={label}>{label}</li>)}</ul>
        </details>
        {autosave.state?.status === 'error' && <p role="alert" className="mt-2 break-words">{autosave.state.errorMessage || 'Utkastet kunde inte sparas. Dina ändringar är kvar.'}</p>}
        {draftTarget === 'offer' && autosave.state?.status === 'error' && <>
          <button type="button" className="gizmo-button mt-2" disabled={Boolean(busy) || autosave.isSaving} onClick={() => setConfirmOfferReload(true)}><RefreshCw size={16} />Hämta sparad offert</button>
          {confirmOfferReload && <div role="group" aria-label="Bekräfta hämtning av sparad offert" className="mt-3 border-t border-[#D5DCDD] pt-3">
            <p className="font-medium">Ersätta dina osparade offertändringar?</p>
            <p className="mt-1">Ditt utkast ersätts först när den sparade offerten har hämtats. Avbryt för att behålla texten.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className="gizmo-button" disabled={Boolean(busy)} onClick={() => setConfirmOfferReload(false)}>Avbryt hämtning</button>
              <button type="button" className="gizmo-button" disabled={Boolean(busy) || autosave.isSaving} onClick={() => { setConfirmOfferReload(false); void action('refresh') }}><RefreshCw size={16} />Ersätt med sparad offert</button>
            </div>
          </div>}
        </>}
        {dirty && !locked && !busy && !autosave.isSaving && autosave.state?.status !== 'error' && <button type="button" className="gizmo-button mt-2" onClick={() => { autosave.change(currentSnapshot.current); void autosave.flush() }}><RefreshCw size={16} />Försök spara nu</button>}
      </section>}
      {draftTarget === 'contract' && (planningDirty || invoiceDirty || supplierDirty || showTimeWarning) && view !== 'customer' && <div className="mb-4 flex flex-wrap items-center gap-2 text-sm print:hidden" role="status">
        {planningDirty && <button type="button" className="gizmo-text-button" onClick={() => setView('planning')}>Ändringar i Val och tillval<ArrowRight size={16} /></button>}
        {showTimeWarning && <button type="button" className="gizmo-text-button" onClick={() => { setPaymentView('time'); setView('payments') }}>Osparad tid<ArrowRight size={16} /></button>}
        {invoiceDirty && <button type="button" className="gizmo-text-button" onClick={() => { setPaymentView('basis'); setView('payments') }}>Osparat fakturaunderlag<ArrowRight size={16} /></button>}
      </div>}
      {!embedded && <nav
        className="flex gap-2 overflow-x-auto border-b border-slate-200 py-3"
        aria-label="Offert och avtal"
      >
        {[
          ['edit', 'Offert'],
          ['contract', 'Avtal'],
          ['planning', 'Val och tillval'],
          ['payments', 'Ekonomi'],
          ['document', 'Granska avtal'],
          ['customer', 'Visa som beställare']
        ].map(([key, label]) => (
          <button
            key={key}
            onClick={() => setView(key as typeof view)}
            aria-pressed={view === key}
            className={`${button} shrink-0 ${view === key ? 'bg-violet-50' : 'bg-white'}`}
          >
            {key === 'edit' ? <FilePlus2 size={17} /> : key === 'planning' ? <CalendarClock size={17} /> : key === 'payments' ? <WalletCards size={17} /> : <Eye size={17} />}
            {label}
          </button>
        ))}
      </nav>}
      {(contractView || draftTarget === 'offer') && <p className="my-3 text-sm text-[#596368]">Avsändare: <strong className="text-[#252A2D]">{draft.senderProfile?.name ?? issuerName}</strong>{draft.senderProfile && <> · {draft.senderProfile.organizationNumber}</>}</p>}
      {legacyChoices.length > 0 && !locked && view !== 'customer' && <section className="my-5 border-l-4 border-amber-500 bg-amber-50 p-4">
        <h2 className="text-base font-semibold">{legacyChoices.length} val behöver skiljas från grundavtalet</h2>
        <p className="mt-2 text-sm">Priser, alternativgrupper och interna kalkyler flyttas till Val och tillval. Grundpriset ändras inte och inget delas med kunden.</p>
        <p className="mt-2 text-sm">Kontrollera sedan inledning och avgränsningar så att grundavtalets omfattning är korrekt.</p>
        <button className={`${button} mt-4 bg-white`} disabled={Boolean(busy) || autosave.isSaving || dirty || planningDirty || !workspace.revision}
          onClick={() => void action('separate_choices', { planningRevision: planning?.revision ?? 0 })}>
          {busy === 'separate_choices' ? <Loader2 size={17} className="animate-spin" /> : <CalendarClock size={17} />}
          Flytta till Val och tillval
        </button>
        {(dirty || planningDirty) && <p className="mt-2 text-sm">Spara ändringarna innan valen flyttas.</p>}
      </section>}
      <div hidden={view !== 'planning'}>
        {draftTarget === 'contract' && <CustomerPlanningEditor key={planningReset} caseId={actionCase.id} files={actionCase.attachments} onOpenPlan={paymentDirty ? undefined : order => {
          setPaymentOrder(order); setBillingBasisId(undefined); setBillingSupplierId(undefined)
          setBasisRefresh(n=>n+1); setPaymentView('plan'); setView('payments')
        }} initial={planning ?? { available: false, revision: 0, items: [], sharedItems: [] }} onDirty={setPlanningDirty} onSaved={setPlanning} />}
      </div>
      <div hidden={view !== 'payments'} className="gizmo-economy">
        <header className="gizmo-economy-nav">
          <h2>Ekonomi</h2>
          <div role="tablist" aria-label="Ekonomi" className="gizmo-register-tabs gizmo-payment-tabs" onKeyDown={(event) => {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
            event.preventDefault()
            const tabs = paymentTabs.map(([key]) => key)
            const next = event.key === 'Home' ? tabs[0] : event.key === 'End' ? tabs[tabs.length-1] : tabs[(tabs.indexOf(paymentView) + (event.key === 'ArrowLeft' ? -1 : 1) + tabs.length) % tabs.length]
            setPaymentView(next)
            event.currentTarget.querySelector<HTMLButtonElement>(`[data-payment-tab="${next}"]`)?.focus()
          }}>
            {paymentTabs.map(([key, label]) => <button key={key} type="button" role="tab" id={`payment-${actionCase.id}-${key}`} aria-controls={`payment-panel-${actionCase.id}-${key}`} aria-selected={paymentView === key} tabIndex={paymentView === key ? 0 : -1} data-payment-tab={key} className="gizmo-register-tab" onClick={() => setPaymentView(key)}><WalletCards size={17} />{label}</button>)}
          </div>
        </header>
        <div id={`payment-panel-${actionCase.id}-${billingPanel}`} role="tabpanel" aria-labelledby={`payment-${actionCase.id}-${billingPanel}`} hidden={paymentView !== billingPanel}>
          {draftTarget === 'contract' && <ProjectBillingFlow key={basisRefresh} caseId={actionCase.id} supplierInvoiceId={billingSupplierId} basisId={billingBasisId} active={active && view === 'payments' && paymentView === billingPanel} onDirty={setInvoiceDirty}
            purchases={purchases} onBackToPurchases={() => { setPurchases(undefined); setPaymentView('supplier') }}
            schedule={showSchedule ? {
              version: locked ? planOffer.version : 0, orderId:paymentOrder,
              installments: locked ? planOffer.snapshot.paymentPlan?.installments : undefined,
              document: locked && <PaymentPlanDocument plan={planOffer.snapshot.paymentPlan} paymentTerms={planOffer.snapshot.paymentTerms} conditions={planOffer.snapshot.paymentConditions} />,
              onSaved: () => { setBillingBasisId(undefined); setBillingSupplierId(undefined); setPaymentView('basis') },
            } : undefined}
            onOpenSupplier={supplierDirty ? undefined : invoiceId => { setSupplierToOpen(invoiceId); setPaymentView('supplier') }} />}
        </div>
        <div id={`payment-panel-${actionCase.id}-supplier`} role="tabpanel" aria-labelledby={`payment-${actionCase.id}-supplier`} hidden={paymentView !== 'supplier'}>
          {draftTarget === 'contract' && <ProjectSupplierInvoices caseId={actionCase.id} items={actionCase.items} openInvoiceId={supplierToOpen} onOpened={() => setSupplierToOpen(undefined)} active={active && view === 'payments' && paymentView === 'supplier'} onDirty={setSupplierDirty} basisBlocked={invoiceDirty}
            onCreate={selection => {
              setPurchases(selection); setBillingSupplierId(undefined); setBillingBasisId(undefined)
              setBasisRefresh(n => n + 1); setPaymentView('basis')
            }}
            onBasis={(invoiceId, basisId) => {
              setPurchases(undefined); setBillingSupplierId(invoiceId); setBillingBasisId(basisId)
              setSupplierDirty(false); setBasisRefresh(n => n + 1); setPaymentView('basis')
            }} />}
        </div>
        <div id={`payment-panel-${actionCase.id}-time`} role="tabpanel" aria-labelledby={`payment-${actionCase.id}-time`} hidden={paymentView !== 'time'}>
          {draftTarget === 'contract' && <ProjectTime key={actionCase.id} caseId={actionCase.id} targets={timeParts} active={active && view === 'payments' && paymentView === 'time'} onDirty={setTimeDirty} onReport={setTimeReport} />}
        </div>
        <div id={`payment-panel-${actionCase.id}-budget`} role="tabpanel" aria-labelledby={`payment-${actionCase.id}-budget`} hidden={paymentView !== 'budget'}>
          {draftTarget === 'contract' && <ProjectBudget key={actionCase.id} caseId={actionCase.id} items={actionCase.items} document={paymentSource} locked={locked} approved={accepted || Boolean(signingVersion?.delivery?.signedCopy)} active={active && view === 'payments' && paymentView === 'budget'} planning={planning} targets={timeParts} timeReport={timeReport} timeDirty={timeDirty} />}
        </div>
      </div>
      {view === 'planning' || (view === 'payments' && showSchedule && locked) ? null : view === 'payments' ? <section id={`payment-editor-${actionCase.id}-plan`} aria-labelledby={`payment-${actionCase.id}-plan`} hidden={paymentView !== 'plan'}>
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-slate-600">{signingVersion ? 'Betalningsplan · Låst för signering med grundavtalet' : locked ? 'Avtalad betalningsplan · Låst med grundavtalet' : 'Internt utkast · Betalningsvillkor och plan ingår i den avtalsversion som skickas'}</p>
          {!locked && <div role="status" data-testid="payment-save-status" className="flex h-8 w-60 max-w-full shrink-0 items-center gap-2 text-sm text-slate-600">
            <span className="h-4 w-4 shrink-0">{autosave.isSaving && <Loader2 size={16} className="animate-spin" />}</span>
            <span className="min-w-0 flex-1 truncate">{autosave.state?.status === 'error' ? 'Kunde inte spara' : autosave.isSaving ? 'Sparar…' : busy ? 'Arbetar…' : dirty ? 'Osparade ändringar' : workspace.revision > 0 ? 'Sparat internt' : 'Nytt utkast'}</span>
            {autosave.state?.status === 'error' && <button type="button" className="gizmo-button h-8 min-h-0 shrink-0 px-2" title="Försök spara betalningsplanen igen" aria-label="Försök spara betalningsplanen igen" disabled={Boolean(busy)} onClick={() => void autosave.retry()}><RefreshCw size={16} /></button>}
          </div>}
        </div>
        {locked ? <>
          <PaymentPlanDocument plan={previewOffer.snapshot.paymentPlan} paymentTerms={previewOffer.snapshot.paymentTerms} conditions={previewOffer.snapshot.paymentConditions} />
          <p className="mt-4 text-sm text-slate-600">Version {previewOffer.version}. Ändringar av den avtalade planen kräver en separat överenskommelse och kan inte göras här.</p>
        </> : <>
          <fieldset disabled={Boolean(busy) && busy !== 'save'} className="min-w-0">
            <PaymentPlanEditor plan={draft.paymentPlan} baseAmount={baseAmount} paymentTerms={draft.paymentTerms} conditions={draft.paymentConditions}
              sources={actionCase.items} importBlocked={sourcePending}
              priceMode={draft.contractPricing?.mode} contractForm={draft.contractForm}
              onChange={(paymentPlan) => update({ paymentPlan })} onTermsChange={(paymentTerms) => update({ paymentTerms })} onConditionsChange={(paymentConditions) => update({ paymentConditions })} />
          </fieldset>
          <div className="mt-6 flex flex-wrap gap-3 border-t border-slate-200 pt-5">
            <button className={`${button} bg-white`} onClick={() => setView('document')}><Eye size={17} /> Granska grundavtal</button>
            <button className={button} onClick={() => setView('contract')}><ArrowLeft size={17} /> Till avtal</button>
          </div>
        </>}
      </section> : view === 'customer' ? (
        <ActionCaseCustomerPortal
          key={JSON.stringify([workspace.offers, planning?.sharedItems, planning?.sharedChoices])}
          portal={portal}
          preview
          previewCaseId={actionCase.id}
        />
      ) : view === 'document' || view === 'offerDocument' ? (
        <>
          {(locked || legacyChoices.length === 0) && <div className="mt-5 bg-white px-6">
            <CustomerOfferDocument
              offer={previewOffer}
              purpose={view === 'offerDocument' ? 'offer' : 'contract'}
              selected={[]}
              readOnly
              fileUrl={(id) =>
                signingVersion ? `/api/action-cases/${actionCase.id}/contract-signing/${signingVersion.id}/${id}` : locked ? `/api/action-cases/${actionCase.id}/customer-offers/${previewOffer.id}/files/${id}`
                  : `/api/action-cases/${actionCase.id}/attachments/${id}`
              }
            />
          </div>}
          <div className="flex flex-wrap gap-3 py-5 print:hidden">
            <button
              className={`${button} bg-white`}
              onClick={() => setView(view === 'offerDocument' ? 'edit' : 'contract')}
            >
              <ArrowLeft size={17} /> Tillbaka till redigering
            </button>
            {draftTarget === 'offer' && offerPdfControl}
          </div>
        </>
      ) : (
        <div className={contractView ? 'gizmo-contract-layout py-6' : 'grid gap-8 py-6 lg:grid-cols-[minmax(0,1fr)_280px]'}>
          <fieldset
            disabled={(Boolean(busy) && (contractView || busy !== 'save')) || locked}
            className={`min-w-0 space-y-5 ${contractView ? 'gizmo-contract-form' : ''}`}
          >
            <div hidden={contractView} className="space-y-5">
            <ProjectEditorRow title="Offertuppgifter" summary={`${parties.customers.map((row) => row.name).filter(Boolean).join(', ') || actionCase.customerName} · ${draft.validUntil ? `Giltig till ${draft.validUntil}` : 'Giltighetsdatum saknas'}`}
              open={expanded === 'offer-info'} onToggle={() => setExpanded(expanded === 'offer-info' ? null : 'offer-info')}>
            <section className="space-y-4">
              <CustomerContractFormSelect draft={draft} files={files} onChange={update} />
              {parties.business && !draft.offerAlternatives && !draft.items.length && !draft.contractPricing && !draft.offerHourEstimate && draft.baseAmountOre === null && !draft.paymentPlan?.installments.length && <button type="button" className={button} onClick={() => update({ offerAlternatives: { version: 1, issuedOn: '', selectionTerms: '', parts: [] } })}><Plus size={16} />Skapa valbara offertdelar</button>}
              <section className="space-y-4 border-b border-slate-200 pb-4">
                <h3 className="font-semibold">Beställare</h3>
                <ContractCustomerEditor value={parties} onChange={contractParties => update({ contractParties })} />
              </section>
              {draftTarget === 'offer' && draft.contractDetails?.property && <section className="border-b border-slate-200 pb-4">
                <h3 className="mb-3 font-semibold">Fastigheten</h3>
                <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">{propertyFields.filter(({ key }) => draft.contractDetails?.property?.[key]).map(({ key, title }) =>
                  <div key={key} className="min-w-0"><dt className="text-[#596368]">{title}</dt><dd className="mt-1 break-words">{draft.contractDetails!.property![key]}</dd></div>)}</dl>
              </section>}
              {draft.offerAlternatives && <section className="space-y-4 border-b border-slate-200 pb-4"><h3 className="font-semibold">Entreprenör</h3><ContractContractorEditor value={parties.contractor} source={contractorSource} companyFieldsReadonly={Boolean(draft.senderProfile)} onChange={contractor => update({ contractParties: { ...parties, contractor } })} /></section>}
              <h2 className="text-lg">
                Offert till {parties.customers.map((row) => row.name).filter(Boolean).join(', ') || actionCase.customerName}
              </h2>
              <p className="break-all text-sm text-slate-600">
                {customer?.email || 'Beställaren saknar e-postadress.'}
              </p>
              <label className="block text-sm font-medium">
                Rubrik *
                <input
                  className={field}
                  value={draft.title}
                  onChange={(e) => update({ title: e.target.value })}
                />
              </label>
              <label className="block text-sm font-medium">
                Inledning
                <textarea
                  className={field}
                  rows={3}
                  value={draft.introduction}
                  onChange={(e) => update({ introduction: e.target.value })}
                />
              </label>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block text-sm font-medium">
                  Giltig till och med *
                  <input
                    className={field}
                    type="date"
                    value={draft.validUntil}
                    onChange={(e) => update({ validUntil: e.target.value })}
                  />
                </label>
              </div>
            </section>
            </ProjectEditorRow>
            {draftTarget === 'offer' && <ProjectEditorRow title="Handlingar och bilagor" summary={`${assignmentForEditing(draft, files).documents.length} valda`}
              open={expanded === 'offer-documents'} onToggle={() => setExpanded(expanded === 'offer-documents' ? null : 'offer-documents')}>
              <CustomerContractAssignmentEditor purpose="offer" draft={draft} files={files} caseId={actionCase.id} onChange={update}
                standardTermsId={standardTermsFile?.id} termsState={termsState} onRetryTerms={() => setTermsRetry(value => value + 1)} />
            </ProjectEditorRow>}
            </div>
            <div hidden={!contractView} className="space-y-5">
            <ProjectEditorRow title="Avtalsuppgifter" summary={draft.title || 'Rubrik saknas'} open={expanded === 'contract-info'} onToggle={() => setExpanded(expanded === 'contract-info' ? null : 'contract-info')}>
              <label className="block text-sm">Rubrik<input className={field} value={draft.title} onChange={(event) => update({ title: event.target.value })} /></label>
              <label className="mt-4 block text-sm">Inledning<textarea className={field} rows={3} value={draft.introduction} onChange={(event) => update({ introduction: event.target.value })} /></label>
              <label className="mt-4 block text-sm">Giltig till och med<input className={field} type="date" value={draft.validUntil} onChange={(event) => update({ validUntil: event.target.value })} /></label>
            </ProjectEditorRow>
            <ProjectEditorRow title="Beställare" summary={parties.customers.map((row) => row.name || 'Namn saknas').join(' · ')}
              open={expanded === 'customer'} onToggle={() => setExpanded(expanded === 'customer' ? null : 'customer')}>
              <ContractCustomerEditor value={parties} onChange={(contractParties) => update({ contractParties })} />
            </ProjectEditorRow>
            <ProjectEditorRow title="Entreprenör" summary={parties.contractor.companyName || 'Företagsuppgifter saknas'}
              open={expanded === 'contractor'} onToggle={() => setExpanded(expanded === 'contractor' ? null : 'contractor')}>
              <ContractContractorEditor value={parties.contractor} source={contractorSource} companyFieldsReadonly={Boolean(draft.senderProfile)}
                onChange={(contractor) => update({ contractParties: { ...parties, contractor } })} />
            </ProjectEditorRow>
            {contractSection('controls', 'Övriga medverkande', ['controls'])}
            <ProjectEditorRow title="Fastigheten" summary={draft.contractDetails?.property ? contractFieldSummary(draft.contractDetails, ['property']) : actionCase.propertyAddress || 'Adress saknas'} open={expanded === 'property'} onToggle={() => setExpanded(expanded === 'property' ? null : 'property')}>
              <CustomerContractPropertyEditor caseId={actionCase.id} value={draft.contractDetails} street={actionCase.propertyAddress}
                link={workspace.propertyLink} busy={Boolean(busy) || autosave.isPending()}
                onChange={(contractDetails) => update({ contractDetails })} onBind={(binding) => action('bind_property', { binding })} />
            </ProjectEditorRow>
            <ProjectEditorRow title="Uppdraget" summary={`${draft.items.filter((item) => item.kind === 'included').length} arbetsdelar · ${customerPriceLabel(draft)}`}
              open={expanded === 'scope-summary'} onToggle={() => setExpanded(expanded === 'scope-summary' ? null : 'scope-summary')}>
              <fieldset className="min-w-0" disabled={Boolean(documentRecovery)}>
              <CustomerContractAssignmentEditor draft={draft} files={files} caseId={actionCase.id} onChange={update}
                standardTermsId={standardTermsFile?.id} termsState={termsState} onRetryTerms={() => setTermsRetry((value) => value + 1)}>
              <CustomerContractWorkParts items={draft.items} projectItems={actionCase.items} offerItems={offerItems}
                itemized={!draft.contractPricing && draft.pricingMode === 'itemized'} blocked={locked || Boolean(busy)} importBlocked={sourcePending} onChange={(items) => update({ items })} />
              </CustomerContractAssignmentEditor>
              </fieldset>
            </ProjectEditorRow>
            </div>
            {!contractView && draft.offerAlternatives && <CustomerOfferAlternatives value={draft.offerAlternatives} onChange={offerAlternatives => update({ offerAlternatives })} />}
            <section hidden={contractView || Boolean(draft.offerAlternatives)}>
              <h2 className="text-lg">Uppdraget</h2>
              {!contractView && <CustomerOfferSourcePicker sources={actionCase.items} items={draft.items} itemized={draftTarget !== 'offer' && draft.pricingMode === 'itemized'} blocked={sourcePending || locked || Boolean(busy)}
                onChange={(items) => { update({ items }); setItemView('included') }} />}
              <div role="tablist" aria-label="Omfattning" className="mt-4 flex flex-wrap gap-2 border-b border-slate-200 pb-3">
                {([['included', 'Grundåtagande'], ['excluded', 'Avgränsningar']] as const).map(([key, title]) => <button key={key} role="tab" aria-selected={itemView === key} className={`${button} ${itemView === key ? 'bg-violet-50' : 'bg-white'}`} onClick={() => setItemView(key)}>{title} ({draft.items.filter((i) => i.kind === key).length})</button>)}
              </div>
              {draft.items.filter((item) => item.kind === itemView).map((item, visibleIndex, visibleItems) => (
                <ProjectEditorRow
                  key={item.id}
                  title={`${visibleIndex + 1}. ${item.title || 'Ny arbetsdel'}`}
                  summary={item.scope.trim() ? 'Omfattning ifylld' : 'Omfattning saknas'}
                  amount={item.kind === 'excluded' ? 'Ingår inte' : draft.contractPricing?.budget ? 'Enligt budget- och prisdelen' : draft.pricingMode === 'itemized' ? item.amountOre === null ? 'Pris saknas' : money(item.amountOre) : 'Ingår i grundpriset'}
                  open={expanded === item.id} onToggle={() => setExpanded(expanded === item.id ? null : item.id)}
                >
                  <div className="flex items-start gap-2">
                    <span className="pt-3 text-sm text-slate-500">
                      {visibleIndex + 1}.
                    </span>
                    <label className="min-w-0 flex-1 text-sm">
                      Arbetsrubrik *
                      <input
                        className={field}
                        disabled={scopeLocked(item)}
                        value={item.title}
                        onChange={(e) =>
                          update({
                            items: draft.items.map((i) =>
                              i.id === item.id
                                ? { ...i, title: e.target.value }
                                : i
                            )
                          })
                        }
                      />
                    </label>
                    <div className="mt-6 flex gap-1">
                      {[-1, 1].map((delta) => (
                        <button
                          key={delta}
                          title={delta === -1 ? 'Flytta upp' : 'Flytta ned'}
                          aria-label={`${delta === -1 ? 'Flytta upp' : 'Flytta ned'} ${item.title}`}
                          disabled={
                            delta === -1
                              ? visibleIndex === 0
                              : visibleIndex === visibleItems.length - 1
                          }
                          className="inline-flex h-11 w-9 items-center justify-center border border-slate-200 disabled:opacity-30"
                          onClick={() => move(draft.items.findIndex((i) => i.id === item.id), delta)}
                        >
                          {delta === -1 ? (
                            <ArrowUp size={16} />
                          ) : (
                            <ArrowDown size={16} />
                          )}
                        </button>
                      ))}
                      <button
                        title="Ta bort arbete"
                        aria-label={`Ta bort ${item.title}`}
                        className="inline-flex h-11 w-9 items-center justify-center text-rose-700"
                        onClick={() => setRemoveId(item.id)}
                      >
                        <Trash2 size={17} />
                      </button>
                    </div>
                  </div>
                  {removeId === item.id && <div role="alert" className="mt-3 border-l-4 border-amber-500 bg-amber-50 p-3 text-sm"><p>Ta bort {item.title || 'arbetet'} ur offertutkastet?</p><div className="mt-3 flex flex-wrap gap-2"><button className={button} onClick={() => { update({ items: draft.items.filter((i) => i.id !== item.id) }); setRemoveId(null) }}><Trash2 size={16} /> Ta bort från utkast</button><button className={button} onClick={() => setRemoveId(null)}>Avbryt</button></div></div>}
                  {scopeLocked(item) && <p role="status" className="mt-3 text-sm text-slate-600">Momentets rubrik och omfattning är låsta med avtalet.</p>}
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <label className="text-sm">
                      Ingår som
                      <select
                        className={field}
                        value={item.kind}
                        onChange={(e) => {
                          setItemView(e.target.value as typeof itemView)
                          update({
                            items: draft.items.map((i) =>
                              i.id === item.id
                                ? {
                                    ...i,
                                    kind: e.target.value as typeof i.kind,
                                    amountOre: null,
                                    optionGroup: null
                                  }
                                : i
                            )
                          })
                        }}
                      >
                        <option value="included">Grundåtagande</option>
                        <option value="excluded">Relevant avgränsning</option>
                      </select>
                    </label>
                  </div>
                  <label className="mt-3 block text-sm">
                    Omfattning och avgränsningar *
                    <textarea
                      className={field}
                      disabled={scopeLocked(item)}
                      rows={3}
                      value={item.scope}
                      onChange={(e) =>
                        update({
                          items: draft.items.map((i) =>
                            i.id === item.id
                              ? { ...i, scope: e.target.value }
                              : i
                          )
                        })
                      }
                    />
                  </label>
                  {([['scopeConditions', 'Förutsättningar'], ['scopeExclusions', 'Ingår inte'], ['scopeAdvice', 'Avrådan']] as const).map(([key, label]) => item[key] !== undefined && (
                    <label key={key} className="mt-3 block text-sm">
                      {label} (valfritt)
                      <textarea className={field} disabled={scopeLocked(item)} rows={3} maxLength={6000} value={item[key]} onChange={(e) => update({ items: draft.items.map((i) => i.id === item.id ? { ...i, [key]: e.target.value } : i) })} />
                    </label>
                  ))}
                </ProjectEditorRow>
              ))}
              <button
                className={`${button} mt-5`}
                onClick={() => {
                  const id = crypto.randomUUID()
                  setExpanded(id)
                  update({
                    items: [
                      ...draft.items,
                      {
                        id,
                        title: '',
                        scope: '',
                        kind: itemView,
                        amountOre: null
                      }
                    ]
                  })
                }}
              >
                <Plus size={17} /> {itemView === 'included' ? 'Lägg till arbete' : 'Lägg till avgränsning'}
              </button>
            </section>
            {!contractView && !draft.offerAlternatives && priceSection}
            <div hidden={!contractView} className="space-y-5">
            {contractSection('work-environment', 'Arbetsmiljö', ['workEnvironment'])}
            {contractSection('advice', 'Avrådande', [], true)}
            {contractView && priceSection}
            <ProjectEditorRow title="Ändringar och tilläggsarbeten" summary={changesSummary(draft.contractDetails?.changesPricing)} open={expanded === 'changes'} onToggle={() => setExpanded(expanded === 'changes' ? null : 'changes')}>
              {contractView && <CustomerContractChanges draft={draft} files={files} caseId={actionCase.id} blocked={locked || Boolean(busy)} onChange={update} />}
            </ProjectEditorRow>
            <ProjectEditorRow title="Tid för betalning" summary={`${paymentSource.paymentPlan?.installments.length ?? 0} delbetalningar · ${paymentConditionsText(paymentSource.paymentConditions, paymentSource.paymentTerms).trim() ? 'Villkor ifyllda' : 'Villkor saknas'}`}
              open={expanded === 'payment'} onToggle={() => setExpanded(expanded === 'payment' ? null : 'payment')}>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-base font-semibold">Betalningsplan för grundavtalet</h4>
                <button type="button" className={button} onClick={() => { setPaymentView('plan'); setView('payments') }}><WalletCards size={17} /> {locked ? 'Visa betalningsplan' : 'Redigera betalningsplan'}</button>
              </div>
              <PaymentPlanSummary plan={paymentSource.paymentPlan} baseAmount={customerOfferBaseAmount(paymentSource)} paymentTerms={paymentSource.paymentTerms}
                conditions={paymentSource.paymentConditions} priceMode={paymentSource.contractPricing?.mode} />
            </ProjectEditorRow>
            </div>
            <ProjectEditorRow title={!contractView && draft.offerAlternatives ? 'Tid' : 'Tid för arbetenas påbörjande och avslutande'} summary={draft.schedule.trim() ? 'Tider ifyllda' : 'Tider saknas'}
              open={expanded === 'schedule'} onToggle={() => setExpanded(expanded === 'schedule' ? null : 'schedule')}>
              <label className="block text-sm">Tider och förutsättningar *<textarea className={field} rows={3} value={draft.schedule} onChange={(e) => update({ schedule: e.target.value })} /></label>
            </ProjectEditorRow>
            {!contractView && draft.offerAlternatives && <>
              <ProjectEditorRow title="Betalningsvillkor" summary={draft.paymentTerms.trim() ? 'Villkor ifyllda' : 'Villkor saknas'} open={expanded === 'offer-payment'} onToggle={() => setExpanded(expanded === 'offer-payment' ? null : 'offer-payment')}>
                <label className="block text-sm">Betalningsvillkor<textarea aria-label="Offertens betalningsvillkor" maxLength={6000} rows={3} className={field} value={draft.paymentTerms} onChange={event => update({ paymentTerms: event.target.value })} /></label>
              </ProjectEditorRow>
              {contractSection('offer-changes', 'Ändringar och tilläggsarbeten (ÄTA)', ['changes'])}
            </>}
            {(!draft.offerAlternatives || contractView || draft.contractDetails?.fields.delay.text) && contractSection('delay', 'Vite vid försening', ['delay'])}
            {(!draft.offerAlternatives || contractView || draft.contractDetails?.fields.inspection.text) && contractSection('inspection', 'Besiktning', ['inspection'])}
            {(!draft.offerAlternatives || contractView || ['insurance', 'completionProtection', 'security'].some(key => draft.contractDetails?.fields[key as ContractFieldKey]?.text)) && contractSection('insurance', 'Försäkringar och säkerhet', ['insurance', 'completionProtection', 'security'])}
            <ProjectEditorRow title={!contractView && draft.offerAlternatives ? 'Beställning' : 'Övrigt'} summary={draft.terms.trim() ? 'Villkor ifyllda' : 'Villkor saknas'} open={expanded === 'terms'} onToggle={() => setExpanded(expanded === 'terms' ? null : 'terms')}>
              <label className="block text-sm">Villkor och hänvisning till avtalshandling *<textarea className={field} rows={5} value={draft.terms} onChange={(e) => update({ terms: e.target.value })} /></label>
              {contractView && <CustomerContractSiteFacilities value={draft.contractDetails?.siteFacilities} disabled={locked || Boolean(busy)}
                onChange={(siteFacilities) => update({ contractDetails: { ...(draft.contractDetails ?? emptyContractDetails()), siteFacilities } })} />}
              {contractView && draft.contractDetails?.otherAgreements !== undefined && <label className="mt-4 block text-sm">Övriga överenskommelser
                <textarea className={field} rows={3} maxLength={6200} value={draft.contractDetails.otherAgreements} onChange={(e) => update({ contractDetails: { ...draft.contractDetails!, otherAgreements: e.target.value } })} />
              </label>}
              {contractView && draft.contractDetails?.advice.format === 'contract-fields' && draft.contractDetails.advice.customerResponse && <label className="mt-4 block text-sm">Beställarens tidigare besked om avrådan
                <textarea aria-label="Beställarens tidigare besked om avrådan" className={field} rows={3} maxLength={6000} value={draft.contractDetails.advice.customerResponse}
                  onChange={(e) => update({ contractDetails: { ...draft.contractDetails!, advice: { ...draft.contractDetails!.advice, customerResponse: e.target.value } } })} />
              </label>}
            </ProjectEditorRow>
          </fieldset>
          <aside className="min-w-0">
            <details className={contractView ? 'gizmo-contract-status' : ''} open={contractView ? undefined : true}>
              <summary className={contractView ? 'gizmo-contract-status-heading' : 'hidden'}>Avtalsstatus <strong>{customerPriceLabel(draft)}</strong><span>{signingVersion?.delivery?.signedCopy ? 'Underskriven kopia registrerad' : signingVersion ? signingVersion.delivery?.sharedAt && !signingVersion.delivery.withdrawnAt ? 'Låst och delat' : 'Låst · Inte delat' : locked ? 'Godkänt och låst' : signingMethod === 'external' ? 'Internt utkast' : issues.length ? `${issues.length} saker kvar inför utskick` : 'Klart att granska'}</span><ChevronDown size={18} className="gizmo-contract-status-chevron shrink-0" aria-hidden="true" /></summary>
            <div className={contractView ? 'gizmo-contract-status-body' : 'lg:sticky lg:top-6'}>
              <h2 className="text-lg">{contractView ? 'Avtalsstatus' : 'Offertsammanställning'}</h2>
              <p className="mt-3 text-2xl font-semibold">
                {customerPriceLabel(draft)}
              </p>
              <p className="mt-1 text-sm text-slate-500">
                {draft.offerAlternatives ? 'Ingen totalsumma före beställarens skriftliga val' : draft.contractPricing?.mode === 'running' ? draftTarget === 'offer' ? 'Prisgrunder enligt offerten' : 'Prisgrunder enligt avtalet'
                  : draft.contractPricing?.mode === 'mixed' ? vatText('Fast del inklusive moms och löpande prisgrunder')
                  : draft.pricingMode === 'itemized'
                  ? vatText('Summa grundåtagande inklusive moms')
                  : vatText('Grundpris inklusive moms')}
              </p>
              {draft.contractPricing?.budget && <dl className="my-3 text-sm"><dt className="text-[#596368]">{vatText("Budgeterade löpande poster inkl. moms")}</dt><dd className="mt-1 font-semibold">{money(offerBudgetBreakdown(draft.contractPricing)?.runningOre ?? null)}</dd></dl>}
              {!draft.offerAlternatives && draft.pricingMode === 'itemized' && baseAmount === null && (
                <p className="mt-2 text-sm text-amber-700">
                  {missingPriceCount} {missingPriceCount === 1 ? 'arbetsdel saknar' : 'arbetsdelar saknar'} pris
                </p>
              )}
              {contractView && <fieldset disabled={locked || Boolean(busy) || autosave.isSaving} className="my-4 min-w-0">
                <legend className="text-sm font-semibold">Signeringssätt</legend>
                <div className="mt-2 flex flex-wrap gap-2">{([
                  ['external', 'På papper / annan tjänst'], ['email_code', 'Digitalt godkännande med e-postkod'],
                ] as const).map(([value, label]) => <label key={value} className={`inline-flex cursor-pointer items-center gap-2 rounded border px-3 py-2 text-sm ${signingMethod === value ? 'border-teal-700 bg-slate-100' : 'border-slate-300'}`}>
                  <input type="radio" name="contract-signing-method" value={value} checked={signingMethod === value} onChange={() => { update({ signingMethod: value }); setConfirmed(false) }} />{label}
                </label>)}</div>
              </fieldset>}
              {contractView && <CustomerContractSigning caseId={actionCase.id} available={workspace.signingAvailable === true} versions={workspace.signingVersions} allowLock={signingMethod === 'external'}
                attachmentCount={draft.attachmentIds.length}
                accepted={accepted} busy={busy} disabled={Boolean(busy) || autosave.isSaving || autosave.state?.status === 'error' || dirty || sourcePending || !workspace.revision || Boolean(documentRecovery)}
                revision={workspace.revision} blockers={signingBlockers} onFreeze={() => action('freeze', { confirmed: true })} onNewDraft={(id) => action('new_draft', { id, confirmed: true, unsignedConfirmed: true })}
                onWithdraw={(version) => action('withdraw_share', { id: version.id, revision: version.revision, confirmed: true })} />}
              {contractView && signingVersion && <CustomerContractDelivery key={signingVersion.id} caseId={actionCase.id} version={signingVersion} available={workspace.deliveryAvailable === true}
                recipient={customer} disabled={Boolean(busy) || autosave.isSaving || dirty} busy={busy} customerUrl={customerPortalUrl} onAction={action} />}
              {locked ? (
                <p className="mt-5 border-l-4 border-emerald-600 bg-emerald-50 p-3 text-sm">
                  {signingVersion ? signingVersion.delivery?.signedCopy ? 'Underskriven kopia registrerad. Avtalsversionen är låst.' : 'Versionen är låst för signering, men är inte registrerad som signerad.' : 'Avtalet är godkänt. Denna version är låst.'}
                </p>
              ) : (
                <>
                  {draftTarget !== 'offer' && <button
                    disabled={
                      Boolean(busy) || autosave.isSaving || (!dirty && !recipientChanged && workspace.revision > 0 && autosave.state?.status !== 'error')
                      || confirmItemized
                    }
                    className={`${button} mt-5 w-full bg-white`}
                    onClick={() => void action('save')}
                  >
                    {busy === 'save' ? (
                      <Loader2 size={17} className="animate-spin" />
                    ) : (
                      <Save size={17} />
                    )}
                    {autosave.state?.status === 'error' ? 'Försök spara igen' : contractView && recipientChanged ? 'Bekräfta mottagare' : contractView ? 'Spara nu' : 'Spara utkast'}
                  </button>}
                  {contractView && recipientChanged && <p className="mt-2 text-sm text-amber-800">Mottagaren är inte uppdaterad.</p>}
                  <button
                    className={`${button} mt-3 w-full bg-white`}
                    onClick={() => setView(contractView ? 'document' : 'offerDocument')}
                  >
                    <Eye size={17} />
                    {contractView ? 'Granska avtal' : 'Granska offert'}
                  </button>
                  {draftTarget === 'offer' && <div className="mt-3">{offerPdfControl}</div>}
                  {!contractView && <button className={`${button} mt-3 w-full bg-slate-950 text-white`} onClick={() => { setExpanded('customer'); setView('contract') }}>{draft.offerAlternatives ? 'Öppna avtal' : 'Gå vidare till avtal'} <ArrowRight size={17} /></button>}
                  {contractView && signingMethod === 'email_code' && <>
                  {issues.length > 0 && (
                    <details className="mt-5 text-sm">
                      <summary className="cursor-pointer font-semibold text-amber-700">
                        {issues.length} {issues.length === 1 ? 'sak' : 'saker'} kvar inför utskick
                      </summary>
                      <ul className="mt-3 space-y-2 text-slate-600">
                        {issues.map((i) => (
                          <li key={i}>{i}</li>
                        ))}
                      </ul>
                    </details>
                  )}
                  <label className="mt-5 flex items-start gap-2 text-sm leading-6">
                    <input
                      type="checkbox"
                      checked={confirmed}
                      onChange={(e) => setConfirmed(e.target.checked)}
                      className="mt-1 h-5 w-5 shrink-0"
                      disabled={Boolean(busy)}
                    />
                    <span>
                      Jag har granskat avtalet, mottagaren och
                      avtalshandlingarna. Omfattning, priser och villkor är
                      klara för utskick.
                    </span>
                  </label>
                  <button
                    disabled={
                      Boolean(busy) || autosave.isSaving || autosave.state?.status === 'error' ||
                      confirmItemized ||
                      dirty ||
                      !workspace.revision ||
                      issues.length > 0 ||
                      !confirmed ||
                      !customer?.email
                    }
                    onClick={() => void action('publish')}
                    className={`${button} mt-4 w-full bg-slate-950 text-white`}
                  >
                    {busy === 'publish' ? (
                      <Loader2 className="animate-spin" size={17} />
                    ) : (
                      <Send size={17} />
                    )}
                    Lås och dela för digitalt godkännande
                  </button>
                  <p className="mt-3 break-all text-sm text-slate-500">Mottagare: {customer?.email || 'Saknas'}</p>
                  </>}
                </>
              )}
              {contractView && <section className="mt-7 border-t border-slate-200 pt-5">
                <div className="flex items-center justify-between">
                  <h3 className="font-semibold">Publicerade versioner</h3>
                  <button
                    className="inline-flex h-11 w-11 items-center justify-center"
                    aria-label="Uppdatera avtalsstatus"
                    title="Uppdatera avtalsstatus"
                    disabled={Boolean(busy) || autosave.isSaving}
                    onClick={() => {
                      if (
                        !dirty ||
                        window.confirm(
                          'Hämta den sparade versionen? Dina osparade ändringar ersätts.'
                        )
                      )
                        void action('refresh')
                    }}
                  >
                    <RefreshCw
                      size={17}
                      className={busy === 'refresh' ? 'animate-spin' : ''}
                    />
                  </button>
                </div>
                {workspace.offers.length === 0 && (
                  <p className="mt-2 text-sm text-slate-500">
                    Inget avtal publicerat.
                  </p>
                )}
                {workspace.offers.map((o) => (
                  <div key={o.id} className="border-b border-slate-200 py-4">
                    <strong className="text-sm">
                      Version {o.version} ·{' '}
                      {
                        {
                          published: 'Publicerad',
                          accepted: 'Godkänd',
                          withdrawn: 'Återkallad',
                          superseded: 'Ersatt'
                        }[o.status]
                      }
                    </strong>
                    <p className="mt-1 text-sm text-slate-500">
                      {o.sentAt ? 'Mejl skickat' : 'Utskick inte bekräftat'}
                    </p>
                    {o.status === 'published' && !o.sentAt && (
                      <button
                        className={`${button} mt-2 w-full`}
                        disabled={Boolean(busy) || autosave.isSaving || dirty || recipientChanged}
                        onClick={() => void action('send', { id: o.id })}
                      >
                        <Send size={16} />
                        Försök skicka igen
                      </button>
                    )}
                    {o.status === 'published' && (
                      <button
                        className="mt-2 text-sm text-rose-700"
                        disabled={Boolean(busy) || autosave.isSaving || dirty}
                        onClick={() => {
                          if (
                            window.confirm(
                              'Återkalla avtalet? Kunden kan inte längre godkänna det.'
                            )
                          )
                            void action('withdraw', { id: o.id })
                        }}
                      >
                        Återkalla avtal
                      </button>
                    )}
                    {o.status === 'accepted' && (
                      <p className="mt-2 flex gap-2 text-sm text-emerald-700">
                        <Check size={16} />
                        {o.snapshot.contractPricing ? customerPriceLabel(o.snapshot) : money(o.acceptedTotalOre)}
                      </p>
                    )}
                  </div>
                ))}
              </section>}
            </div>
            </details>
          </aside>
        </div>
      )}
    </Container>
  )
}
