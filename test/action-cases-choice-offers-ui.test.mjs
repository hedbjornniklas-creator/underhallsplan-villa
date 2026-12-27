import { withLegacyCustomerPresentation } from './helpers/legacy-customer-presentation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import * as jsx from 'react/jsx-runtime'
import { renderToStaticMarkup } from 'react-dom/server'
import * as pricing from '../src/lib/action-cases/contractPricing.ts'
import { choiceOfferForEditing, choiceOfferIssues, choiceUsesPriceRows } from '../src/lib/action-cases/choiceOffer.ts'
import { money } from '../src/lib/action-cases/customerOffers.ts'
const code = ts.transpileModule(readFileSync(new URL('../src/components/tasks/CustomerChoicePriceTime.tsx', import.meta.url), 'utf8'), { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
const mod = { exports: {} }
const deps = { 'react/jsx-runtime': jsx, '@/lib/action-cases/choiceOffer': { choiceUsesPriceRows }, 'lucide-react': { Plus: () => null, Trash2: () => null }, '@/lib/action-cases/contractPricing': pricing, '@/lib/action-cases/customerOffers': { money }, './CustomerOfferPriceInput': { default: () => null } }
new Function('require', 'module', 'exports', code)(withLegacyCustomerPresentation(name => { assert.ok(name in deps, name); return deps[name] }), mod, mod.exports)
test('legacy calculated customer prices can select priced rows without first changing another field', () => {
  const base = choiceOfferForEditing({ budgetOre: 10000 })
  for (const priceSource of ['calculation', 'manual']) {
    const html = renderToStaticMarkup(jsx.jsx(mod.exports.default, { value: { ...base, priceSource }, onChange() {} }))
    const option = html.match(/<option[^>]*value="priced"[^>]*>/)?.[0]
    assert.ok(option)
    assert.equal(option.includes('disabled'), priceSource === 'manual')
  }
})

test('a total-only lump sum hides unused rows and keeps them available for other pricing modes', () => {
  const value = choiceOfferForEditing({ budgetOre: 82500000 })
  value.pricing.rows = [{ id: 'one', title: 'Rivning', kind: 'fixed', amountOre: 10000 }, { id: 'two', title: '', kind: 'fixed', amountOre: null }]
  const original = structuredClone(value)
  const render = patch => renderToStaticMarkup(jsx.jsx(mod.exports.default, {
    value: { ...value, pricing: { ...value.pricing, ...patch } }, onChange() {},
  }))
  assert.doesNotMatch(render({}), /Rivning|Lägg till prisrad|Ta bort prisrad/)
  assert.deepEqual(choiceOfferIssues(value), [])
  assert.deepEqual(value, original)
  for (const patch of [{ display: 'unpriced' }, { basis: 'rows' }, { mode: 'mixed' }]) {
    const html = render(patch)
    assert.match(html, /Rivning/)
    assert.match(html, /Lägg till prisrad/)
    assert.match(choiceOfferIssues({ ...value, pricing: { ...value.pricing, ...patch } }).join(), /momentets namn/)
  }
})
