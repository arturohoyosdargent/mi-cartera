const {test}=require('node:test'),assert=require('node:assert/strict');
const C=require('../core/partner-loans.js');
const clone=x=>JSON.parse(JSON.stringify(x));
function master(id,partner='Benji'){return C.entry(C.create({id,partner,date:'2026-09-08',firstDue:'2026-10-08',principal:1000,rate:10}));}
test('statement separates paid interests, pending at range end and capital returns using selected partner only',()=>{
  const a=master('benji'),b=master('other','Otro');
  a.partnerLoan=C.payInterest(a.partnerLoan,{id:'old',date:'2026-10-09',due:'2026-10-08',amount:100});
  a.partnerLoan=C.payInterest(a.partnerLoan,{id:'paid',date:'2026-12-10',due:'2026-11-08',amount:100});
  a.partnerLoan=C.repay(a.partnerLoan,{id:'capital',date:'2026-12-12',amount:200,nextMonthlyInterest:80});
  const source=[a,b],before=clone(source),s=C.statement(source,{partner:'Benji',from:'2026-12-01',to:'2026-12-15'});
  assert.deepEqual(source,before);
  assert.equal(s.partner,'Benji');assert.equal(s.from,'2026-12-01');assert.equal(s.to,'2026-12-15');
  assert.deepEqual(s.paidInterests,[{loanId:'benji',deliveryDate:'2026-09-08',due:'2026-11-08',date:'2026-12-10',amount:100,paymentId:'paid'}]);
  assert.deepEqual(s.pendingInterests,[{loanId:'benji',deliveryDate:'2026-09-08',due:'2026-12-08',date:'2026-12-08',amount:100,paymentId:''}]);
  assert.deepEqual(s.capitalReturns,[{loanId:'benji',deliveryDate:'2026-09-08',due:'',date:'2026-12-12',amount:200,paymentId:'capital'}]);
  assert.deepEqual(s.totals,{paidInterest:100,pendingInterest:100,capitalReturned:200});
});
test('statement uses actual grouped payment date and counts a later payment as pending at earlier cutoff',()=>{
  const a=master('benji'),r=C.groupInterest([a],{id:'batch',date:'2026-12-15',cutoffDate:'2026-12-15',operationNumber:'12345',items:[{loanId:'benji',due:'2026-11-08'},{loanId:'benji',due:'2026-12-08'}]}),after=r.masters;
  const earlier=C.statement(after,{partner:'Benji',from:'2026-12-01',to:'2026-12-14'});
  assert.equal(earlier.paidInterests.length,0);assert.equal(earlier.pendingInterests.length,1);assert.equal(earlier.totals.pendingInterest,100);
  const paid=C.statement(after,{partner:'Benji',from:'2026-12-15',to:'2026-12-15'});
  assert.equal(paid.paidInterests.length,2);assert.equal(paid.totals.paidInterest,200);assert.ok(paid.paidInterests.every(x=>x.paymentId==='batch'));
  assert.equal(paid.pendingInterests.length,0);
});
test('statement excludes tombstones and similar names, validates range and supports empty partner results',()=>{
  const a=master('benji'),b=master('similar','Benji 2'),c=master('gone');c.tombstone=true;
  assert.equal(C.statement([a,b,c],{partner:'Benji',from:'2026-12-01',to:'2026-12-15'}).pendingInterests.length,1);
  assert.deepEqual(C.statement([a],{partner:'Missing',from:'2026-12-01',to:'2026-12-15'}).totals,{paidInterest:0,pendingInterest:0,capitalReturned:0});
  for(const range of [{partner:'',from:'2026-12-01',to:'2026-12-15'},{partner:'Benji',from:'2026-12-16',to:'2026-12-15'},{partner:'Benji',from:'2026-02-30',to:'2026-12-15'}])assert.throws(()=>C.statement([a],range));
});
