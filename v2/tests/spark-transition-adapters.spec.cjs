'use strict';
// New transition checks only: no previously approved suite is imported or rerun.
const {test}=require('node:test'),assert=require('node:assert/strict');
const Payment=require('../app/cloud/spark-native-payment'),Credit=require('../app/cloud/spark-native-credit'),Cash=require('../app/cloud/spark-native-cash');
const F=require('../app/core/financial-engine'),S=require('../app/core/schedule-engine');
const copy=value=>value===undefined?undefined:JSON.parse(JSON.stringify(value)),date='2026-10-19',actorId='fictional-manager';
function source(id='source') { return {id,clientId:'client',routeId:'route',workerId:'',capital:100,total:120,rate:20,term:3,freq:'daily',date:'2026-10-01',principalPaid:0,interestPaid:0,penaltyPaid:0,status:'ACTIVO',version:1,schedule:[{number:1,date:'2026-10-18',amount:30,paid:0,balance:30,status:'PENDIENTE'},{number:2,date:'2026-10-19',amount:50,paid:0,balance:50,status:'PENDIENTE'},{number:3,date:'2026-10-20',amount:40,paid:0,balance:40,status:'PENDIENTE'}]}; }
function audit(operationId,action,entityId,detail,role='admin') {return {id:'audit-'+operationId,actorId,role,action,entityType:action==='PAYMENT_RECORDED'?'PAYMENT':'CREDIT',entityId,operationId,at:'2026-10-19T12:00:00.000Z',detail,version:1};}
function write(collection,data,kind='create'){return {path:collection+'/'+data.id,kind,expectedVersion:kind==='create'?0:data.version-1,data};}
function paymentOperation({mora=0,role='admin',operationId='payment-intent',before=source()}={}){
 const allocation=F.allocateInstallment(before,{id:'payment-'+operationId,amount:40,date,operationId,method:'V2_DURABLE'},120),next=allocation.credit;
 next.schedule=copy(before.schedule);Object.assign(next.schedule[0],{paid:30,balance:0,status:'PAGADA'});Object.assign(next.schedule[1],{paid:10,balance:40,status:'PARCIAL'});
 const payment={...allocation.payment,version:1,userId:actorId,routeId:'route',workerId:'',workerAttribution:{source:'CREDIT_ASSIGNMENT_AT_PAYMENT'},installmentNumber:1,installmentNo:1,installmentFrom:1,installmentTo:2,totalInstallments:3,installmentApplications:[{number:1,amount:30,balanceBefore:30,balanceAfter:0,status:'PAGADA'},{number:2,amount:10,balanceBefore:50,balanceAfter:40,status:'PARCIAL'}],balanceAfterPayment:80};
 const entry={id:'entry-'+payment.id,date,type:'INGRESO',amount:40,concept:'COBRO_CUOTA',ref:payment.id,routeId:'route',version:1};
 const detail={creditId:before.id,amount:40,capitalAmount:33.33,interestAmount:6.67,routeId:'route',workerId:''};
 const writes=[write('credits',next,'set'),write('payments',payment),write('entries',entry)];
 if(mora){const mp={...payment,id:'mora-'+operationId,operationId:operationId+'-mora',normalPaymentId:payment.id,amount:mora,concept:'MORA',capitalAmount:0,interestAmount:0,penaltyAmount:mora};for(const key of ['installmentApplications','installmentNumber','installmentNo','installmentFrom','installmentTo','totalInstallments'])delete mp[key];Object.assign(payment,{agreedMoraAmount:mora,moraPaymentId:mp.id});writes.push(write('payments',mp),write('entries',{...entry,id:'entry-'+mp.id,amount:mora,ref:mp.id,concept:'COBRO_MORA'}));Object.assign(detail,{moraAmount:mora,moraPaymentId:mp.id,totalReceived:40+mora,moraWithinAgreement:true});}
 writes.push(write('audit',audit(operationId,'PAYMENT_RECORDED',payment.id,detail,role)));return {id:operationId,operationId,type:'PAYMENT',actorId,writes};
}
function creditOperation(type='CREDIT_CREATE',{operationId='credit-intent',creditId='new-credit',old=source()}={}){
 const terms={newCreditId:creditId,paymentId:'interest-'+operationId,operationId,date,rate:20,term:3,freq:'daily',newCapital:150,previousBalance:120,interestAmount:20,method:'V2_DURABLE'};
 const r=type==='INTEREST_RENEWAL'?F.interestRenewal(old,terms):type==='REFINANCE'?F.refinance(old,terms):null;
 const next=r?.newCredit||{id:creditId,clientId:'client',capital:100,total:120,rate:20,term:3,freq:'daily',principalPaid:0,interestPaid:0,penaltyPaid:0,status:'ACTIVO',version:1,date};
 Object.assign(next,{routeId:'route',workerId:'',restDay:'',requestedFirstPaymentDate:'2026-10-20',firstPaymentDate:'2026-10-20'});next.schedule=S.generateWithExtras({total:next.total,term:next.term,freq:next.freq,firstPaymentDate:next.firstPaymentDate,restDay:''});next.maturity=next.schedule.at(-1).date;
 if(r)Object.assign(next,{renewalMode:type==='INTEREST_RENEWAL'?'INTEREST':'REFINANCE',previousBalance:120,netDisbursement:type==='REFINANCE'?30:0});
 const writes=r?[write('credits',r.oldCredit,'set'),write('credits',next)]:[write('credits',next)];let detail;
 if(type==='INTEREST_RENEWAL'){Object.assign(r.payment,{version:1,userId:actorId,routeId:'route',workerId:'',workerAttribution:{source:'CREDIT_ASSIGNMENT_AT_RENEWAL'}});writes.push(write('payments',r.payment),write('entries',{id:'cash-'+operationId,date,type:'INGRESO',amount:20,concept:'COBRO_INTERES',ref:r.payment.id,routeId:'route',version:1}));detail={from:old.id,interest:20,term:3,freq:'daily'};}
 else {writes.push(write('expenses',{id:'cash-'+operationId,date,type:'EGRESO',amount:type==='REFINANCE'?30:100,concept:type==='REFINANCE'?'DESEMBOLSO_REFINANCIAMIENTO':'DESEMBOLSO_CREDITO',ref:next.id,routeId:'route',version:1}));detail=r?{from:old.id,previousBalance:120,newCapital:150,cashDisbursed:30,term:3,freq:'daily'}:{accepted:true,clientId:'client',capital:100};}
 writes.push(write('audit',audit(operationId,type==='CREDIT_CREATE'?'CREDIT_CREATED':type==='REFINANCE'?'CREDIT_REFINANCED':type,next.id,detail)));return {id:operationId,operationId,type,actorId,writes};
}
function fixture(op,{before=source(),releaseProtocol='spark-credit-intent-v2'}={}){
 const docs=new Map([['credits/'+before.id,copy(before)],['clients/client',{id:'client',routeId:'route',workerId:''}],['financialControls/release',{protocol:'SPARK_NATIVE_BASELINE',state:'ACTIVE',baselineId:'fictional-baseline',creditIndexProtocol:releaseProtocol}],['financialControls/cash--leader',{id:'cash--leader',protocol:Cash.PROTOCOL,recordType:'CASH_POSITION',accountId:'leader',baselineId:'fictional-baseline',asOf:date,availableCents:100000,version:1,lastOperationId:''}]]);let failAfter=false,interleave;
 const adapter={async runAtomic(fn){const next=new Map([...docs].map(([key,value])=>[key,copy(value)])),writes=[];let written=false;const result=await fn({async get(key){assert.equal(written,false,'transaction reads precede writes');return copy(next.get(key)||null);},async set(key,value){written=true;writes.push(key);next.set(key,copy(value));}});if(writes.includes('operations/'+op.id)&&interleave){const run=interleave;interleave=null;run(docs);throw Object.assign(Error('Firestore conflict retries callback'),{code:'aborted'});}for(const [key,value]of next)docs.set(key,value);if(writes.includes('operations/'+op.id)&&failAfter){failAfter=false;throw Object.assign(Error('Acknowledgment lost'),{code:'unavailable'});}return result;}};
 const stamp=()=>({fictionalTimestamp:true}),cash=Cash.createSparkCash({stamp,today:()=>date}),factory=op.type==='PAYMENT'?Payment.createSparkPaymentStore:Credit.createSparkCreditStore;
 return {docs,store:factory({adapter,actorId,stamp,cash}),lostAck(){failAfter=true;},competingUpdate(fn){interleave=fn;},read:key=>copy(docs.get(key))};
}
test('Spark mixed receipt commits separate mora and combined cash exactly once after a lost acknowledgment',async()=>{
 const op=paymentOperation({mora:.75}),h=fixture(op);h.lostAck();await assert.rejects(h.store.execute(op),error=>error.code==='unavailable'&&error.noQueue===false);
 assert.equal(h.read('financialControls/cash--leader').availableCents,104075);const result=await h.store.execute(op);assert.equal(result.status,'ALREADY_APPLIED');assert.equal(result.operation.writeCount,6);
 assert.equal(result.result.credit.principalPaid,33.33);assert.equal(result.result.credit.interestPaid,6.67);assert.equal(result.result.credit.penaltyPaid,0);assert.equal(result.result.payment.balanceAfterPayment,80);assert.equal(result.result.moraPayment.penaltyAmount,.75);assert.equal(result.result.moraPayment.normalPaymentId,result.result.payment.id);assert.equal(result.result.moraEntry.operationId,op.id+'-mora');assert.equal(result.result.moraEntry.nativePaymentOperationId,op.id);assert.equal(h.read('financialControls/cash--leader').availableCents,104075);
});
test('Spark mora rejects collector authority and a schedule with no overdue balance before preparing any documents',async()=>{
 for(const role of ['cobrador','admin']){const before=source();if(role==='admin')before.schedule.forEach(row=>row.date='2026-10-20');const op=paymentOperation({mora:1,role,before}),h=fixture(op,{before});await assert.rejects(h.store.execute(op),error=>error.noQueue===true&&error.code===(role==='cobrador'?'permission-denied':'failed-precondition'));assert.equal(h.read('paymentProposals/'+op.id),undefined);assert.equal(h.read('financialControls/cash--leader').availableCents,100000);}
});
test('Spark mora rejects broken linkage, changed allocation and hidden penalty debt changes',async()=>{
 const changes=[op=>{op.writes.find(w=>w.data.concept==='MORA').data.normalPaymentId='foreign';},op=>{op.writes.find(w=>w.path.startsWith('credits/')).data.penaltyPaid=1;},op=>{op.writes.find(w=>w.data.concept==='MORA').data.capitalAmount=1;},op=>{op.writes.find(w=>w.path.startsWith('audit/')).data.detail.totalReceived=999;}];
 for(const mutate of changes){const op=paymentOperation({mora:1});mutate(op);const h=fixture(op);await assert.rejects(h.store.execute(op),error=>error.code==='invalid-argument'&&error.noQueue===true);assert.equal(h.read('operations/'+op.id),undefined);assert.equal(h.read('credits/source').version,1);}
});
test('Spark stale payment source exposes a nonretryable version conflict without changing money',async()=>{
 const op=paymentOperation(),before={...source(),version:2},h=fixture(op,{before});await assert.rejects(h.store.execute(op),error=>error.code==='failed-precondition'&&/VERSION_CONFLICT/.test(error.message)&&error.noQueue===true);assert.equal(h.read('payments/payment-payment-intent'),undefined);assert.equal(h.read('financialControls/cash--leader').availableCents,100000);
});
test('Spark exact payment ID collision is permanent and the original receipt remains unchanged',async()=>{
 const op=paymentOperation(),h=fixture(op);await h.store.execute(op);const changed=copy(op);changed.writes.find(w=>w.path.startsWith('audit/')).data.detail.extra='changed';await assert.rejects(h.store.execute(changed),error=>error.code==='already-exists'&&/OPERATION_ID_COLLISION/.test(error.message)&&error.noQueue===true);assert.equal(h.read('financialControls/cash--leader').availableCents,104000);
});
test('Spark credit intent allows two separately confirmed credits with identical legitimate commercial terms',async()=>{
 const first=creditOperation(),h=fixture(first);await h.store.execute(first);const second=creditOperation('CREDIT_CREATE',{operationId:'second-intent',creditId:'second-credit'});await h.store.execute(second);assert.equal(h.read('credits/new-credit').version,1);assert.equal(h.read('credits/second-credit').version,1);assert.equal(h.read('financialControls/cash--leader').availableCents,80000);
});
test('Spark renewal source claim is bound to source version and original acceptance survives exact retry',async()=>{
 const op=creditOperation('INTEREST_RENEWAL'),h=fixture(op);const first=await h.store.execute(op),marker=h.read('financialControls/credit-source--source--v1');assert.equal(marker.recordType,'CREDIT_INTENT');assert.equal(marker.protocol,'spark-credit-intent-v2');assert.equal(marker.expectedVersion,1);assert.equal(marker.oldCreditId,'source');assert.equal((await h.store.execute(op)).status,'ALREADY_APPLIED');assert.equal(first.result.entry.amount,20);assert.equal(h.read('financialControls/cash--leader').availableCents,102000);
 const competitor=creditOperation('REFINANCE',{operationId:'competing-renewal',creditId:'competitor'});await assert.rejects(h.store.execute(competitor),error=>error.code==='failed-precondition'&&error.noQueue===true);assert.equal(h.read('credits/competitor'),undefined);
});
test('Spark credit protocol requires explicit v2 baseline and preserves the 100-character intent/source ID domain',async()=>{
 const legacy=creditOperation(),old=fixture(legacy,{releaseProtocol:'spark-credit-index-v1'});await assert.rejects(old.store.execute(legacy),error=>error.code==='failed-precondition'&&error.noQueue===true);assert.equal(old.read('creditProposals/'+legacy.id),undefined);
 const op=creditOperation('CREDIT_CREATE',{operationId:'x'.repeat(100)});for(const w of op.writes.filter(w=>/^(audit|expenses)\//.test(w.path))){const collection=w.path.split('/')[0];w.data.id=collection==='audit'?'independent-audit':'independent-cash';w.path=collection+'/'+w.data.id;}const h=fixture(op);await h.store.execute(op);assert.equal(h.read('financialControls/credit-intent--'+'x'.repeat(100)).creditId,'new-credit');
 const before=source('s'.repeat(100)),renewal=creditOperation('INTEREST_RENEWAL',{old:before}),r=fixture(renewal,{before});await r.store.execute(renewal);assert.equal(r.read('financialControls/credit-source--'+'s'.repeat(100)+'--v1').oldCreditId,before.id);
});
test('Spark renewal rejects authoritative invalid requested dates, monthly same-day start, rest day and oversized term',()=>{
 const changes=[c=>{c.requestedFirstPaymentDate='2026-02-30';c.date='2026-02-01';},c=>{c.requestedFirstPaymentDate='2026-10-18';},c=>{c.freq='monthly';c.requestedFirstPaymentDate=date;},c=>{c.restDay='01';},c=>{c.term=601;}];
 for(const mutate of changes){const op=creditOperation('INTEREST_RENEWAL'),c=op.writes.find(w=>w.kind==='create'&&w.path.startsWith('credits/')).data;mutate(c);c.schedule=S.generateWithExtras({total:c.total,term:c.term,freq:c.freq,firstPaymentDate:c.requestedFirstPaymentDate,restDay:c.restDay});c.firstPaymentDate=c.schedule[0].date;c.maturity=c.schedule.at(-1).date;const p=Credit.proposal(op,actorId);assert.throws(()=>Credit.validate(p,source(),null),/DATE|TERMS|RENEWAL/);}
});
test('Spark renewal accepts a valid chosen accounting date independently of the current business date',()=>{
 const op=creditOperation('INTEREST_RENEWAL'),next=op.writes.find(w=>w.kind==='create'&&w.path.startsWith('credits/')).data,old=op.writes.find(w=>w.kind==='set').data;next.date='2026-10-17';old.renewedAt='2026-10-17';for(const w of op.writes.filter(w=>/^(payments|entries)\//.test(w.path)))w.data.date='2026-10-17';assert.ok(Credit.validate(Credit.proposal(op,actorId),source(),null).length>0);
});
test('Spark interest renewal refuses a corrupted source schedule/paid baseline before any proposal',async()=>{
 const before=source();before.interestPaid=1;const op=creditOperation('INTEREST_RENEWAL',{old:before}),h=fixture(op,{before});await assert.rejects(h.store.execute(op),error=>error.code==='failed-precondition'&&error.noQueue===true);assert.equal(h.read('creditProposals/'+op.id),undefined);
});
test('Spark renewal source certificates expose the paid and amount totals required to verify the monetary baseline',()=>{
 const before=source();before.principalPaid=20;before.interestPaid=4;Object.assign(before.schedule[0],{paid:24,balance:6,status:'PARCIAL'});const proposal=Credit.proposal(creditOperation('INTEREST_RENEWAL',{old:before}),actorId),parts=Credit.certificates(proposal,before,'old');
 assert.deepEqual(parts[0].regularPrefix,[0,2400]);assert.deepEqual(parts[0].extraPrefix,[0,3000]);assert.deepEqual(parts[2].prefix,[5600,9600]);assert.deepEqual(parts[2].regularPrefix,[2400,2400]);assert.deepEqual(parts[2].extraPrefix,[8000,12000]);
});
test('Spark payment emits immutable ledger audit and optional mora authorizations before its financial transaction',async()=>{
 for(const mora of [0,1]){const op=paymentOperation({mora}),h=fixture(op);await h.store.execute(op);for(const kind of ['ledger','audit',...(mora?['mora']:[])])assert.deepEqual(h.read('paymentAuthorizations/'+op.id+'--'+kind),{id:op.id+'--'+kind,protocol:'spark-payment-v1',operationId:op.id,actorId,creditId:'source',expectedVersion:1,kind});assert.equal(h.read('paymentAuthorizations/'+op.id+'--mora')!==undefined,mora>0);}
});
module.exports={source,paymentOperation,creditOperation,fixture};
