'use client'

import { readTuCustomer, tuPriceText, TU_CUSTOMER_LABELS } from '@/lib/tu/customer'
import { useEffect, useState, type ReactNode } from 'react'
import { useParams, useRouter, useSearchParams } from 'next/navigation'
import {
  ArrowLeft,
  CalendarDays,
  CircleDollarSign,
  ExternalLink,
  FileText,
  Mail,
  MapPin,
  ShieldCheck,
  UserRound,
  RefreshCw,
} from 'lucide-react'
import Protected from '@/components/Protected'
import TuHelp from '@/components/tu/TuHelp'
import TuAssignmentScheduleEditor from '@/components/tu/TuAssignmentScheduleEditor'
import type { AssignmentDetails } from '@/lib/assignments/server'
import type { TuReportTemplateOption } from '@/lib/tu/server'
import type { AssignmentLinkIssues } from '@/lib/assignments/linkIncidents'
import { AssignmentLinkIssueNotice } from '@/components/assignments/AssignmentLinkIssues'
import { canStartTuBeforeApproval, tuAssignmentState, tuMessageLabel, type TuAssignmentMessage, type TuAssignmentProgress } from '@/lib/tu/assignmentProgress'
import { canStartTuOverviewAssignment } from '@/lib/tu/overview'
import TuAssignmentActions, { allowTuAssignmentNavigation, tuActionButton } from '@/components/tu/TuAssignmentActions'
import TuAssignmentEditor from '@/components/tu/TuAssignmentEditor'
import TuAssignmentStartDialog from '@/components/tu/TuAssignmentStartDialog'

type DetailResponse = {
  assignment: AssignmentDetails & { progress?: TuAssignmentProgress }
  messages: TuAssignmentMessage[] | null
  linkIssues: AssignmentLinkIssues | null
  reportTemplates: TuReportTemplateOption[]
  customerType: 'consumer' | 'business' | null
  currentTerms: {
    version: string
    documentHash: string
    text: string
    matchesAcceptedVersion: boolean
  }
  withdrawal: {
    requestedAt: string
    receiptEmail: string
    receiptSentAt: string | null
    status: 'received' | 'resolved' | 'rejected'
    resolvedAt: string | null
    resolutionNote: string | null
  } | null
}

function formatDateTime(value: string | null | undefined) {
  if (!value) return 'Ej registrerat'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString('sv-SE')
}

function display(value: string | null | undefined) {
  return value?.trim() || 'Ej angivet'
}

function address(parts: Array<string | null | undefined>) {
  return parts.filter((part): part is string => Boolean(part?.trim())).join(', ') || 'Ej angivet'
}


function organizationUrl(path: string, organizationId: string) {
  const separator = path.includes('?') ? '&' : '?'
  return `${path}${separator}orgId=${encodeURIComponent(organizationId)}`
}

export default function TuAssignmentDetailPage() {
  const params = useParams<{ id: string }>()
  const router = useRouter()
  const searchParams = useSearchParams()
  const organizationId = searchParams.get('orgId')
  const [data, setData] = useState<(DetailResponse & { loadRevision: number }) | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [revision, setRevision] = useState(0)
  const refresh = () => setRevision(value => value + 1)

  useEffect(() => {
    const controller = new AbortController()
    const load = async () => {
      if (!organizationId) return
      try {
        setLoading(true)
        setError(null)
        setData(null)
        const response = await fetch(
          organizationUrl(`/api/tu/assignments/${encodeURIComponent(params.id)}`, organizationId),
          { cache: 'no-store', signal: controller.signal }
        )
        const payload = (await response.json().catch(() => ({}))) as Partial<DetailResponse> & {
          error?: string
        }
        if (!response.ok || !payload.assignment || !payload.currentTerms) {
          throw new Error(payload.error ?? 'Kunde inte hämta uppdragsbekräftelsen.')
        }
        if (payload.assignment.org_id !== organizationId) {
          throw new Error('Uppdraget tillhör inte den valda organisationen.')
        }
        if (!controller.signal.aborted) setData({ ...payload as DetailResponse, loadRevision: revision })
      } catch (loadError) {
        if (!controller.signal.aborted) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : 'Kunde inte hämta uppdragsbekräftelsen.'
          )
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }
    void load()
    return () => controller.abort()
  }, [organizationId, params.id, revision])

  const assignment = data?.assignment
  const isApartment = Boolean(assignment?.brf_name || assignment?.apartment_number)

  return (
    <Protected>
      <main className="min-h-full bg-gradient-to-br from-slate-50 via-white to-violet-50/60">
        <div className="mx-auto w-full max-w-6xl space-y-4 p-4 md:p-6">
          <header className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm md:p-5">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
              <button
                type="button"
                onClick={() => {
                  if (!window.dispatchEvent(new CustomEvent('hushub:before-organization-switch', { cancelable: true }))) return
                  router.push(
                    organizationId
                      ? organizationUrl('/tu', organizationId)
                      : '/tu'
                  )
                }}
                aria-label="Till TU-översikten"
                title="Till TU-översikten"
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
              >
                <ArrowLeft size={17} aria-hidden />
              </button>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold uppercase text-violet-700">Teknisk utredning</p>
                <h1 className="mt-1 break-words text-2xl font-semibold text-slate-950">Uppdragsbekräftelse</h1>
                {assignment ? (
                  <p className="mt-1 break-words text-sm text-slate-600">
                    {display(assignment.customer_name)} ·{' '}
                    {address([
                      assignment.property_address ?? assignment.preliminary_address,
                      assignment.property_city,
                    ])}
                  </p>
                ) : null}
              </div>
              <TuHelp context="assignment" />
              {assignment ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full border border-violet-200 bg-violet-50 px-3 py-1.5 text-xs font-semibold text-violet-900">
                    {tuAssignmentState(assignment).label}
                  </span>
                  {assignment.inspection_id ? (
                    <button
                      type="button"
                      onClick={() => {
                        if (!allowTuAssignmentNavigation()) return
                        router.push(
                          organizationId
                            ? organizationUrl(
                                `/tu/investigations/${assignment.inspection_id}`,
                                organizationId
                              )
                            : `/tu/investigations/${assignment.inspection_id}`
                        )
                      }}
                      className="inline-flex h-10 items-center gap-2 rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white hover:bg-violet-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 focus-visible:ring-offset-2"
                    >
                      <ExternalLink size={16} aria-hidden />
                      Öppna utredning
                    </button>
                  ) : null}
                  <button type="button" className={tuActionButton} aria-label="Uppdatera status" title="Uppdatera status" disabled={loading} onClick={() => { if (allowTuAssignmentNavigation()) refresh() }}><RefreshCw size={16} aria-hidden /></button>
                </div>
              ) : null}
            </div>
          </header>

          {loading ? (
            <div className="rounded-lg border border-slate-200 bg-white p-5 text-sm text-slate-600">
              Laddar uppdragsbekräftelsen...
            </div>
          ) : null}
          {error ? (
            <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
              {error}
              <button type="button" className={`${tuActionButton} ml-3`} onClick={refresh}><RefreshCw size={16} aria-hidden />Försök igen</button>
            </div>
          ) : null}

          {assignment && data ? (
            <>
              <section className="grid gap-px overflow-hidden rounded-lg border border-slate-200 bg-slate-200 sm:grid-cols-2 lg:grid-cols-4">
                <SummaryCell label="Skapad" value={formatDateTime(assignment.created_at)} />
                <SummaryCell label="Senaste utskick" value={formatDateTime(assignment.last_sent_at)} />
                <SummaryCell label="Kundens godkännande" value={tuAssignmentState(assignment).verified ? formatDateTime(assignment.accepted_at) : assignment.accepted_at ? 'Behöver kontrolleras' : 'Inte registrerat'} />
                <SummaryCell label="Accepterat av besiktningsmannen" value={formatDateTime(assignment.booked_at)} />
              </section>

              <section id="uppdrag" aria-label="Hantera uppdrag" className="space-y-3 border-y border-slate-200 bg-white p-4">
                {tuAssignmentState(assignment).attention && <p className="text-sm font-semibold text-slate-800">{tuAssignmentState(assignment).attention}</p>}
                {!assignment.archived_at && ['sent', 'expired'].includes(assignment.status) && !assignment.accepted_at && assignment.progress?.linkState === 'active' && <p className="text-sm text-slate-600">Kundens godkännandelänk gäller till {formatDateTime(assignment.progress.linkExpiresAt)}.</p>}
                <TuAssignmentActions key={`${assignment.org_id}:${assignment.id}`} assignment={assignment} onChanged={refresh} onNavigate={path => router.push(path)} />
                <div className="flex flex-wrap gap-2">
                  <TuAssignmentEditor key={`edit:${assignment.org_id}:${assignment.id}:${data.loadRevision}`} assignment={assignment} onSaved={refresh} />
                  {canStartTuOverviewAssignment(assignment) && <TuAssignmentStartDialog assignmentId={assignment.id} organizationId={assignment.org_id} early={canStartTuBeforeApproval(assignment)} templates={data.reportTemplates ?? []} onStarted={path => router.push(path)} onChanged={refresh} />}
                </div>
              </section>
              <AssignmentLinkIssueNotice issues={data.linkIssues} />

              <details className="rounded-lg border border-slate-200 bg-white p-4">
                <summary className="cursor-pointer font-semibold text-slate-900">Utskick och historik</summary>
                {data.messages === null ? <p role="status" className="mt-3 text-sm text-amber-800">Utskickshistoriken kunde inte hämtas. Uppdatera status innan du skickar igen.</p> : !data.messages?.length ? <p className="mt-3 text-sm text-slate-600">Inga utskick finns registrerade för denna bekräftelse.</p> : <>
                  <ul className="mt-3 divide-y divide-slate-200">{data.messages.map(message => <li key={message.id} className="flex flex-col gap-1 py-3 text-sm sm:flex-row sm:justify-between sm:gap-4">
                    <div className="min-w-0"><p className="font-medium">{tuMessageLabel(message.template_key)}</p><p className="break-words text-slate-600 [overflow-wrap:anywhere]">{message.recipient_email}</p></div>
                    <div className="shrink-0"><p className={message.status === 'failed' ? 'text-rose-700' : 'text-slate-800'}>{message.status === 'sent' ? 'Skickat' : message.status === 'failed' ? 'Kunde inte skickas' : 'Utskick ej bekräftat'}</p><time className="text-slate-600">{formatDateTime(message.sent_at || message.created_at)}</time></div>
                  </li>)}</ul><p className="mt-2 text-xs text-slate-500">De senaste 20 utskicken visas. Skickat betyder att e-posttjänsten tagit emot meddelandet, inte att kunden har läst det.</p>
                </>}
                <p className="mt-3 text-sm text-slate-600">Utredning startad: {formatDateTime(assignment.converted_at)}. Arkiverad: {formatDateTime(assignment.archived_at)}.</p>
              </details>

              {data.withdrawal ? (
                <section className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
                  <h2 className="font-semibold">Begäran att frånträda avtalet är registrerad</h2>
                  <p className="mt-1 leading-6">
                    Mottagen {formatDateTime(data.withdrawal.requestedAt)}. Bekräftelse:{' '}
                    {data.withdrawal.receiptSentAt
                      ? `skickad till ${data.withdrawal.receiptEmail}`
                      : `inte skickad till ${data.withdrawal.receiptEmail}`}.
                  </p>
                  {data.withdrawal.resolutionNote ? (
                    <p className="mt-2 whitespace-pre-wrap">{data.withdrawal.resolutionNote}</p>
                  ) : null}
                </section>
              ) : null}

              <section className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm">
                <DetailSection icon={<MapPin size={18} aria-hidden />} title="Objekt">
                  <FactGrid>
                    <Fact label="Adress" value={address([assignment.property_address ?? assignment.preliminary_address, assignment.property_postal_code, assignment.property_city])} />
                    <Fact label="Kommun" value={display(assignment.property_municipality)} />
                    {isApartment ? (
                      <>
                        <Fact label="Bostadsrättsförening" value={display(assignment.brf_name)} />
                        <Fact label="Lägenhetsnummer" value={display(assignment.apartment_number)} />
                        <Fact label="Bostadsrättsinnehavare" value={display(assignment.apartment_holder_name)} />
                      </>
                    ) : (
                      <>
                        <Fact label="Fastighetsbeteckning" value={display(assignment.cadastral_id)} />
                        <Fact label="Fastighetsägare" value={display(assignment.property_owner_name)} />
                      </>
                    )}
                  </FactGrid>
                </DetailSection>

                <DetailSection icon={<UserRound size={18} aria-hidden />} title="Beställare">
                  <FactGrid>
                    <Fact label="Namn" value={display(assignment.customer_name)} />
                    {readTuCustomer(assignment.assignment_details?.tuCustomer) ? <>
                      <Fact label="Beställartyp" value={TU_CUSTOMER_LABELS[readTuCustomer(assignment.assignment_details?.tuCustomer)!.kind]} />
                      <Fact label="Kontaktperson" value={display(readTuCustomer(assignment.assignment_details?.tuCustomer)?.contactName)} />
                      <Fact label="Kontaktpersonens roll" value={display(readTuCustomer(assignment.assignment_details?.tuCustomer)?.contactRole)} />
                    </> : null}
                    <Fact label="E-post" value={assignment.customer_email} breakAll />
                    <Fact label="Telefon" value={display(assignment.customer_phone)} />
                    <Fact label="Adress" value={address([assignment.customer_address, assignment.customer_postal_code, assignment.customer_city])} />
                  </FactGrid>
                </DetailSection>

                <DetailSection icon={<CalendarDays size={18} aria-hidden />} title="Tid och pris">
                  <FactGrid>
                    <TuAssignmentScheduleEditor
                      key={`${assignment.org_id}:${assignment.id}:${data.loadRevision}`}
                      assignment={assignment}
                      onSaved={updated => setData(current => current?.assignment.id === updated.id && current.assignment.org_id === updated.org_id
                        ? { ...current, assignment: { ...current.assignment, ...updated } } : current)}
                    />
                    <Fact label="Pris" value={tuPriceText(assignment.price_amount, assignment.assignment_details)} />
                  </FactGrid>
                </DetailSection>

                <DetailSection icon={<FileText size={18} aria-hidden />} title="Utredningens omfattning">
                  <p className="whitespace-pre-wrap text-sm leading-6 text-slate-800 [overflow-wrap:anywhere]">
                    {display(assignment.scope_description)}
                  </p>
                </DetailSection>

                <DetailSection icon={<CircleDollarSign size={18} aria-hidden />} title="Fakturering">
                  <FactGrid>
                    <Fact label="Fakturareferens" value={display(readTuCustomer(assignment.assignment_details?.tuCustomer)?.invoiceReference)} />
                    <Fact label="Fakturanamn" value={display(assignment.invoice_name)} />
                    <Fact label="Faktura-e-post" value={display(assignment.invoice_email)} breakAll />
                    <Fact label="Fakturaadress" value={display(assignment.invoice_address)} />
                    <Fact label="Person-/organisationsnummer" value={display(assignment.personal_identity_number)} />
                  </FactGrid>
                </DetailSection>

                {assignment.notes_internal ? (
                  <DetailSection icon={<Mail size={18} aria-hidden />} title="Intern anteckning">
                    <p className="whitespace-pre-wrap text-sm leading-6 text-slate-800 [overflow-wrap:anywhere]">
                      {assignment.notes_internal}
                    </p>
                  </DetailSection>
                ) : null}

                <DetailSection icon={<ShieldCheck size={18} aria-hidden />} title="Villkor och godkännande">
                  <FactGrid>
                    <Fact label="Villkorsversion" value={display(assignment.terms_version ?? data.currentTerms.version)} />
                    <Fact label="Dokumentfingeravtryck" value={display(assignment.terms_document_hash ?? data.currentTerms.documentHash)} breakAll />
                  </FactGrid>
                  {!data.currentTerms.matchesAcceptedVersion ? (
                    <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm leading-6 text-amber-900">
                      Bekräftelsen godkändes med en äldre villkorsversion. Den nuvarande texten visas därför inte som om den vore den godkända versionen.
                    </p>
                  ) : (
                    <details className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3">
                      <summary className="cursor-pointer text-sm font-semibold text-slate-800">
                        Visa villkorstexten
                      </summary>
                      <pre className="mt-3 max-h-[32rem] overflow-auto whitespace-pre-wrap text-xs leading-6 text-slate-700 [overflow-wrap:anywhere]">
                        {data.currentTerms.text}
                      </pre>
                    </details>
                  )}
                </DetailSection>
              </section>
            </>
          ) : null}
        </div>
      </main>
    </Protected>
  )
}

function SummaryCell({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 bg-white px-4 py-3">
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <p className="mt-1 break-words text-sm font-semibold text-slate-900">{value}</p>
    </div>
  )
}

function DetailSection({
  icon,
  title,
  children,
}: {
  icon: ReactNode
  title: string
  children: ReactNode
}) {
  return (
    <section className="border-b border-slate-200 p-4 last:border-b-0 md:p-5">
      <h2 className="mb-4 flex items-center gap-2 text-base font-semibold text-slate-950">
        <span className="text-violet-700">{icon}</span>
        {title}
      </h2>
      {children}
    </section>
  )
}

function FactGrid({ children }: { children: ReactNode }) {
  return <dl className="grid gap-x-6 gap-y-4 md:grid-cols-2">{children}</dl>
}

function Fact({ label, value, breakAll = false }: { label: string; value: string; breakAll?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium text-slate-500">{label}</dt>
      <dd className={`mt-1 text-sm text-slate-900 ${breakAll ? 'break-all' : 'break-words'}`}>
        {value}
      </dd>
    </div>
  )
}
