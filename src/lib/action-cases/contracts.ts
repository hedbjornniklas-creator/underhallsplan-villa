export type ActionCaseStatus =
  | 'preparing'
  | 'pricing'
  | 'quote_ready'
  | 'awaiting_customer'
  | 'approved'
  | 'in_progress'
  | 'completed'
  | 'cancelled'

export type ActionItemStatus =
  | 'scope_needed'
  | 'pricing_needed'
  | 'waiting_subcontractor'
  | 'ready_for_quote'
  | 'offered'
  | 'approved'
  | 'declined'
  | 'scheduled'
  | 'in_progress'
  | 'ready_for_review'
  | 'completed'
  | 'cancelled'

export type ActionCaseItemView = {
  contractWork?: import('./contractWork').ContractWorkLink
  scopeConditionsAvailable?: boolean
  scopeConditions?: string
  scopeNotesAvailable?: boolean
  scopeExclusions?: string
  scopeAdvice?: string
  lumpSumAvailable?: boolean
  lumpSum?: import('./lumpSum').ActionLumpSum | null
  workParts?: ActionCaseWorkPart[]
  scopeAttachmentIds?: string[] | null
  id: string
  title: string
  scope: string | null
  status: ActionItemStatus
  sortOrder: number
  ownLaborReady: boolean
  materialPriceReady: boolean
  subcontractorPriceReady: boolean
  wasteSolutionReady: boolean
  requiresSubcontractor: boolean
  estimatedCost: number | null
  customerPrice: number | null
  costLines: ActionCaseCostLineView[]
  updatedAt: string
  costSuggestion: ActionCaseCostSuggestion | null
}

export type ActionCaseWorkPart = {
  id: string
  title: string
  scope: string | null
  sortOrder: number
  updatedAt: string
}

export type ActionCaseCostLineView = {
  workPartId?: string | null
  id: string
  category: 'own_labor' | 'material' | 'subcontractor' | 'waste' | 'transport' | 'other'
  description: string
  quantity: number | null
  unit: string
  unitCost: number | null
  markupPercent: number
  fixedMarkupOre?: number | null
  legacyChoiceOre?: { cost: number; price: number }
  chargeType?: 'fixed' | 'running'
  reservePercent?: number
  vatRate: number
  priceSource: 'manual' | 'beijer' | 'subcontractor' | 'price_book' | 'ai_suggestion' | 'other'
  sourceUrl: string | null
  sourceCheckedAt: string | null
  verified: boolean
  sortOrder: number
  quantityBasis: 'provided' | 'calculated' | 'estimated' | 'unknown'
  notes: string | null
  pricingMethod?: 'direct' | 'quotes'
  selectedQuoteId?: string | null
  coveredByQuoteId?: string | null
  quotes?: ActionCaseQuote[]
  updatedAt?: string
}

export type ActionCaseQuote = {
  delivery?: import('./rfqDelivery').RfqDelivery | null
  packageGroupKey?: string | null
  id: string
  requestId?: string | null
  separatePricesConfirmed?: boolean
  supplierName: string
  supplierEmail: string | null
  amount: number | null
  offeredScope: string
  exclusions: string
  validUntil: string | null
  availableFrom: string | null
  materials: 'included' | 'excluded' | 'unspecified'
  travel: 'included' | 'excluded' | 'unspecified'
  waste: 'included' | 'excluded' | 'unspecified'
  coveredLineIds: string[]
  documentId: string | null
  checked: boolean
  scopeSnapshot: string
  descriptionSnapshot: string
  requestSubject: string
  requestBody: string
  requestAttachmentIds: string[]
  deliveryStatus: 'draft' | 'sending' | 'sent' | 'failed' | 'unknown'
  sentAt: string | null
  updatedAt: string
}

export type ActionCaseRequestLine = {
  category?: ActionCaseCostLineView['category']
  quantity?: number | null
  unit?: string
  quantityBasis?: ActionCaseCostLineView['quantityBasis']
  workPartId?: string | null
  workPartTitle?: string
  workPartScope?: string
  costLineId: string
  itemId: string
  itemTitle: string
  scope: string
  description: string
}

export type ActionCaseQuoteRequest = {
  delivery?: import('./rfqDelivery').RfqDelivery | null
  pricePresentation?: 'grouped' | 'itemized' | 'action_total' | 'line_items'
  id: string
  supplierName: string
  supplierEmail: string
  subject: string
  message: string
  requirements: Array<{ key: string; label: string; text: string; kind: 'included' | 'separate' }>
  otherRequirements: string
  lines: ActionCaseRequestLine[]
  attachmentIds: string[]
  body: string
  supplementsId: string | null
  responseMode: 'pending' | 'itemized' | 'package'
  packageAmount: number | null
  responseNotes: string
  responseDocumentId: string | null
  deliveryStatus: ActionCaseQuote['deliveryStatus']
  sentAt: string | null
  firstAttemptAt: string | null
  updatedAt: string
}

export type ActionCaseSuggestedCostLine = Pick<ActionCaseCostLineView,
  'category' | 'description' | 'quantity' | 'unit' | 'quantityBasis' | 'notes'> & { id: string }

export type ActionCaseCostSuggestion = {
  id: string
  sourceUpdatedAt: string
  createdAt: string
  lines: ActionCaseSuggestedCostLine[]
  warnings: string[]
}

export type ActionCaseParticipantView = {
  id: string
  role: 'customer' | 'subcontractor'
  name: string
  companyName: string | null
  email: string | null
  phone: string | null
}

export type ActionCaseAttachmentView = {
  isQuoteDocument?: boolean
  id: string
  actionCaseItemId: string | null
  type: 'image' | 'document'
  title: string | null
  fileName: string
  contentType: string
  fileSizeBytes: number
  grantedParticipantIds: string[]
  createdAt: string
}

export type ActionCaseView = {
  fileLibraryPilot?: boolean
  quotePackages?: import('./quotePackages').QuotePackageView[]
  id: string
  title: string
  projectNumber: number | null
  isBuildingProject: boolean
  canEnableBuildingProject?: boolean
  customerName: string
  customerEmail: string | null
  customerPhone: string | null
  propertyAddress: string
  propertyId?: string | null
  sourceKind: 'manual' | 'inspection' | 'email' | 'customer_request'
  sourceReference: string | null
  description: string | null
  status: ActionCaseStatus
  siteVisitAt: string | null
  createdAt: string
  updatedAt: string
  items: ActionCaseItemView[]
  participants: ActionCaseParticipantView[]
  attachments: ActionCaseAttachmentView[]
  quoteRequests?: ActionCaseQuoteRequest[]
}

export type ActionCaseWorkspace = {
  cases: ActionCaseView[]
  nextProjectNumber?: number | null
  summary: {
    active: number
    pricingNeeded: number
    waitingSubcontractor: number
    awaitingCustomer: number
    readyToSchedule: number
    readyToInvoice: number
  }
}

export type ActionCasePortal = {
  sharing?: Pick<import('./customerSharing').CustomerSharing, 'revision' | 'tabs'>
  customerContact?: { issuerName: string; replyEmail: string }
  sharedPayment?: { customerPresentation?: import('./customerPresentation').CustomerPresentation; version: number; stage: 'signed' | 'shared' | 'accepted' | 'proposed'; plan: import('./customerOffers').CustomerOffer['snapshot']['paymentPlan']; terms: string; conditions: import('./customerOffers').CustomerOffer['snapshot']['paymentConditions'] }
  sharedContractSchedule?: { version: number; accepted: boolean; text: string }
  customerOffers?: { enabled: boolean; offers: import('./customerOffers').CustomerOffer[]; externalContracts?: import('./customerOffers').SharedSigningContract[]; plannedItems?: import('./customerPlanning').CustomerPlannedItem[]; plannedChoices?: import('./customerPlanning').SharedCustomerChoices }
  accessState: 'open' | 'expired' | 'revoked'
  participant: ActionCaseParticipantView
  actionCase: Pick<ActionCaseView, 'id' | 'title' | 'propertyAddress' | 'description' | 'status'> & {
    schedule?: import('./projectSchedule').ProjectScheduleRow[]
    items: Array<Pick<ActionCaseItemView, 'id' | 'title' | 'scope' | 'status' | 'sortOrder'>>
    attachments: ActionCaseAttachmentView[]
  }
}
