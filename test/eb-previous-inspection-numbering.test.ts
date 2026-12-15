import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import ts from 'typescript'
import type { EbInspectionSummary, EbPreviousInspectionItem } from '../src/lib/eb/server'

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

function declarations(path: string, names: string[]) {
  const ast = ts.createSourceFile(path, read(path), ts.ScriptTarget.Latest, true)
  const found = new Map<string, ts.Statement>()
  for (const statement of ast.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name) found.set(statement.name.text, statement)
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) found.set(declaration.name.text, statement)
      }
    }
  }
  return names.map(name => {
    assert.ok(found.has(name), `Exercise the actual implementation: ${name}`)
    return found.get(name)!.getText(ast).replace(/^export\s+/, '')
  }).join('\n')
}

type Inspection = Pick<EbInspectionSummary,
  'inspectionId' | 'projectId' | 'variant' | 'variantLabel' | 'sequenceNo' | 'date' | 'previousInspections'>

const source = [
  declarations('src/lib/eb/section59.ts', ['isEbSection59Inspection', 'ebSection59PreviousInspectionDefaults']),
  declarations('src/lib/eb/server.ts', ['PREVIOUS_INSPECTION_STATUS_VALUES', 'normalizeText', 'normalizeDate',
    'normalizePreviousInspectionStatus', 'normalizePreviousInspections', 'hasPreviousInspectionValue',
    'resolvePreviousInspectionsForProject']),
].join('\n')
const code = ts.transpileModule(source, { compilerOptions: {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
} }).outputText
const resolve = new Function(`${code}; return resolvePreviousInspectionsForProject;`)() as
  (inspection: Inspection, inspections: Inspection[]) => EbPreviousInspectionItem[]

function inspection(overrides: Partial<Inspection> = {}): Inspection {
  return { inspectionId: 'current-fb', projectId: 'project', variant: 'FB', variantLabel: 'Förbesiktning',
    sequenceNo: 2, date: '2026-12-11', previousInspections: [], ...overrides }
}
const earlier = inspection({ inspectionId: 'earlier-fb', sequenceNo: 1, date: '2026-11-30' })

test('a newly suggested history row includes the real earlier inspection number', () => {
  assert.deepEqual(resolve(inspection(), [earlier, inspection()]), [{
    key: 'auto_pre_inspection_earlier-fb', label: 'Förbesiktning 1', status: 'performed', date: '2026-11-30',
  }])
})

test('an already saved generic automatic row gains its source number without changing its facts', () => {
  const current = inspection({ previousInspections: [{ key: 'auto_pre_inspection_earlier-fb',
    label: 'Förbesiktning', status: 'performed', date: '2026-11-30' }] })
  const before = JSON.stringify(current)
  const result = resolve(current, [earlier, current])
  assert.deepEqual(result, [{ ...current.previousInspections[0], label: 'Förbesiktning 1' }])
  assert.equal(JSON.stringify(current), before, 'Reading history never writes to the original inspection or snapshot')
  assert.deepEqual(resolve({ ...current, previousInspections: result }, [earlier, current]), result,
    'Once numbered, the existing wording remains stable on subsequent reads')
})

test('explicit wording is preserved even if an edited row still has an automatic key', () => {
  const manual = [{ key: 'auto_pre_inspection_earlier-fb', label: 'Förbesiktning av tätskikt',
    status: 'performed' as const, date: '2026-11-29' },
  { key: 'custom_1', label: 'Förbesiktning', status: 'performed' as const, date: '2026-11-28' }]
  assert.deepEqual(resolve(inspection({ previousInspections: manual }), [earlier]), manual)
})

test('an automatic source number does not replace an explicitly recorded status or date', () => {
  const row = { key: 'auto_pre_inspection_earlier-fb', label: 'Förbesiktning',
    status: 'not_performed' as const, date: '2026-11-29' }
  assert.deepEqual(resolve(inspection({ previousInspections: [row] }), [earlier]), [
    { ...row, label: 'Förbesiktning 1' },
  ])
})

test('an orphan automatic row or a source of another inspection type is not guessed or renumbered', () => {
  const saved = [{ key: 'auto_pre_inspection_missing', label: 'Förbesiktning',
    status: 'performed' as const, date: '2026-11-30' }]
  assert.deepEqual(resolve(inspection({ previousInspections: saved }), [earlier]), saved)
  assert.deepEqual(resolve(inspection({ previousInspections: saved }), [
    inspection({ inspectionId: 'missing', variant: 'SLB', variantLabel: 'Slutbesiktning', sequenceNo: 7 }),
  ]), saved)
})

test('future visits, the current visit and later-numbered FB visits are not suggested as earlier inspections', () => {
  const current = inspection()
  const future = inspection({ inspectionId: 'future', sequenceNo: 3, date: '2026-12-20' })
  const laterNumberWithOldDate = inspection({ inspectionId: 'later-number', sequenceNo: 4, date: '2026-12-01' })
  const result = resolve(current, [future, current, laterNumberWithOldDate, earlier])
  assert.equal(result.length, 1)
  assert.equal(result[0].key, 'auto_pre_inspection_earlier-fb')
  assert.deepEqual(resolve(current, [current, future, laterNumberWithOldDate]), [])
})

test('history uses the latest eligible date and resolves same-day ties by the prior inspection number', () => {
  const current = inspection({ sequenceNo: 4 })
  const sameDayFirst = inspection({ inspectionId: 'same-day-first', sequenceNo: 2, date: current.date })
  const sameDayLast = inspection({ inspectionId: 'same-day-last', sequenceNo: 3, date: current.date })
  const candidates = [sameDayLast, earlier, current, sameDayFirst]
  const before = JSON.stringify(candidates)
  assert.deepEqual(resolve(current, candidates), [{ key: 'auto_pre_inspection_same-day-last',
    label: 'Förbesiktning 3', status: 'performed', date: '2026-12-11' }])
  assert.equal(JSON.stringify(candidates), before, 'Sorting suggestions does not reorder the stored inspections')
})

test('a different inspection type can refer to an earlier FB number without comparing unrelated sequence series', () => {
  const current = inspection({ variant: 'SLB', variantLabel: 'Slutbesiktning', sequenceNo: 1 })
  const previous = inspection({ inspectionId: 'fb-three', sequenceNo: 3, date: '2026-12-10' })
  assert.equal(resolve(current, [earlier, previous, current])[0].label, 'Förbesiktning 3')
})

test('no prior event is inferred before the current inspection date has been set', () => {
  assert.deepEqual(resolve(inspection({ date: null }), [earlier]), [])
})

test('section 59 defaults and deliberately entered prior-inspection rows remain unchanged', () => {
  const current = inspection({ variant: 'P59', variantLabel: 'Tvåårsbesiktning (§ 59)' })
  const result = resolve(current, [earlier])
  assert.equal(result.length, 2)
  assert.ok(result.every(row => row.date === null && row.status === null))
  const saved = [{ key: 'auto_pre_inspection_earlier-fb', label: 'Förbesiktning',
    status: 'performed' as const, date: '2026-11-30' }]
  assert.deepEqual(resolve({ ...current, previousInspections: saved }, [earlier]), saved)
})
