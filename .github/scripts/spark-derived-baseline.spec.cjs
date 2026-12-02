'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const source=path.join(__dirname,'spark-derived-baseline.cjs');
const planner=fs.existsSync(source)?require(source):{};
const plan=input=>{assert.equal(typeof planner.planDerivedBaseline,'function','Pure derived baseline planner is required');return planner.planDerivedBaseline(input);};
const copy=x=>JSON.parse(JSON.stringify(x));
function fixture(){
 const credit={id:'credit-a',clientId:'client-a',capital:100,total:120,principalPaid:10,interestPaid:10,penaltyPaid:0,status:'ACTIVO',version:1,schedule:[{number:1,date:'2026-11-29',amount:60,paid:20,balance:40},{number:2,date:'2026-12-06',amount:60,paid:0,balance:60}]};
 const payments=[1,2].map(i=>({id:'payment-'+i,creditId:credit.id,amount:10,capitalAmount:5,interestAmount:5,penaltyAmount:0,date:'2026-11-30',operationId:'payment-op-'+i,cashMovementId:'receipt-'+i}));
 const entries=[{id:'opening',amount:1000,date:'2026-11-01',type:'INGRESO',concept:'CAPITAL',cashAccountId:'leader'},...payments.map((p,i)=>({id:p.cashMovementId,ref:p.id,amount:p.amount,date:p.date,type:'INGRESO',concept:'COBRO_CUOTA',operationId:p.operationId,cashAttribution:{accountId:'leader',source:'RECORDED_AT_MOVEMENT'}})),{id:'future-income',amount:40,date:'2026-12-01',type:'INGRESO',concept:'MANUAL',cashAccountId:'leader'}];
 const expenses=[{id:'spent',amount:20,date:'2026-11-30',type:'EGRESO',cashAccountId:'leader'},{id:'reserved',amount:30,date:'2026-12-02',type:'EGRESO',cashAccountId:'leader'}];
 return {projectId:'demo-spark-transition',orgId:'v2-mi-cartera-pilot',businessDate:'2026-11-30',snapshotReadTime:'2026-11-30T17:00:00.000Z',credits:[credit],payments,entries,expenses,existingControlIds:[]};
}
function control(p,id){return p.createIntents.find(x=>x.id===id)?.data;}
test('plans create-only reconciled controls and a PREPARED release without changing any input',()=>{
 const input=fixture(),before=JSON.stringify(input),p=plan(input);
 assert.equal(JSON.stringify(input),before);assert.equal(p.inputSHA256Before,p.inputSHA256After);assert.equal(p.originalFinancialRowsUnchanged,true);
 assert.equal(p.status,'PREPARED');assert.equal(p.activationAllowed,false);assert.equal(control(p,'release').state,'PREPARED');assert.equal(control(p,'release').active,false);
 assert.ok(p.createIntents.every(x=>x.operation==='create'&&x.precondition.exists===false&&x.path.startsWith('orgs/v2-mi-cartera-pilot/financialControls/')&&/^[a-f0-9]{64}$/.test(x.sha256)));
 const cash=control(p,'cash--leader');assert.equal(cash.availableCents,97000);assert.equal(cash.reservedCents,3000);assert.equal(cash.futureIncomeCents,4000);assert.equal(cash.protocol,'spark-cash-v1');
 assert.equal(p.reconciliation.accounts[0].ledgerBalanceCents,100000);assert.equal(p.createIntents.filter(x=>x.data.recordType==='FUTURE_INCOME').length,1);assert.equal(p.createIntents.filter(x=>x.data.recordType==='EXPENSE_RESERVATION').length,1);
});
test('hashes and IDs are deterministic across repeated plans and collection ordering',()=>{const input=fixture(),one=plan(input),two=plan(copy(input));assert.deepEqual(one,two);input.entries.reverse();const reordered=plan(input);assert.equal(one.ledgerSnapshotSHA256,reordered.ledgerSnapshotSHA256);assert.equal(one.baselineId,reordered.baselineId);assert.deepEqual(one.createIntents,reordered.createIntents);});
test('preserves two real same-amount payments and two otherwise identical credit documents',()=>{const input=fixture(),other=copy(input.credits[0]);other.id='credit-b';other.principalPaid=0;other.interestPaid=0;other.schedule[0].paid=0;other.schedule[0].balance=60;input.credits.push(other);const p=plan(input);assert.equal(p.reconciliation.counts.payments,2);assert.equal(p.reconciliation.counts.credits,2);assert.equal(p.createIntents.filter(x=>x.data.recordType==='CREDIT_BASELINE').length,2);});
for(const [name,mutate,code]of [
 ['duplicate document',s=>s.entries.push(copy(s.entries[0])),'DUPLICATE_DOCUMENT_ID'],
 ['duplicate payment identity',s=>s.payments.push({...s.payments[0],id:'different-document',paymentId:s.payments[0].id,operationId:'different-operation'}),'DUPLICATE_PAYMENT_ID'],
 ['duplicate business operation',s=>s.payments[1].operationId=s.payments[0].operationId,'DUPLICATE_BUSINESS_OPERATION'],
 ['missing cash account',s=>{delete s.entries[0].cashAccountId;s.entries[0].workerId='current-assignment';},'AMBIGUOUS_CASH_ACCOUNT'],
 ['contradictory cash attribution',s=>s.entries[0].cashAttribution={accountId:'other'},'CONTRADICTORY_CASH_ACCOUNT'],
 ['sub-cent money',s=>s.expenses[0].amount=0.001,'INVALID_MONEY'],
 ['broken payment link',s=>s.entries[1].ref='other-payment','PAYMENT_CASH_LINK_MISMATCH'],
 ['broken payment amount',s=>s.entries[1].amount=11,'PAYMENT_CASH_LINK_MISMATCH'],
 ['unreconciled payment components',s=>s.payments[0].interestAmount=4,'PAYMENT_AMOUNT_MISMATCH'],
 ['unreconciled credit paid balance',s=>s.credits[0].principalPaid=11,'CREDIT_PAYMENT_RECONCILIATION_FAILED'],
 ['broken schedule',s=>s.credits[0].schedule[0].balance=41,'INVALID_SCHEDULE_BALANCE'],
 ['inconsistent snapshot read time',s=>s.entries[0].__readTime='2026-11-30T17:00:01.000Z','INCONSISTENT_SNAPSHOT_READ_TIME'],
 ['future reservations exceeding cash',s=>s.expenses[1].amount=2000,'INSUFFICIENT_RECONCILED_CASH'],
 ['existing cash control',s=>s.existingControlIds.push('cash--leader'),'EXISTING_CONTROL_COLLISION'],
 ['existing release marker',s=>s.existingControlIds.push('orgs/v2-mi-cartera-pilot/financialControls/release'),'EXISTING_CONTROL_COLLISION'],
 ['same ledger debit in two collections',s=>{s.expenses[0].operationId='same-debit';s.entries.push({...s.expenses[0],id:'duplicate-debit'});},'DUPLICATE_CASH_EFFECT'],
 ['business date after snapshot',s=>s.businessDate='2026-12-01','SNAPSHOT_BUSINESS_DATE_MISMATCH']
])test('blocks '+name,()=>{const input=fixture();mutate(input);assert.throws(()=>plan(input),e=>e.code===code,code);});
test('keeps persisted historical attribution when current worker assignment differs',()=>{const input=fixture();input.entries[0].workerId='current-worker';input.entries[0].cashAccountId='historical-worker';input.entries.push({id:'leader-opening',amount:100,date:'2026-11-01',type:'INGRESO',cashAccountId:'leader'});const p=plan(input);assert.equal(control(p,'cash--historical-worker').availableCents,100000);assert.equal(control(p,'cash--leader').availableCents,7000);});
test('future expenses are reserved once and future receipts never fund those reservations',()=>{const input=fixture();input.entries[0].amount=20;input.expenses[0].amount=10;input.expenses[1].amount=25;const p=plan(input);assert.equal(control(p,'cash--leader').availableCents,500);assert.equal(control(p,'cash--leader').futureIncomeCents,4000);const reservation=p.createIntents.find(x=>x.data.recordType==='EXPENSE_RESERVATION').data;assert.equal(reservation.state,'RESERVED');assert.equal(reservation.amountCents,2500);assert.equal(reservation.sourcePath,'orgs/v2-mi-cartera-pilot/expenses/reserved');});
test('mora receipts reconcile separately without changing the credit principal and interest',()=>{const input=fixture();input.payments.push({id:'mora',creditId:'credit-a',amount:5,capitalAmount:0,interestAmount:0,penaltyAmount:5,concept:'MORA',normalPaymentId:'payment-1',date:'2026-11-30',operationId:'payment-op-1-mora',cashMovementId:'mora-cash'});input.entries.push({id:'mora-cash',ref:'mora',amount:5,date:'2026-11-30',type:'INGRESO',concept:'COBRO_MORA',cashAccountId:'leader',operationId:'payment-op-1-mora'});assert.equal(control(plan(input),'cash--leader').availableCents,97500);});
test('blocks contradictory payment and receipt credit links without inferring assignment',()=>{const input=fixture();input.entries[1].creditId='different-credit';assert.throws(()=>plan(input),e=>e.code==='PAYMENT_CASH_LINK_MISMATCH');});
test('blocks a sub-cent secondary money field as well as the primary amount',()=>{const input=fixture();input.payments[0].balanceAfterPayment=0.001;assert.throws(()=>plan(input),e=>e.code==='INVALID_MONEY');});
test('blocks a mora payment linked to itself',()=>{const input=fixture();input.payments.push({id:'mora',creditId:'credit-a',amount:5,capitalAmount:0,interestAmount:0,penaltyAmount:5,concept:'MORA',normalPaymentId:'mora',date:'2026-11-30',operationId:'mora-op',cashMovementId:'mora-cash'});input.entries.push({id:'mora-cash',ref:'mora',amount:5,date:'2026-11-30',type:'INGRESO',concept:'COBRO_MORA',cashAccountId:'leader',operationId:'mora-op'});assert.throws(()=>plan(input),e=>e.code==='INVALID_MORA_LINK');});
test('prepared release explicitly declares the dated cash contract and source-bound future controls',()=>{const p=plan(fixture());assert.equal(control(p,'release').datedCashProtocol,'spark-dated-cash-v1');const future=p.createIntents.find(x=>x.data.recordType==='FUTURE_INCOME');assert.equal(future.id,planner.futureControlId('entries','future-income','INGRESO'));assert.equal(future.data.sourcePath,'orgs/v2-mi-cartera-pilot/entries/future-income');assert.match(future.data.sourceSHA256,/^[a-f0-9]{64}$/);assert.equal(future.data.provenance.ledgerSnapshotSHA256,p.ledgerSnapshotSHA256);});
test('originals fingerprint remains stable across a later consistent read of unchanged ledger rows',()=>{const first=fixture();for(const name of ['credits','payments','entries','expenses'])for(const row of first[name])row.__readTime=first.snapshotReadTime;const second=copy(first);second.snapshotReadTime='2026-11-30T18:00:00.000Z';for(const name of ['credits','payments','entries','expenses'])for(const row of second[name])row.__readTime=second.snapshotReadTime;const one=plan(first),two=plan(second);assert.match(one.originalsFingerprint,/^[a-f0-9]{64}$/);assert.equal(one.originalsFingerprint,two.originalsFingerprint);assert.notEqual(one.ledgerSnapshotSHA256,two.ledgerSnapshotSHA256);second.entries[0].amount=1001;assert.notEqual(one.originalsFingerprint,plan(second).originalsFingerprint);});
module.exports={fixture};
