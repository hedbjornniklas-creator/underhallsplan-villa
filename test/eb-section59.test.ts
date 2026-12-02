import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, posix } from 'node:path'
import test from 'node:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'
// @ts-expect-error Node strip-types requires the explicit TypeScript extension.
import * as rules from '../src/lib/eb/reportSectionRules.ts'

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const serverPath = 'src/lib/eb/server.ts'
const server = ts.createSourceFile(serverPath, read(serverPath), ts.ScriptTarget.Latest, true)
const require = createRequire(import.meta.url)

const plainModuleCache = new Map<string, Record<string, unknown>>()
function plainModule(path: string): Record<string, unknown> {
  const cached = plainModuleCache.get(path)
  if (cached) return cached
  const compiledModule = { exports: {} }
  plainModuleCache.set(path, compiledModule.exports)
  const code = ts.transpileModule(read(path), { fileName: path, compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
  } }).outputText
  const load = (specifier: string) => {
    if (specifier === 'server-only') return {}
    if (specifier.startsWith('@/') || specifier.startsWith('.')) {
      let target = specifier.startsWith('@/') ? `src/${specifier.slice(2)}` : posix.normalize(`${posix.dirname(path)}/${specifier}`)
      if (!/\.[cm]?[jt]sx?$/.test(target)) {
        target += existsSync(new URL(`../${target}.ts`, import.meta.url)) ? '.ts' : '.tsx'
      }
      return plainModule(target)
    }
    return require(specifier)
  }
  new Function('module', 'exports', 'require', code)(compiledModule, compiledModule.exports, load)
  plainModuleCache.set(path, compiledModule.exports)
  return compiledModule.exports
}

/** Follow actual pure helper dependencies rather than maintaining a parallel draft implementation. */
function actualServerGraph(name: string) {
  const local = new Map<string, ts.Statement>()
  const imported = new Map<string, { path: string; member: string }>()
  for (const statement of server.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name) local.set(statement.name.text, statement)
    if (ts.isVariableStatement(statement)) for (const item of statement.declarationList.declarations) {
      if (ts.isIdentifier(item.name)) local.set(item.name.text, statement)
    }
    if (ts.isImportDeclaration(statement) && statement.importClause?.namedBindings &&
        ts.isNamedImports(statement.importClause.namedBindings) && !statement.importClause.isTypeOnly) {
      for (const item of statement.importClause.namedBindings.elements) {
        if (!item.isTypeOnly) imported.set(item.name.text, {
          path: (statement.moduleSpecifier as ts.StringLiteral).text.replace(/^@\//, 'src/') + '.ts',
          member: item.propertyName?.text ?? item.name.text,
        })
      }
    }
  }
  const selected = new Set<ts.Statement>()
  const bindings: Record<string, unknown> = { exports: {} }
  const visit = (symbol: string) => {
    const statement = local.get(symbol)
    if (statement) {
      if (selected.has(statement)) return
      selected.add(statement)
      const walk = (node: ts.Node) => {
        if (ts.isIdentifier(node) && node.text !== symbol) visit(node.text)
        ts.forEachChild(node, walk)
      }
      ts.forEachChild(statement, walk)
    } else if (imported.has(symbol) && !(symbol in bindings)) {
      const dependency = imported.get(symbol)!
      assert.notEqual(symbol, 'createSupabaseAdminClient', 'Building a report draft must not require database IO')
      bindings[symbol] = plainModule(dependency.path)[dependency.member]
    }
  }
  visit(name)
  const code = ts.transpileModule(server.statements.filter(statement => selected.has(statement)).map(statement =>
    statement.getText(server)).join('\n'), { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
  } }).outputText
  return new Function(...Object.keys(bindings), `${code}; return ${name};`)(...Object.values(bindings))
}

/** Execute real declarations while supplying only the external IO boundaries. */
function declarations(ast: ts.SourceFile, names: string[]) {
  return names.map(name => {
    const node = ast.statements.find(item =>
      (ts.isFunctionDeclaration(item) && item.name?.text === name) ||
      (ts.isVariableStatement(item) && item.declarationList.declarations.some(declaration =>
        ts.isIdentifier(declaration.name) && declaration.name.text === name)))
    assert.ok(node, `Exercise actual declaration ${name} in ${ast.fileName}`)
    return node.getText(ast)
  }).join('\n')
}

function actualFunctions(names: string[], dependencies: Record<string, unknown> = {}) {
  const code = ts.transpileModule(declarations(server, names), { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
  } }).outputText
  const bindings = { exports: {}, ...plainModule('src/lib/eb/section59.ts'), ...dependencies }
  return new Function(...Object.keys(bindings), `${code}; return { ${names.join(',')} };`)(...Object.values(bindings))
}

const variants = actualFunctions(['VARIANT_LABELS', 'EB_VARIANTS', 'isEbInspectionVariant', 'getEbInspectionVariantLabel', 'toVariant'])

test('§ 59 is a separate accepted type, not a relabelled guarantee inspection', () => {
  assert.equal(variants.isEbInspectionVariant('P59'), true)
  assert.equal(variants.toVariant('P59'), 'P59')
  assert.equal(variants.getEbInspectionVariantLabel('P59'), 'Tvåårsbesiktning (§ 59)')
  assert.equal(variants.getEbInspectionVariantLabel('GB'), 'Garantibesiktning')
  for (const legacy of ['SLB', 'FB', 'EB', 'GB', 'KSB', 'SAB']) {
    assert.equal(variants.isEbInspectionVariant(legacy), true)
    assert.equal(variants.toVariant(legacy), legacy)
  }
  assert.equal(variants.isEbInspectionVariant('§59'), false)
})

test('creation dialog and both actual document title maps expose § 59 separately from GB', () => {
  const dialogPath = 'src/components/eb/EbNewInspectionDialog.tsx'
  const dialogAst = ts.createSourceFile(dialogPath, read(dialogPath), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const options = new Function(`${ts.transpileModule(declarations(dialogAst, ['VARIANTS']), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText}; return VARIANTS;`)() as Array<{ value: string; label: string }>
  assert.equal(options.find(option => option.value === 'P59')?.label, 'Tvåårsbesiktning (§ 59)')
  assert.equal(options.find(option => option.value === 'GB')?.label, 'Garantibesiktning')
  assert.equal(options.filter(option => option.value === 'P59').length, 1)
  for (const path of ['src/components/eb/EbInspectionReportView.tsx', 'src/components/eb/EbPublicReportSnapshotView.tsx']) {
    const ast = ts.createSourceFile(path, read(path), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
    const titles = new Function(`${ts.transpileModule(declarations(ast, ['REPORT_DOCUMENT_TITLES']), {
      compilerOptions: { target: ts.ScriptTarget.ES2022 },
    }).outputText}; return REPORT_DOCUMENT_TITLES;`)() as Record<string, string>
    assert.match(titles.P59, /§\s*59.besiktning/i)
    assert.match(titles.GB, /garantibesiktning/i)
    assert.notEqual(titles.P59, titles.GB)
  }
})

test('§ 59 cannot issue a new final approval, prescribe a new final inspection or restart a warranty', () => {
  for (const sectionKey of ['approval_decision', 'continued_final_inspection', 'warranty_end']) {
    for (const projectTemplateKey of [null, 'drainage_foundation']) {
      assert.equal(rules.isEbReportSectionApplicable({ sectionKey, inspectionVariant: 'P59', projectTemplateKey }), false)
    }
    assert.equal(rules.isEbReportSectionApplicable({ sectionKey, inspectionVariant: 'SLB', projectTemplateKey: null }), true)
  }
  assert.equal(rules.isEbFinalDecisionInspection('P59'), false)
  for (const sectionKey of ['scope', 'previous_inspections_tests', 'reclamation_notice', 'inspection_cost_distribution', 'remedy_deadline']) {
    assert.equal(rules.isEbReportSectionApplicable({ sectionKey, inspectionVariant: 'P59', projectTemplateKey: null }), true)
  }
})

test('§ 59 prior-inspection suggestions do not infer approval or reuse dates from the most recent visit', () => {
  const resolve = actualServerGraph('resolvePreviousInspectionsForProject')
  const previous = [{ inspectionId: 'old-fb', variant: 'FB', date: '2026-01-02' },
    { inspectionId: 'old-slb', variant: 'SLB', approvalStatus: 'not_approved', date: '2026-02-03' }]
  const result = resolve({ inspectionId: 'p59', variant: 'P59', previousInspections: [] }, previous)
  assert.equal(result.length, 2)
  assert.match(result[0].label, /Slutbesiktning med godkännande/)
  assert.ok(result.every((item: { status: unknown; date: unknown }) => item.status === null && item.date === null))
  const saved = [{ key: 'known', label: 'Slutbesiktning med godkännande', status: 'performed', date: '2025-01-15' }]
  assert.deepEqual(resolve({ inspectionId: 'p59', variant: 'P59', previousInspections: saved }, previous), saved)
})

test('§ 59 B-marker describes a customer allegation, preserving legacy B meanings and the S investigation code', () => {
  const source = Object.freeze([Object.freeze({ key: 'B', label: 'Beställaransvar' }),
    Object.freeze({ key: 'S', label: 'Särskild utredning' }), Object.freeze({ key: 'E', label: 'Entreprenörsansvar' })])
  const fn = plainModule('src/lib/eb/section59.ts').ebSection59NoteMarkers as (markers: unknown, variant: string) => Array<{ key: string; label: string }>
  const result = fn(source, 'P59')
  assert.equal(result.find(item => item.key === 'B')?.label, 'Beställarens påpekande')
  assert.equal(result.find(item => item.key === 'S')?.label, 'Särskild utredning')
  assert.equal(fn(source, 'GB'), source)
  for (const path of ['src/components/eb/EbInspectionReportView.tsx', 'src/components/eb/EbPublicReportSnapshotView.tsx']) {
    const ast = ts.createSourceFile(path, read(path), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
    const code = ts.transpileModule(declarations(ast, ['markerExplanation']), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText
    const explanation = new Function(`${code}; return markerExplanation;`)()
    const text = explanation({ key: 'B', label: 'Beställarens påpekande' }, 'P59') as string
    assert.match(text, /beställaren påtalat/)
    assert.doesNotMatch(text, /Avhjälpande kräver/)
    assert.notEqual(text, explanation({ key: 'B' }, 'GB'))
    assert.match(explanation({ key: 'S' }, 'P59'), /utredning/i)
  }
})

test('real draft builder uses § 59 scope/reclamation, requests earlier approval and does not invent documents', () => {
  const buildDraft = actualServerGraph('buildEbReportDraft')
  const round = { inspection: { inspectionId: 'p59', variant: 'P59', variantLabel: 'Tvåårsbesiktning (§ 59)',
    sequenceNo: 2, date: '2026-12-02', previousInspections: [], reportLockedAt: null },
    project: { id: 'project', standardAgreement: 'ABS 18', agreementItems: [], projectTemplateKey: null },
    notes: [], checkpoints: [], images: [], markers: [] }
  const input = { round, participants: [], attachments: [], inspectionDocuments: [], inspectorText: 'Syntetisk besiktningsman',
    storedDraft: { schemaVersion: 2, sections: [], noteHeadings: [], initializedAt: null, sourceSnapshot: null } }
  const before = structuredClone(input)
  const result = buildDraft(input) as { sections: Array<{ key: string; text: string; isRelevant: boolean; status: string }> }
  const section = (key: string) => { const found = result.sections.find(item => item.key === key); assert.ok(found); return found }
  assert.match(section('scope').text, /59/)
  assert.match(section('scope').text, /två år/)
  assert.doesNotMatch(section('scope').text, /avtalade arbeten i dess helhet|ny garantitid|AB 04|ABT 06/)
  assert.match(section('reclamation_notice').text, /59/)
  assert.match(section('reclamation_notice').text, /17|skälig tid/)
  assert.match(section('reclamation_notice').text, /60/)
  assert.match(section('reclamation_notice').text, /reklamera|underrätta/)
  assert.doesNotMatch(section('reclamation_notice').text, /AB 04|ABT 06/)
  assert.equal(section('previous_inspections_tests').isRelevant, true)
  for (const key of ['approval_decision', 'continued_final_inspection', 'warranty_end']) assert.equal(section(key).isRelevant, false)
  assert.equal(section('testing_documentation').isRelevant, false)
  assert.deepEqual(input, before)
})

test('opening a § 59 draft again preserves edited prose, dates and explicit inclusion choices', () => {
  const buildDraft = actualServerGraph('buildEbReportDraft')
  const preserved = ['scope', 'reclamation_notice'].map(key => ({ key, title: key, source: 'manual', sbrPoint: null,
    text: `Egen sparad text för ${key}`, status: 'complete', isRelevant: true,
    contentMode: key === 'scope' ? 'editable' : 'mixed', updatedAt: '2026-12-02T10:00:00Z' }))
  const excluded = { key: 'testing_documentation', title: 'Provning, dokumentation', source: 'manual', sbrPoint: '9',
    text: '', status: 'not_applicable', isRelevant: false, relevanceOverridden: true,
    contentMode: 'mixed', updatedAt: '2026-12-02T10:00:00Z' }
  const input = { round: { inspection: { inspectionId: 'p59', variant: 'P59', variantLabel: 'Tvåårsbesiktning (§ 59)',
    sequenceNo: 2, date: '2026-12-02', previousInspections: [{ key: 'slb', label: 'Slutbesiktning med godkännande',
      status: 'performed', date: '2025-01-15' }], reportLockedAt: null },
    project: { id: 'project', standardAgreement: 'ABS 18', agreementItems: [] }, notes: [], checkpoints: [], images: [], markers: [] },
    participants: [], attachments: [], inspectionDocuments: [], inspectorText: 'Syntetisk besiktningsman',
    storedDraft: { schemaVersion: 2, sections: [...preserved, excluded], noteHeadings: [],
      initializedAt: '2026-12-02T09:00:00Z', sourceSnapshot: {}, updatedAt: '2026-12-02T10:00:00Z' } }
  const complete = buildDraft({ ...input, storedDraft: { ...input.storedDraft, sections: [], initializedAt: null, sourceSnapshot: null } })
  input.storedDraft.sections = complete.sections.map((item: { key: string }) =>
    [...preserved, excluded].find(saved => saved.key === item.key) ?? item)
  const before = structuredClone(input)
  const first = buildDraft(input)
  const again = buildDraft({ ...input, storedDraft: first })
  for (const key of ['scope', 'reclamation_notice']) {
    assert.equal(first.sections.find((item: { key: string }) => item.key === key).text, `Egen sparad text för ${key}`)
    assert.equal(again.sections.find((item: { key: string }) => item.key === key).text, `Egen sparad text för ${key}`)
  }
  assert.equal(again.sections.find((item: { key: string }) => item.key === 'testing_documentation').isRelevant, false)
  assert.match(again.sections.find((item: { key: string }) => item.key === 'previous_inspections_tests').text, /2025-01-15/)
  assert.deepEqual(input, before)
})

test('assignment confirmation describes a § 59 inspection, not a fresh final or guarantee approval', () => {
  const path = 'src/lib/eb/assignmentConfirmationServer.ts'
  const ast = ts.createSourceFile(path, read(path), ts.ScriptTarget.Latest, true)
  const code = ts.transpileModule(declarations(ast, ['defaultScope']), { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
  } }).outputText
  const scope = new Function(`${code}; return defaultScope;`)()({ title: 'Syntetiskt småhus' }, {
    variant: 'P59', variantLabel: 'Tvåårsbesiktning (§ 59)', sequenceNo: 1,
  }) as string
  assert.match(scope, /59/)
  assert.match(scope, /småhus|en- och tvåbostadshus|en- eller tvåbostadshus/i)
  assert.doesNotMatch(scope, /AB 04|ABT 06|godkänns|godkänna entreprenaden|ny garantitid/i)
})

function renderActualReclamation(path: string, entry: string, names: string[], variables: string[] = []) {
  const ast = ts.createSourceFile(path, read(path), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const code = ts.transpileModule(declarations(ast, [...variables, ...names]), { fileName: path, compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText
  return new Function('require', 'exports', `${code}; return ${entry};`)(require, {}) as React.ComponentType<Record<string, unknown>>
}

const reclamationViews = [
  { name: 'print/PDF', render: renderActualReclamation('src/components/eb/EbInspectionReportView.tsx',
    'ReclamationNoticeReport', ['normalizeReportText', 'parseLabelLine', 'isMissingValue', 'isReportCursorArtifact',
      'isInstructionText', 'printableReportLines', 'hasPrintableReportText', 'ReportText', 'EditableReportText',
      'ReportSection', 'ReclamationNoticeReport'],
    ['REPORT_SECTION_HEADING_CLASS_NAME']) },
  { name: 'digital statement', render: renderActualReclamation('src/components/eb/EbPublicReportSnapshotView.tsx',
    'SectionContent', ['normalizeText', 'isMissingLine', 'printableLines', 'parseDefinition', 'ReadableText',
      'EditableReadableText', 'SectionContent']) },
]

for (const view of reclamationViews) {
  test(`${view.name}: § 59 preserves the saved legal prose without inventing a warranty declaration`, () => {
    for (const contentMode of ['mixed', 'editable']) {
      const props = { report: { inspection: { variant: 'P59', warrantyEndDate: null, warrantyScope: null } },
        section: { key: 'reclamation_notice', title: 'Reklamationsfrister', text: 'Min sparade information om 59 §.', contentMode } }
      const before = structuredClone(props)
      const html = renderToStaticMarkup(React.createElement(view.render, props))
      assert.match(html, /Min sparade information om 59 §/)
      assert.doesNotMatch(html, /Ingen särskild varugaranti/)
      assert.deepEqual(props, before)
    }
  })

  test(`${view.name}: concrete separately entered product warranty remains visible and GB keeps its existing fallback`, () => {
    const section = { key: 'reclamation_notice', title: 'Reklamationsfrister', text: 'Reklamationsinformation.', contentMode: 'mixed' }
    const warrantyProps = { report: { inspection: { variant: 'P59', warrantyEndDate: '2028-12-02', warrantyScope: 'Exempelvara' } }, section }
    const html = renderToStaticMarkup(React.createElement(view.render, warrantyProps))
    assert.match(html, /2028-12-02/)
    assert.match(html, /Exempelvara/)
    assert.doesNotMatch(html, /Ingen särskild varugaranti/)
    const gb = renderToStaticMarkup(React.createElement(view.render, {
      report: { inspection: { variant: 'GB', warrantyEndDate: null, warrantyScope: null } }, section,
    }))
    assert.match(gb, /Ingen särskild varugaranti/)
  })
}

const chromePath = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
test('§ 59 legal report markup remains readable on mobile, desktop and in print media',
  { skip: !existsSync(chromePath) }, async () => {
    const { default: puppeteer } = await import('puppeteer-core')
    const browser = await puppeteer.launch({ executablePath: chromePath, headless: true })
    try {
      const page = await browser.newPage()
      const section59 = plainModule('src/lib/eb/section59.ts')
      const artifactDirectory = process.env.EB_SECTION59_VISUAL_DIR
      if (artifactDirectory) mkdirSync(artifactDirectory, { recursive: true })
      for (const view of reclamationViews) {
        const html = renderToStaticMarkup(React.createElement(view.render, {
          report: { inspection: { variant: 'P59', warrantyEndDate: null, warrantyScope: null } },
          section: { key: 'reclamation_notice', title: 'Reklamationsfrister',
            text: section59.EB_SECTION_59_RECLAMATION_TEXT, contentMode: 'mixed' },
        }))
        for (const width of [390, 1440]) {
          await page.setViewport({ width, height: 900 })
          await page.setContent(`<!doctype html><html lang="sv"><head><meta charset="utf-8"><style>
            body{margin:0;padding:24px;font:16px/1.5 Arial,sans-serif;color:#111;max-width:900px;overflow-wrap:anywhere}
            h1{font-size:26px;line-height:1.25}h2{font-size:20px}.whitespace-pre-wrap{white-space:pre-wrap}
            </style></head><body><h1>Utlåtande över § 59-besiktning</h1><h2>Besiktningens omfattning</h2>
            <p style="white-space:pre-wrap">${section59.EB_SECTION_59_SCOPE_TEXT}</p>${html}</body></html>`)
          for (const media of ['screen', 'print'] as const) {
            await page.emulateMediaType(media)
            const text = await page.$eval('body', body => body.innerText)
            assert.match(text, /Utlåtande över § 59-besiktning/)
            assert.match(text, /59 § konsumenttjänstlagen/)
            assert.match(text, /reklamera/)
            assert.doesNotMatch(text, /Ingen särskild varugaranti|AB 04|ABT 06|Klicka här|20\?\?/)
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false,
              `${view.name}: no horizontal overflow at ${width}px/${media}`)
            if (artifactDirectory && media === 'screen') {
              const name = view.name === 'print/PDF' ? 'print' : 'digital'
              await page.screenshot({ path: join(artifactDirectory, `${name}-${width}.png`), fullPage: true })
            }
          }
        }
      }
    } finally { await browser.close() }
  })

test('real creation persists P59 as an EB-family draft without copying notes or approving an old inspection', async () => {
  const writes: Array<{ table: string; value: Record<string, unknown> }> = []
  const seeds: unknown[] = []
  const project = Object.freeze({ id: 'project', status: 'active', clientName: 'Syntetisk beställare',
    inspections: Object.freeze([{ inspectionId: 'old', sequenceNo: 1 }]), invoiceName: 'Syntetisk fakturamottagare' })
  const before = structuredClone(project)
  const from = (table: string) => ({
    insert: (value: Record<string, unknown>) => {
      writes.push({ table, value })
      const result = { data: { id: 'new-inspection' }, error: null }
      return { select: () => ({ single: async () => result }), then: (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve) }
    },
  })
  const api = actualFunctions(['normalizeText', 'normalizeDate', 'normalizeTime', 'shouldUseEbTemplateCheckpoints', 'createEbInspectionForProject'], {
    createSupabaseAdminClient: () => ({ from }),
    getEbProjectById: async () => project,
    resolveProjectPropertyId: async () => 'property',
    getEbInspectionVariantLabel: variants.getEbInspectionVariantLabel,
    seedDisciplinesForInspection: async (input: unknown) => { seeds.push(input) },
  })
  const result = await api.createEbInspectionForProject({ orgId: 'org', requestedByUserId: 'user', projectId: 'project',
    variant: 'P59', inspectionDate: '2026-12-02', inspectionTime: '11:00' })
  assert.equal(result, project)
  assert.deepEqual(project, before)
  assert.deepEqual(writes.map(write => write.table), ['inspections', 'eb_inspection_details'])
  const inspection = writes[0].value
  assert.equal(inspection.type, 'EB')
  assert.equal(inspection.inspection_family, 'EB')
  assert.equal(inspection.inspection_variant, 'P59')
  assert.equal(inspection.status, 'draft')
  assert.equal(inspection.date, '2026-12-02')
  const details = writes[1].value
  assert.equal(details.inspection_variant, 'P59')
  assert.equal(details.sequence_no, 2)
  assert.equal(details.parent_inspection_id, null, 'The last project visit is not automatically an approved final inspection')
  assert.equal(details.approval_status, undefined)
  assert.equal(details.warranty_end_date, undefined)
  assert.equal(details.report_locked_at, undefined)
  assert.equal(seeds.length, 1)
  assert.equal((seeds[0] as Record<string, unknown>).variant, 'P59')
})

test('drainage-checklist projects reject § 59 creation before any persistent writes', async () => {
  let writes = 0
  const api = actualFunctions(['normalizeText', 'normalizeDate', 'normalizeTime', 'shouldUseEbTemplateCheckpoints', 'createEbInspectionForProject'], {
    createSupabaseAdminClient: () => ({ from: () => { writes++; throw new Error('No write expected') } }),
    getEbProjectById: async () => ({ id: 'project', projectTemplateKey: 'drainage_foundation' }),
  })
  await assert.rejects(api.createEbInspectionForProject({ orgId: 'org', projectId: 'project', variant: 'P59' }), /dräneringskontrollistan/)
  assert.equal(writes, 0)
})
