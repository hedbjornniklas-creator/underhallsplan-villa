import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DEFAULT_INVOICE_LIST_VIEW, invoiceTargetKind, projectInvoiceDistribution, projectInvoiceGivenNumber, projectInvoiceHasOriginal, projectInvoiceTargetLabel, readInvoiceListView, sortProjectInvoices } from '../src/lib/supplier-invoices/listView.ts'

const allocation = (amountOre, itemId = null, changeId = null, caseId = 'project') => ({ caseId, amountOre, itemId, changeId })
const invoice = (id, patch = {}) => ({ id, supplierName: 'Leverantör', invoiceNumber: id, invoiceDate: '2026-11-30', createdAt: '2026-11-30T08:00:00Z', updatedAt: '2026-11-30T08:00:00Z', approvalStatus: 'registered', documentKind: 'invoice', allocations: [allocation(10000)], ...patch })
const sort = (rows, field = 'date', direction = 'desc', targets = []) => sortProjectInvoices(rows, { ...DEFAULT_INVOICE_LIST_VIEW, field, direction }, 'project', targets)

test('project distribution is derived from cost targets, not review, billing or another project', () => {
  assert.equal(projectInvoiceDistribution(invoice('a'), 'project').status, 'unassigned')
  assert.equal(projectInvoiceDistribution(invoice('a', { approvalStatus: 'approved' }), 'project').status, 'unassigned')
  const partial = invoice('a', { allocations: [allocation(6000, 'item'), allocation(4000), allocation(5000, 'foreign', null, 'other')] })
  assert.deepEqual(projectInvoiceDistribution(partial, 'project'), { status: 'partial', totalOre: 10000, assignedOre: 6000, remainingOre: 4000 })
  for (const patch of [{ itemId: 'moment' }, { changeId: 'choice' }]) {
    const assigned = invoice('a', { allocations: [{ ...allocation(10000), ...patch, customerBilling: { version: 1, mode: 'none' } }, allocation(5000, null, null, 'other')] })
    assert.equal(projectInvoiceDistribution(assigned, 'project').status, 'assigned')
  }
  assert.equal(projectInvoiceDistribution(invoice('zero', { allocations: [allocation(0)] }), 'project').status, 'unassigned')
  assert.equal(projectInvoiceDistribution(invoice('zero', { allocations: [allocation(0, 'item')] }), 'project').status, 'assigned')
})

test('credits have the same distribution status but negative sortable cost', () => {
  const rows = [invoice('debit'), invoice('credit', { documentKind: 'credit', allocations: [allocation(5000, 'item')] })]
  assert.deepEqual(sort(rows, 'amount', 'asc').map(i => i.id), ['credit', 'debit'])
  assert.equal(projectInvoiceDistribution(rows[1], 'project').status, 'assigned')
})

test('stable default order follows invoice date and creation identity, never save time or provider order', () => {
  const a = invoice('a'), b = invoice('b'), c = invoice('c', { invoiceDate: '2026-11-29' })
  const before = structuredClone([b, c, a])
  assert.deepEqual(sort([b, c, a]).map(i => i.id), ['a', 'b', 'c'])
  a.updatedAt = '2099-01-01T00:00:00Z'; a.notes = 'Saved edit'
  assert.deepEqual(sort([c, a, b]).map(i => i.id), ['a', 'b', 'c'])
  assert.deepEqual([b, c], [before[0], before[1]], 'sort does not mutate source objects')
})

test('columns sort both ways, numbers naturally, Swedish names correctly and incomplete allocations first', () => {
  const rows = [invoice('10', { supplierName: 'Ö Bygg', allocations: [allocation(1000, 'a')] }), invoice('2', { supplierName: 'Å Bygg', allocations: [allocation(500, 'a'), allocation(500)] }), invoice('1', { supplierName: 'A Bygg' })]
  assert.deepEqual(sort(rows, 'number', 'asc').map(i => i.id), ['1', '2', '10'])
  assert.deepEqual(sort(rows, 'number', 'desc').map(i => i.id), ['10', '2', '1'])
  assert.deepEqual(sort(rows, 'supplier', 'asc').map(i => i.id), ['1', '2', '10'])
  assert.deepEqual(sort(rows, 'distribution', 'asc').map(i => i.id), ['1', '2', '10'])
  const targets = [{ id: 'a', kind: 'choice', title: 'Geotekniskt utlåtande' }]
  assert.equal(projectInvoiceTargetLabel(rows[0], 'project', targets), 'Val/tillval · Geotekniskt utlåtande')
  const compatible = [{ ...targets[0], kind: 'change', planningKind: 'option' }]
  assert.equal(invoiceTargetKind(compatible[0]), 'choice')
  assert.equal(projectInvoiceTargetLabel(rows[0], 'project', compatible), 'Val/tillval · Geotekniskt utlåtande')
})

test('preferences are presentation-only, validated, and navigation and paging follow the sorted list', () => {
  assert.deepEqual(readInvoiceListView(null), DEFAULT_INVOICE_LIST_VIEW)
  assert.deepEqual(readInvoiceListView({ field: 'updatedAt', direction: 'other', pageSize: 100000 }), DEFAULT_INVOICE_LIST_VIEW)
  assert.deepEqual(readInvoiceListView({ field: 'supplier', direction: 'asc', pageSize: 100 }), { field: 'supplier', direction: 'asc', pageSize: 100 })
  const component = readFileSync('src/components/tasks/ProjectSupplierInvoices.tsx', 'utf8')
  assert.match(component, /sortProjectInvoices/); assert.match(component, /aria-sort=/)
  assert.match(component, /listView.pageSize/); assert.match(component, /previous: list\[invoiceIndex - 1\]/)
  assert.match(component, /Kvar att fördela/)
  assert.match(readFileSync('src/components/tasks/SupplierInvoicePanel.tsx', 'utf8'), /Granskning/)
  const css = readFileSync('src/components/tasks/supplier-invoice-register.css', 'utf8')
  assert.match(component, /className="sir-table"/)
  assert.match(css, /\.sir-table td \{[^}]*height: 37px/)
})

test('only an attached file or a completed archive for the same invoice counts as original', () => {
  const imports = { a: { givenNumber: '1731', original: true }, b: { givenNumber: '1720', original: false } }
  const first = invoice('a', { source: 'fortnox', attachments: [] })
  const second = invoice('b', { source: 'fortnox', attachments: [] })
  assert.equal(projectInvoiceHasOriginal(first, imports), true)
  assert.equal(projectInvoiceHasOriginal(second, imports), false)
  assert.equal(projectInvoiceHasOriginal(first, undefined), false)
  assert.equal(projectInvoiceHasOriginal(invoice('c', { attachments: [{}] }), imports), true)
  assert.equal(projectInvoiceGivenNumber(first, imports), '1731')
  assert.equal(projectInvoiceGivenNumber(invoice('c'), imports), '')
  assert.deepEqual(sortProjectInvoices([first, second], { field: 'given', direction: 'asc' }, 'project', [], undefined, imports), [second, first])
})
test('all reserved bases require their own Fortnox confirmation in the right project', async () => {
  const { projectInvoiceWorkStatus, confirmedBillingWork } = await import('../src/lib/supplier-invoices/listView.ts')
  const row = invoice('one', { approvalStatus: 'approved', allocations: [allocation(10000, 'item', null, 'case')] })
  const bases = ['a','b'].map(id => ({ id, reserved: true, linkedDraft: true }))
  const progress = { hasReserved: true, rows: { cost: { status: 'reserved' } }, bases }
  const work = { one: { revision: 1, projects: { case: 'reserved' }, drafts: { case: ['a','b'] } } }
  for (const [ids, expected] of [[[], 'reserved'], [['case:a','other:b'], 'reserved'], [['case:a','case:b'], 'done']]) {
    const checks = new Set(ids)
    assert.equal(projectInvoiceWorkStatus(row, 'case', progress, checks).key, expected)
    assert.equal(confirmedBillingWork(work, checks).one.projects.case, expected)
  }
  assert.equal(work.one.projects.case, 'reserved')
  assert.equal(projectInvoiceWorkStatus(row, 'case', { ...progress, rows: { cost: { hasAvailable: true } } }, new Set(['case:a','case:b'])).key, 'ready')
})
test('customer billing sorts by handling state without changing the invoices or saved amounts', () => {
  const invoices = ['3', '1', '2'].map(id => invoice(id, { approvalStatus: 'approved', allocations: [allocation(10000, 'item', null, 'case')] }))
  const before = structuredClone(invoices)
  const progress = { '1': { status: 'invoiced', rows: { a: { status: 'invoiced' } } },
    '2': { status: 'reserved', hasReserved: true, rows: { b: { status: 'reserved' } } },
    '3': { status: 'unhandled', rows: { c: { status: 'unhandled' } } } }
  assert.deepEqual(sortProjectInvoices(invoices, { field: 'billing', direction: 'asc', pageSize: 50 }, 'case', [], progress).map(i => i.id), ['3', '2', '1'])
  assert.deepEqual(sortProjectInvoices(invoices, { field: 'billing', direction: 'desc', pageSize: 50 }, 'case', [], progress).map(i => i.id), ['1', '2', '3'])
  assert.equal(readInvoiceListView({ field: 'billing' }).field, 'billing')
  assert.deepEqual(invoices, before)
})
