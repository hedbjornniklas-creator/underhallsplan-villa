import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { projectInvoiceRecoveryLabel } from '../src/lib/supplier-invoices/projectDistribution.ts'

test('valid review edits show no reload or discard action while pending or after autosave', () => {
  assert.equal(projectInvoiceRecoveryLabel('', true, true), null)
  assert.equal(projectInvoiceRecoveryLabel('', false, true), null)
})
test('save errors and conflicts retain explicit recovery while invalid drafts have a distinct reset label', () => {
  assert.equal(projectInvoiceRecoveryLabel('Sparfel', true, true), 'Hämta sparad faktura')
  assert.equal(projectInvoiceRecoveryLabel('Nyare version finns', true, false), 'Hämta sparad faktura')
  assert.equal(projectInvoiceRecoveryLabel('', true, false), 'Återställ osparade ändringar')
  assert.equal(projectInvoiceRecoveryLabel('', false, false), null)
})
test('the invoice uses recovery state rather than ordinary dirty state and retains discard confirmation', () => {
  const source = readFileSync('src/components/tasks/ProjectSupplierInvoices.tsx', 'utf8')
  assert.match(source, /projectInvoiceRecoveryLabel\(autosave.error, autosave.dirty, formValid\)/)
  assert.match(source, /\{recoveryLabel && <button/)
  assert.doesNotMatch(source, /\(autosave.error \|\| autosave.dirty\) && <button/)
  assert.match(source, /window.confirm\('Hämta sparad faktura och kasta lokala textändringar\?'/)
})
