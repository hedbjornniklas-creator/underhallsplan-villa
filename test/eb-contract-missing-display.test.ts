import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'
import type { EbInspectionReport } from '../src/lib/eb/server'

const require = createRequire(import.meta.url)
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

function plainModule(path: string): Record<string, unknown> {
  const compiledModule = { exports: {} }
  const code = ts.transpileModule(read(path), { fileName: path, compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
  } }).outputText
  new Function('module', 'exports', code)(compiledModule, compiledModule.exports)
  return compiledModule.exports
}

function renderer(path: string, entry: string, helpers: string[]) {
  const ast = ts.createSourceFile(path, read(path), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const source = [...helpers, entry].map(name => {
    const node = ast.statements.find(item => ts.isFunctionDeclaration(item) && item.name?.text === name)
    assert.ok(node, `Exercise actual ${name} in ${path}`)
    return node.getText(ast)
  }).join('\n')
  const code = ts.transpileModule(source, { fileName: path, compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText
  const bindings = { require, exports: {}, ...plainModule('src/lib/eb/vocabulary.ts'), ...plainModule('src/lib/eb/reportText.ts') }
  return new Function(...Object.keys(bindings), `${code}; return ${entry};`)(...Object.values(bindings)) as
    (props: { report: EbInspectionReport }) => React.ReactElement
}

const views = [
  { name: 'print/PDF preview', render: renderer('src/components/eb/EbInspectionReportView.tsx', 'ContractPartiesReport', ['PartyLabel']) },
  { name: 'digital statement', render: renderer('src/components/eb/EbPublicReportSnapshotView.tsx', 'ContractParties', ['compact']) },
]
const missing = 'Har inte angetts'

function fixture(overrides: Record<string, unknown> = {}) {
  return {
    project: {
      standardAgreement: null, contractForm: null, contractDate: null,
      objectDescription: 'Renovering av badrum', clientName: 'Anna Beställare', clientOrgNo: null,
      clientAddress: null, clientPostalCode: null, clientCity: null,
      contractorName: null, contractorOrgNo: null,
      contractorAddress: null, contractorPostalCode: null, contractorCity: null,
      ...overrides,
    },
  } as unknown as EbInspectionReport
}

function text(html: string) { return html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() }

for (const view of views) {
  test(`${view.name}: absent agreement/date/company remain explicit, with no inferred agreement`, () => {
    for (const empty of [null, undefined, '', ' \r\n\t ']) {
      const report = fixture({ standardAgreement: empty, contractDate: empty, contractorName: empty })
      const before = structuredClone(report)
      Object.freeze(report.project)
      const output = text(renderToStaticMarkup(view.render({ report })))
      assert.match(output, /Avtalsform:?\s+Har inte angetts/)
      assert.match(output, /Avtalsdatum:?\s+Har inte angetts/)
      assert.match(output, /Entreprenör:?\s+Har inte angetts/)
      assert.match(output, /Anna Beställare/)
      assert.match(output, /Renovering av badrum/)
      assert.doesNotMatch(output, /Enligt|undefined|null|skriftligt avtal|undertecknat/)
      assert.deepEqual(report, before, 'Rendering must not fill or change missing source data or frozen reports')
    }
  })

  test(`${view.name}: supplied agreement/date/company and applicable party vocabulary are preserved`, () => {
    for (const [standardAgreement, agreementText, contractorLabel] of [
      [' AB 04 ', 'Enligt AB 04', 'Entreprenör'],
      ['HF 17', 'Enligt Hantverkarformuläret HF 17 för konsumenttjänster', 'Hantverkare'],
    ]) {
      const report = fixture({ standardAgreement, contractDate: ' 2026-11-18 ', contractorName: ' Exempelbygg AB ',
        contractorOrgNo: '556000-0000', contractorAddress: 'Bygggatan 2', contractorPostalCode: '111 11', contractorCity: 'Stockholm' })
      const before = structuredClone(report)
      const output = text(renderToStaticMarkup(view.render({ report })))
      assert.ok(output.includes(agreementText))
      assert.match(output, /Avtalsdatum:?\s+2026-11-18/)
      assert.ok(output.includes(contractorLabel))
      for (const value of ['Exempelbygg AB', '556000-0000', 'Bygggatan 2', '111 11 Stockholm']) assert.ok(output.includes(value))
      assert.equal(output.includes(missing), false)
      assert.deepEqual(report, before)
    }
  })

  test(`${view.name}: contract form is not mistaken for an agreed standard contract`, () => {
    const output = text(renderToStaticMarkup(view.render({ report: fixture({ contractForm: 'Totalentreprenad' }) })))
    assert.match(output, /Avtalsform:?\s+Har inte angetts/)
    assert.match(output, /Avtalsdatum:?\s+Har inte angetts/)
    assert.doesNotMatch(output, /Enligt Totalentreprenad/)
  })

  test(`${view.name}: date and agreement placeholders are independent and missing work/client values are clear`, () => {
    const report = fixture({ contractDate: '2026-11-18', contractorName: 'Exempelbygg AB',
      objectDescription: ' \t ', clientName: null })
    const output = text(renderToStaticMarkup(view.render({ report })))
    assert.match(output, /Avtalsform:?\s+Har inte angetts/)
    assert.match(output, /Avtalsdatum:?\s+2026-11-18/)
    assert.match(output, /Avtalade arbeten:?\s+Har inte angetts/)
    assert.match(output, /Beställare:?\s+Har inte angetts/)
    assert.match(output, /Exempelbygg AB/)
    assert.doesNotMatch(output, /Org\.nr/)
  })

  test(`${view.name}: a named private client never gets an invented organization number`, () => {
    const output = text(renderToStaticMarkup(view.render({ report: fixture({ standardAgreement: 'HF17',
      contractDate: '2026-11-18', contractorName: 'Exempelbygg AB' }) })))
    assert.match(output, /Anna Beställare/)
    assert.match(output, /Exempelbygg AB/)
    assert.doesNotMatch(output, /Org\.nr|organisationsnummer|personnummer/)
  })
}
