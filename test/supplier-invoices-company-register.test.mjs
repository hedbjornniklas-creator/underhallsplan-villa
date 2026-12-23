import test from 'node:test'
import assert from 'node:assert/strict'
import { batchLockReason, companyInvoiceRows, selectCompanyInvoices } from '../src/lib/supplier-invoices/companyRegister.ts'

const project = new Map([['p', 'Testprojekt']])
const allocation = { caseId: 'p', amountOre: 10000, itemId: 'a' }
const work = { one: { revision: 3, projects: { p: 'done', q: 'done' } } }
const invoice = { revision: 3, id: 'one', externalId: '41:123', source: 'fortnox', supplierName: 'Exempel', invoiceNumber: '100',
  netAmountOre: 10000, approvalStatus: 'approved', allocations: [allocation], invoiceDate: '2026-12-01', currency: 'SEK' }
const entry = { id: 'first', externalId: '41:123', givenNumber: '123', invoiceNumber: '100', amountOre: 12500,
  vatAmountOre: 2500, invoiceDate: '2026-12-02', supplierName: 'Exempel', status: 'review', currency: 'SEK' }
const select = (rows, filter, search = '', field = 'date') => selectCompanyInvoices(rows, filter, search, { field, descending: true }, '2026-12-20')

test('a linked invoice has one row, scope is by organization source identity, not supplier label or serial alone', () => {
  const other = { ...entry, id: 'other', externalId: '42:123' }
  const rows = companyInvoiceRows([invoice], [entry, other], project)
  assert.equal(rows.length, 2)
  assert.equal(rows.find(r => r.invoice)?.entry.id, 'first')
  assert.equal(rows.find(r => r.invoice)?.project, '')
  assert.equal(companyInvoiceRows([invoice], [{ ...entry, externalId: undefined, invoiceId: invoice.id }], project).length, 1)
  assert.equal(companyInvoiceRows([invoice], [entry], project, 'p').length, 0)
  assert.equal(companyInvoiceRows([{ ...invoice, source: 'manual' }], [entry], project).length, 2)
})

test('local payment filters never mistake a Fortnox invoice for a local liability', () => {
  const imported = { ...invoice, documentKind: 'invoice', paymentStatus: 'unpaid', dueDate: '2026-12-02' }
  const manual = { ...imported, id: 'manual', externalId: null, source: 'manual' }
  const rows = companyInvoiceRows([imported, manual], [], project)
  assert.equal(select(rows, 'all').length, 2)
  for (const filter of ['unpaid', 'overdue']) assert.deepEqual(select(rows, filter).map(row => row.invoice.id), ['manual'])
})

test('approval, exclusion and actual moment distribution are distinct', () => {
  const status = patch => companyInvoiceRows([{ ...invoice, ...patch }], [], project, '', work)[0].status
  assert.equal(status({}), 'done')
  assert.equal(status({ approvalStatus: 'registered' }), 'done')
  assert.equal(status({ approvalStatus: 'void' }), 'void')
  assert.equal(status({ approvalStatus: 'disputed' }), 'attention')
  assert.equal(status({ allocations: [{ ...allocation, itemId: null }] }), 'review')
  assert.equal(status({ allocations: [{ ...allocation, itemId: null, changeId: 'b' }] }), 'done')
  assert.equal(status({ netAmountOre: 12000 }), 'review')
  assert.equal(status({ netAmountOre: 9999 }), 'review')
  assert.equal(status({ allocations: [], projectExclusions: [allocation] }), 'outside')
  assert.equal(status({ allocations: [] }), 'review')
})

test('only fully assigned invoices are done across all projects, without granting billing approval', () => {
  const saved = { ...invoice, approvalStatus: 'registered' }
  const linked = { ...entry, status: 'project', invoiceId: invoice.id, projectCaseId: 'p' }
  const rows = companyInvoiceRows([saved], [linked], project, '', work)
  assert.equal(select(rows, 'done')[0].label, 'Klar')
  assert.equal(select(rows, 'review').length, 0)
  assert.equal(saved.approvalStatus, 'registered')
  assert.equal(companyInvoiceRows([saved], [{ ...linked, needsAttention: true }], project)[0].status, 'attention')
  assert.equal(companyInvoiceRows([saved], [entry], project)[0].status, 'review')
  const mixed = { ...saved, allocations: [{ ...allocation, amountOre: 12000 },
    { caseId: 'q', amountOre: -3000, changeId: null }], projectExclusions: [{ caseId: 'p', amountOre: 1000 }] }
  assert.equal(companyInvoiceRows([mixed], [linked], project, 'p', work)[0].status, 'review')
  mixed.allocations[1].changeId = 'return'
  assert.equal(companyInvoiceRows([mixed], [linked], project, 'p', work)[0].status, 'done')
  assert.equal(companyInvoiceRows([{ ...mixed, source: 'manual' }], [], project, '', work)[0].status, 'done')
})

test('the register never hides remaining work in another project or trusts an older revision', () => {
  const split = { ...invoice, allocations: [{ ...allocation, amountOre: 5000 }, { ...allocation, caseId: 'q', amountOre: 5000 }] }
  const status = (p, q, revision = 3) => companyInvoiceRows([split], [], project, 'p', { one: { revision, projects: { p, q } } })[0].label
  assert.equal(status('done', 'ready'), 'Att fakturera')
  assert.equal(status('reserved', 'done'), 'I underlag')
  assert.equal(status('ready', 'reserved'), 'Att fakturera')
  assert.equal(status('review', 'ready'), 'Att granska')
  assert.equal(status('done', undefined), 'Att granska')
  assert.equal(status('done', 'done', 2), 'Att granska')
  assert.equal(status('done', 'done'), 'Klar')
})

test('a pending project invoice is visible, without inventing a registered project cost', () => {
  const [row] = companyInvoiceRows([], [{ ...entry, status: 'project', projectCaseId: 'p' }], project, 'p')
  assert.equal(row.status, 'attention')
  assert.equal(row.amount, null)
  assert.equal(row.project, 'Testprojekt')
})

test('review counts include warnings but not reviewed rows, never substitute gross for missing net', () => {
  const rows = companyInvoiceRows([], [
    entry, { ...entry, id: 'second', reviewedAt: '2026-12-03', vatAmountOre: null },
    { ...entry, id: 'credit', amountOre: -12500, vatAmountOre: -2500, needsAttention: true },
  ], project)
  assert.deepEqual(select(rows, 'review', '', 'amount').map(r => r.amount), [10000, -10000])
  assert.equal(select(rows, 'attention').length, 1)
  assert.equal(select(rows, 'outside')[0].amount, null)
  assert.equal(select(rows, 'all').length, 2)
  assert.equal(selectCompanyInvoices(rows, 'all', '', { field:'date', descending:true }, '2026-12-20', true).length, 3)
})

test('batch choices include project and outside decisions but preserve drafts, billing and moment allocations', () => {
  const part = { ...allocation, itemId:null, category:'other', description:'Leverantörsfaktura från Fortnox' }
  const link = { ...entry, invoiceId:invoice.id, projectCaseId:'p', status:'project', reviewedAt:'2026-12-19' }
  const check = (e, saved) => batchLockReason(companyInvoiceRows(saved ? [saved] : [], [e], project)[0])
  assert.equal(check(entry), null)
  assert.equal(check({...entry,reviewedAt:'2026-12-19'}), null)
  assert.equal(check(link, {...invoice, approvalStatus:'registered', allocations:[part]}), null)
  for (const patch of [{reviewDraft:[{}]}, {needsAttention:true}, {canMove:false}, {cancelled:true}, {detailIssue:'missing'}])
    assert.ok(check({...entry,...patch}))
  for (const patch of [{itemId:'moment'}, {changeId:'change'}, {customerBilling:{mode:'none'}}, {category:'transport'}])
    assert.ok(check(link,{...invoice, approvalStatus:'registered', allocations:[{...part,...patch}]}))
  assert.ok(check(link, invoice))
})

test('one sorted selection covers registered and incoming rows, including OCR search and stable numeric order', () => {
  const rows = companyInvoiceRows([{ ...invoice, externalId: '42:456' }], [entry,
    { ...entry, id: 'e2', givenNumber: '1024', ocr: '12345678' }], project)
  assert.deepEqual(select(rows, 'all').map(r => r.given), ['1024', '123', '456'])
  assert.deepEqual(select(rows, 'all', '12345678').map(r => r.given), ['1024'])
  assert.equal(select(rows, 'all', 'testprojekt')[0].invoice.id, invoice.id)
})
