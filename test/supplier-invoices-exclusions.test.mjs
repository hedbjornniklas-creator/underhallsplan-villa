import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeSupplierInvoiceDraft, invoiceUnallocatedOre, getProjectInvoiceEconomy } from '../src/lib/supplier-invoices/domain.ts'
import { projectInvoiceForm, parseProjectInvoice, projectInvoiceWholeAmount } from '../src/lib/supplier-invoices/projectDistribution.ts'
import { projectInvoiceDistribution } from '../src/lib/supplier-invoices/listView.ts'
import { billingSourceContext } from '../src/lib/action-cases/billingFlowSources.ts'
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, project = id(1), other = id(2)
const invoice = () => ({ id: id(3), revision: 1, supplierName: 'Test AB', supplierOrgNumber: '', invoiceNumber: 'TEST-1', invoiceDate: '2026-11-30', dueDate: '', documentKind: 'invoice', creditReferenceInvoiceId: null, currency: 'SEK', netAmountOre: 1000000, vatAmountOre: 250000, approvalStatus: 'registered', paymentStatus: 'unpaid', paidOn: null, notes: '', sourceText: '', allocations: [{ id: id(4), caseId: project, itemId: id(5), category: 'material', description: '', amountOre: 1000000 }] })
test('whole-project exclusion changes only project cost, not original net, VAT or supplier identity', () => {
  const original = invoice(), form = projectInvoiceForm(original, project)
  form.excluded = '2500'; form.exclusionDescription = 'Borrmaskin till företaget'
  form.rows[0].amount = projectInvoiceWholeAmount(form, project)
  const saved = parseProjectInvoice(form, project)
  assert.equal(saved.allocations[0].amountOre, 750000)
  assert.deepEqual(saved.projectExclusions, [{ caseId: project, amountOre: 250000, description: 'Borrmaskin till företaget' }])
  assert.equal(saved.netAmountOre, original.netAmountOre); assert.equal(saved.vatAmountOre, original.vatAmountOre)
  assert.equal(invoiceUnallocatedOre(saved), 0)
  const reopened = projectInvoiceForm(saved, project)
  assert.equal(reopened.excluded, '2500'); assert.equal(reopened.rows[0].amount, '7500')
  assert.deepEqual(parseProjectInvoice(reopened, project), saved)
  const economy = getProjectInvoiceEconomy({ id: project, items: [{ id: id(5), title: 'Test', estimatedCost: 10000, status: 'active' }] }, [saved])
  assert.equal(economy.actualCostOre, 750000)
  const sources = billingSourceContext({ caseId: project, choices: [], invoices: [{ id: id(3), revision: 1, body: saved, hasOriginal: true }] }, id(9)).suppliers
  assert.equal(sources.length, 1); assert.equal(sources[0].netOre, 750000)
})
test('full exclusion remains attached to the project but produces no customer-billing source', () => {
  const form = projectInvoiceForm(invoice(), project)
  form.excluded = '10000'; form.exclusionDescription = 'Fel projekt'; form.rows[0].amount = projectInvoiceWholeAmount(form, project)
  const saved = parseProjectInvoice(form, project)
  assert.deepEqual(saved.allocations, [])
  assert.equal(projectInvoiceDistribution(saved, project).status, 'excluded')
  const reopened = projectInvoiceForm(saved, project)
  assert.equal(reopened.rows[0].amount, '0'); assert.deepEqual(parseProjectInvoice(reopened, project), saved)
  assert.deepEqual(billingSourceContext({ caseId: project, invoices: [{ id: id(3), revision: 1, body: saved }] }, id(9)).suppliers, [])
})
test('other-project allocations and exclusions are preserved and split totals must reconcile', () => {
  const original = invoice()
  original.allocations[0].amountOre = 500000
  original.allocations.push({ ...original.allocations[0], id: id(6), caseId: other, amountOre: 400000 })
  original.projectExclusions = [{ caseId: other, amountOre: 100000, description: 'Annat inköp' }]
  const form = projectInvoiceForm(original, project)
  form.excluded = '2000'; form.exclusionDescription = 'Avser annat än projektet'
  form.rows[0].amount = projectInvoiceWholeAmount(form, project)
  const saved = parseProjectInvoice(form, project)
  assert.equal(saved.allocations[0].amountOre, 300000)
  assert.deepEqual(saved.allocations[1], original.allocations[1])
  assert.deepEqual(saved.projectExclusions[0], original.projectExclusions[0])
  form.distribution = 'split'; form.rows[0].amount = '1000'
  assert.throws(() => parseProjectInvoice(form, project), /ALLOCATION_INVALID/)
  form.rows[0].amount = '4000'
  assert.throws(() => parseProjectInvoice(form, project), /INVALID/)
})
test('exclusion validation rejects invalid money, duplicates, missing reason and totals above invoice', () => {
  const draft = invoice(); draft.allocations[0].amountOre = 750000
  const entry = { caseId: project, amountOre: 250000, description: 'Verktyg' }
  for (const patch of [{ amountOre: -1 }, { amountOre: 0 }, { amountOre: 0.1 }, { amountOre: 250001 }, { caseId: 'bad' }, { description: '' }, { extra: true }]) {
    assert.throws(() => normalizeSupplierInvoiceDraft({ ...draft, projectExclusions: [{ ...entry, ...patch }] }), /INVALID/)
  }
  assert.throws(() => normalizeSupplierInvoiceDraft({ ...draft, projectExclusions: [entry, entry] }), /INVALID/)
  const legacy = normalizeSupplierInvoiceDraft(invoice())
  assert.equal('projectExclusions' in legacy, false, 'opening legacy data adds no field')
  const credit = normalizeSupplierInvoiceDraft({ ...draft, documentKind: 'credit', projectExclusions: [entry] })
  assert.equal(invoiceUnallocatedOre(credit), 0)
})
