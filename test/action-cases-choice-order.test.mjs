import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID as id } from 'node:crypto'
import { additionIssues, additionPrice, editableAdditionTerms, newAdditionTerms, normalizeAdditionTerms } from '../src/lib/action-cases/choiceOrder.ts'
import { choiceOfferForEditing } from '../src/lib/action-cases/choiceOffer.ts'
import { billingSourceContext } from '../src/lib/action-cases/billingFlowSources.ts'
import {
  applyBillingCommand, billingNet, billingPlanBalance, billingPlanSettlement, billingSelectionMatches,
  billingTotals, emptyBillingFlow,
} from '../src/lib/action-cases/billingFlow.ts'

const manager = id(), customer = id(), now = '2027-01-02T11:00:00Z', date = now.slice(0,10)
test('only withdrawn locked versions seed a replacement plan for the same option, without signing data',()=>{
  const optionId=id(), fileIds=[id(),id(),id(),id()]
  const plan={version:1,installments:[24750000,24750000,24750000,8250000].map((amountOre,i)=>({
    id:id(),title:'Del '+(i+1),condition:'Efter etapp '+(i+1),plannedDate:date,amountOre}))}
  const terms={plan,conditions:{version:1,days:10,standardText:''},terms:'Test',vat:25,fileIds}
  const row={status:'withdrawn',withdrawnFromLock:true,snapshot:{...terms,optionId,customer:'Test',title:'Badrum'}}
  const files=fileIds.map(id=>({id}))
  assert.deepEqual(editableAdditionTerms(row,optionId,files),terms)
  assert.deepEqual(editableAdditionTerms(row,optionId,files.slice(1)).fileIds,fileIds.slice(1))
  assert.equal(editableAdditionTerms(row,id(),files),null)
  assert.equal(editableAdditionTerms({...row,withdrawnFromLock:false},optionId,files),null)
  for(const status of ['approved','locked','replaced']) assert.equal(editableAdditionTerms({...row,status},optionId,files),null)
})
function example(amounts = [24750000,33000000,24750000]) {
  const item = { id:id(), title:'Badrum', scope:'Bygg och montage', budgetOre:82500000 }
  item.offer = choiceOfferForEditing(item)
  item.offer.time.status = 'none'
  const snapshot = { ...newAdditionTerms(item), optionId:item.id, title:item.title, category:'Badrum',
    customerId:customer, totalOre:82500000 }
  snapshot.plan.installments = amounts.map((amountOre,i) => ({ id:id(), title:'Del ' + (i+1), amountOre,
    condition:'Efter etapp ' + (i+1), plannedDate:date }))
  const raw = { manager, title:'Testprojekt', sender:{legalName:'Test AB'}, customer:{id:customer,name:'Testkund'},
    additions:[{orderId:id(),version:1,snapshot}], openQuestions:0 }
  const ctx = billingSourceContext(raw,manager)
  const payments = ctx.candidates.map(c=>({ operation:'save_planned_payment', id:id(), key:c.key, fingerprint:c.fingerprint,
    vatRate:c.customerVatRate, grossOre:c.fixedGrossOre, date, description:c.title }))
  function reserve(rows) {
    return { operation:'reserve_basis',id:id(),title:'Tillägg',note:'',date,
      planned:rows.map(p=>({id:p.id,agreementId:id()})),
      lines:rows.map(p=>({id:id(),entryId:p.id,netOre:billingNet(p.grossOre,p.vatRate)})) }
  }
  const apply = (flow,cmd) => applyBillingCommand(flow,cmd,ctx,now)
  return {item, raw, snapshot, ctx, payments, reserve, apply}
}

test('price rather than legacy classification controls eligibility for a signed payment plan', () => {
  const {item,snapshot} = example()
  for (const kind of ['selection','option','change']) {
    item.offer.kind = kind
    item.offer.pricing.totalOre = 82500000
    assert.equal(additionPrice(item),82500000)
    assert.deepEqual(additionIssues(item,snapshot),[])
    for (const value of [0,null]) {
      item.offer.pricing.totalOre = value
      assert.equal(additionPrice(item),value)
      assert.ok(additionIssues(item,snapshot).length)
    }
  }
})

test('a payment plan requires a fixed price, scope, time decision, terms and an exact total', () => {
  const {item,snapshot} = example()
  assert.deepEqual(additionIssues(item,normalizeAdditionTerms(snapshot)),[])
  item.offer.time.status = 'unassessed'
  assert.match(additionIssues(item,snapshot).join(),/tidspåverkan/)
  item.offer.time.status = 'none'
  snapshot.plan.installments[0].condition = ''
  assert.ok(additionIssues(item,snapshot).length)
  snapshot.plan.installments[0].condition = 'Vid leverans'
  snapshot.plan.installments[0].amountOre++
  assert.ok(additionIssues(item,snapshot).length)
  item.offer.priceNeutral = true
  assert.equal(additionPrice(item),0)
  assert.ok(additionIssues(item,snapshot).length)
  assert.throws(()=>normalizeAdditionTerms({...snapshot,fileIds:['same','same']}))
})

test('undated milestones go directly to a basis, alongside scheduled payments, with no duplicate reservation',()=>{
  const {payments,apply,reserve,ctx}=example([24750000,24750000,24750000,8250000])
  const flow=apply(emptyBillingFlow(),payments[1])
  const command=reserve(payments)
  for (const [i,p] of payments.entries()) {
    if (i!==1) command.planned[i].agreed={key:p.key,fingerprint:p.fingerprint,vatRate:p.vatRate,date:''}
  }
  const before=JSON.stringify(flow)
  const reviewed=apply(flow,command)
  assert.equal(JSON.stringify(flow),before)
  assert.equal(reviewed.plannedPayments.length,0)
  assert.equal(reviewed.entries.filter(e=>e.undatedPlan).length,3)
  assert.equal(billingTotals(reviewed.bases[0].lines).grossOre,82500000)
  assert.ok(ctx.candidates.every(part=>billingPlanBalance(reviewed,part,25).remaining===0))
  assert.throws(()=>apply(reviewed,command),/SOURCE_CHANGED/)
  const bad=structuredClone(command)
  bad.lines[0].netOre--
  assert.throws(()=>apply(flow,bad),/SOURCE_CHANGED/)
  assert.throws(()=>applyBillingCommand(flow,command,{...ctx,customerId:id()},now),/ORDER_RECIPIENT/)
  const cancelled=apply(reviewed,{operation:'cancel_basis',id:command.id,reason:'Avbrutet test',confirmed:true})
  const returned=apply(cancelled,{operation:'return_planned_payment',id:payments[0].id,newId:id()})
  assert.equal(returned.plannedPayments[0].date,'')
})

test('the actual selection must match the signed gross amounts, not just each part and the total', () => {
  const {payments,apply,reserve} = example([24750001,33000001,24749998])
  const flow = payments.reduce(apply,emptyBillingFlow())
  const two = reserve(payments.slice(0,2))
  assert.equal(billingTotals(two.lines.map(l=>({...l,vatRate:25}))).grossOre,57750003)
  assert.throws(()=>apply(flow,two),/SELECTION_ROUNDING/)
  assert.equal(flow.bases.length,0)
  const all = apply(flow,reserve(payments))
  assert.equal(billingSelectionMatches(all.bases[0].lines),true)
  assert.equal(billingTotals(all.bases[0].lines).grossOre,82500000)
})

test('another customer, an overlapping supplier allocation and a new document cannot reset the order', () => {
  const {payments,apply,reserve,raw,ctx,item} = example()
  const planned = apply(emptyBillingFlow(),payments[0])
  const command = reserve([payments[0]])
  assert.throws(()=>applyBillingCommand(planned,command,{...ctx,customerId:id()},now),/ORDER_RECIPIENT/)
  assert.throws(()=>applyBillingCommand(planned,command,{...ctx,suppliers:[{targetKey:'change:'+item.id,legacy:true}]},now),/ADDITION_OVERLAP/)
  const used = apply(planned,command)
  assert.equal(ctx.candidates.reduce((n,c)=>n+billingPlanBalance(used,c,25).remaining,0),46200000)
  raw.additions[0].version++
  raw.additions[0].snapshot.plan.installments[0].id = id()
  const next = billingSourceContext(raw,manager), part = next.candidates[0]
  assert.throws(()=>applyBillingCommand(used,{...payments[0],id:id(),key:part.key,fingerprint:part.fingerprint},next,now),/SOURCE_CHANGED/)
})

test('matching confirmations count once, mismatches and cancellations do not release money', () => {
  const {payments,apply,reserve} = example()
  const flow = apply(apply(emptyBillingFlow(),payments[0]),reserve([payments[0]]))
  const row=flow.entries[0], basis=flow.bases[0]
  const number='100', netOre=19800000
  flow.fortnoxDrafts=[{basisId:basis.id,number}]
  const check={booked:true,sent:true,state:'sent',amountChanged:false,netOre,number}
  const balance=patch=>billingPlanSettlement(flow,row,{ checks:{[basis.id]:{...check,...patch}} })
  for (const patch of [{sent:false},{booked:false},{amountChanged:true},{number:'101'},{netOre:1},{state:'cancelled'}]) {
    assert.equal(balance(patch).reservedOre,netOre)
    assert.equal(balance(patch).availableOre,0)
  }
  assert.equal(balance().invoicedOre,netOre)
  assert.equal(balance().reservedOre,0)
  assert.equal(balance({netOre:undefined}).invoicedOre,netOre)
  assert.equal(balance({netOre:undefined,amountChanged:true}).invoicedOre,0)
  assert.equal(balance({netOre:undefined,amountChanged:undefined}).invoicedOre,0)
  flow.invoices.push({number,lines:[{basisId:basis.id,lineId:basis.lines[0].id,netOre}]})
  assert.equal(balance().invoicedOre,netOre)
  assert.equal(balance().reservedOre,0)
})
