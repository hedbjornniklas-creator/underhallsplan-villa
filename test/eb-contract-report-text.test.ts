import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import ts from 'typescript'
// @ts-expect-error Node strip-types requires the explicit TypeScript extension.
import { EB_REPORT_VALUE_NOT_PROVIDED } from '../src/lib/eb/reportText.ts'
// @ts-expect-error Node strip-types requires the explicit TypeScript extension.
import { classifyEbAgreement, resolveEbAgreementVocabulary } from '../src/lib/eb/vocabulary.ts'

const path = 'src/lib/eb/server.ts'
const ast = ts.createSourceFile(path, readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true)
const names = ['normalizeText', 'reportList', 'addressCityLine', 'ebContractPartiesReportText',
  'agreementReference', 'isOfferAgreement', 'ebAgreementScopeLine']
const source = names.map(name => {
  const node = ast.statements.find(item => ts.isFunctionDeclaration(item) && item.name?.text === name)
  assert.ok(node, `Exercise actual server text function ${name}`)
  return node.getText(ast)
}).join('\n')
const code = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText
const bindings = { exports: {}, EB_REPORT_VALUE_NOT_PROVIDED, classifyEbAgreement, resolveEbAgreementVocabulary }
type Project = Record<string, string | null | undefined>
const actual = new Function(...Object.keys(bindings), `${code}; return { ebContractPartiesReportText, ebAgreementScopeLine };`)(
  ...Object.values(bindings),
) as { ebContractPartiesReportText(round: { project: Project }): string; ebAgreementScopeLine(round: { project: Project }): string }

test('missing contract type/date produces factual missing-information text, never an assumed written or signed agreement', () => {
  for (const empty of [null, undefined, '', ' \r\n\t ']) {
    const round = Object.freeze({ project: Object.freeze({ standardAgreement: empty, contractDate: empty,
      contractorName: empty, contractForm: 'Totalentreprenad' }) })
    const before = structuredClone(round)
    for (const output of [actual.ebAgreementScopeLine(round), actual.ebContractPartiesReportText(round)]) {
      assert.match(output, /Avtalsform: Har inte angetts/)
      assert.match(output, /Avtalsdatum: Har inte angetts/)
      assert.doesNotMatch(output, /skriftligt|skriftliga|undertecknat|daterat datum|Totalentreprenad/)
    }
    assert.match(actual.ebContractPartiesReportText(round), /Entreprenör: Har inte angetts/)
    assert.deepEqual(round, before)
  }
})

test('partially known contract data keeps its entered value while explicitly identifying the unknown field', () => {
  const noDate = { project: { standardAgreement: 'AB 04', contractDate: null } }
  assert.equal(actual.ebAgreementScopeLine(noDate), 'Avtalsform: Enligt AB 04\nAvtalsdatum: Har inte angetts')
  const noType = { project: { standardAgreement: null, contractDate: '2026-11-15' } }
  assert.equal(actual.ebAgreementScopeLine(noType), 'Avtalsform: Har inte angetts\nAvtalsdatum: 2026-11-15')
  for (const round of [noDate, noType]) assert.doesNotMatch(actual.ebAgreementScopeLine(round), /skriftligt|undertecknat/)
})

test('complete contract data retains existing generated wording and party names', () => {
  const contracts = [
    ['AB 04', 'Arbetenas omfattning framgår av skriftligt avtal enligt AB 04 undertecknat av parterna 2026-11-15.'],
    ['Offert', 'Arbetenas omfattning framgår av offert daterad 2026-11-15.'],
    ['Konsumententreprenad', 'Arbetenas omfattning framgår av parternas skriftliga konsumententreprenadavtal daterat 2026-11-15.'],
    ['Särskilt avtal', 'Arbetenas omfattning framgår av parternas skriftliga avtal, Särskilt avtal, daterat 2026-11-15.'],
  ]
  for (const [standardAgreement, expected] of contracts) {
    const round = Object.freeze({ project: Object.freeze({ standardAgreement, contractDate: '2026-11-15',
      contractorName: 'Exempelbygg AB', clientName: 'Anna Exempel' }) })
    const before = structuredClone(round)
    assert.equal(actual.ebAgreementScopeLine(round), expected)
    const parties = actual.ebContractPartiesReportText(round)
    assert.match(parties, /Avtalsdatum: 2026-11-15/)
    assert.match(parties, /Exempelbygg AB/)
    assert.match(parties, /Anna Exempel/)
    assert.deepEqual(round, before)
  }
})
