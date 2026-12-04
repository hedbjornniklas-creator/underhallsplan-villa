import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { FolderOpen } from 'lucide-react'
import ProjectFileLibrary from '@/components/tasks/ProjectFileLibrary'
import UppdragScope from '@/components/tasks/UppdragScope'
import { libraryCommand, FILE_PILOT_PROJECT_TITLE, type LibraryEntry, type LibraryListing } from '@/lib/action-cases/projectFileLibrary'
import { parseProjectView, projectFilePilotView } from '@/lib/action-cases/projectNavigation'

const caseId = '00000000-0000-4000-8000-000000000099', key = 'gizmo-file-library-pilot-v1'
const live = document.body.hasAttribute('data-live-pilot')
type Row = LibraryEntry & { parentId: string | null }
const row = (id: string, name: string, parentId: string | null, kind: 'folder' | 'file', contentType = ''): Row => ({ id, name, parentId, kind, contentType, size: kind === 'file' ? 35000 : 0, modifiedAt: '2026-12-02T09:30:00Z', etag: 'v1', webUrl: '#' })
const initial: Row[] = [row('root', FILE_PILOT_PROJECT_TITLE, null, 'folder'), row('underlag', 'Underlag och ritningar', 'root', 'folder'), row('bilder', 'Bilder', 'root', 'folder'), row('instruktioner', 'Instruktioner', 'root', 'folder'), row('arbete', 'Arbetsdokument', 'root', 'folder'),
  row('plan', 'Planritning - test.pdf', 'underlag', 'file', 'application/pdf'), row('foto', 'Arbetsplats - test.jpg', 'bilder', 'file', 'image/jpeg'), row('notering', 'Arbetsberedning - test.txt', 'root', 'file', 'text/plain')]
let state: Row[] = live ? [] : JSON.parse(localStorage.getItem(key) || 'null') || initial
let failNext = false, writes = 0
const uploads = new Map<string, { name: string; size: number; contentType: string; parentId: string; received: number }>()
const originalFetch = window.fetch.bind(window)
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const persist = () => { localStorage.setItem(key, JSON.stringify(state)); window.dispatchEvent(new Event('pilot-change')) }
function listing(folder: string): LibraryListing {
  const current = state.find(entry => entry.id === folder)
  if (!current) throw Error('Mappen saknas.')
  const breadcrumbs: Row[] = [current]
  while (breadcrumbs[0].parentId) breadcrumbs.unshift(state.find(entry => entry.id === breadcrumbs[0].parentId)!)
  return { folder: current, breadcrumbs, entries: state.filter(entry => entry.parentId === folder).sort((a,b) => Number(b.kind === 'folder') - Number(a.kind === 'folder') || a.name.localeCompare(b.name, 'sv')), readOnly: false, checkedAt: new Date().toISOString() }
}
if (!live) window.fetch = async (target, options) => {
  const url = new URL(String(target), location.href)
  if (url.hostname === 'fictional.sharepoint.com' && options?.method === 'PUT') {
    const upload = uploads.get(url.pathname), range = /bytes (\d+)-(\d+)\/(\d+)/.exec(String(new Headers(options.headers).get('content-range')))
    if (!upload || !range || Number(range[1]) !== upload.received || Number(range[3]) !== upload.size) return json({}, 400)
    upload.received = Number(range[2]) + 1
    if (upload.received < upload.size) return json({ nextExpectedRanges: [`${upload.received}-`] }, 202)
    state.push({ ...row(crypto.randomUUID(), upload.name, upload.parentId, 'file', upload.contentType), size: upload.size }); writes++; persist()
    return json({}, 201)
  }
  if (url.origin !== location.origin) throw Error('Testvyn tillåter inga externa anrop.')
  if (!url.pathname.endsWith('/file-library')) return originalFetch(target, options)
  if (url.searchParams.has('file')) return originalFetch(url.searchParams.get('file') === 'foto' ? '/fixture.jpg' : '/fixture.pdf')
  await new Promise(resolve => setTimeout(resolve, 120))
  if (options?.method !== 'POST') return json(listing(url.searchParams.get('folder') || 'root'))
  if (failNext) { failNext = false; return json({ error: 'Fiktivt sparfel. Din inmatning finns kvar.' }, 503) }
  try {
    const action = libraryCommand(JSON.parse(String(options.body))), entry = 'id' in action ? state.find(file => file.id === action.id) : null
    if (entry && 'etag' in action && entry.etag !== action.etag) return json({ error: 'Filen har ändrats i Utforskaren. Uppdatera listan innan du försöker igen.' }, 409)
    if (action.operation === 'upload') {
      if (state.some(entry => entry.parentId === action.parentId && entry.name === action.name)) return json({ error: 'Namnet används redan.' }, 409)
      const path = `/upload/${crypto.randomUUID()}`; uploads.set(path, { ...action, received: 0 }); return json({ upload: { url: 'https://fictional.sharepoint.com' + path } })
    }
    if (action.operation === 'folder') {
      if (state.some(entry => entry.parentId === action.parentId && entry.name === action.name)) return json({ error: 'Namnet används redan.' }, 409)
      state.push(row(crypto.randomUUID(), action.name, action.parentId, 'folder'))
    } else if (action.operation === 'delete') state = state.filter(file => file.id !== action.id)
    else {
      if (!entry) throw Error('Filen saknas.')
      if (action.operation === 'rename') entry.name = action.name
      else entry.parentId = action.parentId
      entry.etag = crypto.randomUUID(); entry.modifiedAt = new Date().toISOString()
    }
    writes++; persist(); return json({ ok: true })
  } catch { return json({ error: 'Kontrollera namn och vald mapp.' }, 400) }
}
function View() {
  const [reset, setReset] = useState(0), [, render] = useState(0)
  const [pilotOpen, setPilotOpen] = useState(() => parseProjectView(new URLSearchParams(location.search).get('view') ?? projectFilePilotView, true) === projectFilePilotView)
  useEffect(() => {
    const update = () => render(value => value + 1)
    window.addEventListener('pilot-change', update)
    window.addEventListener('storage', update)
    return () => { window.removeEventListener('pilot-change', update); window.removeEventListener('storage', update) }
  }, [])
  return <UppdragScope><main className="gizmo-workspace" style={{ maxWidth: 1200, margin: '0 auto', padding: 18 }}>
    <p className="text-sm text-slate-500">{live ? 'Gizmo · Lokalt SharePoint-test · Endast testfil' : 'Gizmo · Fiktiv pilot · Ingen Microsoft-anslutning'}</p>
    <h1 className="mt-2 text-xl font-semibold">{FILE_PILOT_PROJECT_TITLE}</h1>
    <nav className="gizmo-register-tabs gizmo-project-tabs my-5" aria-label="Projektnavigering" role="tablist" onKeyDown={event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
      event.preventDefault()
      const target = event.currentTarget.querySelectorAll('button')[event.key === 'Home' ? 0 : event.key === 'End' ? 1 : Number(!pilotOpen)]
      target?.click()
      target?.focus()
    }}>
      {([[false, 'Bilder och filer'], [true, 'Projektfiler (pilot)']] as const).map(([pilot, label]) => <button key={label} className="gizmo-register-tab" role="tab" type="button" aria-controls="file-pilot-panel" aria-selected={pilotOpen === pilot} tabIndex={pilotOpen === pilot ? 0 : -1} onClick={() => {
        setPilotOpen(pilot); history.replaceState(null, '', `?view=${pilot ? projectFilePilotView : 'files'}`)
      }}><FolderOpen size={18} /><span>{label}</span></button>)}
    </nav>
    <section id="file-pilot-panel" role="tabpanel" aria-label={pilotOpen ? 'Projektfiler (pilot)' : 'Bilder och filer'}>
      {pilotOpen ? <ProjectFileLibrary key={reset} caseId={caseId} /> : <p className="text-sm">Inga ordinarie projektfiler i det fiktiva testprojektet.</p>}
    </section>
    {!live && <details className="mt-8 border-t border-slate-200 pt-3 text-sm"><summary>Testverktyg</summary><div className="mt-3 flex flex-wrap gap-2">
      <button className="gizmo-button" onClick={() => { failNext = true }}>Nästa sparning misslyckas</button>
      <button className="gizmo-button" onClick={() => { const entry = state.find(entry => entry.id === 'notering'); if (entry) { entry.etag = crypto.randomUUID(); entry.name = 'Ändrad i Utforskaren.txt'; persist() } }}>Simulera ändring i Utforskaren</button>
      <button className="gizmo-button" onClick={() => { state = structuredClone(initial); writes = 0; persist(); setReset(value => value + 1) }}>Återställ test</button>
      <button className="gizmo-button" onClick={() => render(value => value + 1)}>Läs teststatus</button>
      <output data-testid="pilot-writes">{writes} filåtgärder · 0 projektändringar · 0 utskick</output>
    </div></details>}
  </main></UppdragScope>
}
createRoot(document.getElementById('root')!).render(<View />)
