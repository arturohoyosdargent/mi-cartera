const {test}=require('node:test'),a=require('node:assert/strict'),{boot}=require('./dom-harness.cjs');
const fixture=require(process.env.PARTNER_CALENDAR_FIXTURE||'./fixtures/partner-grouped-calendar.json'),C=require('../core/partner-loans.js');
const clone=x=>JSON.parse(JSON.stringify(x));
function masters(){return fixture.deliveries.map(x=>C.entry(C.create({...x,partner:fixture.partner})));}
function request(items=fixture.selectedInterests){return {id:'delivery-link-test',...fixture.deposit,cutoffDate:fixture.asOf,items:items.map(({loanId,due})=>({loanId,due}))};}
const expected=fixture.selectedInterests.map(q=>[q.loanId,q.due,fixture.deliveries.find(m=>m.id===q.loanId).date,q.amount]);
async function drain(){for(let i=0;i<6;i++)await new Promise(r=>setImmediate(r));}
for(const core of [C,require('../app/core/partner-loans.js')])test('delivery dates come from the four linked deliveries, independently of master and selection order',()=>{
 const source=masters().reverse(),before=clone(source),r=core.groupInterest(source,request());
 a.deepEqual(r.payment.interestItems.map(x=>[x.loanId,x.due,x.deliveryDate,x.amount]),expected);a.equal(r.payment.amount,450);a.deepEqual(source,before);
 const shuffled=[fixture.selectedInterests[3],fixture.selectedInterests[1],fixture.selectedInterests[0],fixture.selectedInterests[2]],p=core.groupInterest(source,request(shuffled)).payment;
 for(const item of p.interestItems)a.equal(item.deliveryDate,source.find(x=>x.id===item.loanId).partnerLoan.date);
 const sameDue=p.interestItems.filter(x=>x.due===fixture.selectedInterests[2].due);a.equal(new Set(sameDue.map(x=>x.loanId)).size,2);a.equal(new Set(sameDue.map(x=>x.deliveryDate)).size,2);
 const altered=masters();altered[0].partnerLoan.date=core.anniversary(altered[0].partnerLoan.date,-1);altered[0].date=altered[0].partnerLoan.date;
 const changed=core.groupInterest(altered,request()).payment.interestItems;a.equal(changed[0].deliveryDate,altered[0].partnerLoan.date);a.notEqual(changed[0].deliveryDate,r.payment.interestItems[0].deliveryDate);a.deepEqual(changed.slice(1),r.payment.interestItems.slice(1));
});
test('receipt preview and PNG preserve linked delivery dates and reject swapped same-day deliveries without writing a payment',async t=>{
 const h=await boot({fullShell:true,today:()=>fixture.asOf});t.after(()=>h.close());
 const source=masters(),r=C.groupInterest(source,request()),state=h.get(),updated=new Map(r.masters.map(x=>[x.id,x]));state.cashMovements=[...source.map(x=>updated.get(x.id)||x),r.payment];h.set(state);
 const before=JSON.stringify(h.get()),calls=h.commits.length,receipt=h.w.MiCarteraV2PartnerReceipt.build(r.payment.id);
 a.deepEqual(clone(receipt.interestItems.map(x=>[x.loanId,x.due,x.deliveryDate,x.amount])),expected);a.equal(receipt.amount,450);
 h.w.MiCarteraV2PartnerReceipt.preview(r.payment.id);await drain();const modal=h.w.document.getElementById('v2SharePreview');a.ok(modal);
 for(const row of expected){const formatted=h.w.MiCarteraV2ShareCard.fmt(row[2]);a.ok(modal.textContent.includes(formatted));a.ok(h.drawn.includes(formatted));}
 a.equal(JSON.stringify(h.get()),before);a.equal(h.commits.length,calls);
 const swapped=clone(state),items=swapped.cashMovements.at(-1).interestItems;[items[2].deliveryDate,items[3].deliveryDate]=[items[3].deliveryDate,items[2].deliveryDate];h.set(swapped);a.throws(()=>h.w.MiCarteraV2PartnerReceipt.build(r.payment.id),/historial|cuotas|coincide/);
 const missing=clone(state);missing.cashMovements=missing.cashMovements.filter(x=>x.id!==fixture.selectedInterests[0].loanId);h.set(missing);a.throws(()=>h.w.MiCarteraV2PartnerReceipt.build(r.payment.id),/historial|cuotas|coincide/);a.equal(h.commits.length,calls);
});
