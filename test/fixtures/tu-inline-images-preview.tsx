import { createRoot } from 'react-dom/client'
import TuInvestigationEditorClient from '@/components/tu/TuInvestigationEditorClient'
import TuPrintPagedDocument from '@/components/tu/TuPrintPagedDocument'
import TuPublicReportSnapshotView from '@/components/tu/TuPublicReportSnapshotView'
import { AppToastProvider } from '@/components/ui/AppToastProvider'
import { createTuReportSnapshotPayloadV1 } from '@/lib/tu/reportSnapshot'
import { supabase } from '@/lib/supabaseClient'
import type { TuInvestigationDetails, TuInvestigationImage } from '@/lib/tu/server'

const parameters = new URLSearchParams(location.search)
const initial = {
  inspectionId: 'test-report', orgId: '11111111-1111-4111-8111-111111111111', title: 'Syntetisk bildrapport',
  reportTemplateKey: 'technical_status_statement', reportAuthoringMode: 'standard', reportWorkflowProfile: 'field_report',
  reportLockedAt: parameters.has('locked') ? '2026-01-01' : null, objectType: 'villa', inspection: {},
  property: { address: 'Testgatan 1', city: 'Teststad' }, assignment: null, inspector: null,
  reportDraft: { sections: [{ id: 'notes', key: 'observations', title: 'Iakttagelser',
    text: 'Första stycket före bilden.\nSamma stycke, ny rad.\n\nAndra stycket efter bilden.',
    subsections: [{ id: 'detail', title: 'Detalj', text: 'Detaljtext före bilden.\n\nDetaljtext efter bilden.' }] }] },
} as unknown as TuInvestigationDetails
const viewing = location.pathname.endsWith('/print') || location.pathname.endsWith('/digital')
let record = parameters.has('resume') || viewing ? JSON.parse(sessionStorage.getItem('tu-inline-record') || 'null') || initial : initial
const state = { fail: false, delay: 0, writes: 0, active: 0, uploads: 0 }
Object.assign(window, { __tuInlineTest: state })
let images: TuInvestigationImage[] = viewing || parameters.has('resume') ? JSON.parse(sessionStorage.getItem('tu-inline-images') || '[]') : []
if (!images.length) images = [{ id: 'image-1', sectionKey: 'bank', publicUrl: '/test-image.svg', caption: 'Testbild liggande', reportCaption: null },
  { id: 'image-2', sectionKey: 'bank', publicUrl: '/test-portrait.svg', caption: 'Testbild stående', reportCaption: null }] as TuInvestigationImage[]
Object.assign(supabase, { storage: { from: () => ({ uploadToSignedUrl: async () => { state.uploads++; return { error: null } } }) } })
window.fetch = async (input, init) => {
  const url = new URL(String(input), location.origin)
  if (!url.pathname.startsWith('/api/tu/investigations/test-report')) throw Error(`Unexpected test request: ${url.pathname}`)
  if (!init?.method || init.method === 'GET') {
    if (url.pathname.endsWith('/images')) return Response.json({ images })
    if (url.pathname.endsWith('/documents')) return Response.json({ documents: [] })
    throw Error(`Unexpected test read: ${url.pathname}`)
  }
  const body = JSON.parse(String(init.body))
  if (init.method === 'POST' && url.pathname.endsWith('/images')) {
    if (body.action === 'createSignedUpload') return Response.json({ upload: { bucket: 'test', filePath: 'test.png', token: 'synthetic-only' } })
    if (body.action === 'completeSignedUpload') {
      const image = { ...images[0], id: `uploaded-${state.uploads}`, sectionKey: body.sectionKey }
      images.push(image)
      return Response.json({ image })
    }
  }
  if (init.method !== 'PATCH') throw Error('Unsupported synthetic write')
  state.writes++; state.active++
  await new Promise(resolve => setTimeout(resolve, state.delay))
  state.active--
  if (state.fail) return Response.json({ error: 'Test: sparandet misslyckades.' }, { status: 503 })
  record = { ...record, ...body, updatedAt: new Date().toISOString() }
  sessionStorage.setItem('tu-inline-record', JSON.stringify(record))
  sessionStorage.setItem('tu-inline-images', JSON.stringify(images))
  return Response.json({ investigation: record })
}
const snapshot = viewing ? createTuReportSnapshotPayloadV1({ investigation: record, coverImages: [], appendixImages: [], inlineImageSources: images }) : null
createRoot(document.getElementById('root')!).render(<AppToastProvider>
  {snapshot ? location.pathname.endsWith('/digital') ? <TuPublicReportSnapshotView snapshot={snapshot} shareEndpoint={null} shareUrl={null} pdfDownloadUrl={null} /> : <TuPrintPagedDocument {...snapshot.report} /> :
    <TuInvestigationEditorClient initialInvestigation={record} initialWorkspaceView="report" sectionTypeOptions={[{ key: 'observations', title: 'Iakttagelser' }]} />}
</AppToastProvider>)
