'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const ROOT=path.resolve(process.env.SOURCE||path.join(__dirname,'..')),F=require('../core/financial-engine'),S=require('../core/schedule-engine'),Q=require('../core/offline-operation-queue'),O=require('../cloud/operational-sync');
const {createInterestRenewalService}=require('../../functions/v2-interest-renewal');
const {runtime:productionRuntime}=require('./production-spark-runtime-fixture.cjs');
const clone=x=>JSON.parse(JSON.stringify(x)),base='orgs/v2-mi-cartera-pilot/';
// Explicit historical transport coverage. Production app/cloud uses the Spark
// B2 transaction contract, exercised below, rather than this optional callable.
function fixture({role='admin',unavailable=false}={}){
 const old={id:'old-credit',clientId:'same-client',routeId:'route-a',workerId:'worker-a',capital:100,total:120,rate:20,principalPaid:0,interestPaid:0,penaltyPaid:0,status:'ACTIVO',version:1,schedule:[{number:1,date:'2026-10-01',amount:120,paid:0,balance:120}]};
 const d=F.interestRenewal(old,{newCreditId:'new-credit',paymentId:'interest-pay',interestAmount:20,date:'2026-11-23',rate:20,term:2,freq:'weekly',operationId:'renew-op'});
 Object.assign(d.newCredit,{renewalMode:'INTEREST',routeId:'route-a',firstPaymentDate:'2026-11-30',requestedFirstPaymentDate:'2026-11-30',restDay:'',schedule:S.generate({total:120,term:2,freq:'weekly',firstPaymentDate:'2026-11-30'})});
 let docs=new Map([[base+'members/actor',{active:true,role,routeIds:['route-a']}],[base+'credits/old-credit',old]]),direct=0,auth={uid:'actor',role,ready:true,routeIds:['route-a']},lastInput;
 const service=createInterestRenewalService({now:()=> '2026-11-23T18:00:00.000Z',runAtomic:async fn=>{const draft=new Map([...docs].map(([k,v])=>[k,clone(v)]));const r=await fn({get:async k=>draft.get(k)||null,set:async(k,v)=>draft.set(k,clone(v)),create:async(k,v)=>{if(draft.has(k))throw Error('COLLISION');draft.set(k,clone(v))}});docs=draft;return r}});
 const storage=new Map([['mi-cartera-v2-local-owner','actor']]),w={navigator:{onLine:true},addEventListener(){},localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)},MI_CARTERA_V2_PILOT_CONFIG:{backendMode:'b2-compatible'},MI_CARTERA_V2_FIREBASE_TEMPLATE:{projectId:'demo-mi-cartera-v2'},MiCarteraV2VersionGuard:{requireReady(){}},MiCarteraV2AuthCloudGate:{requireReady:()=>({...auth})},MiCarteraV2PilotConfig:{evaluate:()=>({ready:true})},MiCarteraV2FirestoreAdapter:{createFirestoreAtomicAdapter:()=>({runAtomic:async()=>{direct++;throw Error('BROWSER_FINANCIAL_WRITE_FORBIDDEN')}})},MiCarteraV2Store:require('../core/transaction-store'),MiCarteraV2OfflineQueue:Q,MiCarteraV2OperationalSync:O,MiCarteraV2SyncBridge:{configure(sync){this.sync=sync}},firebaseFunctionsV2:{recordInterestRenewal:async input=>{lastInput=clone(input);if(unavailable)throw Object.assign(Error('Unavailable'),{code:'functions/unavailable'});return service.execute({uid:auth.uid},input)}}};
 vm.runInNewContext(fs.readFileSync(path.join(ROOT,'cloud/runtime-cloud.js'),'utf8'),{window:w});
 const runtime=w.MiCarteraV2CloudRuntime.configure({orgId:'v2-mi-cartera-pilot',db:{},doc(){},runTransaction(){}});
 const payload={operationId:'renew-op',type:'INTEREST_RENEWAL',entities:[{collection:'credits',kind:'set',data:d.oldCredit},{collection:'credits',kind:'create',data:d.newCredit},{collection:'payments',kind:'create',data:{...d.payment,version:1,userId:'actor'}},{collection:'entries',kind:'create',data:{id:'interest-cash',amount:20,ref:'interest-pay',version:1}}],audit:{id:'client-audit',actorId:'actor',action:'INTEREST_RENEWAL'}};
 return {w,runtime,payload,submit:()=>w.MiCarteraV2SyncBridge.sync.submit(payload),direct:()=>direct,input:()=>lastInput,read:k=>docs.get(base+k),change:()=>{auth={...auth,uid:'other-actor'}}};
}
for(const role of ['admin','supervisor'])test(role+' legacy callable interest renewal sends terms only and preserves canonical receipt',async()=>{
 const h=fixture({role}),r=await h.submit();a.equal(r.status,'APPLIED');a.equal(h.direct(),0);a.equal(r.result.payment.amount,20);a.equal(h.read('entries/interest-cash').amount,20);a.equal(h.input().interestAmount,undefined);a.equal(h.input().schedule,undefined);a.equal(h.input().newCreditId,'new-credit');a.equal((await h.submit()).status,'ALREADY_APPLIED');
});
test('legacy callable rejects collector and replacement account before financial writes',async()=>{
 const denied=fixture({role:'cobrador'});await a.rejects(denied.submit());a.equal(denied.direct(),0);a.equal(denied.read('payments/interest-pay'),undefined);
 const changed=fixture();changed.change();await a.rejects(changed.submit(),/ACTOR_CHANGED/);a.equal(changed.direct(),0);
});
test('unavailable legacy callable renewal stays unconfirmed and never queues a financial snapshot',async()=>{
 const h=fixture({unavailable:true});await a.rejects(h.submit(),/Unavailable/);a.equal(h.direct(),0);a.equal(h.runtime.inspect().length,0);a.equal(h.read('credits/old-credit').version,1);
});

const {boot}=require('./dom-harness.cjs');
async function renewalUI({malformed=false}={}){
 const h=await boot(),d=h.get(),old={id:'ui-old-credit',clientId:'c1',routeId:'r1',workerId:'local-worker',capital:100,total:120,rate:20,term:2,freq:'weekly',principalPaid:0,interestPaid:0,penaltyPaid:0,status:'ACTIVO',version:1,schedule:[{number:1,date:'2026-10-01',amount:120,paid:0,balance:120}]};
 d.credits=[old];d.payments=[];d.cashMovements=[];d.audit=[];h.set(d);h.w.MiCarteraV2Dates.today=()=> '2026-11-23';h.w.MI_CARTERA_V2_PILOT_CONFIG={backendMode:'functions',orgId:'v2-mi-cartera-pilot'};
 let docs=new Map([[base+'members/test-admin',{active:true,role:'admin'}],[base+'credits/'+old.id,{...old,workerId:'verified-server-worker'}]]),accepted;
 const service=createInterestRenewalService({now:()=> '2026-11-23T18:00:00.000Z',runAtomic:async fn=>{const draft=new Map([...docs].map(([k,v])=>[k,clone(v)]));const out=await fn({get:async k=>draft.get(k)||null,set:async(k,v)=>draft.set(k,clone(v)),create:async(k,v)=>draft.set(k,clone(v))});docs=draft;return out}});
 h.w.MiCarteraV2SyncBridge.submit=async op=>{
  const next=op.entities.find(e=>e.collection==='credits'&&e.kind==='create').data,pay=op.entities.find(e=>e.collection==='payments').data,entry=op.entities.find(e=>e.collection==='entries').data;
  accepted=await service.execute({uid:'test-admin'},{creditId:old.id,newCreditId:next.id,paymentId:pay.id,entryId:entry.id,operationId:op.operationId,expectedVersion:1,date:next.date,rate:next.rate,term:next.term,freq:next.freq,firstPaymentDate:next.requestedFirstPaymentDate,restDay:next.restDay,extraPayments:next.schedule.filter(q=>q.extra).map(q=>({date:q.date,amount:q.amount}))});
  const ack=clone(accepted);if(malformed)ack.result.entry.amount=999;return ack;
 };
 h.w.MiCarteraV2SharePreview={previewCredit(){}};
 return {h,accepted:()=>accepted};
}
async function confirmRenewal(h){
 const p=h.w.MiCarteraV2DurableActions.renewInterest('ui-old-credit'),doc=h.w.document;
 for(const [id,value] of Object.entries({v2RenewDate:'2026-11-23',v2RenewFirstDate:'2026-11-30',v2RenewRate:'20',v2RenewTerm:'2',v2RenewFreq:'weekly',v2RenewRest:''}))doc.getElementById(id).value=value;
 doc.getElementById('v2RenewReview').click();doc.getElementById('v2RenewAccepted').checked=true;doc.getElementById('v2RenewAccepted').onchange();doc.getElementById('v2ConfirmRenewal').click();await p;
}
test('optional callable UI renewal merges canonical credits, cash, history and exact audit',async()=>{
 const {h,accepted}=await renewalUI();try{await confirmRenewal(h);const r=accepted().result,d=h.get();a.equal(d.audit[0]?.id,r.audit.id,h.alerts.join('\n'));a.deepEqual(d.payments[0],r.payment);a.deepEqual(d.cashMovements[0],r.entry);a.equal(d.credits[1].workerId,'verified-server-worker');a.equal(h.w.MiCarteraV2CashMenu.analyze(d,{asOf:'2026-11-23'}).cash.physical,20)}finally{await h.close()}
});
test('malformed interest renewal acknowledgement never replaces the current local portfolio',async()=>{
 const {h}=await renewalUI({malformed:true});try{const before=h.get();await confirmRenewal(h);a.deepEqual(h.get(),before);a.ok(h.alerts.length)}finally{await h.close()}
});

function sparkRenewal({role='admin'}={}){
 const old={id:'old-credit',clientId:'same-client',routeId:'route-a',workerId:'worker-a',capital:100,total:120,rate:20,principalPaid:0,interestPaid:0,penaltyPaid:0,status:'ACTIVO',version:1,schedule:[{number:1,date:'2026-10-01',amount:120,paid:0,balance:120}]};
 const r=F.interestRenewal(old,{newCreditId:'new-credit',paymentId:'interest-pay',interestAmount:20,date:'2026-11-23',rate:20,term:2,freq:'weekly',operationId:'renew-op'});
 Object.assign(r.oldCredit,{version:2});Object.assign(r.newCredit,{version:1,renewalMode:'INTEREST',routeId:old.routeId,workerId:old.workerId,previousBalance:120,netDisbursement:0,requestedFirstPaymentDate:'2026-11-30',firstPaymentDate:'2026-11-30',maturity:'2026-12-07',restDay:'',schedule:S.generate({total:120,term:2,freq:'weekly',firstPaymentDate:'2026-11-30'})});
 const runtime=productionRuntime({role,docs:new Map([['credits/'+old.id,clone(old)]])});let callable=0;
 runtime.w.firebaseFunctionsV2={recordInterestRenewal(){callable++;throw Error('SPARK_MUST_NOT_REQUIRE_CALLABLE')}};
 const payment={...r.payment,version:1,userId:runtime.auth.uid,routeId:old.routeId,workerId:old.workerId,workerAttribution:{source:'CREDIT_ASSIGNMENT_AT_RENEWAL'}},entry={id:'interest-cash',date:'2026-11-23',type:'INGRESO',concept:'COBRO_INTERES',amount:20,ref:payment.id,routeId:old.routeId,version:1};
 const audit={id:'client-audit',actorId:runtime.auth.uid,role,action:'INTEREST_RENEWAL',entityType:'CREDIT',entityId:r.newCredit.id,operationId:'renew-op',at:'2026-11-23T18:00:00.000Z',detail:{from:old.id,interest:20,term:2,freq:'weekly'}};
 const payload={operationId:'renew-op',type:'INTEREST_RENEWAL',entities:[{collection:'credits',kind:'set',data:r.oldCredit},{collection:'credits',kind:'create',data:r.newCredit},{collection:'payments',kind:'create',data:payment},{collection:'entries',kind:'create',data:entry}],audit};
 return {...runtime,old,payload,callable:()=>callable,submit:()=>runtime.send(payload)};
}
function assertSparkReceipt(h,ack){
 const expected=h.w.MiCarteraV2SyncBridge.sync.operation(h.payload);
 a.equal(ack.protocol,'b2-atomic-financial-v1');a.equal(ack.operation.id,expected.id);a.equal(ack.operation.type,'INTEREST_RENEWAL');a.equal(ack.operation.writeCount,5);a.equal(ack.operation.fingerprint,h.w.MiCarteraV2Store.fingerprint(expected));a.ok(ack.operation.appliedAt);a.equal(h.callable(),0);
 for(const write of expected.writes){const stored=h.docs.get(write.path);a.deepEqual(stored,{...write.data,version:write.data.version||1,updatedAt:stored.updatedAt});}
 a.equal(h.docs.size,6);a.deepEqual(h.docs.get('operations/renew-op'),ack.operation);
}
for(const role of ['admin','supervisor'])test(role+' production Spark B2 renewal commits the exact credit chain, payment, cash and audit without callables',async()=>{
 const h=sparkRenewal({role}),ack=await h.submit();a.equal(ack.status,'APPLIED');assertSparkReceipt(h,ack);const committed=clone([...h.docs]);
 const replay=await h.submit();a.equal(replay.status,'ALREADY_APPLIED');assertSparkReceipt(h,replay);a.deepEqual([...h.docs],committed);
 const changed=clone(h.payload);changed.audit.detail.interest=21;await a.rejects(h.send(changed),/OPERATION_ID_COLLISION/);a.deepEqual([...h.docs],committed);
});
test('production Spark B2 unavailable renewal retains one exact intent without partial writes and recovers once',async()=>{
 const h=sparkRenewal(),before=clone([...h.docs]);h.mode('before');const pending=await h.submit();a.equal(pending.status,'QUEUED');a.deepEqual([...h.docs],before);a.equal(h.api.inspect().length,1);
 h.mode('ok');a.equal((await h.api.flush()).applied,1);const ack=await h.submit();a.equal(ack.status,'ALREADY_APPLIED');assertSparkReceipt(h,ack);a.equal((await h.api.flush()).applied,0);
});
test('production Spark B2 lost reply reuses the same renewal and never duplicates its receipt',async()=>{
 const h=sparkRenewal();h.mode('after');a.equal((await h.submit()).status,'QUEUED');a.equal(h.docs.get('credits/old-credit').version,2);a.equal(h.docs.size,6);const committed=clone([...h.docs]);
 a.equal((await h.api.flush()).applied,1);const ack=await h.submit();a.equal(ack.status,'ALREADY_APPLIED');assertSparkReceipt(h,ack);a.deepEqual([...h.docs],committed);
});
test('production Spark B2 renewal rejects changed session and stale credit without partial writes',async()=>{
 const changed=sparkRenewal(),before=clone([...changed.docs]);changed.change();await a.rejects(changed.submit(),/SESSION_GENERATION_CHANGED/);a.deepEqual([...changed.docs],before);a.equal(changed.callable(),0);
 const stale=sparkRenewal();stale.docs.get('credits/old-credit').version=2;const current=clone([...stale.docs]);await a.rejects(stale.submit(),/VERSION_CONFLICT/);a.deepEqual([...stale.docs],current);a.equal(stale.api.inspect()[0].status,'CONFLICTO');
});

async function sparkRenewalUI({role='admin',mutate}={}){
 const h=await boot({projectId:'demo-spark-transition'}),d=h.get(),old={id:'ui-old-credit',clientId:'c1',routeId:'r1',workerId:'local-worker',capital:100,total:120,rate:20,term:2,freq:'weekly',principalPaid:0,interestPaid:0,penaltyPaid:0,status:'ACTIVO',version:1,schedule:[{number:1,date:'2026-10-01',amount:120,paid:0,balance:120}]};
 const remote=productionRuntime({role,docs:new Map([['credits/'+old.id,clone(old)]])});let submitted,accepted,callable=0;
 d.credits=[old];d.payments=[];d.cashMovements=[];d.audit=[];d.session={actorId:remote.auth.uid,role:role.toUpperCase()};h.set(d);h.setAuth({...remote.auth,authenticated:true,member:true});h.w.localStorage.setItem('mi-cartera-v2-local-owner',remote.auth.uid);
 h.w.MiCarteraV2Dates.today=()=> '2026-11-23';h.w.MI_CARTERA_V2_PILOT_CONFIG={backendMode:'b2-compatible',orgId:'v2-mi-cartera-pilot'};h.w.MiCarteraV2Store=remote.w.MiCarteraV2Store;
 remote.w.firebaseFunctionsV2={recordInterestRenewal(){callable++;throw Error('SPARK_MUST_NOT_REQUIRE_CALLABLE')}};
 h.w.MiCarteraV2SyncBridge.submit=async op=>{submitted=clone(op);accepted=clone(await remote.send(op));const ack=clone(accepted);if(mutate)mutate(ack);return ack;};h.w.MiCarteraV2SharePreview={previewCredit(){}};
 return {h,remote,submitted:()=>submitted,accepted:()=>accepted,callable:()=>callable};
}
test('production Spark B2 UI merges the exact transaction proposal and audit after its real receipt',async()=>{
 const f=await sparkRenewalUI();try{await confirmRenewal(f.h);const d=f.h.get(),op=f.submitted();a.ok(op,f.h.alerts.join('\n'));a.deepEqual(f.h.alerts,[]);a.equal(f.accepted().protocol,'b2-atomic-financial-v1');a.equal(f.callable(),0);a.deepEqual(d.audit,[op.audit]);
  for(const entity of op.entities){const rows=entity.collection==='credits'?d.credits:entity.collection==='payments'?d.payments:d.cashMovements;a.deepEqual(rows.find(row=>row.id===entity.data.id),entity.data);const stored=f.remote.docs.get(entity.collection+'/'+entity.data.id);a.deepEqual(stored,{...entity.data,version:entity.data.version||1,updatedAt:stored.updatedAt});}
  const storedAudit=f.remote.docs.get('audit/'+op.audit.id);a.deepEqual(storedAudit,{...op.audit,version:1,updatedAt:storedAudit.updatedAt});a.equal(f.h.w.MiCarteraV2CashMenu.analyze(d,{asOf:'2026-11-23'}).cash.physical,20);
 }finally{await f.h.close()}
});
const malformedSparkReceipts={protocol:ack=>{ack.protocol='V2_INTEREST_RENEWAL_ENDPOINT'},id:ack=>{ack.operation.id='other-renewal'},type:ack=>{ack.operation.type='PAYMENT'},status:ack=>{ack.operation.status='PENDING'},writeCount:ack=>{ack.operation.writeCount=4},fingerprint:ack=>{ack.operation.fingerprint='forged'},appliedAt:ack=>{delete ack.operation.appliedAt}};
for(const [field,mutate] of Object.entries(malformedSparkReceipts))test('production Spark B2 UI rejects malformed '+field+' receipt without changing the local portfolio',async()=>{
 const f=await sparkRenewalUI({mutate});try{const before=f.h.get();await confirmRenewal(f.h);a.deepEqual(f.h.get(),before);a.ok(f.h.alerts.length);a.equal(f.remote.docs.size,6);a.equal(f.callable(),0);}finally{await f.h.close()}
});
test('production Spark B2 collector loads the payment module but cannot open an interest renewal write',async()=>{
 const f=await sparkRenewalUI({role:'cobrador'});try{const before=f.h.get();await f.h.w.MiCarteraV2DurableActions.renewInterest('ui-old-credit');a.deepEqual(f.h.get(),before);a.equal(f.submitted(),undefined);a.equal(f.remote.docs.size,1);a.ok(f.h.alerts.length);a.equal(f.callable(),0);}finally{await f.h.close()}
});
