import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { actionScopeDraft } from '../src/lib/action-cases/scopeDraft.ts'
import { actionCaseCostCoverage, calculateActionCaseCostTotals } from '../src/lib/action-cases/domain.ts'
import { contractWorkFields } from '../src/lib/action-cases/contractWork.ts'

const source = readFileSync(new URL('../src/components/tasks/ActionCaseItemSheet.tsx', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText

// Render the actual sheet's handlers with persistent hook storage. Child editors
// and unrelated pricing services are boundaries; no browser or HTTP is simulated.
function sheetHarness(overrides = {}) {
  const slots = []
  let cursor = 0, tree, closes = 0, flushes = 0, confirmations = 0, accept = false
  const slot = (initial) => {
    const index = cursor++
    if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial
    return [slots[index], (value) => { slots[index] = typeof value === 'function' ? value(slots[index]) : value }]
  }
  const dependencies = {
    './ProjectSaveProtection': { useProjectSaveProtection() {} },
    react: { useState: slot, useRef: (value) => slot({ current: value })[0], useId: () => 'sheet', useEffect: () => {} },
    'react-dom': { createPortal: (children) => children },
    'react/jsx-runtime': { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }), Fragment: 'fragment' },
    'lucide-react': new Proxy({}, { get: (_, key) => `icon:${String(key)}` }),
    '@/lib/action-cases/domain': { calculateActionCaseCostTotals, actionCaseCostCoverage },
    '@/lib/action-cases/costing': {},
    '@/lib/action-cases/scopeAttachments': { scopeAttachmentIds: () => [] },
    '@/lib/action-cases/scopeDraft': { actionScopeDraft },
    '@/lib/action-cases/contractWork': { contractWorkFields },
    '@/lib/action-cases/calculationSave': {},
    './CalculationSaveStatus': { default: 'CalculationSaveStatus' },
    './actionCaseGroupPricing': { groupPriceForLine: () => null, coveringQuoteForLine: () => null },
    './ActionCaseWorkParts': { ActionCaseWorkParts: 'WorkParts', ActionCaseWorkSelection: 'WorkSelection', UNASSIGNED_WORK: 'unassigned' },
    './action-case-costs.css': {},
  }
  for (const name of ['ItemPdfPanel', 'ActionCaseWorkQuotes', 'ActionCaseAttachmentPicker', 'ActionCaseLumpSumEditor', 'ActionCaseDirectCostFields', 'ActionCaseCostHelp', 'ActionCasePurchaseList', 'ActionCaseContractPrice', 'ActionCaseCustomerPricing', 'WorkInstructions']) dependencies[`./${name}`] = { default: name }
  const mod = { exports: {} }
  new Function('require', 'module', 'exports', 'document', 'window', compiled)(
    (name) => { if (!(name in dependencies)) throw new Error(name); return dependencies[name] }, mod, mod.exports, { body: {}, getElementById: () => null },
    { confirm: () => { confirmations++; return accept } },
  )
  const props = {
    item: { id: 'test', title: 'Grund', scope: 'Arbete', scopeNotesAvailable: true, lumpSumAvailable: true, costLines: [], status: 'pricing_needed' },
    busy: false, scopeBlocked: false,
    onClose: () => { closes++ }, onScopeFlush: () => { flushes++ },
    ...overrides,
  }
  const render = () => { cursor = 0; tree = mod.exports.default(props) }
  const nodes = () => {
    const result = []
    const visit = (node) => {
      if (Array.isArray(node)) { node.forEach(visit); return }
      if (!node || typeof node !== 'object') return
      result.push(node); visit(node.props?.children)
    }
    visit(tree); return result
  }
  const find = (predicate) => { const node = nodes().find(predicate); assert.ok(node, 'Element is rendered'); return node }
  const backdropEvent = (inside = false) => ({ currentTarget: tree, target: inside ? {} : tree, button: 0 })
  render()
  return {
    find, nodes, render, props,
    tab: (name) => find((node) => node.props.role === 'tab' && node.props.children.includes(name)),
    pointerDown: (inside = false) => tree.props.onPointerDown(backdropEvent(inside)),
    pointerCancel: () => tree.props.onPointerCancel(),
    clickBackdrop: (inside = false) => tree.props.onClick(backdropEvent(inside)),
    allowDiscard: () => { accept = true },
    get result() { return { closes, flushes, confirmations } },
  }
}

test('locked work has a separate instructions tab which does not use the business-mutation handler', async () => {
  const h=sheetHarness({caseId:'case',initialTab:'instructions',item:{id:'item',title:'Golv',scope:'Locked scope',costLines:[],contractWork:{locked:true,version:1,differences:[],price:{editable:false}}}})
  assert.equal(h.tab('Instruktioner').props['aria-selected'],true)
  const editor=h.find(node=>node.type==='WorkInstructions')
  assert.equal(editor.props.itemId,'item');assert.equal(editor.props.caseId,'case')
  let flushes=0
  editor.props.ref.current={flush:async()=>{flushes++;return true},isBusy:()=>false}
  h.tab('Omfattning').props.onClick();await Promise.resolve();h.render()
  assert.equal(flushes,1);assert.equal(h.tab('Omfattning').props['aria-selected'],true)
  const fieldset=h.find(node=>node.type==='fieldset')
  assert.equal(fieldset.props.disabled,true)
})

test('instruction save failure keeps the sheet open until close is explicitly confirmed', async () => {
  const h=sheetHarness({caseId:'case',initialTab:'instructions'})
  h.find(node=>node.type==='WorkInstructions').props.ref.current={flush:async()=>false,isBusy:()=>false}
  const close=()=>h.find(node=>node.props['aria-label']==='Stäng åtgärd').props.onClick()
  await close();h.render();assert.equal(h.result.closes,0);assert.equal(h.result.confirmations,1)
  h.allowDiscard();await close();assert.equal(h.result.closes,1);assert.equal(h.result.confirmations,2)
})

test('register tabs replace the duplicate CTA and open calculation during background scope saving', () => {
  const h = sheetHarness({ scopeBlocked: true, scopeSave: { status: 'saving', draft: { title: 'Grund', scope: 'Ny text', scopeAttachmentIds: [] } } })
  assert.equal(h.tab('Omfattning').props['aria-selected'], true)
  assert.equal(h.tab('Omfattning').props.tabIndex, 0)
  assert.equal(h.tab('Kalkyl').props.tabIndex, -1)
  assert.equal(h.tab('Kalkyl').props.disabled, false)
  assert.doesNotMatch(source, /Gå till kalkyl/)
  h.tab('Kalkyl').props.onClick(); h.render()
  assert.equal(h.result.flushes, 1)
  assert.equal(h.tab('Kalkyl').props['aria-selected'], true)
  const panel = h.find((node) => node.props.role === 'tabpanel')
  assert.equal(panel.props['aria-labelledby'], h.tab('Kalkyl').props.id)
  assert.equal(panel.props.id, h.tab('Kalkyl').props['aria-controls'])
  h.pointerDown(); h.clickBackdrop()
  assert.equal(h.result.closes, 1, 'Parent owns the background save after unmount')
})

test('optional conditions sit between scope and exclusions and use the parent autosave draft', () => {
  const changes = [], h = sheetHarness({ onScopeChange: (draft) => changes.push(draft) })
  h.props.item.scopeConditionsAvailable = true
  h.props.item.scopeConditions = 'Befintlig text'
  h.render()
  const labels = h.nodes().filter((node) => node.type === 'label').map((node) => node.props.children[0])
  assert.equal(labels[labels.indexOf('Arbetets omfattning') + 1], 'Förutsättningar (valfritt)')
  assert.equal(labels[labels.indexOf('Förutsättningar (valfritt)') + 1], 'Ingår inte (valfritt)')
  const input = h.find((node) => node.type === 'textarea' && node.props.value === 'Befintlig text')
  assert.equal(input.props.disabled, false)
  assert.equal(input.props.maxLength, 6000)
  input.props.onChange({ target: { value: 'Nytt villkor' } })
  assert.equal(changes[0].scopeConditions, 'Nytt villkor')
  assert.equal(changes[0].scope, 'Arbete')
})

test('billing lives below the unchanged calculation, with two tabs and protection for pending calculations and unadopted terms', () => {
  const h = sheetHarness({ onCustomerPricingChange() {} })
  assert.equal(h.nodes().filter(n => n.props?.role === 'tab').length, 2)
  h.tab('Kalkyl').props.onClick(); h.render()
  const billing = h.find(n => n.type === 'ActionCaseCustomerPricing')
  assert.equal(billing.props.blocked, false)
  assert.ok(h.nodes().findIndex(n => n.type === 'table') < h.nodes().findIndex(n => n.type === 'ActionCaseCustomerPricing'))
  h.props.calculation = { states: { line: { edit: { itemId: 'test' }, status: 'pending' } } }
  h.render(); assert.equal(h.find(n => n.type === 'ActionCaseCustomerPricing').props.blocked, true)
  h.props.calculation = undefined
  billing.props.onDraftDirty(true); h.render()
  assert.equal(h.tab('Omfattning').props.disabled, true)
  h.pointerDown(); h.clickBackdrop()
  assert.equal(h.result.closes, 0); assert.equal(h.result.confirmations, 1)
})

test('only a complete backdrop click closes, not clicks or selections that start inside', () => {
  const h = sheetHarness()
  h.pointerDown(true); h.clickBackdrop(true)
  h.pointerDown(true); h.clickBackdrop()
  h.pointerDown(); h.clickBackdrop(true)
  h.pointerDown(); h.pointerCancel(); h.clickBackdrop()
  h.clickBackdrop()
  assert.equal(h.result.closes, 0)
  h.pointerDown(); h.clickBackdrop()
  assert.equal(h.result.closes, 1)
})

test('pending mutations block backdrop close and switching tabs', () => {
  const h = sheetHarness({ busy: true })
  h.pointerDown(); h.clickBackdrop()
  h.tab('Kalkyl').props.onClick(); h.render()
  assert.equal(h.result.closes, 0)
  assert.equal(h.result.flushes, 0)
  assert.equal(h.tab('Omfattning').props['aria-selected'], true)
  assert.equal(h.tab('Kalkyl').props.disabled, true)
})

test('backdrop, Escape and close button preserve the unsaved calculation confirmation', () => {
  const h = sheetHarness({ initialCostLineId: 'cost' })
  h.props.item.lumpSum = {internalCost:1,customerPrice:2,verified:false,vatRate:25}; h.render()
  h.find((node) => node.type === 'ActionCaseLumpSumEditor').props.onDirty(true); h.render()
  assert.equal(h.tab('Omfattning').props.disabled, true)
  h.pointerDown(); h.clickBackdrop()
  h.find((node) => node.props['aria-label'] === 'Stäng åtgärd').props.onClick()
  h.find((node) => node.props.role === 'dialog').props.onKeyDown({ key: 'Escape', preventDefault() {} })
  assert.deepEqual(h.result, { closes: 0, flushes: 0, confirmations: 3 })
  h.allowDiscard(); h.pointerDown(); h.clickBackdrop()
  assert.deepEqual(h.result, { closes: 1, flushes: 0, confirmations: 4 })
})

const testLine = (patch={}) => ({id:'line',description:'Puts',category:'other',quantity:1,unit:'paket',unitCost:64000,markupPercent:17.16,verified:false,pricingMethod:'direct',quotes:[],...patch})
const costItem = (lines) => ({id:'item',title:'Invändigt',scope:'Fiktiv omfattning',updatedAt:'2026-10-19T08:00:00.123456Z',status:'pricing_needed',costLines:lines})

test('compact table shows every priced row and one total; completion never changes its customer price', async () => {
  const calls=[],h=sheetHarness({initialCostLineId:'none',item:costItem([testLine()]),onCostAction:async(...args)=>{calls.push(args);return true}})
  assert.equal(h.find(n=>n.type==='table').props['aria-label'],'Kalkylrader')
  assert.equal(h.nodes().filter(n=>n.type==='tfoot').length,1)
  const prices=()=>h.nodes().filter(n=>n.type==='td' && n.props['data-label']==='Kundpris exkl. moms').map(n=>n.props.children.props.children)
  assert.equal(prices()[0].replaceAll('\u00a0',' '),'74 982,40 kr')
  const checkbox=h.find(n=>n.props['aria-label']==='Klar: Puts')
  assert.equal(checkbox.props.disabled,false)
  checkbox.props.onChange({target:{checked:true}})
  await new Promise(resolve=>setImmediate(resolve))
  assert.deepEqual(calls,[['set_cost_line_complete',{costLineId:'line',complete:true,expectedUpdatedAt:h.props.item.updatedAt}]])
  h.props.item.costLines[0].verified=true; h.render()
  assert.equal(prices()[0].replaceAll('\u00a0',' '),'74 982,40 kr')
  assert.equal(h.find(n=>n.props['aria-label']==='Klar: Puts').props.checked,true)
})

test('Klar remains separate from bulk selection, actual missing amounts and quote-derived completion', () => {
  const h=sheetHarness({initialCostLineId:'none',item:costItem([testLine(),testLine({id:'missing',description:'Saknat pris',unitCost:null}),testLine({id:'quote',description:'UE',category:'own_labor',pricingMethod:'quotes'}),testLine({id:'covered',description:'Material i offert',category:'material',coveredByQuoteId:'quote'})])})
  assert.equal(h.nodes().filter(n=>n.type==='input' && n.props.name==='costLineSelection').length,0)
  assert.equal(h.find(n=>n.props['aria-label']==='Klar: Puts').props.disabled,false)
  assert.equal(h.find(n=>n.props['aria-label']==='Klar: Saknat pris').props.disabled,true)
  assert.equal(h.find(n=>n.props['aria-label']==='Klar: UE').props.disabled,true)
  assert.equal(h.find(n=>n.props['aria-label']==='Klar: Material i offert').props.disabled,true)
  assert.equal(h.find(n=>n.props['aria-label']==='Klar: Material i offert').props.checked,true)
  h.find(n=>n.type==='button' && Array.isArray(n.props.children) && n.props.children.includes('Markera rader')).props.onClick(); h.render()
  const selection=h.find(n=>n.props['aria-label']==='Markera alla synliga kalkylrader')
  selection.props.onChange({target:{checked:true}}); h.render()
  assert.equal(h.find(n=>n.props['aria-label']==='Klar: Puts').props.checked,false)
  assert.equal(h.find(n=>n.props['aria-label']==='Markera Puts').props.checked,true)
})

test('the accessible row name opens details without a false dirty warning', () => {
  const h=sheetHarness({initialCostLineId:'none',item:costItem([testLine()])})
  h.find(n=>n.props['aria-label']==='Redigera Puts').props.onClick(); h.render()
  assert.ok(h.find(n=>typeof n.type==='function' && n.type.name==='CostLineForm'))
  assert.equal(h.find(n=>n.props['aria-label']==='Klar: Puts').props.disabled,true)
  assert.equal(h.tab('Omfattning').props.disabled,false)
  h.find(n=>typeof n.type==='function' && n.type.name==='CostLineForm').props.onDirty(true); h.render()
  assert.equal(h.tab('Omfattning').props.disabled,true)
  h.pointerDown();h.clickBackdrop()
  assert.equal(h.result.confirmations,1)
  assert.equal(h.result.closes,0)
})

test('incomplete rows retain a preliminary cost and customer sum, including genuine zero-priced products', () => {
  const h = sheetHarness({ initialCostLineId: 'none', item: costItem([
    testLine({ quantity: 10, unitCost: 500, markupPercent: 20 }),
    testLine({ id: 'free', description: 'Gratis material', quantity: 1, unitCost: 0 }),
    testLine({ id: 'unknown', quantity: null, unitCost: 0 }),
  ]) })
  const footer = h.find(n => n.type === 'tfoot')
  assert.equal(footer.props.children.props.children[0].props.children, 'Preliminär summa')
  assert.equal(footer.props.children.props.children[1].props.children.props.children.replaceAll('\u00a0', ' '), '5 000,00 kr')
  assert.equal(footer.props.children.props.children[3].props.children.props.children.replaceAll('\u00a0', ' '), '6 000,00 kr')
  assert.equal(h.find(n => n.type === 'table').props['aria-describedby'], 'sheet-cost-warning')
  const warning = h.find(n => n.props.id === 'sheet-cost-warning')
  assert.ok(warning.props.children.includes('1 rad saknar mängd'))
  assert.equal(h.find(n => n.props['aria-label'] === 'Klar: Gratis material').props.disabled, false)
  assert.equal(h.props.item.costLines[2].quantity, null, 'Display never fills in a missing quantity')
  h.props.item.costLines[2].quantity = 1
  h.render()
  assert.equal(h.find(n => n.type === 'tfoot').props.children.props.children[0].props.children, 'Summa')
  assert.equal(h.nodes().some(n => n.props.id === 'sheet-cost-warning'), false)
})

test('an entirely unknown calculation explicitly labels its zero display as preliminary', () => {
  const h = sheetHarness({ initialCostLineId: 'none', item: costItem([testLine({ quantity: null, unitCost: null })]) })
  assert.equal(h.find(n => n.type === 'tfoot').props.children.props.children[1].props.children.props.children, '0,00\u00a0kr')
  assert.ok(h.find(n => n.props.id === 'sheet-cost-warning').props.children.includes('Inga rader kan räknas ut ännu.'))
})

test('successful transition away from a lump sum leaves Add row enabled', async () => {
  let h
  h = sheetHarness({ initialCostLineId: 'none', item: { ...costItem([testLine()]), lumpSumAvailable: true, lumpSum: { customerPrice: 5000, internalCost: null, vatRate: 25, verified: false } }, onSave: async payload => { h.props.item.lumpSum = payload.lumpSum; return true } })
  h.find(n => n.type === 'ActionCaseLumpSumEditor').props.onDirty(true)
  h.render()
  await h.find(n => n.type === 'ActionCaseLumpSumEditor').props.onSave(null)
  h.render()
  assert.equal(h.find(n => n.type === 'button' && n.props.children?.includes?.('Lägg till rad')).props.disabled, false)
})

test('purchase list receives only selected products and no mutation callbacks', () => {
  const calls = [], h = sheetHarness({ initialCostLineId: 'none', projectTitle: 'Testprojekt', deliveryAddress: 'Testgatan 1',
    item: costItem([testLine({ category: 'material', description: 'Isolering' }), testLine({ id: 'work', category: 'own_labor', description: 'Montering' })]),
    onCostAction: (...args) => calls.push(args), onSave: (...args) => calls.push(args),
  })
  assert.equal(h.nodes().some(n => n.type === 'ActionCasePurchaseList'), false)
  h.find(n => n.type === 'button' && n.props.children?.includes?.('Markera rader')).props.onClick(); h.render()
  const printButton = () => h.find(n => n.type === 'button' && n.props.children?.includes?.('Beställningslista ('))
  assert.equal(printButton().props.disabled, true)
  h.find(n => n.props['aria-label'] === 'Markera Montering').props.onChange({ target: { checked: true } }); h.render()
  assert.equal(printButton().props.disabled, true, 'Work alone cannot create a material list')
  h.find(n => n.props['aria-label'] === 'Markera Isolering').props.onChange({ target: { checked: true } }); h.render()
  assert.equal(printButton().props.disabled, false)
  printButton().props.onClick(); h.render()
  const list = h.find(n => n.type === 'ActionCasePurchaseList')
  assert.deepEqual(list.props.lines.map(line => line.id), ['line'])
  assert.equal(list.props.projectTitle, 'Testprojekt')
  assert.equal(list.props.deliveryAddress, 'Testgatan 1')
  assert.deepEqual(Object.keys(list.props).sort(), ['lines', 'projectTitle', 'workTitle', 'deliveryAddress', 'onClose'].sort())
  list.props.onClose(); h.render()
  assert.equal(h.nodes().some(n => n.type === 'ActionCasePurchaseList'), false)
  assert.deepEqual(calls, [])
})

test('purchase action cannot bypass a pending row edit', () => {
  const h = sheetHarness({ initialCostLineId: 'none', item: costItem([testLine({ category: 'material' })]) })
  h.find(n => n.type === 'button' && n.props.children?.includes?.('Markera rader')).props.onClick(); h.render()
  h.find(n => n.props['aria-label'] === 'Markera Puts').props.onChange({ target: { checked: true } }); h.render()
  h.find(n => n.props['aria-label'] === 'Redigera Puts').props.onClick(); h.render()
  h.find(n=>typeof n.type==='function' && n.type.name==='CostLineForm').props.onDirty(true); h.render()
  const button = h.find(n => n.type === 'button' && n.props.children?.includes?.('Beställningslista ('))
  assert.equal(button.props.disabled, true)
  button.props.onClick(); h.render()
  assert.equal(h.nodes().some(n => n.type === 'ActionCasePurchaseList'), false)
})

test('the entire row opens and closes, but controls do not toggle the row', () => {
  const calls=[], h=sheetHarness({initialCostLineId:'none',item:costItem([testLine()]),onCostAction:(...args)=>calls.push(args)})
  const name=()=>h.find(n=>n.props['aria-label']==='Redigera Puts')
  const row=()=>h.find(n=>n.type==='tr' && n.props['data-toggle-row'])
  row().props.onClick({target:{closest:()=>({})}}); h.render(); assert.equal(name().props['aria-expanded'],false)
  row().props.onClick({target:{closest:()=>null}}); h.render()
  const heading=h.find(n=>n.type==='button' && n.props.children?.includes?.('Redigera kalkylrad'))
  assert.equal(heading.props['aria-controls'],name().props['aria-controls'])
  heading.props.onClick(); h.render(); assert.equal(name().props['aria-expanded'],false)
  name().props.onClick(); h.render(); row().props.onClick({target:{closest:()=>null}}); h.render()
  assert.equal(name().props['aria-expanded'],false)
  assert.equal(h.nodes().some(n=>n.type==='icon:Pencil'),false)
  assert.equal(h.result.confirmations,0); assert.deepEqual(calls,[])
  assert.doesNotMatch(source,/Stäng rad|Stäng detaljer/)
})

test('supplier quotes expand independently and retain the direct editor', () => {
  const h=sheetHarness({initialCostLineId:'none',item:costItem([testLine({category:'own_labor'})])})
  h.find(n=>n.props['aria-label']==='Redigera Puts').props.onClick();h.render()
  const quotes=()=>h.find(n=>n.type==='button'&&n.props.children?.includes?.('Leverantörsofferter'))
  quotes().props.onClick();h.render()
  assert.equal(h.find(n=>n.type==='ActionCaseWorkQuotes').props.offersOnly,true)
  assert.ok(h.find(n=>typeof n.type==='function'&&n.type.name==='CostLineForm'))
  quotes().props.onClick();h.render()
  assert.equal(h.nodes().some(n=>n.type==='ActionCaseWorkQuotes'),false)
  assert.ok(h.find(n=>typeof n.type==='function'&&n.type.name==='CostLineForm'))
  assert.equal(h.find(n=>n.props['aria-label']==='Redigera Puts').props['aria-expanded'],true)
})

test('initial quote deep link stays open when supplier details collapse', () => {
  const h=sheetHarness({initialCostLineId:'line',item:costItem([testLine({category:'subcontractor',pricingMethod:'quotes'})])})
  h.find(n=>n.type==='button'&&n.props.children?.includes?.('Leverantörsofferter')).props.onClick();h.render()
  assert.equal(h.find(n=>n.props['aria-label']==='Redigera Puts').props['aria-expanded'],true)
  assert.equal(h.nodes().some(n=>n.type==='ActionCaseWorkQuotes'),false)
})

test('manual dirty rows require confirmation; an unsaved quote cannot be collapsed away', () => {
  const h=sheetHarness({initialCostLineId:'none',item:costItem([testLine({category:'own_labor'})])})
  h.find(n=>n.props['aria-label']==='Redigera Puts').props.onClick();h.render()
  h.find(n=>typeof n.type==='function'&&n.type.name==='CostLineForm').props.onDirty(true);h.render()
  const pencil=()=>h.find(n=>n.props['aria-label']==='Redigera Puts')
  pencil().props.onClick();h.render();assert.equal(pencil().props['aria-expanded'],true)
  assert.equal(h.result.confirmations,1)
  h.allowDiscard();pencil().props.onClick();h.render();assert.equal(pencil().props['aria-expanded'],false)
  pencil().props.onClick();h.render()
  h.find(n=>n.type==='button'&&n.props.children?.includes?.('Leverantörsofferter')).props.onClick();h.render()
  h.find(n=>n.type==='ActionCaseWorkQuotes').props.onEditing(true);h.render()
  assert.equal(pencil().props.disabled,true)
  assert.equal(h.find(n=>n.type==='button'&&n.props.children?.includes?.('Leverantörsofferter')).props.disabled,true)
  pencil().props.onClick();h.render();assert.equal(pencil().props['aria-expanded'],true)
})

test('row header carries autosave feedback and confirmed deletion; errors remain available when collapsed', () => {
  const removed=[],retried=[],entry={edit:{key:'line:line',itemId:'item',operation:'line',data:{}},status:'error',error:'Testfel'}
  const h=sheetHarness({initialCostLineId:'line',item:costItem([testLine()]),calculation:{states:{'line:line':entry},retry:key=>retried.push(key),removeLine:(...args)=>removed.push(args)}})
  const status=h.find(n=>n.type==='CalculationSaveStatus'&&n.props.entry===entry)
  assert.ok(h.find(n=>n.props.className==='gizmo-cost-row-info').props.children.includes(status))
  const remove=h.find(n=>n.props['aria-label']==='Ta bort rad: Puts')
  remove.props.onClick();h.render();assert.deepEqual(removed,[])
  const confirm=()=>h.find(n=>n.props['aria-label']==='Radera kalkylrad: Puts')
  assert.ok(h.find(n=>n.props.className==='gizmo-cost-row-delete-controls').props.children.includes(confirm()))
  h.pointerDown(); h.clickBackdrop(); h.render(); assert.deepEqual(removed,[]); assert.equal(h.result.closes,0)
  assert.equal(h.nodes().some(n=>n.props['aria-label']==='Radera kalkylrad: Puts'),false)
  h.find(n=>n.props['aria-label']==='Redigera Puts').props.onClick();h.render()
  h.find(n=>n.type==='CalculationSaveStatus' && n.props.compact).props.onRetry();assert.deepEqual(retried,['line:line'])
  h.find(n=>n.props['aria-label']==='Redigera Puts').props.onClick();h.render()
  h.find(n=>n.props['aria-label']==='Ta bort rad: Puts').props.onClick();h.render()
  confirm().props.onClick();h.render()
  assert.deepEqual(removed,[['item','line',h.props.item.updatedAt]])
})

test('compact rows put missing data in its own cells and do not render a saved badge', () => {
  const entry = { edit: { key: 'line:line', itemId: 'item', operation: 'line', data: {} }, status: 'saved' }
  const title = 'Ett långt kalkylradsnamn som fortfarande kan läsas i sin helhet'
  const h = sheetHarness({ initialTab: 'cost', item: costItem([testLine({ description: title, quantity: null, unitCost: null })]), calculation: { states: { 'line:line': entry } } })
  assert.equal(h.find(n => n.props.className === 'gizmo-cost-name-toggle').props.title, title)
  assert.equal(h.find(n => n.props['data-label'] === 'Mängd / enhet').props.children.props.children, 'Mängd saknas')
  assert.equal(h.find(n => n.props['data-label'] === 'Kostnad exkl. moms').props.children.props.children[0], 'Pris saknas')
  assert.equal(h.nodes().some(n => n.type === 'CalculationSaveStatus'), false)
})

test('changing a cost type stays local while saving and restores the checkbox after failure', async () => {
  const calls = []
  const pending = new Map()
  const h = sheetHarness({ initialTab: 'cost', item: { ...costItem([testLine({ category: 'own_labor' })]), materialPriceReady: false, wasteSolutionReady: false },
    onReadinessChange: (field, value) => { calls.push([field, value]); return new Promise(resolve => pending.set(field, resolve)) } })
  h.find(n => n.type === 'button' && n.props.children?.includes?.('Kostnadsslag')).props.onClick(); h.render()
  const checkbox = title => h.find(n => n.type === 'label' && n.props.children?.includes?.(title)).props.children[0]
  const material = () => checkbox('Material'), waste = () => checkbox('Övrigt')
  material().props.onChange({ target: { checked: true } }); h.render()
  assert.deepEqual(calls, [['materialPriceReady', true]])
  assert.equal(material().props.checked, true)
  assert.equal(material().props.disabled, true)
  assert.equal(waste().props.disabled, false)
  assert.equal(h.find(n => n.type === 'fieldset' && n.props.className?.includes('gizmo-cost-readiness')).props.disabled, false)
  waste().props.onChange({ target: { checked: true } }); h.render()
  assert.deepEqual(calls, [['materialPriceReady', true], ['wasteSolutionReady', true]])
  assert.equal(h.find(n => n.props['aria-label'] === 'Stäng åtgärd').props.disabled, false)
  assert.equal(h.tab('Omfattning').props.disabled, false)
  pending.get('materialPriceReady')(false); await new Promise(resolve => setImmediate(resolve)); h.render()
  assert.equal(material().props.checked, false)
  assert.equal(waste().props.checked, true)
  assert.equal(waste().props.disabled, true)
  assert.match(h.find(n => n.props.role === 'alert' && n.props.className?.includes('gizmo-cost-readiness')).props.children.join(''), /Kunde inte spara: Material/)
  pending.get('wasteSolutionReady')(true); await new Promise(resolve => setImmediate(resolve)); h.render()
  assert.equal(waste().props.disabled, false)
})

test('locked contract moments are read-only but keep help, material selection and purchase printing available',async()=>{
  const calls=[], changes=[]
  const h=sheetHarness({item:{...costItem([testLine({category:'material'})]),contractWork:{revision:3,locked:true,version:1,differences:['scopeExclusions'],price:{editable:true,split:'combined',amountOre:10000,labourOre:null,materialOre:null}}},
    onDelete:async()=>{calls.push('delete');return true},onScopeChange:draft=>changes.push(draft),onCostAction:async(...args)=>{calls.push(args);return true}})
  assert.equal(h.find(n=>n.type==='fieldset').props.disabled,true)
  h.find(n=>n.type==='textarea').props.onChange({target:{value:'Unsafe'}})
  assert.deepEqual(changes,[])
  assert.equal(h.find(n=>n.props['aria-label']==='Ta bort åtgärd').props.disabled,true)
  h.tab('Kalkyl').props.onClick();h.render()
  const show=h.find(n=>n.props['aria-label']==='Visa Puts')
  assert.equal(show.props.disabled,false);show.props.onClick();h.render()
  const readonly=h.find(n=>typeof n.type==='function'&&n.type.name==='CostLineForm')
  assert.equal(readonly.props.readOnly,true);assert.equal(readonly.props.auto,undefined);assert.equal(readonly.props.onDirty,undefined)
  await readonly.props.onSave({unitCost:1})
  assert.deepEqual(calls,[])
  h.find(n=>n.props['aria-label']==='Visa Puts').props.onClick();h.render()
  const done=h.find(n=>n.props['aria-label']==='Klar: Puts');assert.equal(done.props.disabled,true)
  done.props.onChange({target:{checked:true}})
  assert.equal(h.find(n=>n.type==='button'&&n.props.children?.includes?.('Lägg till rad')).props.disabled,true)
  assert.ok(h.find(n=>n.type==='ActionCaseCostHelp'))
  h.find(n=>n.type==='button'&&n.props.children?.includes?.('Markera rader')).props.onClick();h.render()
  h.find(n=>n.props['aria-label']==='Markera Puts').props.onChange({target:{checked:true}});h.render()
  const print=h.find(n=>n.type==='button'&&n.props.children?.includes?.('Beställningslista ('))
  assert.equal(print.props.disabled,false);print.props.onClick();h.render()
  assert.ok(h.find(n=>n.type==='ActionCasePurchaseList'))
  await new Promise(resolve=>setImmediate(resolve))
  assert.deepEqual(calls,[])
})
