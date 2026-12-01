import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequire } from 'node:module'
import { existsSync, readFileSync } from 'node:fs'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'
import type { EbInspectionReport, EbReportDraftSection } from '../src/lib/eb/server'

const require = createRequire(import.meta.url)
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

function loadPlainModule(path: string): Record<string, unknown> {
  const compiledModule = { exports: {} }
  const code = ts.transpileModule(read(path), { fileName: path, compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
  } }).outputText
  new Function('module', 'exports', code)(compiledModule, compiledModule.exports)
  return compiledModule.exports
}

const reportText = loadPlainModule('src/lib/eb/reportText.ts')
const vocabulary = loadPlainModule('src/lib/eb/vocabulary.ts')
const intro = read('src/content/standardtexts/eb/EB_REPORT_PARTICIPANTS_INTRO.txt').trim()
const missing = 'Inga närvarande har angetts.'
const names = ['Anna Beställarombud', 'Bo Bygg', 'Cia Bygg', 'Dan Besiktningsman']
const manualText = `Beställarens ombud: ${names[0]}.\nEntreprenörens representanter: ${names[1]} och ${names[2]}.\nBesiktningsman: ${names[3]}.`

type Props = { report: EbInspectionReport; section: EbReportDraftSection }
type AttendanceRenderer = (props: Props) => React.ReactElement

/** Execute actual presentation functions, not a second implementation of their rules. */
function loadRenderer(path: string, entry: string, names: string[], variables: string[] = []): AttendanceRenderer {
  const ast = ts.createSourceFile(path, read(path), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const declarations = names.map(name => {
    const node = ast.statements.find(item => ts.isFunctionDeclaration(item) && item.name?.text === name)
    assert.ok(node, `Exercise actual function ${name} in ${path}`)
    return node.getText(ast)
  })
  for (const name of variables) {
    const statement = ast.statements.find(item => ts.isVariableStatement(item) && item.declarationList.declarations.some(
      declaration => ts.isIdentifier(declaration.name) && declaration.name.text === name,
    ))
    assert.ok(statement, `Exercise actual constant ${name} in ${path}`)
    declarations.unshift(statement.getText(ast))
  }
  const code = ts.transpileModule(declarations.join('\n'), { fileName: path, compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText
  const bindings = { exports: {}, require, ...reportText, ...vocabulary }
  return new Function(...Object.keys(bindings), `${code}; return ${entry};`)(...Object.values(bindings)) as AttendanceRenderer
}

const views = [
  { name: 'print/PDF preview', render: loadRenderer('src/components/eb/EbInspectionReportView.tsx', 'ParticipantsReport', [
    'detailLine', 'ReportSection', 'EditableReportText', 'participantName', 'otherParticipantDescription',
    'participantLines', 'otherParticipantLines', 'isParticipantForParty', 'contractorRepresentativeLabel', 'ParticipantsReport',
  ], ['REPORT_SECTION_HEADING_CLASS_NAME']) },
  { name: 'digital statement', render: loadRenderer('src/components/eb/EbPublicReportSnapshotView.tsx', 'Participants', [
    'normalizeText', 'isMissingLine', 'printableLines', 'parseDefinition', 'ReadableText', 'EditableReadableText',
    'SectionText', 'participantName', 'isParticipantFor', 'Participants',
  ]) },
]

function fixture(text = manualText, contentMode: EbReportDraftSection['contentMode'] = 'mixed',
  participants: EbInspectionReport['participants'] = []): Props {
  return {
    report: {
      project: { id: 'synthetic-project', title: 'Syntetisk förbesiktning', standardAgreement: 'AB 04' },
      inspection: { inspectionId: 'synthetic-inspection', variant: 'FB', date: '2026-11-30', reportLockedAt: null },
      participants,
    } as unknown as EbInspectionReport,
    section: { key: 'participants', title: 'Närvarande', sbrPoint: '6', source: 'participants', status: 'complete',
      isRelevant: true, text, updatedAt: '2026-12-01T07:34:26.221Z', contentMode },
  }
}

function participant(name: string, party: 'client' | 'contractor' | null, attended = true): EbInspectionReport['participants'][number] {
  return { id: `participant-${name}`, personName: name, companyName: party ? `${party} AB` : null,
    roleLabel: party === 'client' ? 'Beställare' : party === 'contractor' ? 'Entreprenör' : 'Besiktningsman',
    attended, representsPartyKey: party, receivesInvitation: true, receivesReport: true, canRepresentParty: Boolean(party),
    email: null, phone: null, sortOrder: 100 }
}

test('the client-side attendance introduction stays synchronized with its registered standard text', () => {
  assert.equal(reportText.EB_PARTICIPANTS_INTRO_TEXT, intro)
})

for (const view of views) {
  test(`${view.name}: saved free attendance text is shown without a contradictory missing-list message`, () => {
    const props = fixture()
    const before = structuredClone(props)
    const html = renderToStaticMarkup(React.createElement(view.render, props))
    for (const name of names) {
      assert.equal(html.split(name).length - 1, 1, `${name} appears exactly once`)
    }
    assert.ok(!html.includes(missing))
    assert.deepEqual(props, before, 'Rendering does not infer participant records, rewrite text or change the report')
    assert.equal(props.report.participants.length, 0)
  })

  test(`${view.name}: editable attendance prose also remains authoritative without requiring participant records`, () => {
    const html = renderToStaticMarkup(React.createElement(view.render, fixture(manualText, 'editable')))
    for (const name of names) assert.ok(html.includes(name))
    assert.ok(!html.includes(missing))
  })

  test(`${view.name}: empty, whitespace, standard introduction and placeholders keep the genuine missing-list warning`, () => {
    for (const text of ['', ' \r\n\t ', intro, `  ${intro.replaceAll(' ', '\n ')}\r\n`, '-', '–', '—']) {
      const props = fixture(text)
      assert.ok(renderToStaticMarkup(React.createElement(view.render, props)).includes(missing),
        `A non-attendance placeholder cannot suppress missing attendance: ${JSON.stringify(text)}`)
    }
  })

  test(`${view.name}: names in the contact roster alone are never treated as present`, () => {
    const props = fixture(intro, 'mixed', [participant('Registered but absent', 'client', false)])
    const before = structuredClone(props)
    const html = renderToStaticMarkup(React.createElement(view.render, props))
    assert.ok(html.includes(missing))
    assert.ok(!html.includes('Registered but absent'))
    assert.deepEqual(props, before)
  })

  test(`${view.name}: actual attendance groups and authored prose coexist; absent contacts remain excluded`, () => {
    for (const text of [intro, 'Kompletterande närvarouppgift: mötet genomfördes på plats.']) {
      const props = fixture(text, 'mixed', [participant('Present client', 'client'), participant('Present contractor', 'contractor'),
        participant('Present inspector', null), participant('Absent contractor', 'contractor', false)])
      const before = structuredClone(props)
      const html = renderToStaticMarkup(React.createElement(view.render, props))
      for (const name of ['Present client', 'Present contractor', 'Present inspector']) assert.ok(html.includes(name))
      assert.match(html, /[Ff]ör beställaren/)
      assert.match(html, /[Ff]ör entreprenören/)
      assert.match(html, /Övriga närvarande/)
      assert.ok(html.includes(text))
      assert.ok(!html.includes('Absent contractor'))
      assert.ok(!html.includes(missing))
      assert.deepEqual(props, before)
    }
  })

  test(`${view.name}: structured legacy sections do not mistake generated text for an authored override`, () => {
    const html = renderToStaticMarkup(React.createElement(view.render, fixture(manualText, 'structured')))
    assert.ok(html.includes(missing))
    const props = fixture(intro, 'structured', [participant('Legacy present', 'client')])
    assert.ok(renderToStaticMarkup(React.createElement(view.render, props)).includes('Legacy present'))
  })

  test(`${view.name}: reading a locked statement or an open work copy leaves the stored payload unchanged`, () => {
    for (const reportLockedAt of [null, '2026-12-01T09:00:00Z']) {
      const props = fixture()
      props.report.inspection.reportLockedAt = reportLockedAt
      const before = structuredClone(props)
      const first = renderToStaticMarkup(React.createElement(view.render, props))
      const again = renderToStaticMarkup(React.createElement(view.render, props))
      assert.equal(first, again)
      assert.deepEqual(props, before)
      assert.ok(!first.includes(missing))
    }
  })
}

const chromePath = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
test('actual attendance markup preserves all saved names on mobile, desktop and in print media',
  { skip: !existsSync(chromePath) }, async () => {
    const { default: puppeteer } = await import('puppeteer-core')
    const browser = await puppeteer.launch({ executablePath: chromePath, headless: true })
    try {
      const page = await browser.newPage()
      for (const view of views) {
        const html = renderToStaticMarkup(React.createElement(view.render, fixture()))
        for (const width of [390, 1440]) {
          await page.setViewport({ width, height: 900 })
          await page.setContent(`<!doctype html><html lang="sv"><head><style>body{margin:16px;font-family:Arial,sans-serif}.whitespace-pre-wrap{white-space:pre-wrap;overflow-wrap:anywhere}</style></head><body>${html}</body></html>`)
          for (const media of ['screen', 'print'] as const) {
            await page.emulateMediaType(media)
            const text = await page.$eval('body', body => body.innerText)
            for (const name of names) assert.ok(text.includes(name), `${view.name}: ${name} at ${width}px/${media}`)
            assert.ok(!text.includes(missing))
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false,
              `${view.name}: no horizontal overflow at ${width}px/${media}`)
          }
        }
      }
    } finally { await browser.close() }
  })
