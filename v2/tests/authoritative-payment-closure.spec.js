'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const Q=require('../core/offline-operation-queue'),O=require('../cloud/operational-sync');
const {createCollectorPaymentService}=require('../../functions/v2-collector-payment');
const clone=value=>JSON.parse(JSON.stringify(value)),ROOT=path.resolve(process.env.SOURCE||path.join(__dirname,'..'));
const closures={
 rowStatus:row=>row.status='CERRADO_ADMIN',
 rowNoReplay:row=>row.noReplay=true,
 rowClosure:row=>row.administrativeClosure={noReplay:true},
 operationStatus:row=>row.operation.status='CERRADO_ADMIN',
 operationNoReplay:row=>row.operation.noReplay=true,
 operationClosure:row=>row.operation.administrativeClosure={noReplay:true},
 blocked:row=>row.status='BLOQUEADO',
 conflict:row=>row.status='CONFLICTO'
};
function payload(id='c1'){return {operationId:'op-'+id,type:'PAYMENT',entities:[{collection:'credits',kind:'set',data:{id,version:2}},{collection:'payments',kind:'create',data:{id:'p-'+id,creditId:id,userId:'u1',amount:20,version:1}}]};}
function fixture(source){
 const prefix='orgs/v2-mi-cartera-pilot/',credit=id=>({id,clientId:'client1',routeId:'r1',workerId:'w1',capital:100,total:120,principalPaid:0,interestPaid:0,penaltyPaid:0,status:'ACTIVO',version:1,schedule:[{number:1,date:'2026-10-10',amount:120,paid:0,balance:120,status:'PENDIENTE'}]});
 let docs=new Map([[prefix+'members/u1',{active:true,role:'admin',routeIds:['r1']}],[prefix+'credits/c1',credit('c1')],[prefix+'credits/c2',credit('c2')]]),calls=0,lostAck=false;
 const service=createCollectorPaymentService({now:()=> '2026-10-13T12:00:00.000Z',businessDate:()=> '2026-10-13',runAtomic:async run=>{const draft=new Map([...docs].map(([key,value])=>[key,clone(value)])),result=await run({get:async key=>clone(draft.get(key)??null),set:async(key,value)=>draft.set(key,clone(value)),create:async(key,value)=>draft.set(key,clone(value))});docs=draft;return result;}});
 const storage=new Map([['mi-cartera-v2-local-owner','u1']]),auth={uid:'u1',role:'admin',ready:true,routeIds:['r1']};
 // These cases exercise the optional callable contract. The production Spark
 // B2 contract is covered separately below with the real transaction store.
 const w={navigator:{onLine:true},localStorage:{getItem:key=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,String(value))},addEventListener(){},MI_CARTERA_V2_PILOT_CONFIG:{backendMode:'functions'},MI_CARTERA_V2_FIREBASE_TEMPLATE:{projectId:'demo-mi-cartera-v2'},MiCarteraV2VersionGuard:{requireReady(){}},MiCarteraV2AuthCloudGate:{ORG:'v2-mi-cartera-pilot',requireReady:()=>({...auth})},MiCarteraV2PilotConfig:{evaluate:()=>({ready:true})},MiCarteraV2SessionStorage:{capture:()=>({projectId:'demo-mi-cartera-v2',generation:'same-custody'}),assertCurrent(){},queueKey:()=> 'fixture-payment-queue'},MiCarteraV2FirestoreAdapter:{createFirestoreAtomicAdapter:()=>({})},MiCarteraV2Store:{createStore:()=>({execute(){throw Error('FINANCIAL_FALLBACK_FORBIDDEN')}})},MiCarteraV2OfflineQueue:Q,MiCarteraV2OperationalSync:O,MiCarteraV2SyncBridge:{configure(sync){this.sync=sync}},firebaseFunctionsV2:{recordInstallment:async input=>{calls++;const result=await service.execute({uid:'u1'},input);if(lostAck){lostAck=false;throw Object.assign(Error('lost ACK'),{code:'functions/unavailable'})}return result;}}};
 vm.runInNewContext(fs.readFileSync(path.join(ROOT,source),'utf8'),{window:w});
 const runtime=w.MiCarteraV2CloudRuntime.configure({orgId:'v2-mi-cartera-pilot'});
 return {w,runtime,submit:input=>w.MiCarteraV2SyncBridge.sync.submit(input),calls:()=>calls,read:key=>docs.get(prefix+key),raw:()=>storage.get('fixture-payment-queue'),close(change){const rows=JSON.parse(storage.get('fixture-payment-queue'));change(rows[0]);storage.set('fixture-payment-queue',JSON.stringify(rows));},loseAck(){lostAck=true;}};
}

// Every boundary below is fictional memory; no Firebase project is contacted.
const {runtime:productionRuntime}=require('./production-spark-runtime-fixture.cjs');
const {operation:paymentOperation}=require('./spark-native-payment-fixture.cjs');
function sparkFixture(){
 const docs=new Map(),batches=[];let calls=0,callables=0,lostAck=false,tail=Promise.resolve();
 const adapter={runAtomic(fn){calls++;const task=tail.then(async()=>{const draft=new Map([...docs].map(([key,value])=>[key,clone(value)])),writes=[];let writing=false;
  const result=await fn({get:async key=>{a.equal(writing,false,'all reads must precede writes');return clone(draft.get(key)??null)},set:async(key,value)=>{writing=true;writes.push(key);draft.set(key,clone(value))}});
  docs.clear();for(const [key,value]of draft)docs.set(key,value);batches.push(writes);
  if(lostAck&&writes.some(key=>key.startsWith('operations/'))){lostAck=false;throw Object.assign(Error('lost ACK'),{code:'unavailable'})}return result;
 });tail=task.catch(()=>{});return task;}};
 const h=productionRuntime({adapter,docs}),request=(id='c1')=>{
  const template=paymentOperation(),operationId='op-'+id,credit={...clone(template.writes[0].data),id},payment={...clone(template.writes[1].data),id:'p-'+id,creditId:id,userId:h.auth.uid,operationId},entry={...clone(template.writes[2].data),id:'e-'+id,ref:payment.id},audit={...clone(template.writes[3].data),id:'audit-'+id,actorId:h.auth.uid,action:'PAYMENT_RECORDED',entityId:payment.id,operationId};
  return {operationId,type:'PAYMENT',entities:[{collection:'credits',kind:'set',data:credit},{collection:'payments',kind:'create',data:payment},{collection:'entries',kind:'create',data:entry}],audit};
 };
 for(const id of ['c1','c2']){const credit=request(id).entities[0].data;Object.assign(credit,{version:1,principalPaid:0,interestPaid:0});credit.schedule=credit.schedule.map(row=>({...row,paid:0,balance:row.amount,status:'PENDIENTE'}));docs.set('credits/'+id,credit);}
 h.w.firebaseFunctionsV2={recordInstallment(){callables++;throw Error('SPARK_CALLABLE_FORBIDDEN')}};
 return {...h,request,batches,calls:()=>calls,callables:()=>callables,raw:()=>h.storage.get('spark-matrix-queue'),close(change){const rows=JSON.parse(this.raw());change(rows[0]);h.storage.set('spark-matrix-queue',JSON.stringify(rows));},loseAck(){lostAck=true;}};
}
for(const [name,close]of Object.entries(closures))test('production Spark B2 '+name+' blocks recovery and direct retry without changing financial data or queue bytes',async()=>{
 const h=sparkFixture(),input=h.request(),before=clone([...h.docs]);h.w.navigator.onLine=false;a.equal((await h.send(input)).status,'QUEUED');h.close(close);const preserved=h.raw();
 a.throws(()=>h.api.pendingPayment('c1',1),error=>error.message==='OPERATION_ID_COLLISION'&&error.noQueue===true);
 h.w.navigator.onLine=true;await a.rejects(h.send(input),error=>error.message==='OPERATION_ID_COLLISION'&&error.noQueue===true);
 a.equal((await h.api.flush()).applied,0);a.equal(h.calls(),0);a.equal(h.callables(),0);a.deepEqual([...h.docs],before);a.equal(h.raw(),preserved);
});
test('production Spark B2 keeps a closed credit untouched while accepting an unrelated payment with its exact atomic ACK',async()=>{
 const h=sparkFixture();h.w.navigator.onLine=false;await h.send(h.request());h.close(closures.rowNoReplay);const closed=JSON.parse(h.raw())[0];h.w.navigator.onLine=true;
 const input=h.request('c2'),ack=await h.send(input),op=h.w.MiCarteraV2SyncBridge.sync.operation(input);
 a.equal(ack.status,'APPLIED');a.equal(ack.protocol,'b2-atomic-payment-v1');a.equal(ack.operation.fingerprint,h.w.MiCarteraV2Store.fingerprint(op));a.equal(ack.operation.writeCount,4);
 a.equal(h.docs.get('credits/c1').version,1);a.equal(h.docs.has('payments/p-c1'),false);a.equal(h.docs.get('credits/c2').version,2);a.equal(h.docs.get('payments/p-c2').amount,40);a.equal(h.docs.get('entries/e-c2').amount,40);a.equal(h.docs.get('audit/audit-c2').actorId,h.auth.uid);
 a.deepEqual(JSON.parse(h.raw())[0],closed);a.equal(h.calls(),1);a.equal(h.callables(),0);
});
test('production Spark B2 lost ACK and exact accepted retries apply one credit/payment/cash/audit bundle',async()=>{
 const h=sparkFixture(),input=h.request();h.loseAck();a.equal((await h.send(input)).status,'QUEUED');const accepted=clone([...h.docs]);
 a.equal((await h.api.flush()).applied,1);a.equal(h.api.inspect()[0].status,'SINCRONIZADO');a.equal((await h.send(input)).status,'ALREADY_APPLIED');a.deepEqual([...h.docs],accepted);
 a.deepEqual(h.batches.filter(batch=>batch.length),[['credits/c1','payments/p-c1','entries/e-c1','audit/audit-c1','operations/op-c1']]);a.equal(h.callables(),0);
});
for(const source of ['app/cloud/runtime-cloud.js','cloud/runtime-cloud.js']){
 for(const [name,close] of Object.entries(closures))test(source+' '+name+' refuses recovery and direct payment retry before reaching endpoint',async()=>{
  const h=fixture(source);h.w.navigator.onLine=false;a.equal((await h.submit(payload())).status,'QUEUED');h.close(close);const preserved=h.raw();
  a.throws(()=>h.runtime.pendingPayment('c1',1),/PENDING_REVIEW_REQUIRED/);
  h.w.navigator.onLine=true;await a.rejects(h.submit(payload()),/PENDING_REVIEW_REQUIRED/);
  a.equal(h.calls(),0);a.equal(h.read('credits/c1').version,1);a.equal(h.read('payments/p-c1'),undefined);a.equal(h.raw(),preserved);
  a.equal((await h.runtime.flush()).applied,0);a.equal(h.raw(),preserved);
 });
 test(source+' a closed payment does not block an unrelated credit and accepted exact retries remain valid',async()=>{
  const h=fixture(source);h.w.navigator.onLine=false;await h.submit(payload());h.close(closures.rowNoReplay);h.w.navigator.onLine=true;
  a.equal((await h.submit(payload('c2'))).status,'APPLIED');a.equal(h.read('credits/c1').version,1);a.equal(h.read('credits/c2').version,2);a.equal(h.calls(),1);
  const accepted=fixture(source);accepted.loseAck();a.equal((await accepted.submit(payload())).status,'QUEUED');a.equal((await accepted.runtime.flush()).applied,1);a.equal(accepted.runtime.inspect()[0].status,'SINCRONIZADO');
  a.equal((await accepted.submit(payload())).status,'ALREADY_APPLIED');a.equal(accepted.read('credits/c1').version,2);
 });
}
