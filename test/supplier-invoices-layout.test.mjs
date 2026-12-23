import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const view = await readFile('src/components/tasks/SupplierInvoicePanel.tsx', 'utf8')
const css = await readFile('src/components/tasks/project-supplier-invoices.css', 'utf8')

test('project invoices use a full-page workspace with form first and original second', () => {
  assert.match(css, /\.psi-panel \{ width: 100%; height: 100dvh/)
  assert.doesNotMatch(view, /className=["']psi-progress(?:["' ])/)
  assert.ok(view.indexOf('<div className="psi-edit">') < view.indexOf('{originalPane}</div>'))
  assert.match(view, /aria-label="Kostnadsfördelning exklusive moms"/)
  assert.match(view, /<Fragment key=\{row.id\}><tr className="psi-allocation"/)
  assert.match(view, /<th scope="col">Kunddebitering<\/th>/)
  assert.match(view, /<td className="psi-billing-cell">\{!placeholder && <SupplierRowBillingSelect/)
  assert.match(view, /<td className="psi-price-cell">\{!placeholder/)
  assert.ok(!view.includes('psi-customer-billing'))
  assert.match(view, /aria-controls=\{`psi-original-\$\{id\}`\}/)
  assert.match(view, /aria-label="Bredd på fakturauppgifter"/)
})

test('presentation controls do not call the invoice edit or save functions', () => {
  assert.match(view, /onClick=\{\(\) => setOriginalOpen\(value => !value\)\}/)
  const resize = view.slice(view.indexOf('className="psi-splitter"'), view.indexOf('{originalPane}</div>'))
  assert.ok(!/autosave\.|edit\(|fetch\(/.test(resize))
  assert.match(view, /useQuestionAutosave<Form>/)
  assert.match(view, /disabled=\{protectedIds.has\(row.id\)\}/)
  assert.match(view, /value=\{row.amount\}\s+disabled=\{protectedIds.has\(row.id\)\}/)
  assert.match(view, /form.rows.filter\(r => r.caseId !== caseId\)/)
  assert.match(css, /@container \(max-width: 550px\)/)
  assert.match(css, /@media\(max-width:600px\)/)
})
