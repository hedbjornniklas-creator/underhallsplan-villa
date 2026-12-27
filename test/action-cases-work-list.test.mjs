import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import postcss from 'postcss'
import ts from 'typescript'
import * as domain from '../src/lib/action-cases/domain.ts'
import { workReadinessCommand } from '../src/lib/action-cases/workReadiness.ts'

const source = readFileSync(new URL('../src/components/tasks/ActionCaseWorkspace.tsx', import.meta.url), 'utf8')
const list = readFileSync(new URL('../src/components/tasks/CalculationList.tsx', import.meta.url), 'utf8')
const css = postcss.parse(readFileSync(new URL('../src/components/tasks/uppdrag-theme.css', import.meta.url), 'utf8'))
function declarations(selector) {
  const rule = css.nodes.find((node) => node.type === 'rule' && node.selectors.includes(selector))
  assert.ok(rule, selector)
  return Object.fromEntries(rule.nodes.filter((node) => node.type === 'decl').map((node) => [node.prop, node.value]))
}

test('action rows remain native buttons in a named list and expose the open dialog', () => {
  assert.match(source, /<ul className="gizmo-work-rows" aria-label="Projektets åtgärder">/)
  assert.match(source, /<li key=\{item.id\}><CalculationRow title=\{item.title\} onClick=\{\(\) => selectWorkItem\(item.id\)\}/)
  assert.match(list, /<button type="button" className="gizmo-work-row" aria-haspopup="dialog" \{\.\.\.button\}>/)
  assert.match(source, /aria-expanded=\{selectedItem\?\.id === item.id\}/)
  assert.match(source, /workItemGuidance\(item, saveIssue\)/)
  assert.match(source, /saveIssue \?\? ITEM_STATUS\[item.status\]/)
})

const guidanceModule = { exports: {} }
const guidanceSource = readFileSync(new URL('../src/lib/action-cases/workItemGuidance.ts', import.meta.url), 'utf8')
const guidanceCode = ts.transpileModule(guidanceSource, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
new Function('require', 'module', 'exports', guidanceCode)(name => { assert.equal(name, './domain'); return domain }, guidanceModule, guidanceModule.exports)
const { workItemGuidance } = guidanceModule.exports
const complete = { scope: 'Kalkylunderlag', ownLaborReady: true, materialPriceReady: true, wasteSolutionReady: true,
  costLines: [{ quantity: 1, unitCost: 0, markupPercent: 0, verified: true }] }

test('work guidance distinguishes missing categories from checked rows and explains both options', () => {
  const waste = workItemGuidance({ ...complete, wasteSolutionReady: false })
  assert.equal(waste.label, 'Välj avfallslösning')
  assert.match(waste.reason, /trots att alla befintliga kalkylrader är klara/)
  assert.match(waste.recommendation, /lägg till en rad för Avfall, Transport eller Övrigt och klarmarkera/)
  assert.match(waste.recommendation, /Övrigt: ej aktuellt.*bara om kostnaden inte ska räknas här/)
  const material = workItemGuidance({ ...complete, materialPriceReady: false })
  assert.equal(material.label, 'Kontrollera material och priser')
  assert.match(material.recommendation, /lägg till det som Material/)
  assert.match(material.recommendation, /Material: ej aktuellt/)
  assert.equal(workItemGuidance(complete).label, 'Kalkylunderlaget är komplett')
})

test('existing precedence keeps unsaved and missing row data ahead of category advice', () => {
  const item = { ...complete, materialPriceReady: false, costLines: [{ quantity: null, unitCost: null, markupPercent: 0, verified: false }] }
  assert.equal(workItemGuidance(item).label, 'Komplettera mängd på 1 rad')
  assert.equal(workItemGuidance(item, 'Rubrik saknas').label, 'Öppna för att spara')
  assert.equal(workItemGuidance(item, 'Sparar kalkyl').label, 'Ändringar sparas i bakgrunden')
  assert.equal(workItemGuidance({ ...item, contractWork: { locked: true, differences: [] } }, 'Sparar kalkyl').label, 'Ingår i låst avtal')
})

test('guidance works with mouse and keyboard without becoming an extra control or resizing the row', () => {
  assert.match(source, /aria-describedby=\{hintId\}/)
  assert.match(source, /id=\{hintId\} hidden/)
  assert.match(source, /matches\(':focus-visible'\)/)
  assert.match(source, /event\.key === 'Escape'\) setWorkHint\(null\)/)
  assert.equal(declarations('.gizmo-work-hint').position, 'absolute')
})

test('only the guidance label opens a pointer hint and the label has no underline', () => {
  assert.match(list, /<span className="gizmo-work-need">\{need\}/)
  assert.match(source, /need=\{<>\s*<span className="gizmo-work-need-label" onPointerEnter=\{[\s\S]*?onPointerLeave=\{[^\n]*\}>\{guidance\.label\}<\/span>/)
  const label = declarations('.gizmo-work-need-label')
  assert.equal(label.display, 'inline')
  assert.equal(label['text-decoration'], 'none')
  assert.equal(declarations('.gizmo-work-hint')['pointer-events'], 'none')
})

test('readiness command writes only the selected Boolean and keeps both identity and version checks', () => {
  const payload = { caseId: '00000000-0000-4000-8000-000000000001', itemId: '00000000-0000-4000-8000-000000000002', expectedUpdatedAt: '2026-12-04T10:00:00Z' }
  assert.deepEqual(workReadinessCommand({ ...payload, field: 'materialPriceReady', value: true, status: 'ready_for_quote', unitCost: 0 }), { ...payload, materialPriceReady: true })
  assert.deepEqual(workReadinessCommand({ ...payload, field: 'ownLaborReady', value: false }), { ...payload, ownLaborReady: false, requiresSubcontractor: false })
  assert.throws(() => workReadinessCommand({ ...payload, field: 'unitCost', value: true }), /ACTION_INVALID/)
  assert.throws(() => workReadinessCommand({ ...payload, field: 'materialPriceReady', value: 'true' }), /ACTION_INVALID/)
  assert.throws(() => workReadinessCommand({ ...payload, field: 'wasteSolutionReady', value: true, expectedUpdatedAt: '' }), /ITEM_STALE/)
  const api = readFileSync(new URL('../src/app/api/action-cases/route.ts', import.meta.url), 'utf8')
  assert.match(api, /if \(action === 'save_item_readiness'\) \{\s*const command = workReadinessCommand\(payload\)\s*const links = await assertContractWorkMutation\(ctx, 'update_item', command\)\s*return NextResponse\.json\(await updateActionCaseItem\(ctx, command, command\.caseId, links\)\)/)
})

test('table header and rows share aligned tracks while header tone and straight dividers distinguish them', () => {
  const grid = declarations('.gizmo-work-columns')
  assert.equal(grid.display, 'grid')
  assert.ok(grid['grid-template-columns'])
  const header = css.nodes.find((node) => node.type === 'rule' && node.selector === '.gizmo-work-columns')
  const values = Object.fromEntries(header.nodes.filter((node) => node.type === 'decl').map((node) => [node.prop, node.value]))
  assert.equal(values.background, 'var(--uppdrag-table-head)')
  assert.equal(values['font-weight'], '600')
  const row = declarations('.uppdrag-scope .gizmo-work-row')
  assert.equal(row['border-bottom'], '1px solid var(--uppdrag-line)')
  const sizing = declarations('.uppdrag-scope .gizmo-workspace .gizmo-work-rows button.gizmo-work-row')
  assert.equal(sizing['border-radius'], '0')
  assert.equal(sizing['min-height'], '60px')
  assert.equal(sizing.height, undefined, 'Long text can increase row height')
  assert.equal(declarations('.gizmo-work-row > strong')['overflow-wrap'], 'anywhere')
})

test('hover, keyboard focus and dialog selection use inset marks without shifting row geometry', () => {
  for (const selector of ['.uppdrag-scope .gizmo-work-row:hover', '.uppdrag-scope .gizmo-work-row:focus-visible', ".uppdrag-scope .gizmo-work-row[aria-expanded='true']"]) {
    const values = declarations(selector)
    assert.ok(values.background)
    assert.match(values['box-shadow'], /^inset 3px 0 /)
    for (const property of ['height', 'min-height', 'padding', 'margin', 'border-width', 'transform']) assert.equal(values[property], undefined)
  }
  assert.equal(declarations(".uppdrag-scope .gizmo-work-row[aria-expanded='true']").background, 'var(--uppdrag-selected)')
})

test('narrow screens retain the header band and stack the action details', () => {
  const responsive = css.nodes.find((node) => node.type === 'atrule' && node.name === 'container' && node.params === 'gizmo-project-work (max-width: 740px)')
  assert.ok(responsive)
  const rule = (selector) => Object.fromEntries(responsive.nodes.find((node) => node.selector === selector).nodes.filter((node) => node.type === 'decl').map((node) => [node.prop, node.value]))
  assert.equal(rule('.gizmo-work-columns')['grid-template-columns'], '1fr')
  assert.equal(rule('.gizmo-work-columns > span:not(:first-child)').display, 'none')
  assert.equal(rule('.gizmo-work-row')['grid-template-columns'], 'repeat(2, minmax(0, 1fr)) 20px')
  assert.equal(rule('.gizmo-work-row > .gizmo-work-margin')['grid-column'], '2')
})
