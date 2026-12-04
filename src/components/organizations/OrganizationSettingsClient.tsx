'use client'

/* eslint-disable @next/next/no-img-element -- uploaded organisation logos are stored as versioned paths */

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { Building2, CheckCircle2, ImagePlus, Plug, Plus, RefreshCw, Save, UserRound, UserRoundPlus, UsersRound } from 'lucide-react'
import FortnoxConnectionCard from '@/components/settings/FortnoxConnectionCard'
import OrganizationSenderProfiles from './OrganizationSenderProfiles'
import type { OrganizationAdministrationWorkspace, OrganizationProfileValues } from '@/lib/organizations/administrationTypes'
import { ORGANIZATION_MODULE_SET_VERSION } from '@/lib/organizations/supportedModules'

type Role = 'admin' | 'inspector'
type OrganizationProfile = OrganizationProfileValues
type OrganizationSettingsWorkspace = OrganizationAdministrationWorkspace
type Member = { profileId: string; displayName: string | null; email: string | null; role: Role; isActive: boolean; modules: string[]; obVisibility?: { canViewColleagues: boolean; revision: number; canEnable: boolean } }
type Invitation = { id: string; email: string; fullName: string; role: Role; modules: string[]; status: 'pending' | 'accepted' | 'revoked'; expiresAt: string; revision: number; notificationState: string }
type MembersPayload = { members: Member[]; invitations: Invitation[]; enabledModules: string[]; obVisibilityMigrationRequired?: boolean }
type Tab = 'organization' | 'sender-profiles' | 'members' | 'integrations'
const WORK_MODULES = [
  { key: 'inspections', label: 'ÖB – överlåtelsebesiktning' },
  { key: 'technical_investigations', label: 'TU – teknisk utredning' },
  { key: 'tasks', label: 'Gizmo – projekt och uppgifter' },
] as const
const inputClass = 'mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-950 outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 disabled:bg-slate-50 disabled:text-slate-600'
const primaryClass = 'inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50'
const secondaryClass = 'inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50'
const roleLabel = (role: Role) => role === 'admin' ? 'Organisationsadministratör' : 'Medlem / besiktningsman'
const moduleLabel = (key: string) => ({ technical_investigations: 'TU', inspections: 'ÖB', tasks: 'Gizmo', construction_inspections: 'EB', moisture_safety: 'Fuktsäkerhet' })[key] ?? key

function profileValues(organization: OrganizationSettingsWorkspace['organization']): OrganizationProfile {
  return { name: organization.name, organizationNumber: organization.organizationNumber ?? '', address: organization.address ?? '', postalCode: organization.postalCode ?? '', city: organization.city ?? '', website: organization.website ?? '', logoPath: organization.logoPath, reportFooterText: organization.reportFooterText ?? '' }
}

function publicLogoUrl(path: string | null) {
  if (!path) return null
  if (/^https?:\/\//u.test(path) || path.startsWith('/')) return path
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/u, '')
  return base ? `${base}/storage/v1/object/public/property-media/${path}` : null
}

async function requestJson<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: 'no-store', credentials: 'same-origin', ...options })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(payload.error || (response.status === 409 ? 'Uppgifterna har ändrats. Hämta aktuell information och försök igen.' : 'Begäran kunde inte slutföras. Försök igen.'))
  return payload as T
}

function useUnsavedChanges(dirty: boolean, busy = false) {
  useEffect(() => {
    if (!dirty && !busy) return
    const onUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    const onSwitch = (event: Event) => {
      if (busy) { event.preventDefault(); return }
      if (event.defaultPrevented) return
      const detail = (event as CustomEvent<{ confirmed?: boolean }>).detail
      if (detail?.confirmed) return
      if (!window.confirm('Du har osparade ändringar. Vill du lämna dem och gå vidare?')) event.preventDefault()
      else if (detail) detail.confirmed = true
    }
    window.addEventListener('beforeunload', onUnload)
    window.addEventListener('hushub:before-organization-switch', onSwitch)
    return () => { window.removeEventListener('beforeunload', onUnload); window.removeEventListener('hushub:before-organization-switch', onSwitch) }
  }, [busy, dirty])
}

export default function OrganizationSettingsClient({ initialWorkspace, initialTab = 'organization' }: { initialWorkspace: OrganizationSettingsWorkspace; initialTab?: Tab }) {
  const [workspace, setWorkspace] = useState(initialWorkspace)
  const [form, setForm] = useState(() => profileValues(initialWorkspace.organization))
  const [saved, setSaved] = useState(() => JSON.stringify(profileValues(initialWorkspace.organization)))
  const [tab, setTab] = useState<Tab>(initialTab === 'members' && initialWorkspace.role !== 'admin' ? 'organization' : initialTab)
  const [busy, setBusy] = useState<'save' | 'upload' | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const inFlight = useRef(false)
  const isAdmin = workspace.role === 'admin'
  const canEdit = isAdmin && !workspace.migrationRequired
  const dirty = JSON.stringify(form) !== saved
  const orgId = workspace.organization.id
  const logo = publicLogoUrl(form.logoPath)
  useUnsavedChanges(dirty, Boolean(busy))

  function canNavigate() {
    return window.dispatchEvent(new CustomEvent('hushub:before-organization-switch', { cancelable: true, detail: { fromOrgId: orgId, orgId } }))
  }

  const update = (key: keyof OrganizationProfile, value: string | null) => { setForm(current => ({ ...current, [key]: value })); setNotice('') }
  async function save(event: FormEvent) {
    event.preventDefault()
    if (!canEdit || inFlight.current) return
    inFlight.current = true; setBusy('save'); setError(''); setNotice('')
    try {
      const result = await requestJson<{ workspace: OrganizationSettingsWorkspace }>('/api/organizations/profile', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orgId, expectedVersion: workspace.organization.version, profile: form }),
      })
      if (result.workspace?.organization.id !== orgId) throw new Error('Organisationen i svaret stämmer inte. Ladda om sidan.')
      const next = profileValues(result.workspace.organization)
      setWorkspace(result.workspace); setForm(next); setSaved(JSON.stringify(next)); setNotice('Organisationens uppgifter har sparats.')
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Kunde inte spara organisationsprofilen.') }
    finally { inFlight.current = false; setBusy(null) }
  }
  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || !canEdit || inFlight.current) return
    if (file.size > 5 * 1024 * 1024) { setError('Logotypen får vara högst 5 MB.'); return }
    inFlight.current = true; setBusy('upload'); setError(''); setNotice('')
    try {
      const body = new FormData(); body.set('file', file)
      const result = await requestJson<{ path: string }>(`/api/organizations/profile/media?orgId=${encodeURIComponent(orgId)}`, { method: 'POST', body })
      if (!result.path) throw new Error('Logotypen kunde inte laddas upp.')
      update('logoPath', result.path)
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Kunde inte ladda upp logotypen.') }
    finally { inFlight.current = false; setBusy(null) }
  }

  return (
    <div className="space-y-5">
      <h1 className="sr-only">Organisationsinställningar för {workspace.organization.name}</h1>

      <nav aria-label="Organisationsinställningar" className="flex flex-wrap gap-1 rounded-2xl border border-slate-200 bg-white p-2 shadow-sm">
        {([{ id: 'organization', label: 'Organisation', icon: Building2 }, { id: 'sender-profiles', label: 'Avsändarprofiler', icon: ImagePlus }, ...(isAdmin ? [{ id: 'members', label: 'Medlemmar', icon: UsersRound }] : []), { id: 'integrations', label: 'Integrationer', icon: Plug }] as const).map(item => {
          const Icon = item.icon
          return <button key={item.id} type="button" aria-current={tab === item.id ? 'page' : undefined} onClick={() => { if (item.id !== tab && canNavigate()) setTab(item.id as Tab) }} className={`inline-flex min-h-11 items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${tab === item.id ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:bg-slate-100'}`}><Icon size={17} aria-hidden />{item.label}</button>
        })}
        <Link href={`/settings/profil?orgId=${encodeURIComponent(orgId)}`} onClick={event => { if (!canNavigate()) event.preventDefault() }} className="inline-flex min-h-11 items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-100"><UserRound size={17} aria-hidden />Min profil</Link>
        <Link href={`/settings/kunder?orgId=${encodeURIComponent(orgId)}`} onClick={event => { if (!canNavigate()) event.preventDefault() }} className="inline-flex min-h-11 items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-100"><UsersRound size={17} aria-hidden />Kundregister</Link>
      </nav>

      {workspace.migrationRequired && <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">Organisationsinställningarna förbereds. Du kan läsa uppgifterna, men ändringar och inbjudningar är tillfälligt avstängda.</p>}
      {tab === 'organization' && <form onSubmit={save} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
        <div className="mb-6"><h2 className="text-lg font-semibold text-slate-950">Företagsuppgifter</h2><p className="mt-1 text-sm text-slate-600">Gemensamma uppgifter för alla som arbetar i {workspace.organization.name}.</p></div>
        {!isAdmin && <p className="mb-5 rounded-xl bg-slate-50 p-4 text-sm text-slate-600">Du kan läsa företagets uppgifter. En organisationsadministratör gör ändringar.</p>}
        {!workspace.organization.configured && isAdmin && <p className="mb-5 rounded-xl border border-indigo-100 bg-indigo-50 p-4 text-sm text-indigo-900">Kontrollera företagets gemensamma uppgifter och spara dem innan ni börjar använda organisationsprofilen.</p>}
        <div className="grid gap-8 md:grid-cols-[220px_1fr]">
          <div><p className="text-sm font-medium text-slate-700">Företagslogotyp</p><div className="mt-2 flex h-44 items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50 p-5">{logo ? <img src={logo} alt={`Logotyp för ${workspace.organization.name}`} className="max-h-full max-w-full object-contain" /> : <Building2 size={44} className="text-slate-300" aria-hidden />}</div>
            {isAdmin && <><label className={`mt-3 flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-medium text-slate-700 ${!canEdit || busy ? 'pointer-events-none opacity-50' : 'hover:bg-slate-50'}`}><ImagePlus size={16} aria-hidden />{busy === 'upload' ? 'Laddar upp…' : 'Ladda upp logotyp'}<input aria-label="Ladda upp företagslogotyp" type="file" accept="image/png,image/jpeg,image/webp" disabled={!canEdit || Boolean(busy)} onChange={event => void upload(event)} className="sr-only" /></label><p className="mt-2 text-xs leading-5 text-slate-500">PNG, JPG eller WebP, högst 5 MB. Spara efter uppladdningen.</p>{form.logoPath && <button type="button" disabled={!canEdit || Boolean(busy)} onClick={() => update('logoPath', null)} className="mt-2 text-sm text-rose-700 underline disabled:opacity-50">Ta bort logotyp</button>}</>}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {([{ key: 'name', label: 'Företagsnamn', max: 160, required: true }, { key: 'organizationNumber', label: 'Organisationsnummer', max: 13 }, { key: 'address', label: 'Adress', max: 240 }, { key: 'postalCode', label: 'Postnummer', max: 20 }, { key: 'city', label: 'Ort', max: 120 }, { key: 'website', label: 'Webbplats', max: 500 }] as const).map(field => <label key={field.key} className="text-sm font-medium text-slate-700">{field.label}<input value={form[field.key] ?? ''} onChange={event => update(field.key, event.target.value)} disabled={!canEdit || Boolean(busy)} required={'required' in field && field.required} maxLength={field.max} className={inputClass} autoComplete="off" /></label>)}
            <label className="text-sm font-medium text-slate-700 sm:col-span-2">Rapportsidfot<textarea value={form.reportFooterText ?? ''} onChange={event => update('reportFooterText', event.target.value)} disabled={!canEdit || Boolean(busy)} maxLength={1500} rows={3} className={inputClass} /><span className="mt-1 block text-xs font-normal leading-5 text-slate-500">Företagets gemensamma kontaktuppgifter eller annan text som ska visas längst ned i nya dokument.</span></label>
          </div>
        </div>
        {error && <p role="alert" className="mt-5 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
        {notice && <p role="status" className="mt-5 flex items-center gap-2 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800"><CheckCircle2 size={17} aria-hidden />{notice}</p>}
        {isAdmin && <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-5"><p className="text-sm text-slate-500">{dirty ? 'Du har osparade ändringar.' : workspace.organization.configured ? 'Alla ändringar är sparade.' : 'Kontrollera uppgifterna och spara organisationsprofilen.'}</p><button type="submit" className={primaryClass} disabled={!canEdit || (!dirty && workspace.organization.configured) || Boolean(busy) || !form.name.trim()}><Save size={17} aria-hidden />{busy === 'save' ? 'Sparar…' : 'Spara företagsuppgifter'}</button></div>}
      </form>}
      {tab === 'organization' && <div className="flex flex-wrap items-center justify-between gap-3 px-1"><p className="text-sm text-slate-600">Vill du lägga till ett annat företag på ditt konto?</p><Link href="/settings/organisation/skapa" onClick={event => { if (!canNavigate()) event.preventDefault() }} className={secondaryClass}><Plus size={16} aria-hidden />Skapa organisation</Link></div>}
      {tab === 'sender-profiles' && <OrganizationSenderProfiles key={orgId} orgId={orgId} />}
      {tab === 'members' && isAdmin && <OrganizationMembers key={orgId} orgId={orgId} viewerProfileId={workspace.profileId} disabled={workspace.migrationRequired} />}
      {tab === 'integrations' && (isAdmin ? <FortnoxConnectionCard preferredOrgId={orgId} externalNavigationBlocked={dirty || Boolean(busy) || workspace.migrationRequired} /> : <section className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-600"><h2 className="mb-2 text-lg font-semibold text-slate-950">Integrationer</h2>Organisationens administratör hanterar Fortnox och andra anslutningar.</section>)}
    </div>
  )
}

function OrganizationMembers({ orgId, viewerProfileId, disabled }: { orgId: string; viewerProfileId: string; disabled: boolean }) {
  const [data, setData] = useState<MembersPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<Role>('inspector')
  const [selectedModules, setSelectedModules] = useState<string[]>(['technical_investigations'])
  const requestId = useRef<string | null>(null)
  const inFlight = useRef(false)
  const refreshingRef = useRef(false)
  const refreshGeneration = useRef(0)
  const [refreshing, setRefreshing] = useState(false)
  const [hasDirtyMembers, setHasDirtyMembers] = useState(false)
  const dirtyMembers = useRef(new Set<string>())
  const editingRef = useRef(false)
  editingRef.current = Boolean(fullName || email || busy)
  const onDirtyChange = useCallback((profileId: string, dirty: boolean) => {
    if (dirty) dirtyMembers.current.add(profileId)
    else dirtyMembers.current.delete(profileId)
    setHasDirtyMembers(dirtyMembers.current.size > 0)
  }, [])
  useUnsavedChanges(Boolean(fullName || email), busy)
  const refresh = useCallback(async (signal?: AbortSignal, force = false) => {
    if (refreshingRef.current && !signal && !force) return
    const generation = ++refreshGeneration.current
    refreshingRef.current = true; setRefreshing(true)
    try {
      const result = await requestJson<MembersPayload>(`/api/organizations/members?orgId=${encodeURIComponent(orgId)}`, { signal })
      if (!Array.isArray(result.members) || !Array.isArray(result.invitations) || !Array.isArray(result.enabledModules)) throw new Error('Medlemslistan kunde inte läsas.')
      if (signal?.aborted || generation !== refreshGeneration.current) return
      setData(current => {
        if (!current) return result
        // Keep edited rows mounted even if an earlier background request finishes now.
        const previous = new Map(current.members.map(member => [member.profileId, member]))
        const members = result.members.map(member => dirtyMembers.current.has(member.profileId)
          ? previous.get(member.profileId) ?? member : member)
        for (const member of current.members) if (dirtyMembers.current.has(member.profileId) &&
          !members.some(row => row.profileId === member.profileId)) members.push(member)
        return { ...result, members }
      })
    } finally { if (generation === refreshGeneration.current) { refreshingRef.current = false; setRefreshing(false) } }
  }, [orgId])
  useEffect(() => {
    if (disabled) { setLoading(false); return }
    const controller = new AbortController()
    void refresh(controller.signal).catch(failure => { if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'Kunde inte läsa medlemmar.') }).finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [disabled, refresh])
  useEffect(() => {
    const update = () => {
      if (disabled || document.visibilityState !== 'visible' || editingRef.current || dirtyMembers.current.size) return
      void refresh().catch(failure => setError(failure instanceof Error ? failure.message : 'Kunde inte uppdatera medlemslistan.'))
    }
    window.addEventListener('focus', update)
    document.addEventListener('visibilitychange', update)
    return () => { window.removeEventListener('focus', update); document.removeEventListener('visibilitychange', update) }
  }, [disabled, refresh])
  async function action(body: Record<string, unknown>) {
    if (inFlight.current || disabled) return
    inFlight.current = true; setBusy(true); setError(''); setNotice('')
    try {
      const result = await requestJson<{ message: string }>('/api/organizations/invitations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ orgId, ...body }) })
      setNotice(result.message)
      if (body.action === 'create') { setFullName(''); setEmail(''); setRole('inspector'); setSelectedModules(['technical_investigations']); requestId.current = null }
      await refresh(undefined, true)
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Inbjudan kunde inte sparas.') }
    finally { inFlight.current = false; setBusy(false) }
  }
  function invite(event: FormEvent) {
    event.preventDefault()
    if (role === 'inspector' && invitationModules.length === 0) return
    requestId.current ??= crypto.randomUUID()
    void action({ action: 'create', moduleSetVersion: ORGANIZATION_MODULE_SET_VERSION, requestId: requestId.current, fullName: fullName.trim(), email: email.trim(), role, modules: invitationModules })
  }
  const invitationModules = WORK_MODULES.filter(module => selectedModules.includes(module.key) && data?.enabledModules.includes(module.key)).map(module => module.key)
  const pending = data?.invitations.filter(invitation => invitation.status === 'pending') ?? []
  return <div className="space-y-5">
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
      <h2 className="flex items-center gap-2 text-lg font-semibold text-slate-950"><UserRoundPlus size={20} aria-hidden />Bjud in en kollega</h2>
      <p className="mt-2 text-sm leading-6 text-slate-600">Kollegan använder sitt befintliga HusHub-konto eller skapar ett konto via inbjudan. Du väljer rollen och arbetsområdet i den här organisationen.</p>
      <form onSubmit={invite} className="mt-5 space-y-4">
        <div className="grid gap-4 sm:grid-cols-2"><label className="text-sm font-medium text-slate-700">Namn<input required maxLength={160} autoComplete="off" value={fullName} onChange={event => { setFullName(event.target.value); requestId.current = null }} disabled={disabled || busy || loading} className={inputClass} /></label><label className="text-sm font-medium text-slate-700">E-post<input required type="email" maxLength={254} autoComplete="off" value={email} onChange={event => { setEmail(event.target.value); requestId.current = null }} disabled={disabled || busy || loading} className={inputClass} /></label></div>
        <p className="text-sm leading-6 text-slate-600">Använd personens befintliga inloggningsmejl om personen redan har ett HusHub-konto. Inbjudan lägger till den här organisationen; andra medlemskap och roller finns kvar.</p>
        <div className="grid gap-4 sm:grid-cols-2"><label className="text-sm font-medium text-slate-700">Roll<select value={role} onChange={event => { setRole(event.target.value as Role); requestId.current = null }} disabled={disabled || busy || loading} className={inputClass}><option value="inspector">Medlem / besiktningsman</option><option value="admin">Organisationsadministratör</option></select></label><fieldset><legend className="text-sm font-medium text-slate-700">Arbetsområden i den här organisationen</legend>{WORK_MODULES.map(module => {
          const enabled = Boolean(data?.enabledModules.includes(module.key))
          return <label key={module.key} className="mt-1.5 flex min-h-11 items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-700"><input type="checkbox" checked={selectedModules.includes(module.key) && enabled} disabled={disabled || busy || loading || !enabled} onChange={event => { setSelectedModules(current => event.target.checked ? [...current.filter(key => key !== module.key), module.key] : current.filter(key => key !== module.key)); requestId.current = null }} className="h-4 w-4 accent-indigo-600" /><span>{module.label}{!loading && !enabled && <span className="block text-xs text-slate-500">Inte aktiverat för organisationen</span>}</span></label>
        })}<p className="mt-1 text-xs leading-5 text-slate-500">Välj minst ett arbetsområde för en medlem. HusHub-administratören aktiverar organisationens moduler. EB ansluts senare.</p></fieldset></div>
        {invitationModules.includes('tasks') && <p className="text-sm leading-6 text-slate-600">Gizmo ger tillgång till organisationens projekt och kalkyler.</p>}
        {role === 'admin' && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">En organisationsadministratör kan ändra företagsuppgifter, hantera Fortnox och administrera medlemmar.</p>}
        <button type="submit" className={primaryClass} disabled={disabled || busy || loading || (role === 'inspector' && invitationModules.length === 0) || !fullName.trim() || !email.trim()}><UserRoundPlus size={17} aria-hidden />{busy ? 'Arbetar…' : 'Skicka inbjudan'}</button>
      </form>
    </section>
    {error && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"><p>{error}</p><button type="button" className="mt-2 underline" disabled={busy || disabled} onClick={() => { setError(''); void refresh().catch(failure => setError(failure instanceof Error ? failure.message : 'Kunde inte läsa listan.')) }}>Hämta aktuell medlemslista</button></div>}
    {notice && <p role="status" className="rounded-xl bg-emerald-50 p-4 text-sm text-emerald-800">{notice}</p>}
    {data?.obVisibilityMigrationRequired && <p role="status" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">Databasstödet för ÖB-läsbehörighet behöver installeras innan du kan ändra det. Övrig medlemshantering fungerar som tidigare.</p>}
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
      <div className="flex items-center justify-between gap-3"><h2 className="text-lg font-semibold text-slate-950">Medlemmar {data && <span className="ml-1 text-sm font-normal text-slate-500">({data.members.length})</span>}</h2>
        <button type="button" aria-label="Uppdatera medlemslistan" title="Uppdatera medlemslistan" className={secondaryClass} disabled={disabled || busy || refreshing || hasDirtyMembers || Boolean(fullName || email)} onClick={() => { setError(''); void refresh().catch(failure => setError(failure instanceof Error ? failure.message : 'Kunde inte uppdatera medlemslistan.')) }}><RefreshCw size={17} className={refreshing ? 'animate-spin' : ''} aria-hidden /></button>
      </div>
      <p className="mt-1 text-sm leading-6 text-slate-600">När en medlem avaktiveras sparas tidigare uppdrag och dokument. Organisationen måste ha minst en aktiv administratör.</p>
      {loading && <p role="status" className="mt-4 text-sm text-slate-500">Laddar medlemmar…</p>}
      <div className="mt-5 space-y-3">{data?.members.map(member => <MemberEditor key={`${member.profileId}:${JSON.stringify(member)}`} member={member} orgId={orgId} isSelf={member.profileId === viewerProfileId} disabled={disabled || busy} enabledModules={data.enabledModules} onSaved={() => refresh(undefined, true)} onDirtyChange={onDirtyChange} />)}</div>
    </section>
    {pending.length > 0 && <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6"><h2 className="text-lg font-semibold text-slate-950">Väntande inbjudningar</h2><div className="mt-4 divide-y divide-slate-100">{pending.map(invitation => <div key={invitation.id} className="flex flex-wrap items-center justify-between gap-3 py-4"><div className="min-w-0"><p className="break-words font-medium text-slate-900">{invitation.fullName}</p><p className="break-all text-sm text-slate-600">{invitation.email}</p><p className="mt-1 text-xs text-slate-500">{roleLabel(invitation.role)} · {invitation.modules.map(moduleLabel).join(', ')} · Giltig till {new Date(invitation.expiresAt).toLocaleDateString('sv-SE')}</p>{invitation.notificationState === 'failed' && <p className="mt-1 text-xs text-amber-800">Mejlet kunde inte bekräftas. Skicka en ny länk.</p>}</div><div className="flex flex-wrap gap-2"><button type="button" className={secondaryClass} disabled={disabled || busy} onClick={() => void action({ action: 'resend', id: invitation.id, revision: invitation.revision })}>Skicka ny länk</button><button type="button" className="rounded-xl px-3 py-2 text-sm text-rose-700 hover:bg-rose-50 disabled:opacity-50" disabled={disabled || busy} onClick={() => void action({ action: 'revoke', id: invitation.id, revision: invitation.revision })}>Återkalla</button></div></div>)}</div></section>}
  </div>
}

export function MemberEditor({ member, orgId, isSelf, enabledModules, disabled, onSaved, onDirtyChange }: { member: Member; orgId: string; isSelf: boolean; enabledModules: string[]; disabled: boolean; onSaved: () => Promise<void>; onDirtyChange?: (profileId: string, dirty: boolean) => void }) {
  const router = useRouter()
  const [role, setRole] = useState(member.role)
  const [isActive, setActive] = useState(member.isActive)
  const [modules, setModules] = useState(member.isActive ? member.modules : [])
  const visibilityDirty = useRef(false)
  const memberDirty = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const inFlight = useRef(false)
  const dirty = role !== member.role || isActive !== member.isActive || JSON.stringify(modules) !== JSON.stringify(member.modules)
  memberDirty.current = dirty || busy
  const onVisibilityDirtyChange = useCallback((value: boolean) => {
    visibilityDirty.current = value
    onDirtyChange?.(member.profileId, memberDirty.current || value)
  }, [onDirtyChange, member.profileId])
  useEffect(() => {
    onDirtyChange?.(member.profileId, dirty || busy || visibilityDirty.current)
    return () => onDirtyChange?.(member.profileId, false)
  }, [onDirtyChange, member.profileId, dirty, busy])
  useUnsavedChanges(dirty, busy)
  async function save(event: FormEvent) {
    event.preventDefault()
    if (disabled || inFlight.current) return
    inFlight.current = true; setBusy(true); setError('')
    try {
      await requestJson('/api/organizations/members', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ orgId, moduleSetVersion: ORGANIZATION_MODULE_SET_VERSION, profileId: member.profileId, role, isActive, modules: isActive ? modules.filter(key => WORK_MODULES.some(module => module.key === key)) : [] }) })
      onDirtyChange?.(member.profileId, false)
      if (isSelf && (role !== member.role || isActive !== member.isActive)) { router.refresh(); return }
      await onSaved()
    } catch (failure) { onDirtyChange?.(member.profileId, dirty); setError(failure instanceof Error ? failure.message : 'Medlemmen kunde inte uppdateras.') }
    finally { inFlight.current = false; setBusy(false) }
  }
  const otherModules = member.modules.filter(key => !WORK_MODULES.some(module => module.key === key))
  return <div className="rounded-xl border border-slate-200 p-4"><form onSubmit={save}>
    <div className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0"><h3 className="break-words font-semibold text-slate-900">{member.displayName || member.email || 'Medlem'}</h3><p className="break-all text-sm text-slate-500">{member.email}</p></div><span className={`rounded-full px-2.5 py-1 text-xs font-medium ${member.isActive ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-slate-600'}`}>{member.isActive ? 'Aktiv' : 'Avaktiverad'}</span></div>
    <div className="mt-4 grid gap-3 sm:grid-cols-2"><label className="text-xs font-medium text-slate-600">Roll för {member.displayName || member.email}<select value={role} onChange={event => setRole(event.target.value as Role)} disabled={disabled || busy} className={inputClass}><option value="inspector">Medlem / besiktningsman</option><option value="admin">Organisationsadministratör</option></select></label><label className="text-xs font-medium text-slate-600">Medlemskap<select value={isActive ? 'active' : 'inactive'} onChange={event => { const active = event.target.value === 'active'; setActive(active); if (!active) setModules([]) }} disabled={disabled || busy} className={inputClass}><option value="active">Aktivt</option><option value="inactive">Avaktiverat</option></select></label></div>
    <div className="mt-3 flex flex-wrap items-center justify-between gap-3"><fieldset className="flex flex-wrap gap-4"><legend className="mb-2 text-xs font-medium text-slate-600">Arbetsområden i den här organisationen</legend>{WORK_MODULES.map(module => <label key={module.key} className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" className="h-4 w-4 accent-indigo-600" checked={modules.includes(module.key)} disabled={disabled || busy || !isActive || (!enabledModules.includes(module.key) && !modules.includes(module.key))} onChange={event => setModules(current => event.target.checked ? [...current.filter(key => key !== module.key), module.key] : current.filter(key => key !== module.key))} />{moduleLabel(module.key)}</label>)}</fieldset><button type="submit" className={secondaryClass} disabled={!dirty || disabled || busy}>{busy ? 'Sparar…' : 'Spara medlem'}</button></div>
    {!isActive && <p className="mt-2 text-xs text-slate-500">Arbetsområden tas bort när medlemskapet avaktiveras. Välj dem på nytt om medlemmen aktiveras igen.</p>}
    {isActive && modules.includes('tasks') && <p className="mt-2 text-xs text-slate-500">Gizmo ger tillgång till organisationens projekt och kalkyler.</p>}
    {otherModules.length > 0 && <p className="mt-2 text-xs text-slate-500">Övriga befintliga arbetsområden: {otherModules.map(moduleLabel).join(', ')}</p>}
    {error && <p role="alert" className="mt-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
  </form>
    <ObVisibilityEditor key={`${member.profileId}:${JSON.stringify(member.obVisibility)}`} member={member} orgId={orgId}
      disabled={disabled || busy || dirty || !member.obVisibility} onSaved={onSaved} onDirtyChange={onVisibilityDirtyChange} />
  </div>
}

export function ObVisibilityEditor({ member, orgId, disabled, onSaved, onDirtyChange }: {
  member: Member; orgId: string; disabled: boolean; onSaved: () => Promise<void>; onDirtyChange?: (dirty: boolean) => void
}) {
  const [selected, setSelected] = useState(member.obVisibility?.canViewColleagues === true)
  const [saved, setSaved] = useState(member.obVisibility?.canViewColleagues === true)
  const [revision, setRevision] = useState(member.obVisibility?.revision ?? 0)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const inFlight = useRef(false)
  const dirty = selected !== saved
  useEffect(() => {
    onDirtyChange?.(dirty || busy)
    return () => onDirtyChange?.(false)
  }, [onDirtyChange, dirty, busy])
  useUnsavedChanges(dirty, busy)
  const canEnable = member.isActive && member.obVisibility?.canEnable === true
  async function save() {
    if (disabled || inFlight.current || !dirty || (selected && !canEnable)) return
    inFlight.current = true; setBusy(true); setError(''); setMessage('')
    try {
      const result = await requestJson<{ saved: boolean; canViewColleagues: boolean; revision: number }>('/api/organizations/members/ob-visibility', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orgId, profileId: member.profileId, canViewColleagues: selected, revision }),
      })
      if (result.saved !== true || result.canViewColleagues !== selected || !Number.isInteger(result.revision)) throw new Error('Läsbehörigheten kunde inte bekräftas. Ladda om sidan.')
      setSaved(result.canViewColleagues); setRevision(result.revision)
      onDirtyChange?.(false)
      setMessage('Läsbehörigheten är sparad.')
      await onSaved()
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Läsbehörigheten kunde inte sparas.') }
    finally { inFlight.current = false; setBusy(false) }
  }
  return <section className="mt-4 border-t border-slate-100 pt-4" aria-label={`ÖB-läsbehörighet för ${member.displayName || member.email || 'medlem'}`}>
    <label className="flex items-start gap-2 text-sm font-medium text-slate-800">
      <input type="checkbox" className="mt-0.5 h-4 w-4 accent-indigo-600" checked={selected}
        disabled={disabled || busy || (!canEnable && !selected)} onChange={event => {
          onDirtyChange?.(event.target.checked !== saved || busy)
          setSelected(event.target.checked); setMessage('')
        }} />
      Se kollegornas ÖB-uppdrag
    </label>
    <p className="mt-1 text-xs leading-5 text-slate-600">Läs uppdragsbekräftelser och utlåtanden inom den här organisationen. Ger inte rätt att ändra, skicka eller ta över kollegans uppdrag. Avstängt innebär endast egna ÖB-uppdrag. Kundregistret påverkas inte.</p>
    {!canEnable && <p className="mt-1 text-xs text-slate-500">Medlemmen behöver ett aktivt medlemskap och arbetsområdet ÖB för att få läsbehörighet.</p>}
    <button type="button" className={`${secondaryClass} mt-3`} disabled={disabled || busy || !dirty || (selected && !canEnable)} onClick={() => void save()}>
      {busy ? 'Sparar läsbehörighet…' : 'Spara läsbehörighet'}
    </button>
    {message && <p role="status" className="mt-2 text-sm text-emerald-800">{message}</p>}
    {error && <p role="alert" className="mt-2 text-sm text-rose-800">{error}</p>}
  </section>
}
