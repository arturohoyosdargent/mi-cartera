const {test}=require('node:test'),assert=require('node:assert/strict');
const C=require('../core/partner-loans.js');
const clone=x=>JSON.parse(JSON.stringify(x));
function loan(id,day,amount=100,partner='Benji'){
  return C.entry(C.create({id,partner,date:'2026-11-'+day,firstDue:'2026-12-'+day,principal:amount*10,rate:10}));
}
function fixture(){return [loan('b08','08'),loan('b09','09'),loan('b13a','13'),loan('b13b','13',150),loan('b24','24'),loan('b25','25'),loan('b26','26')];}
function request(extra={}){return {id:'group-benji-1',date:'2026-12-15',operationNumber:' OP-081526 ',cutoffDate:'2026-12-15',items:[{loanId:'b08',due:'2026-12-08'},{loanId:'b09',due:'2026-12-09'},{loanId:'b13a',due:'2026-12-13'},{loanId:'b13b',due:'2026-12-13'}],...extra};}
test('Benji groups four matured interests into one S/450 cash expense while preserving capital and future installments',()=>{
  const source=fixture(),before=clone(source),result=C.groupInterest(source,request());
  assert.deepEqual(source,before);
  assert.equal(result.masters.length,4);
  assert.equal(result.payment.id,'group-benji-1');
  assert.equal(result.payment.type,'EGRESO');
  assert.equal(result.payment.category,'INTERES_SOCIO');
  assert.equal(result.payment.amount,450);
  assert.equal(result.payment.operationNumber,'OP-081526');
  assert.equal(result.payment.date,'2026-12-15');
  assert.equal(result.payment.cutoffDate,'2026-12-15');
  assert.equal(result.payment.overdueInterestBalance,0);
  assert.equal(result.payment.groupedInterest,true);
  assert.equal(result.payment.partner,'Benji');
  assert.equal(Object.hasOwn(result.payment,'operationId'),false);
  assert.deepEqual(result.payment.partnerLoanIds,['b08','b09','b13a','b13b']);
  assert.deepEqual(result.payment.interestItems.map(x=>[x.loanId,x.due,x.deliveryDate,x.amount]),[['b08','2026-12-08','2026-11-08',100],['b09','2026-12-09','2026-11-09',100],['b13a','2026-12-13','2026-11-13',100],['b13b','2026-12-13','2026-11-13',150]]);
  for(const [i,master] of result.masters.entries()){
    const old=source.find(x=>x.id===master.id),journal=master.partnerLoan.interestPayments.at(-1);
    assert.equal(master.version,old.version+1);
    assert.equal(C.balance(master.partnerLoan),C.balance(old.partnerLoan));
    assert.deepEqual(master.partnerLoan.repayments,old.partnerLoan.repayments);
    assert.deepEqual(master.partnerLoan.terms,old.partnerLoan.terms);
    assert.equal(journal.id,`group-benji-1--${i}`);
    assert.equal(journal.paymentId,'group-benji-1');
    assert.equal(result.payment.interestItems[i].journalId,journal.id);
  }
  const after=source.map(x=>result.masters.find(m=>m.id===x.id)||x);
  assert.equal(after.flatMap(x=>x.partnerLoan.interestPayments).length,4);
  assert.deepEqual(after.slice(4),source.slice(4));
  assert.deepEqual(after.slice(4).map(x=>C.nextDue(x.partnerLoan,'2026-12-15').date),['2026-12-24','2026-12-25','2026-12-26']);
  const summary=C.summary([...after,result.payment],[],'2026-12-15');
  assert.equal(summary.partnerInterestPaid,450);
  assert.equal(summary.partnerInterestDue,0);
  assert.equal(summary.cash,source.reduce((n,x)=>n+x.amount,0)-450);
});
test('group keeps legacy history and computes remaining matured balance for unselected loans of same partner',()=>{
  const source=fixture(),old=C.entry(C.create({id:'old',partner:'Benji',date:'2026-09-08',firstDue:'2026-10-08',principal:1000,rate:10}));
  old.partnerLoan=C.payInterest(old.partnerLoan,{id:'legacy',date:'2026-10-09',due:'2026-10-08',amount:100});source.push(old);
  const result=C.groupInterest(source,request({items:[{loanId:'old',due:'2026-11-08'},{loanId:'old',due:'2026-12-08'}]}));
  assert.equal(result.masters.length,1);
  assert.equal(result.masters[0].version,2);
  assert.deepEqual(result.masters[0].partnerLoan.interestPayments[0],old.partnerLoan.interestPayments[0]);
  assert.equal(result.payment.amount,200);
  assert.equal(result.payment.overdueInterestBalance,450);
  assert.deepEqual(result.payment.partnerLoanIds,['old']);
});
test('invalid, mixed-partner, future, duplicate and already paid selections fail without partial changes',()=>{
  const source=fixture(),before=clone(source);
  for(const input of [request({items:[]}),request({operationNumber:' '}),request({id:'bad/id'}),request({cutoffDate:'2026-12-14'}),request({items:[{loanId:'b24',due:'2026-12-24'}]}),request({items:[{loanId:'b08',due:'2026-12-08'},{loanId:'b08',due:'2026-12-08'}]}),request({items:[{loanId:'missing',due:'2026-12-08'}]}),request({items:[{loanId:'b08',due:'2026-12-09'}]})])assert.throws(()=>C.groupInterest(source,input));
  assert.throws(()=>C.groupInterest([...source,loan('other','08',100,'Otro')],request()));
  assert.throws(()=>C.groupInterest([...source,clone(source[0])],request()));
  assert.throws(()=>C.groupInterest(source,request({items:Array.from({length:51},()=>({loanId:'b08',due:'2026-12-08'}))})));
  assert.deepEqual(source,before);
  const result=C.groupInterest(source,request()),after=source.map(x=>result.masters.find(m=>m.id===x.id)||x),snapshot=clone(after);
  assert.throws(()=>C.groupInterest(after,request()));
  assert.throws(()=>C.groupInterest(after,request({id:'retry-other-id'})));
  assert.deepEqual(after,snapshot);
});
test('single-interest path remains available and core copies stay equivalent',()=>{
  const master=fixture()[0],paid=C.payInterest(master.partnerLoan,{id:'individual',date:'2026-12-15',due:'2026-12-08',amount:100});
  assert.deepEqual(paid.interestPayments,[{id:'individual',date:'2026-12-15',due:'2026-12-08',amount:100}]);
  assert.equal(C.balance(paid),1000);
  assert.deepEqual(require('../app/core/partner-loans.js').groupInterest(fixture(),request()),C.groupInterest(fixture(),request()));
});
