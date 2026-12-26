import assert from 'node:assert/strict'
import test from 'node:test'
// @ts-expect-error Node strip-types requires explicit extensions.
import { loadTuModule } from './helpers/load-tu-module.ts'
import type * as Inline from '../src/lib/tu/inlineImages'
import type * as Server from '../src/lib/tu/server'
import type * as Snapshot from '../src/lib/tu/reportSnapshot'

const inline = loadTuModule<typeof Inline>('src/lib/tu/inlineImages.ts')
const serverMocks = {
  '@/lib/supabase/admin': {}, '@/lib/supabase/server': {}, '@/lib/access/server': {},
  '@/lib/assignments/server': {}, '@/lib/organizations/profileCard': {}, '@/lib/tu/billingServer': {},
  '@/lib/tu/assignmentProgressServer': {}, '@/lib/tu/assignmentWorkflowServer': {}, '@/lib/certifications/profileResolver': {},
}
const { normalizeTuReportDraft } = loadTuModule<typeof Server>('src/lib/tu/server.ts', serverMocks)
const { buildTuPrintPayload, createTuReportSnapshotPayloadV1 } = loadTuModule<typeof Snapshot>('src/lib/tu/reportSnapshot.ts')
const imageId = '11111111-1111-4111-8111-111111111111'
const image = { id: 'placement', imageId, caption: 'Min bildtext', afterParagraph: 1 }
const section = { id: 'section', key: 'observations', title: 'Egna iakttagelser', text: 'Första stycket.\nEn rad.\n\nAndra stycket.', inlineImages: [image],
  subsections: [{ id: 'sub', title: 'Detalj', text: '', inlineImages: [{ ...image, id: 'sub-placement', afterParagraph: 0 }] }] }

test('normalization preserves manual text and image placements, without accepting source URLs', () => {
  const saved = normalizeTuReportDraft({ sections: [section] }).sections.find(item => item.id === 'section')!
  assert.equal(saved.text, section.text)
  assert.equal(saved.title, section.title)
  assert.deepEqual(saved.inlineImages, section.inlineImages)
  assert.deepEqual(saved.subsections, section.subsections)
  assert.deepEqual(inline.normalizeTuInlineImages([{ ...image, src: 'https://other.invalid/private.jpg' }]), [image])
  assert.deepEqual(inline.normalizeTuInlineImages([null, {}, { src: 'javascript:alert(1)' }]), [])
  assert.equal(inline.normalizeTuInlineImages([{ ...image, afterParagraph: -5 }])[0].afterParagraph, 0)
  assert.equal(inline.normalizeTuInlineImages([{ ...image, afterParagraph: NaN }])[0].afterParagraph, null)
  assert.notEqual(inline.normalizeTuInlineImages([image, image])[0].id, inline.normalizeTuInlineImages([image, image])[1].id)
})

test('pictures interleave with paragraphs, not single line breaks, with stable end and same-position ordering', () => {
  assert.deepEqual(inline.interleaveTuInlineImages(section.text, [image]), [
    { kind: 'text', text: 'Första stycket.\nEn rad.' }, { kind: 'image', image }, { kind: 'text', text: 'Andra stycket.' },
  ])
  const placements = [{ ...image, id: 'start', afterParagraph: 0 }, image, { ...image, id: 'second' }, { ...image, id: 'end', afterParagraph: null }]
  assert.deepEqual(inline.interleaveTuInlineImages(section.text, placements).filter(part => part.kind === 'image').map(part => part.image.id), ['start', 'placement', 'second', 'end'])
  assert.equal(inline.interleaveTuInlineImages('', [image])[0].kind, 'image')
  assert.equal(inline.interleaveTuInlineImages('Kort text', [{ ...image, afterParagraph: 20 }]).at(-1)?.kind, 'image')
  assert.deepEqual(inline.tuTextParagraphs('A\r\n\r\nB\r\nrad'), ['A', 'B\nrad'])
})

test('preview and frozen snapshot retain pictures, captions and image-only subsections without creating an appendix', () => {
  const investigation = { inspectionId: 'test', reportTemplateKey: 'technical_status_statement', title: 'Test',
    reportDraft: { sections: [section, { ...section, id: 'only-image', text: '', subsections: [] }] },
    objectType: 'villa', inspection: {}, property: {}, inspector: null, assignment: null,
  } as unknown as Server.TuInvestigationDetails
  const sources = [{ id: imageId, publicUrl: '/test-image.jpg' }] as Server.TuInvestigationImage[]
  const input = { investigation, coverImages: [], appendixImages: [], inlineImageSources: sources }
  const before = JSON.stringify(investigation)
  const payload = buildTuPrintPayload(input)
  assert.equal(payload.sections.length, 2)
  assert.equal(payload.sections[0].inlineImages?.[0].src, '/test-image.jpg')
  assert.equal(payload.sections[0].inlineImages?.[0].caption, image.caption)
  assert.equal(payload.sections[0].subsections?.[0].inlineImages?.length, 1)
  assert.equal(payload.appendixImages.length, 0)
  const snapshot = createTuReportSnapshotPayloadV1(input)
  assert.deepEqual(snapshot.report.sections, payload.sections)
  sources[0].publicUrl = '/changed.jpg'
  assert.equal(snapshot.report.sections[0].inlineImages?.[0].src, '/test-image.jpg')
  assert.equal(JSON.stringify(investigation), before)
  assert.throws(() => buildTuPrintPayload({ ...input, inlineImageSources: [] }), /bild.*saknas/)
  assert.throws(() => inline.resolveTuInlineImages([image], [{ id: 'other-investigation', publicUrl: '/wrong.jpg' }]), /bild.*saknas/)
})

test('legacy drafts without pictures keep their previous shape', () => {
  const saved = normalizeTuReportDraft({ sections: [{ id: 'legacy', key: 'observations', title: 'Rubrik', text: 'Egen text' }] })
  assert.ok(!('inlineImages' in saved.sections[0]))
  assert.deepEqual(inline.tuInlineImageIds(saved), [])
  assert.deepEqual(inline.tuInlineImageIds({ sections: [section] }), [imageId, imageId])
})

test('a missing source image gives a useful save error instead of a generic failure', async () => {
  const route = loadTuModule<{ PATCH: (request: Request, context: unknown) => Promise<Response> }>('src/app/api/tu/investigations/[inspectionId]/route.ts', {
    '@/lib/tu/server': {
      requireTuContext: async () => ({ orgId: 'org', userId: 'user' }), normalizeTuReportDraft,
      updateTuInvestigationDraft: async () => { throw new Error(inline.TU_INLINE_IMAGE_MISSING_MESSAGE) },
    },
  })
  const response = await route.PATCH(new Request('https://example.invalid/api?orgId=org', { method: 'PATCH', body: JSON.stringify({ reportDraft: { sections: [section] } }) }), { params: Promise.resolve({ inspectionId: 'inspection' }) })
  assert.equal(response.status, 409)
  assert.deepEqual(await response.json(), { error: inline.TU_INLINE_IMAGE_MISSING_MESSAGE })
})

for (const situation of ['current', 'frozen', 'locked', 'unreferenced', 'lookup-error'] as const) {
  test(`image deletion handles ${situation} references before removing any file`, async () => {
    const writes: string[] = []
    const filters: Array<[string, string, unknown]> = []
    const admin = {
      from(table: string) {
        const query = {
          select: () => query,
          eq: (key: string, value: unknown) => { filters.push([table, key, value]); return query },
          delete: () => { writes.push('row'); return query },
          maybeSingle: async () => ({ data: { id: imageId, file_path: 'test.jpg', storage_bucket: 'inspection-images' }, error: null }),
          then: (resolve: (value: unknown) => unknown) => Promise.resolve({
            data: table === 'inspection_report_links' && situation === 'frozen' ? [{ snapshot_payload: { report: { sections: [section] } } }] : [],
            error: situation === 'lookup-error' ? { message: 'Unavailable' } : null,
          }).then(resolve),
        }
        return query
      },
      storage: { from: () => ({ remove: async () => { writes.push('file'); return { error: null } } }) },
    }
    const route = loadTuModule<{ DELETE: (request: Request, context: unknown) => Promise<Response> }>('src/app/api/tu/investigations/[inspectionId]/images/route.ts', {
      '@/lib/tu/server': {
        requireTuRequestContext: async () => ({ orgId: 'org' }),
        getTuInvestigationById: async () => ({ reportLockedAt: situation === 'locked' ? 'locked' : null, reportDraft: { sections: situation === 'current' ? [section] : [] } }),
      },
      '@/lib/supabase/admin': { createSupabaseAdminClient: () => admin },
    })
    const response = await route.DELETE(new Request('https://example.invalid/api', { method: 'DELETE', body: JSON.stringify({ imageId }) }), { params: Promise.resolve({ inspectionId: 'inspection' }) })
    assert.equal(response.status, situation === 'unreferenced' ? 200 : situation === 'lookup-error' ? 503 : 409)
    assert.deepEqual(writes, situation === 'unreferenced' ? ['file', 'row'] : [])
    if (situation === 'frozen') {
      assert.ok(filters.some(([table, key, value]) => table === 'inspection_report_links' && key === 'org_id' && value === 'org'))
      assert.ok(filters.some(([table, key, value]) => table === 'inspection_report_links' && key === 'inspection_id' && value === 'inspection'))
    }
  })
}
