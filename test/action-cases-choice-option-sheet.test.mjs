import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import * as choiceWorksheet from '../src/lib/action-cases/choiceWorksheet.ts'
import * as costing from '../src/lib/action-cases/customerChoiceCosting.ts'
import { choiceOfferForEditing } from '../src/lib/action-cases/choiceOffer.ts'
import { additionPrice } from '../src/lib/action-cases/choiceOrder.ts'

const source = readFileSync(new URL('../src/components/tasks/CustomerChoiceOptionSheet.tsx', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText

function harness(overrides = {}) {
  const slots = [], changes = [], document = { body: {}, activeElement: null }
  let cursor = 0, tree
  const slot = initial => {
    const index = cursor++
    if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial
    return [slots[index], value => { slots[index] = typeof value === 'function' ? value(slots[index]) : value }]
  }
  const dependencies = {
    react: { useState: slot, useRef: value => slot({ current: value })[0], useId: () => 'choice-sheet', useEffect() {} },
    'react-dom': { createPortal: children => children },
    'react/jsx-runtime': { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }), Fragment: 'fragment' },
    'lucide-react': new Proxy({}, { get: (_, key) => `icon:${String(key)}` }),
    '@/lib/supabaseClient': { supabase: {} },
    '@/lib/action-cases/choiceOffer': { choiceOfferForEditing },
    '@/lib/action-cases/choiceOrder': { additionPrice },
    './ChoiceOrderReview': { default: 'ChoiceOrderReview' },
    '@/lib/action-cases/choiceWorksheet': choiceWorksheet,
    '@/lib/action-cases/customerChoiceCosting': costing,
    '@/lib/action-cases/customerOffers': { money: String },
    './customer-choice-costs.css': {},
    './ProjectSaveProtection': { useProjectSaveProtection() {} },
  }
  dependencies['./ItemPdfPanel'] = { PreviewPdfButton: 'PreviewPdfButton' }
  for (const name of ['CustomerOfferPriceInput', 'ActionCaseItemSheet', 'CustomerPlanningSaveStatus', 'CustomerChoicePriceTime']) dependencies[`./${name}`] = { default: name }
  const mod = { exports: {} }
  new Function('require', 'module', 'exports', 'document', compiled)(name => { assert.ok(name in dependencies, name); return dependencies[name] }, mod, mod.exports, document)
  const props = {
    caseId: 'project', revision: 1, offerAvailable: true,
    option: { id: 'option', title: 'Fiktivt fonster', scope: 'Befintlig omfattning', status: 'planned', budgetOre: 100000 },
    categories: [{ id: 'windows', title: 'Fonster', optionIds: ['option'] }], files: [], references: [],
    filesAvailable: true, costingAvailable: true, rowCostingAvailable: true,
    busy: false, saving: false, saveError: false,
    ...Object.fromEntries(['flush', 'onRetry', 'onChange', 'onMove', 'onReferences', 'onFiles', 'onCosting', 'onRemove', 'onClose'].map(name => [name, (...args) => changes.push([name, ...args])])),
    ...overrides,
  }
  const render = () => { cursor = 0; tree = mod.exports.default(props) }
  render()
  assert.equal(tree.type, 'ActionCaseItemSheet')
  return { props, changes, sheet: tree.props, choice: tree.props.choice }
}

test('the project sheet owns the option tabs, scope and row editor; opening writes nothing', () => {
  const { sheet, choice, changes } = harness()
  assert.equal(sheet.item.title, 'Fiktivt fonster')
  assert.equal(sheet.item.scope, 'Befintlig omfattning')
  assert.equal(sheet.item.contractWork, undefined)
  assert.equal(sheet.onCostAction, undefined)
  assert.equal(sheet.onSave, undefined)
  assert.equal(choice.category, 'Fonster')
  assert.equal(choice.available,true)
  assert.equal(harness({busy:true}).sheet.busy,true)
  assert.equal(harness({rowCostingAvailable:false}).choice.available,false)
  assert.deepEqual(changes,[])
  sheet.onScopeChange({ title: 'Ändrat', scope: 'Ny omfattning', scopeConditions: 'Skydd', scopeExclusions: '', scopeAdvice: '' })
  assert.equal(changes[0][0], 'onChange')
  assert.equal(changes[0][1].offer.conditions, 'Skydd')
  assert.equal(changes[0][1].offer.pricing.totalOre,100000)
})

test('row commands and private advice only change the choice worksheet', () => {
  const h = harness()
  const id = 'a0000000-0000-4000-8000-000000000001'
  h.choice.editLine(id,{description:'Arbete',category:'own_labor',quantity:'10',unit:'tim',unitCost:'100',
    reservePercent:'10',markupPercent:'15',fixedMarkup:'5',quantityBasis:'provided',priceSource:'manual',
    notes:'Internt',chargeType:'running'})
  const [action, sheet] = h.changes[0]
  assert.equal(action,'onCosting')
  assert.equal(sheet.rows[0].costOre,100000)
  assert.equal(costing.choiceCalculatedPrice(sheet.rows).netOre,127000)
  const next = harness({costing:sheet})
  assert.equal(next.sheet.item.costLines[0].notes,'Internt')
  next.choice.completeLine(id,true)
  assert.equal(next.changes[0][1].rows[0].complete,true)
  next.sheet.onScopeChange({scopeAdvice:'Intern avrådan'})
  assert.equal(next.changes[1][1].scopeAdvice,'Intern avrådan')
  next.choice.removeLine(id)
  assert.equal(next.changes[2][1].rows.length,0)
  assert.ok(next.changes.every(([action])=>action==='onCosting'))
})
