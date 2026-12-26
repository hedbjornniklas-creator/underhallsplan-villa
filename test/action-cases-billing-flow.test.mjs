import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID as uuid } from 'node:crypto'
import { billingBasisSuppliers, billingPdfDetails, billingPriceAdjustment, billingWorklist, supplierBudgetChecks } from '../src/lib/action-cases/billingFlow.ts'
import { applyBillingCommand as apply, emptyBillingFlow, billingEntryBalance as balance, billingCostCharge, billingTotals, billingNet, billingBudget, billingParseAmount, billingValidateFlow, billingSupplierQueue, billingSupplierDefaults } from '../src/lib/action-cases/billingFlow.ts'

const day = '2026-11-09', now = day + 'T12:00:00.000Z'
const fixed = { key: 'change:fixed', title: 'Undersökning', group: 'change', mode: 'fixed', fixedGrossOre: 2500000, hourlyGrossOre: null, markupPercent: null, budgetGrossOre: null, reference: 'ÄTA 1', conditions: '', fingerprint: 'fixed-v1' }
const running = { ...fixed, key: 'change:running', title: 'Löpande ÄTA', mode: 'running', fixedGrossOre: null, hourlyGrossOre: 75000, markupPercent: 15, fingerprint: 'running-v1' }
const budget = { ...running, key: 'change:budget', mode: 'budget', budgetGrossOre: 12500000, fingerprint: 'budget-v1' }
const ctx = { candidates: [fixed, running, budget], suppliers: [], canManage: true, cancelled: false, legacyCount: 0, openQuestions: 0, baseFixedGrossOre: null, issuer: 'Fiktiv AB', recipient: 'Testkund' }
const cmd = (operation, patch = {}) => ({ operation, ...patch })
const run = (f, c, context = ctx) => apply(f, c, context, now)
const register = (f = emptyBillingFlow(), candidate = running, context = ctx) => run(f, cmd('register_agreement', { id: uuid(), key: candidate.key, fingerprint: candidate.fingerprint, vatRate: 25, evidence: 'Kundens mejl 2026-11-08', approvedBy: 'Testbeställare', approvedOn: day }), context)
function manual(f, patch = {}, context = ctx) {
  return run(f, cmd('save_cost', { id: uuid(), agreementId: f.agreements.at(-1).id, kind: 'purchase', description: 'Material', date: day, internalNetOre: 1000000, hoursUnits: null, evidence: 'Kvitto 123', missingEvidenceReason: '', ...patch }), context)
}
const review = (f, context = ctx) => run(f, cmd('review_cost', { id: f.costs.at(-1).id, confirmed: true }), context)
const debit = (f, patch = {}, context = ctx) => run(f, cmd('create_entry', { id: uuid(), agreementId: f.agreements.at(-1).id, costId: f.costs.at(-1)?.id, description: 'Undersökning', netOre: 2000000, fulfilled: 'Arbetet utfört', reason: 'Avstämning av verklig kostnad', date: day, ...patch }), context)
const reserve = (f, patch = {}, context = ctx) => run(f, cmd('reserve_basis', { id: uuid(), title: 'Fakturaunderlag', date: day, note: '', lines: f.entries.filter(e => balance(f, e).availableOre).map(e => ({ id: uuid(), entryId: e.id, netOre: balance(f, e).availableOre })), ...patch }), context)
const post = (f, patch = {}, context = ctx) => run(f, cmd('register_invoice', { id: uuid(), number: uuid(), date: day, issuer: ctx.issuer, kind: 'invoice', externalNetOre: 0, note: '', confirmed: true, lines: f.bases.filter(b => b.status !== 'cancelled').flatMap(b => b.lines.map(l => ({ basisId: b.id, lineId: l.id, netOre: l.netOre }))), ...patch }), context)
const supplier = (key = 'invoice:allocation', patch = {}) => ({ key, invoiceId: uuid(), allocationId: uuid(), revision: 1, targetKey: running.key, title: 'Leverantör A100', date: day, netOre: 980000, reviewed: true, original: true, legacy: false, ...patch })

const contractParts = [53350000, 25000000].map((fixedGrossOre, i) => ({ ...fixed, group: 'base',
  key: 'base:payment:' + i, title: i ? 'Etablering' : 'Byggarbeten', reference: 'Avtal version 1', fixedGrossOre, fingerprint: 'part-' + i }))
const contract = { ...ctx, paymentPlanVersion: 1, candidates: contractParts, baseFixedGrossOre: 78350000 }
const plan = (i, patch = {}) => cmd('save_planned_payment', { id: uuid(), key: contractParts[i].key,
  fingerprint: contractParts[i].fingerprint, grossOre: i ? 6250000 : 13337500, vatRate: 25, date: day, description: contractParts[i].title, ...patch })
const transfer = (...rows) => cmd('queue_planned_payments', { lines: rows.map(p => ({ id: p.id, agreementId: uuid() })) })

test('direct plan review is atomic, cannot queue unselected payments or reserve twice', () => {
  const payments = [plan(0), plan(1)]
  const source = payments.reduce((flow, row) => run(flow, row, contract), emptyBillingFlow())
  const planned = transfer(...payments).lines
  const lines = source.plannedPayments.map(row => ({ id: uuid(), entryId: row.id, netOre: row.netOre }))
  const saved = reserve(source, { planned, lines }, contract)
  assert.equal(saved.bases[0].lines.length, 2)
  assert.equal(saved.plannedPayments.length, 0)
  assert.throws(() => reserve(saved, { planned, lines }, contract), /SOURCE_CHANGED/)
  assert.throws(() => reserve(source, { planned, lines: lines.slice(1) }, contract), /SOURCE_CHANGED/)
  assert.throws(() => reserve(source, { planned, lines: lines.map(l => ({ ...l, netOre: l.netOre - 1 })) }, contract), /SOURCE_CHANGED/)
  assert.equal(source.entries.length, 0)
  assert.equal(source.plannedPayments.length, 2)
  assert.equal(source.bases.length, 0)
})

test('Gåshaga: saved payments stay out of invoicing until explicitly selected, then share a basis', () => {
  const [a,b,c] = [plan(0), plan(1), plan(0, { date: '2026-12-09' })]
  const f = [a,b,c].reduce((state, p) => run(state, p, contract), emptyBillingFlow())
  assert.equal(f.agreements.length, 0)
  assert.equal(billingWorklist(f, contract).items.length, 0)
  assert.throws(() => run(f, transfer(a, a), contract), /NOT_FOUND/)
  assert.throws(() => run(f, transfer(a, b), { ...contract, candidates: [contractParts[0]] }), /SOURCE_CHANGED/)
  assert.equal(f.plannedPayments.length, 3)
  const q = run(JSON.parse(JSON.stringify(f)), transfer(a, b), contract)
  assert.equal(q.agreements[0].approvedBy, undefined)
  assert.deepEqual(q.plannedPayments.map(p => p.id), [c.id])
  assert.equal(q.bases.length, 0)
  assert.deepEqual(billingWorklist(q, contract).items.map(p => p.entry.id), [a.id,b.id])
  assert.deepEqual(billingTotals(q.entries), { grossOre: 19587500, netOre: 15670000, vatOre: 3917500 })
  assert.throws(() => run(q, transfer(a), contract), /NOT_FOUND/)
  const undo = cmd('return_planned_payment', { id: a.id, newId: uuid() })
  const back = run(q, undo, contract)
  assert.equal(billingWorklist(back, contract).items.length, 1)
  assert.equal(back.plannedPayments.at(-1).netOre, q.entries[0].netOre)
  const basis = reserve(q, {}, contract)
  assert.equal(basis.bases[0].lines.length, 2)
  assert.throws(() => run(basis, undo, contract), /BALANCE/)
  assert.throws(() => run(post(basis, {}, contract), undo, contract), /BALANCE/)
  assert.throws(() => reserve(q, {}, { ...contract, paymentPlanVersion: undefined }), /SOURCE_CHANGED/)
})

test('Planned payments share the fixed ceiling with existing manual billing and require current locked sources', () => {
  const a = plan(0), b = plan(0)
  for (const patch of [{ canManage: false }, { cancelled: true }, { paymentPlanVersion: undefined }]) {
    assert.throws(() => run(emptyBillingFlow(), a, { ...contract, ...patch }), /FORBIDDEN|SOURCE_CHANGED/)
  }
  assert.throws(() => run(emptyBillingFlow(), { ...a, grossOre: 0 }, contract), /PRICE_LIMIT/)
  assert.throws(() => run(emptyBillingFlow(), { ...a, grossOre: 2 }, contract), /PLAN_ROUNDING/)
  const start = register(emptyBillingFlow(), contractParts[0], contract)
  const f = run(debit(start, { netOre: 21340000 }, contract), a, contract)
  assert.throws(() => run(f, plan(0, { grossOre: 13337505 }), contract), /PRICE_LIMIT/)
  assert.throws(() => debit(f, { netOre: 10670001 }, contract), /PRICE_LIMIT/)
  assert.throws(() => run(f, plan(0, { vatRate: 12 }), contract), /SOURCE_CHANGED/)
  const edited = run(f, { ...a, edit: true, description: 'Ny text', grossOre: 26675000 }, contract)
  assert.equal(edited.plannedPayments.length, 1)
  assert.throws(() => run(edited, b, contract), /PRICE_LIMIT/)
  const removed = run(edited, cmd('remove_planned_payment', { id: a.id }), contract)
  assert.equal(removed.plannedPayments.length, 0)
  assert.throws(() => run(removed, { ...a, edit: true }, contract), /NOT_FOUND/)
  const q = run(run(f, b, contract), transfer(a,b), contract)
  assert.equal(q.agreements.length, 1)
  assert.throws(() => debit(q, { netOre: 1 }, contract), /PRICE_LIMIT/)
})

function supplierBatch() {
  const suppliers = [4798760, 1399250].map((netOre, i) => supplier('vvs:' + i, { netOre, targetTitle: 'VVS',
    customerBilling: { version: 2, mode: 'separate', description: 'Rörarbete ' + i, markupPercent: 15, vatRate: 25, evidence: 'VVS enligt offert' } }))
  const candidates = suppliers.map(s => ({ ...running, key: 'separate:' + s.key, group: 'separate', supplierKey: s.key,
    title: s.customerBilling.description, conditions: s.customerBilling.evidence, hourlyGrossOre: null, customerVatRate: 25 }))
  const context = { ...ctx, candidates, suppliers }
  const lines = suppliers.map((s, i) => ({ key: s.key, revision: 1, charge: [5518574, 1609138][i], agreementId: uuid(), entryId: uuid(), costId: uuid() }))
  return { context, command: cmd('review_suppliers', { confirmed: true, date: day, approvedBy: 'Testkund', approvedOn: day, lines }) }
}

test('the original net is counted once across allocations; only matching legacy sources can supply a missing net', async () => {
  const { invoicePriceRows, invoiceGrossAmounts } = await import('../src/lib/action-cases/invoiceBasisPdf.ts')
  const { context, command } = supplierBatch()
  const invoiceId = uuid()
  for (const source of context.suppliers) Object.assign(source, { invoiceId, invoiceNetOre: 6500000, supplierName: 'Fiktiv AB', invoiceNumber: '000123' })
  const f = reserve(run(emptyBillingFlow(), command, context), {}, context)
  const basis = f.bases[0]
  const rows = () => invoicePriceRows(basis.lines, billingPdfDetails(f, basis, context.suppliers), invoiceGrossAmounts(basis.lines))
  const expected = [{ label: 'Fiktiv AB', number: '000123', invoice: 6500000, excluded: -301990, discount: 0, fee: 929702, gross: 8909640 }]
  assert.deepEqual(rows(), expected)
  context.suppliers[0].invoiceNetOre = 9000000
  assert.deepEqual(rows(), expected)
  context.suppliers[0].invoiceNetOre = 6500000
  for (const c of f.costs) delete c.supplier.invoiceNetOre
  assert.deepEqual(rows(), expected)
  context.suppliers[0].revision++
  assert.ok(rows().every(r => !r.excluded))
  assert.equal(rows().reduce((s, r) => s + r.invoice, 0), 6198010)
})

test('percent and SEK discounts are applied before markup; the server verifies and freezes the choice', () => {
  const { context, command } = supplierBatch()
  context.suppliers[0].netOre = 1000000
  context.suppliers[0].supplierName = 'Fiktiv VVS AB'
  context.suppliers[0].invoiceNumber = '000480'
  command.lines[0].charge = 1150000
  const f = run(emptyBillingFlow(), command, context)
  const first = f.entries[0]
  for (const [mode, value] of [['percent', '10'], ['amount', '1000'], ['final', '10350']]) {
    const price = { mode, value, includingVat: false }
    const { change } = billingPriceAdjustment(f, first, value, false, mode)
    assert.equal(change.next.netOre, 1035000)
    assert.equal(change.waiver, 115000)
    const save = n => run(f, cmd('waive_entry', { id: first.id, reason: 'Pris', netOre: n, price }), context)
    assert.throws(() => save(100000), /BALANCE/)
    const saved = reserve(save(change.waiver), {}, context)
    const [details] = billingPdfDetails(saved, saved.bases[0])
    assert.equal(details.supplierLabel, 'Fiktiv VVS AB · Faktura 000480')
    assert.deepEqual(details.price, { baseOre: 1000000, discountOre: 100000, discountBps: mode === 'percent' ? 1000 : null, feeOre: 135000, markupBps: 1500, roundingOre: 0 })
    saved.costs[0].supplier.supplierName = 'Changed later'
    assert.equal(billingPdfDetails(saved, saved.bases[0])[0].supplierLabel, 'Fiktiv VVS AB · Faktura 000480')
  }
  for (const v of ['0', '100,01', '-4', '10,009']) assert.equal(billingPriceAdjustment(f, first, v, false, 'percent').change, null)
  assert.equal(billingPriceAdjustment(f, first, '100', false, 'percent').change.next.netOre, 0)
  assert.equal(billingPriceAdjustment(f, first, '10000,01', false, 'amount').change, null)
})

test('older discounted VVS rows keep the exact final price, real number and no Fortnox or internal description', async () => {
  const { invoicePriceRows, invoiceGrossAmounts } = await import('../src/lib/action-cases/invoiceBasisPdf.ts')
  const { context, command } = supplierBatch()
  context.suppliers[0].title = 'VVS AB / 000481 / Intern notering'
  const f = run(emptyBillingFlow(), command, context)
  const old = reserve(run(f, cmd('waive_entry', { id: f.entries[0].id, reason: 'Test', netOre: 1566814 }), context), {}, context)
  for (const l of old.bases[0].lines) delete l.details
  const before = structuredClone(old)
  const [first, second] = billingPdfDetails(old, old.bases[0])
  assert.deepEqual(first.price, { baseOre: 4798760, discountOre: 1362447, discountBps: null, feeOre: 515447, markupBps: 1500, roundingOre: 0 })
  assert.equal(second.price.feeOre, 209888)
  const rows = invoicePriceRows(old.bases[0].lines, [first, second], invoiceGrossAmounts(old.bases[0].lines))
  assert.deepEqual(rows[0], { label: 'VVS AB', number: '000481', invoice: 4798760, excluded: 0,
    discount: -1362447, fee: 515447, gross: 4939700 })
  assert.equal(rows[1].gross, 2011423)
  assert.equal(billingTotals(old.bases[0].lines).netOre, 5560898)
  assert.deepEqual(old, before)
})

test('inclusive prices in the PDF match the VAT totals per rate even with rounding and credits', async () => {
  const { invoiceGrossAmounts } = await import('../src/lib/action-cases/invoiceBasisPdf.ts')
  for (const sign of [1, -1]) {
    const lines = [[2,25], [5,12], [2,25], [5,12], [11,0], [101,6]].map(([n, vatRate]) => ({ netOre: sign * n, vatRate }))
    const gross = invoiceGrossAmounts(lines)
    assert.deepEqual(gross, [3,6,2,5,11,107].map(n => n * sign))
    assert.equal(gross.reduce((n, v) => n + v, 0), billingTotals(lines).grossOre)
  }
})

test('a structured adjustment needs no reason and the current price is a harmless no-op', () => {
  const { context, command } = supplierBatch()
  const f = run(emptyBillingFlow(), command, context)
  const first = f.entries[0]
  const change = { id: first.id, netOre: 1566814 }
  assert.throws(() => run(f, cmd('waive_entry', change), context))
  const next = run(f, cmd('waive_entry', { ...change, price: { mode: 'final', value: '49 397', includingVat: true } }), context)
  for (const [flow, value, gross] of [[f,'55185,74',false],[next,'49 397',true],[next,'39517,60',false]]) {
    const quote = billingPriceAdjustment(flow, flow.entries[0], value, gross)
    assert.equal(quote.change, null)
    assert.equal(quote.error, '')
    assert.equal(quote.unchanged, true)
  }
  assert.match(billingPriceAdjustment(next, next.entries[0], '39518', false).error, /sänka/)
})

test('partial reservations never show a discount, and fixed prices always exclude internal costs', () => {
  const { context, command } = supplierBatch()
  const f = run(emptyBillingFlow(), command, context)
  const part = reserve(f, { lines: [{ id: uuid(), entryId: f.entries[0].id, netOre: 10000 }] }, context)
  const [line] = billingPdfDetails(part, part.bases[0])
  assert.equal(line.partial, true)
  assert.equal(line.price, undefined)
  const fixedFlow = debit(register(emptyBillingFlow(), fixed))
  const e = fixedFlow.entries[0]
  const price = billingPriceAdjustment(fixedFlow, e, '10', false, 'percent')
  assert.equal(price.change.details.markupBps, null)
  assert.equal(price.change.details.feeOre, 0)
  assert.equal(price.change.next.netOre, 1800000)
})

test('new final price is a permanent discount, not a partial invoice or a change to the original', () => {
  const { context, command } = supplierBatch()
  const f = run(emptyBillingFlow(), command, context)
  const first = f.entries[0]
  const price = (value, gross = true) => billingPriceAdjustment(f, first, value, gross)
  const { change } = price('49 397')
  assert.equal(change.waiver, 1566814)
  assert.equal(change.next.grossOre, 4939700)
  assert.deepEqual(price('39517,60', false).change, change)
  for (const invalid of ['', 'noll', '-10', '60000', '1,123']) assert.equal(price(invalid, false).change, null)
  assert.equal(price('0,02').change, null, 'No net amount rounds to two öre including 25% VAT')
  assert.equal(price('0').change.waiver, first.netOre)
  const discounted = run(f, cmd('waive_entry', { id: first.id, reason: 'Avtalad rabatt', netOre: change.waiver }), context)
  const both = reserve(discounted, {}, context)
  assert.equal(billingTotals(both.bases[0].lines).netOre, 5560898)
  assert.equal(balance(both, both.entries[0]).availableOre, 0)
  assert.deepEqual(both.costs, f.costs)
  const partial = reserve(f, { lines: [{ id: uuid(), entryId: first.id, netOre: change.next.netOre }] }, context)
  assert.equal(balance(partial, partial.entries[0]).availableOre, change.waiver)
  assert.equal(billingPriceAdjustment(partial, partial.entries[0], '39 517,59', false).change, null)
  assert.equal(billingPriceAdjustment(partial, partial.entries[0], '39 517,60', false).change.waiver, change.waiver)
})

test('originals come only from the selected supplier charges and are grouped once per invoice', () => {
  const { context, command } = supplierBatch()
  const f = reserve(run(emptyBillingFlow(), command, context), {}, context)
  const basis = f.bases[0]
  assert.equal(billingBasisSuppliers(f, basis).size, 2)
  assert.equal(billingBasisSuppliers(f, { ...basis, lines: basis.lines.slice(0, 1) }).size, 1)
  f.costs[1].supplier.invoiceId = f.costs[0].supplier.invoiceId
  assert.equal(billingBasisSuppliers(f, basis).size, 1)
  for (const agreement of f.agreements) agreement.mode = 'fixed'
  assert.equal(billingBasisSuppliers(f, basis).size, 0)
})

function directBasis(flow, context) {
  const { items } = billingWorklist(flow, context)
  const lines = [], reviews = []
  for (const { supplier: r, entry, draft, availableOre } of items) {
    if (!availableOre) continue
    const entryId = draft ? uuid() : entry.id
    if (draft) reviews.push({ entryId, costId: r.used?.id ?? uuid(), agreementId: uuid(), revision: r.source.revision,
      key: r.source.key, replaces: r.replace?.id, charge: r.charge, availableOre })
    lines.push({ id: uuid(), entryId, netOre: availableOre })
  }
  return cmd('reserve_basis', { id: uuid(), title: 'VVS', date: day, note: '', lines,
    supplierReview: { lines: reviews, confirmed: true, date: day, approvedBy: 'Testkund', approvedOn: day } })
}

test('separate supplier billing reserves with and without a reference without inventing approvals', () => {
  const { context } = supplierBatch()
  context.suppliers[0].customerBilling.evidence = context.candidates[0].conditions = ''
  const empty = emptyBillingFlow()
  const command = directBasis(empty, context)
  command.supplierReview = { lines: command.supplierReview.lines, confirmed: true, date: day, supplierDecision: true }
  const flow = run(empty, command, context)
  assert.equal(billingTotals(flow.bases[0].lines).netOre, 7127712)
  assert.deepEqual(flow.agreements.map(a => a.evidence), ['', 'VVS enligt offert'])
  assert.ok(flow.agreements.every(a => a.supplierDecision && !a.approvedBy && !a.approvedOn))
  billingValidateFlow(structuredClone(flow))
  assert.ok(billingSupplierQueue(flow, context).every(r => !r.ready))
  flow.agreements[0].evidence = 'x'.repeat(2001)
  assert.throws(() => billingValidateFlow(flow))
})

test('a single confirmation creates the basis directly and rechecks every supplier first', () => {
  const { context } = supplierBatch()
  const empty = emptyBillingFlow()
  const command = directBasis(empty, context)
  assert.deepEqual(empty, emptyBillingFlow())
  for (const patch of [{ confirmed: false }, { approvedBy: '' }, { approvedOn: '' }]) {
    assert.throws(() => run(empty, { ...command, supplierReview: { ...command.supplierReview, ...patch } }, context))
  }
  const wrong = structuredClone(command)
  wrong.supplierReview.lines[1].availableOre++
  assert.throws(() => run(empty, wrong, context), /SOURCE_CHANGED/)
  const changed = structuredClone(context)
  changed.suppliers[1].revision++
  assert.throws(() => run(empty, command, changed), /SOURCE_CHANGED/)
  assert.deepEqual(empty, emptyBillingFlow())
  const reserved = run(empty, command, context)
  assert.equal(reserved.bases.length, 1)
  assert.equal(reserved.entries.length, 2)
  assert.equal(billingTotals(reserved.bases[0].lines).netOre, 7127712)
  assert.throws(() => run(reserved, command, context), /SOURCE_CHANGED/)
})

test('changed fee refreshes only an unused row, keeping the agreed final price and cancelled basis intact', () => {
  const { context, command } = supplierBatch()
  command.lines[0].remember = true
  const f = run(emptyBillingFlow(), command, context)
  const priced = run(f, cmd('waive_entry', { id: f.entries[0].id, reason: 'Slutpris', netOre: 1566814 }), context)
  const old = reserve(priced, {}, context)
  const cancelled = run(old, cmd('cancel_basis', { id: old.bases[0].id, confirmed: true, reason: 'Ändrat arvode' }), context)
  const before = structuredClone(cancelled)
  context.suppliers[0].customerBilling.markupPercent = 0
  context.suppliers[0].revision++
  Object.assign(context.candidates[0], { markupPercent: 0, fingerprint: 'changed' })
  const { items } = billingWorklist(cancelled, context)
  assert.deepEqual(items.map(i => [i.draft, i.entry.netOre, i.availableOre]), [[true,4798760,3951760],[false,1609138,1609138]])
  assert.deepEqual(cancelled, before)
  const direct = directBasis(cancelled, context)
  for (const locked of [old, post(old, {}, context)]) {
    assert.equal(billingWorklist(locked, context).items.some(i => i.draft || i.availableOre), false)
    assert.throws(() => run(locked, direct, context), /SOURCE_CHANGED/)
  }
  const next = run(cancelled, direct, context)
  assert.deepEqual(next.bases[0], before.bases[0])
  assert.equal(next.costs.length, 2)
  assert.equal(next.entries.filter(e => !e.superseded).length, 2)
  assert.equal(next.entries[0].superseded, true)
  assert.equal(next.entries[1].superseded, false)
  assert.equal(next.bases[1].lines[0].details.price.feeOre, 0)
  assert.equal(next.bases[1].lines[0].details.price.discountOre, 847000)
  assert.equal(billingTotals(next.bases[1].lines).grossOre, 6951123)
  assert.equal(billingSupplierDefaults(next).size, 0)
})

test('changed supplier choices remove old charges and a partial reservation cannot be replaced', () => {
  const { context, command } = supplierBatch()
  const f = run(emptyBillingFlow(), command, context)
  const partial = reserve(f, { lines: [{ id: uuid(), entryId: f.entries[0].id, netOre: 100 }] }, context)
  for (const mode of ['fixed', 'none', 'pending']) {
    const changed = structuredClone(context)
    changed.candidates.shift()
    changed.suppliers[0].customerBilling = { version: 2, mode }
    changed.suppliers[0].revision++
    assert.equal(billingWorklist(f, changed).items.length, 1)
    const locked = billingWorklist(partial, changed).items.find(r => r.entry.id === f.entries[0].id)
    assert.equal(locked.availableOre, 0)
    assert.equal(locked.reservedOre, 100)
  }
})

test('two VVS costs enter one basis, without a per-invoice handoff or a duplicate charge', () => {
  const { context, command } = supplierBatch()
  const original = structuredClone(context), empty = emptyBillingFlow()
  assert.ok(billingSupplierQueue(empty, context).every(r => r.ready))
  const f = run(empty, command, context)
  assert.deepEqual(empty, emptyBillingFlow())
  assert.deepEqual(context, original)
  assert.equal(f.supplierDefaults, undefined)
  assert.deepEqual(f.entries.map(e => e.netOre), [5518574, 1609138])
  assert.equal(f.bases.length, 0)
  const reserved = reserve(f, {}, context)
  assert.equal(reserved.bases.length, 1)
  assert.equal(billingTotals(reserved.bases[0].lines).netOre, 7127712)
  for (const flow of [f, reserved, post(reserved, {}, context)]) {
    assert.ok(billingSupplierQueue(flow, context).every(r => !r.ready))
    assert.throws(() => run(flow, command, context), /SOURCE_CHANGED/)
  }
})

test('incomplete, stale, duplicate or unconfirmed supplier batches cannot partially post', () => {
  const { context, command } = supplierBatch()
  const empty = emptyBillingFlow()
  for (const patch of [{ reviewed: false }, { original: false }, { legacy: true }, { revision: 2 }, { netOre: 1399251 },
    { customerBilling: { mode: 'none' } }, { customerBilling: { mode: 'fixed' } }, { customerBilling: { mode: 'pending' } },
    { customerBilling: { ...context.suppliers[1].customerBilling, evidence: '' } }]) {
    const changed = structuredClone(context)
    Object.assign(changed.suppliers[1], patch)
    assert.throws(() => run(empty, command, changed), /SOURCE_CHANGED/)
    assert.deepEqual(empty, emptyBillingFlow())
  }
  assert.throws(() => run(empty, { ...command, confirmed: false }, context), /CONFIRM_REQUIRED/)
  assert.throws(() => run(empty, { ...command, lines: [command.lines[0], command.lines[0]] }, context), /SOURCE_CHANGED/)
  assert.throws(() => run(empty, command, { ...context, canManage: false }), /FORBIDDEN/)
  assert.throws(() => run(empty, command, { ...context, legacyCount: 1 }), /LEGACY_REVIEW/)
  assert.throws(() => run({ ...empty, economyClosed: true }, command, context), /ECONOMY_CLOSED/)
})

test('shared terms require an explicit choice and exact match on target, price and evidence', () => {
  const { context, command } = supplierBatch()
  const [first, second] = command.lines
  const flow = run(emptyBillingFlow(), { ...command, lines: [{ ...first, remember: true }] }, context)
  const next = { ...command, approvedBy: null, approvedOn: null, lines: [second] }
  assert.equal(run(flow, next, context).agreements.at(-1).approvedBy, 'Testkund')
  assert.equal(billingSupplierDefaults(flow).get(running.key).id, first.agreementId)
  for (const [field, value] of [['markupPercent', 12], ['vatRate', 12], ['evidence', 'annan offert']]) {
    const changed = structuredClone(context)
    changed.suppliers[1].customerBilling[field] = value
    assert.equal(billingSupplierQueue(flow, changed)[1].reuse, undefined)
  }
  context.suppliers[1].targetKey = 'base:other'
  assert.throws(() => run(flow, next, context), /BILLING_INVALID/)
  const cleared = run(flow, cmd('forget_supplier_default', { targetKey: running.key, agreementId: first.agreementId }), context)
  assert.equal(billingSupplierDefaults(cleared).size, 0)
  assert.deepEqual(cleared.entries, flow.entries)
})

test('direct charging still requires a budget check when the chosen purchases cross the threshold', () => {
  const { context } = supplierBatch()
  context.candidates.push(budget)
  context.suppliers = [{ ...context.suppliers[0], targetKey: budget.key, netOre: 10000000,
    customerBilling: { version: 2, mode: 'agreement', agreementKey: budget.key, fingerprint: budget.fingerprint } }]
  const flow = register(emptyBillingFlow(), budget, context)
  const direct = directBasis(flow, context)
  const checks = supplierBudgetChecks(flow, billingSupplierQueue(flow, context))
  assert.equal(checks.length, 1)
  assert.equal(checks[0].budget.accruedOre, 11500000)
  assert.throws(() => run(flow, direct, context), /BUDGET_REVIEW/)
  assert.throws(() => run(flow, cmd('close_economy', { confirmed: true }), context), /INCOMPLETE/)
  assert.equal(flow.entries.length, 0)
  const review = { agreementId: checks[0].agreement.id, remainingOre: 0, participants: 'Kund', decision: 'Klart', evidence: 'Test' }
  const reserved = run(flow, { ...direct, budgetChecks: [review] }, context)
  assert.equal(reserved.reviews[0].reviewedForecastOre, 11500000)
  assert.equal(reserved.bases.length, 1)
})
test('explicit running purchases enter the queue directly; credits stay separate', () => {
  const { context, command } = supplierBatch()
  context.candidates.push(running)
  context.suppliers[0].customerBilling = { version: 2, mode: 'agreement', agreementKey: running.key, fingerprint: running.fingerprint }
  context.suppliers[1].netOre *= -1
  command.lines[1].charge *= -1
  assert.equal(billingSupplierQueue(emptyBillingFlow(), context)[0].ready, true)
  const flow = register(emptyBillingFlow(), running, context)
  assert.ok(billingSupplierQueue(flow, context).every(r => r.ready))
  assert.throws(() => run(flow, command, context), /CREDIT_SEPARATE/)
  const credit = run(flow, { ...command, lines: command.lines.slice(1), reason: 'Retur' }, context)
  assert.equal(credit.entries[0].netOre, -1609138)
})

test('reviewed purchases share one price basis without fabricating a customer approval', () => {
  const { context } = supplierBatch()
  const terms = { ...running, key: 'base:equipment:combined', group: 'base', title: '2.1 Ställning' }
  context.candidates = [terms]
  for (const s of context.suppliers) {
    s.netOre = 3000000
    s.targetKey = 'base:equipment'
    s.customerBilling = { version: 2, mode: 'agreement', agreementKey: terms.key, fingerprint: terms.fingerprint }
  }
  const flow = emptyBillingFlow()
  const rows = billingWorklist(flow, context).items
  assert.deepEqual(rows.map(i => i.availableOre), [3450000, 3450000])
  assert.deepEqual(flow, emptyBillingFlow())
  const issue = directBasis(flow, context)
  delete issue.supplierReview.approvedBy
  delete issue.supplierReview.approvedOn
  issue.supplierReview.supplierDecision = true
  const booked = run(flow, issue, context)
  assert.equal(booked.agreements.length, 1)
  assert.equal(booked.agreements[0].approvedBy, undefined)
  assert.equal(booked.agreements[0].approvedOn, undefined)
  assert.deepEqual(booked.bases[0].lines.map(l => [l.netOre, l.vatRate]), [[3450000, 25], [3450000, 25]])
  assert.ok(billingWorklist(booked, context).items.every(i => !i.availableOre))
  assert.throws(() => run(booked, issue, context), /SOURCE_CHANGED/)
  issue.supplierReview.rates = { [terms.key]: 0 }
  assert.ok(run(flow, issue, context).bases[0].lines.every(l => l.vatRate === 0))
  issue.supplierReview.rates = { [terms.key]: 22 }
  assert.throws(() => run(flow, issue, context), /INVALID/)
  for (const patch of [{ reviewed: false }, { original: false }, { customerBilling: { version: 2, mode: 'pending' } },
    { customerBilling: { ...context.suppliers[0].customerBilling, fingerprint: 'changed' } }]) {
    assert.equal(billingWorklist(flow, { ...context, suppliers: [{ ...context.suppliers[0], ...patch }] }).items.length, 0)
  }
})

test('the first purchase on a budget uses the same threshold before and during reservation', () => {
  const s = supplier('first', { targetKey: budget.key, netOre: 10000000,
    customerBilling: { version: 2, mode: 'agreement', agreementKey: budget.key, fingerprint: budget.fingerprint } })
  const context = { ...ctx, suppliers: [s] }
  const f = emptyBillingFlow(), direct = directBasis(f, context)
  const agreementId = direct.supplierReview.lines[0].agreementId
  const checks = supplierBudgetChecks(f, billingSupplierQueue(f, context), new Map([[budget.key, agreementId]]))
  assert.equal(checks[0].agreement.id, agreementId)
  assert.equal(checks[0].budget.accruedOre, 11500000)
  assert.throws(() => run(f, direct, context), /BUDGET_REVIEW/)
  direct.budgetChecks = [{ agreementId, remainingOre: 0, participants: 'Test', decision: 'Klart', evidence: 'Test' }]
  assert.equal(run(f, direct, context).reviews.length, 1)
})

test('one customer invoice cannot combine bases with different frozen recipients', () => {
  let f = reserve(debit(review(manual(register()))))
  f = debit(review(manual(f)))
  f = reserve(f, {}, { ...ctx, recipient: 'Annan fakturamottagare' })
  const before = structuredClone(f)
  assert.throws(() => post(f), /RECIPIENT_MISMATCH/)
  assert.deepEqual(f, before)
  const sameRecipient = structuredClone(f); sameRecipient.bases[1].recipient = sameRecipient.bases[0].recipient
  assert.equal(post(sameRecipient).invoices.length, 1)
  const otherIssuer = structuredClone(sameRecipient); otherIssuer.bases[1].issuer = 'Annat bolag'
  assert.throws(() => post(otherIssuer), /BALANCE/)
})

test('S01 fixed price uses the customer agreement, not internal cost', () => {
  let f = register(emptyBillingFlow(), fixed)
  f = manual(f, { internalNetOre: 1900000 }); f = review(f)
  assert.throws(() => debit(f), /FIXED_COST/)
  f = debit(f, { costId: null })
  assert.equal(f.entries[0].netOre, 2000000)
  assert.deepEqual(billingTotals(f.entries), { netOre: 2000000, vatOre: 500000, grossOre: 2500000 })
})
test('S02 manually incurred purchases and hours use separate customer pricing', () => {
  let f = debit(review(manual(register())))
  f = manual(f, { kind: 'hours', hoursUnits: 100000, internalNetOre: 300000, description: '10 timmars arbete' }); f = debit(review(f))
  assert.deepEqual(f.entries.map(e => e.netOre), [1150000, 600000])
  assert.equal(billingTotals(f.entries).grossOre, 2187500)
})
test('S03 imports only the assigned invoice portion without changing the invoice', () => {
  const s = supplier('a', { netOre: 600000 }), c = { ...ctx, suppliers: [s] }, before = structuredClone(c)
  const f = debit(review(manual(register(), { supplierKey: 'a' }, c), c), {}, c)
  assert.equal(billingTotals(f.entries).grossOre, 862500); assert.deepEqual(c, before)
})
test('S04 fixed instalments consume one ceiling and permit only the remainder', () => {
  let f = register(emptyBillingFlow(), fixed)
  f = debit(f, { costId: null, netOre: 600000 }); f = post(reserve(f))
  assert.equal(balance(f, f.entries[0]).invoicedOre, 600000)
  assert.throws(() => debit(f, { costId: null, netOre: 1400001 }), /PRICE_LIMIT/)
  f = debit(f, { costId: null, netOre: 1400000 }); assert.equal(f.entries.length, 2)
})
test('S05 mixed work keeps fixed-price costs out of running billing', () => {
  const f = review(manual(register(emptyBillingFlow(), fixed)))
  assert.throws(() => billingCostCharge(f.costs[0], f.agreements[0]), /FIXED_COST/)
})
test('S06 an unapproved selection is not a billing agreement', () => {
  assert.throws(() => register(emptyBillingFlow(), { ...running, fingerprint: 'unknown' }), /SOURCE_CHANGED/)
  assert.throws(() => run(emptyBillingFlow(), cmd('register_agreement', { id: uuid(), key: running.key, fingerprint: running.fingerprint, vatRate: 25, evidence: '', approvedBy: 'Kund', approvedOn: day })), /INVALID/)
})
test('S07 zero purchase cost is valid; an unknown purchase amount is not an actual cost', () => {
  const f = debit(review(manual(register(), { internalNetOre: 0 })))
  assert.equal(f.entries[0].netOre, 0)
  assert.throws(() => manual(register(), { internalNetOre: null }), /INVALID/)
  assert.equal(billingParseAmount('0'), 0); assert.equal(billingParseAmount(''), null)
})
test('S08 later invoice matches the existing manual source rather than adding another', () => {
  const s = supplier(), c = { ...ctx, suppliers: [s] }
  let f = manual(register()); const costId = f.costs[0].id
  f = run(f, cmd('match_supplier', { id: costId, supplierKey: s.key, reason: 'Samma inköp' }), c)
  f = debit(review(f, c), {}, c)
  assert.equal(f.costs.length, 1); assert.equal(f.costs[0].internalNetOre, 980000); assert.equal(f.entries[0].netOre, 1127000)
})
test('S09 matched invoice after billing creates a correction, never rewrites the PDF', () => {
  let f = post(reserve(debit(review(manual(register()))))), old = structuredClone(f.bases)
  const s = supplier(), c = { ...ctx, suppliers: [s] }
  f = run(f, cmd('match_supplier', { id: f.costs[0].id, supplierKey: s.key, reason: 'Sen faktura' }), c)
  f = debit(review(f, c), {}, c)
  assert.equal(f.entries.at(-1).netOre, -23000); assert.deepEqual(f.bases, old)
})
test('S10 a reserved portion is unavailable to another basis', () => {
  const f = reserve(debit(review(manual(register())))), e = f.entries[0]
  assert.equal(balance(f, e).reservedOre, 1150000)
  assert.throws(() => reserve(f, { lines: [{ id: uuid(), entryId: e.id, netOre: 1 }] }), /BALANCE/)
})
test('S11 exported basis is immutable; cancellation releases its reservation', () => {
  let f = reserve(debit(review(manual(register()))))
  f = run(f, cmd('export_basis', { id: f.bases[0].id }))
  assert.equal(f.bases[0].exportedAt, now)
  f = run(f, cmd('cancel_basis', { id: f.bases[0].id, confirmed: true, reason: 'Inte fakturerat, ersätt med ny PDF' }))
  assert.equal(balance(f, f.entries[0]).availableOre, 1150000)
  const g = reserve(f); assert.equal(g.bases.length, 2); assert.equal(g.bases[0].status, 'cancelled')
})
test('S12 partial external invoice leaves the unbilled portion reserved', () => {
  let f = reserve(debit(review(manual(register())))), b = f.bases[0]
  f = post(f, { lines: [{ basisId: b.id, lineId: b.lines[0].id, netOre: 900000 }] })
  assert.deepEqual(balance(f, f.entries[0]), { reservedOre: 250000, invoicedOre: 900000, availableOre: 0, blocked: false })
  assert.throws(() => run(f, cmd('cancel_basis', { id: b.id, confirmed: true, reason: 'Wrong' })), /ALREADY_INVOICED/)
})
test('S13 no detached manual customer amount can bypass running cost sources', () => {
  assert.throws(() => debit(register(), { costId: uuid() }), /NOT_FOUND/)
})
test('S14 base-contract fixed ceiling includes payment plan and work sources together', () => {
  const one = { ...fixed, key: 'base:payment:1', group: 'base' }, two = { ...one, key: 'base:work:1' }
  const c = { ...ctx, baseFixedGrossOre: 2500000, candidates: [one, two] }, f = register(emptyBillingFlow(), one, c)
  assert.throws(() => register(f, two, c), /BASE_LIMIT/)
})
test('S15 supplier credit is a reviewed negative running-cost source', () => {
  const s = supplier('credit', { netOre: -200000 }), c = { ...ctx, suppliers: [s] }
  const f = debit(review(manual(register(), { supplierKey: s.key }, c), c), {}, c)
  assert.equal(f.entries[0].netOre, -230000)
  assert.equal(billingTotals(f.entries).grossOre, -287500)
})
test('S16 agreed price reduction cannot be billed again; rebilling waits for actual credit', () => {
  let f = post(reserve(debit(register(emptyBillingFlow(), fixed), { costId: null })))
  f = run(f, cmd('credit_entry', { id: uuid(), entryId: f.entries[0].id, netOre: 400000, date: day, reason: 'Avtalat prisavdrag', rebill: false }))
  assert.throws(() => debit(f, { costId: null, netOre: 400000 }), /PRICE_LIMIT/)
  assert.throws(() => run(f, cmd('credit_entry', { id: uuid(), entryId: f.entries[0].id, netOre: 1800000, date: day, reason: 'För stor', rebill: false })), /CREDIT_LIMIT/)
  let g = post(reserve(debit(register(emptyBillingFlow(), fixed), { costId: null })))
  g = run(g, cmd('credit_entry', { id: uuid(), replacementId: uuid(), entryId: g.entries[0].id, netOre: 2000000, date: day, reason: 'Fel fakturaadress', rebill: true }))
  assert.equal(balance(g, g.entries.at(-1)).blocked, true)
  const negative = g.entries.find(e => e.netOre < 0)
  g = reserve(g, { lines: [{ id: uuid(), entryId: negative.id, netOre: negative.netOre }] })
  const b = g.bases.at(-1)
  g = post(g, { kind: 'credit', lines: b.lines.map(l => ({ basisId: b.id, lineId: l.id, netOre: l.netOre })) })
  assert.equal(balance(g, g.entries.at(-1)).availableOre, 2000000)
})
test('S17 new agreement version does not reprice old invoices', () => {
  let f = post(reserve(debit(register(emptyBillingFlow(), fixed), { costId: null, netOre: 1000000 }))), old = structuredClone(f.bases)
  const changed = { ...fixed, fixedGrossOre: 3125000, fingerprint: 'fixed-v2' }
  f = register(f, changed, { ...ctx, candidates: [changed] })
  f = debit(f, { costId: null, netOre: 1500000 }); assert.deepEqual(f.bases, old)
})
test('S18 hours retain their approved price version after a rate change', () => {
  let f = review(manual(register(), { kind: 'hours', hoursUnits: 20000, internalNetOre: null })), oldAgreement = f.agreements[0]
  const changed = { ...running, hourlyGrossOre: 81250, fingerprint: 'running-v2' }
  f = register(f, changed, { ...ctx, candidates: [changed] })
  f = debit(f, { agreementId: oldAgreement.id, costId: f.costs[0].id })
  f = debit(review(manual(f, { kind: 'hours', hoursUnits: 20000, internalNetOre: null })))
  assert.deepEqual(f.entries.map(e => e.netOre), [120000, 130000])
})
test('S19 manual actual cost needs evidence or an explicit manager reason; disputed source cannot pass', () => {
  let f = manual(register(), { evidence: '', missingEvidenceReason: '' })
  assert.throws(() => review(f), /EVIDENCE_REQUIRED/)
  f = run(f, cmd('save_cost', { ...f.costs[0], evidence: '', missingEvidenceReason: 'Verifierat inköp på följesedel, faktura kommer', operation: 'save_cost' }))
  assert.equal(review(f).costs[0].reviewed, true)
  const s = supplier('disputed', { reviewed: false }), c = { ...ctx, suppliers: [s] }
  assert.throws(() => review(manual(register(), { supplierKey: s.key }, c), c), /SOURCE_CHANGED/)
})
test('S20 same invoice allocation cannot be imported twice or bypass a legacy link', () => {
  const s = supplier(), c = { ...ctx, suppliers: [s] }, f = manual(register(), { supplierKey: s.key }, c)
  assert.throws(() => manual(f, { supplierKey: s.key }, c), /SOURCE_IN_USE/)
  assert.throws(() => manual(register(), { supplierKey: s.key }, { ...c, suppliers: [{ ...s, legacy: true }] }), /SOURCE_IN_USE/)
})
test('S21 stale supplier revision blocks review and reservation without modifying the source', () => {
  const s = supplier(), c = { ...ctx, suppliers: [s] }, f = debit(review(manual(register(), { supplierKey: s.key }, c), c), {}, c)
  assert.throws(() => reserve(f, {}, { ...c, suppliers: [{ ...s, revision: 2 }] }), /SOURCE_CHANGED/)
})
test('S22 budget requires documented review at 80 percent or forecast overrun', () => {
  let f = debit(review(manual(register(emptyBillingFlow(), budget), { internalNetOre: 7000000 })))
  assert.equal(billingBudget(f, budget.key).needsReview, true)
  assert.throws(() => reserve(f), /BUDGET_REVIEW/)
  f = run(f, cmd('budget_review', { agreementId: f.agreements[0].id, remainingOre: 4000000, date: day, participants: 'Beställare och projektansvarig', decision: 'Avstämning, fortsättning enligt mejl', evidence: 'Mejl 2026-11-09' }))
  assert.equal(reserve(f).bases.length, 1)
  assert.equal(billingBudget(f, budget.key).forecastOre, 12050000)
})
test('S23 VAT is grouped by rate, credits are symmetric and old calculation is untouched', () => {
  assert.deepEqual(billingTotals([{ netOre: 1, vatRate: 25 }, { netOre: 1, vatRate: 25 }, { netOre: 1, vatRate: 25 }]), { netOre: 3, vatOre: 1, grossOre: 4 })
  assert.deepEqual(billingTotals([{ netOre: -1, vatRate: 25 }, { netOre: -1, vatRate: 25 }, { netOre: -1, vatRate: 25 }]), { netOre: -3, vatOre: -1, grossOre: -4 })
  assert.equal(billingNet(2500000, 25), 2000000)
})
test('S24 invalid tax and malformed monetary precision are rejected', () => {
  assert.throws(() => run(emptyBillingFlow(), cmd('register_agreement', { id: uuid(), key: fixed.key, fingerprint: fixed.fingerprint, vatRate: 24, evidence: 'Mejl', approvedBy: 'Kund', approvedOn: day })), /INVALID/)
  assert.throws(() => billingParseAmount('1,234'), /INVALID/)
})
test('S25 two bases and an external amount share one actual invoice reference', () => {
  let f = debit(review(manual(register()))); f = reserve(f, { lines: [{ id: uuid(), entryId: f.entries[0].id, netOre: 1000000 }] })
  f = reserve(f)
  f = post(f, { number: '1001', externalNetOre: 500000, note: 'Arbete utanför dessa underlag' })
  assert.equal(f.invoices[0].lines.reduce((s, l) => s + l.netOre, 0), 1150000)
  assert.equal(f.invoices[0].externalNetOre, 500000)
  assert.throws(() => post(f, { number: '1001' }), /INVOICE_DUPLICATE/)
})
test('S26 domain operations are immutable and invalid commands do not mutate state', () => {
  const f = debit(review(manual(register()))), before = structuredClone(f)
  assert.throws(() => reserve(f, { lines: [{ id: uuid(), entryId: f.entries[0].id, netOre: 999999999 }] }), /BALANCE/)
  assert.deepEqual(f, before)
})
test('S27 only project manager may change the ledger, including direct operations', () => {
  assert.throws(() => register(emptyBillingFlow(), running, { ...ctx, canManage: false }), /FORBIDDEN/)
})
test('S28 closure requires questions and all billing portions resolved; late costs reopen only economics', () => {
  let f = post(reserve(debit(review(manual(register())))))
  assert.throws(() => run(f, cmd('close_economy', { confirmed: true }), { ...ctx, openQuestions: 1 }), /INCOMPLETE/)
  f = run(f, cmd('close_economy', { confirmed: true })); assert.equal(f.economyClosed, true)
  f = manual(f); assert.equal(f.economyClosed, false)
  assert.equal(f.invoices.length, 1)
})
test('legacy history must be explicitly reconciled, not silently treated as uninvoiced', () => {
  const c = { ...ctx, legacyCount: 2 }
  const prepared = register(emptyBillingFlow(), fixed, c)
  assert.throws(() => debit(prepared, { costId: null }, c), /LEGACY_REVIEW/)
  const f = run(emptyBillingFlow(), cmd('confirm_legacy', { note: 'Tidigare underlag är avstämda mot Fortnox, referens 123' }), c)
  assert.equal(register(f, running, c).agreements.length, 1)
})
test('previous invoices consume the fixed ceiling without creating a new billable amount', () => {
  let f = register(emptyBillingFlow(), fixed)
  f = run(f, { operation: 'record_opening_invoice', id: uuid(), basisId: uuid(), number: 'Gamla-123', date: day, note: 'Avstämt mot gammal kundfaktura', confirmed: true,
    lines: [{ id: uuid(), entryId: uuid(), agreementId: f.agreements[0].id, netOre: 2000000 }] })
  assert.equal(balance(f, f.entries[0]).invoicedOre, 2000000)
  assert.equal(balance(f, f.entries[0]).availableOre, 0)
  assert.equal(f.bases[0].historical, true)
  assert.throws(() => debit(f, { costId: null, netOre: 1 }), /PRICE_LIMIT/)
})
test('malformed saved state is rejected rather than treated as empty', () => {
  assert.throws(() => billingValidateFlow({ version: 1 }), /INVALID/)
  assert.doesNotThrow(() => billingValidateFlow(emptyBillingFlow()))
})

test('unbilled remainder of a partly invoiced basis can be released without rewriting its PDF', () => {
  let f = reserve(debit(review(manual(register())))), b = f.bases[0], old = structuredClone(b)
  f = post(f, { lines: [{ basisId: b.id, lineId: b.lines[0].id, netOre: 900000 }] })
  f = run(f, { operation: 'release_basis', id: b.id, releaseIds: [uuid()], date: day, reason: 'Resten ska på nytt underlag', confirmed: true })
  assert.deepEqual(f.bases[0], old)
  assert.deepEqual(balance(f, f.entries[0]), { reservedOre: 0, invoicedOre: 900000, availableOre: 250000, blocked: false })
  assert.throws(() => post(f, { lines: [{ basisId: b.id, lineId: b.lines[0].id, netOre: 1 }] }), /BALANCE/)
  assert.equal(reserve(f).bases.length, 2)
})

test('matching an invoice after partial billing replaces only the unused remainder', () => {
  let f = reserve(debit(review(manual(register())))), b = f.bases[0]
  f = post(f, { lines: [{ basisId: b.id, lineId: b.lines[0].id, netOre: 500000 }] })
  f = run(f, { operation: 'release_basis', id: b.id, releaseIds: [uuid()], date: day, reason: 'Fakturan har kommit', confirmed: true })
  const s = supplier(), c = { ...ctx, suppliers: [s] }
  f = run(f, { operation: 'match_supplier', id: f.costs[0].id, supplierKey: s.key, reason: 'Samma inköp' }, c)
  f = debit(review(f, c), {}, c)
  assert.equal(f.entries.at(-1).netOre, 627000)
  assert.equal(balance(f, f.entries[0]).availableOre, 0)
  assert.equal(balance(f, f.entries[0]).invoicedOre, 500000)
})

test('manual credits and automatic supplier corrections cannot jointly overcredit a cost', () => {
  let f = post(reserve(debit(review(manual(register())))))
  const s = supplier(), c = { ...ctx, suppliers: [s] }
  f = run(f, { operation: 'match_supplier', id: f.costs[0].id, supplierKey: s.key, reason: 'Samma inköp' }, c)
  f = debit(review(f, c), {}, c)
  assert.throws(() => run(f, { operation: 'credit_entry', id: uuid(), entryId: f.entries[0].id, netOre: 1140000, date: day, reason: 'För stort med tidigare rättning' }, c), /CREDIT_LIMIT/)
})

test('note-only supplier revisions do not invalidate reviewed financial information', () => {
  const s = supplier('stable', { fingerprint: 'financial-v1' }), c = { ...ctx, suppliers: [s] }
  const f = debit(review(manual(register(), { supplierKey: s.key }, c), c), {}, c)
  assert.doesNotThrow(() => reserve(f, {}, { ...c, suppliers: [{ ...s, revision: 2 }] }))
  assert.throws(() => reserve(f, {}, { ...c, suppliers: [{ ...s, revision: 2, fingerprint: 'financial-v2' }] }), /SOURCE_CHANGED/)
})

test('closing cannot omit an agreed fixed remainder or treat prior running invoices as free opening balances', () => {
  const f = register(emptyBillingFlow(), fixed)
  assert.throws(() => run(f, { operation: 'close_economy', confirmed: true }), /INCOMPLETE/)
  const runningFlow = register()
  assert.throws(() => run(runningFlow, { operation: 'record_opening_invoice', id: uuid(), basisId: uuid(), number: 'Old-123', date: day, note: 'Historik', confirmed: true, lines: [{ id: uuid(), entryId: uuid(), agreementId: runningFlow.agreements[0].id, netOre: 10000 }] }), /HISTORY_COST_REQUIRED/)
})
