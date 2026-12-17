'use strict';
const {test}=require('node:test'),a=require('node:assert/strict');
const {runtime}=require('./production-spark-runtime-fixture.cjs');
const F=require('../app/core/financial-engine'),S=require('../app/core/schedule-engine');
const clone=x=>JSON.parse(JSON.stringify(x));
function renewal(){
 const date='2026-12-16',old={id:'old-credit',clientId:'client',routeId:'route',workerId:'worker',capital:100,total:120,rate:20,term:2,freq:'weekly',principalPaid:20,interestPaid:4,penaltyPaid:0,status:'ACTIVO',version:1,schedule:S.generate({total:120,term:2,freq:'weekly',firstPaymentDate:'2026-12-02'})};
 Object.assign(old.schedule[0],{paid:24,balance:36,status:'PARCIAL'});
 const r=F.interestRenewal(old,{newCreditId:'new-credit',paymentId:'renewal-payment',interestAmount:16,operationId:'renewal-operation',date,rate:20,term:2,freq:'weekly',method:'V2_DURABLE'});
 Object.assign(r.newCredit,{routeId:'route',workerId:'worker',renewalMode:'INTEREST',previousBalance:96,netDisbursement:0,restDay:'',requestedFirstPaymentDate:'2026-12-23',firstPaymentDate:'2026-12-23'});
 r.newCredit.schedule=S.generate({total:96,term:2,freq:'weekly',firstPaymentDate:'2026-12-23'});r.newCredit.maturity=r.newCredit.schedule.at(-1).date;
 Object.assign(r.payment,{version:1,userId:'spark-matrix-admin',routeId:'route',workerId:'worker',workerAttribution:{source:'CREDIT_ASSIGNMENT_AT_RENEWAL'}});
 const input={operationId:'renewal-operation',type:'INTEREST_RENEWAL',entities:[{collection:'credits',kind:'set',data:r.oldCredit},{collection:'credits',kind:'create',data:r.newCredit},{collection:'payments',kind:'create',data:r.payment},{collection:'entries',kind:'create',data:{id:'renewal-entry',date,type:'INGRESO',amount:16,concept:'COBRO_INTERES',ref:r.payment.id,routeId:'route',version:1}}],audit:{id:'renewal-audit',actorId:'spark-matrix-admin',role:'admin',action:'INTEREST_RENEWAL',entityType:'CREDIT',entityId:r.newCredit.id,operationId:'renewal-operation',version:1,detail:{from:old.id,interest:16,term:2,freq:'weekly'}}};
 return {old,input};
}
function fixture(options){const value=renewal(),h=runtime(options);h.docs.set('credits/'+value.old.id,clone(value.old));return {...h,...value};}
function entity(input,collection,kind){return input.entities.find(e=>e.collection===collection&&(!kind||e.kind===kind)).data;}
test('production Spark interest renewal rejects forged financial terms and audit before any financial write',async()=>{
 const changes=[
  input=>{entity(input,'credits','create').capital=999;},
  input=>{entity(input,'payments').amount=999;entity(input,'entries').amount=999;},
  input=>{entity(input,'credits','create').schedule[0].date='2026-12-24';},
  input=>{entity(input,'credits','create').schedule[0].amount+=1;entity(input,'credits','create').schedule[0].balance+=1;entity(input,'credits','create').schedule[1].amount-=1;entity(input,'credits','create').schedule[1].balance-=1;},
  input=>{entity(input,'credits','set').principalPaid=0;},
  input=>{entity(input,'payments').workerId='another-worker';},
  input=>{delete entity(input,'credits','set').workerId;},
  input=>{entity(input,'credits','create').workerId=' worker ';},
  input=>{input.audit.role='supervisor';},
  input=>{input.audit.actorId='another-user';},
  input=>{input.audit.action='CREDIT_CREATED';}
 ];
 for(const mutate of changes){const h=fixture(),before=clone([...h.docs]);mutate(h.input);await a.rejects(h.send(h.input));a.deepEqual([...h.docs],before);}
});
test('production Spark interest renewal binds source state read by the committing transaction',async()=>{
 for(const change of [{capital:110},{principalPaid:30},{status:'RENOVADO',renewedTo:'other-credit'},{noReplay:true},{administrativeClosure:{noReplay:true}}]){
  const h=fixture();h.docs.set('credits/'+h.old.id,{...h.old,...change});const before=clone([...h.docs]);await a.rejects(h.send(h.input));a.deepEqual([...h.docs],before);
 }
});
test('production Spark interest renewal requires the authenticated manager role',async()=>{
 const h=fixture({role:'cobrador'}),before=clone([...h.docs]);await a.rejects(h.send(h.input),/ROLE|MANAGER|PERMISSION/i);a.deepEqual([...h.docs],before);
});
test('production Spark interest renewal commits once and safely retries its exact retained bundle',async()=>{
 const h=fixture();h.mode('after');a.equal((await h.send(h.input)).status,'QUEUED');a.equal(h.docs.get('credits/new-credit').capital,80);a.equal(h.docs.get('payments/renewal-payment').amount,16);
 const before=clone([...h.docs]);await h.api.flush();a.deepEqual([...h.docs],before);a.equal(h.api.inspect()[0].status,'SINCRONIZADO');a.equal((await h.send(h.input)).status,'ALREADY_APPLIED');
 const changed=clone(h.input);entity(changed,'payments').amount=17;await a.rejects(h.send(changed),/COLLISION|INVALID|REVIEW/);a.deepEqual([...h.docs],before);
});
test('production Spark interest renewal cannot apply a second successor or changed-session retry',async()=>{
 const h=fixture();await h.send(h.input);const other=runtime({docs:h.docs}),input=clone(h.input);input.operationId='another-operation';input.audit.id='another-audit';input.audit.operationId=input.operationId;input.audit.entityId='another-credit';
 for(const row of input.entities){if(row.collection==='credits'&&row.kind==='create'){row.data.id='another-credit';row.data.operationId=input.operationId;}if(row.collection==='credits'&&row.kind==='set')row.data.renewedTo='another-credit';if(row.collection==='payments'){row.data.id='another-payment';row.data.operationId=input.operationId;}if(row.collection==='entries'){row.data.id='another-entry';row.data.ref='another-payment';}}
 const before=clone([...h.docs]);await a.rejects(other.send(input),/VERSION|STATE|INVALID/);a.deepEqual([...h.docs],before);
 const pending=fixture();pending.mode('before');a.equal((await pending.send(pending.input)).status,'QUEUED');pending.change();pending.mode('ok');await a.rejects(pending.api.flush(),/SESSION.*CHANGED/);a.equal(pending.docs.has('credits/new-credit'),false);
});
