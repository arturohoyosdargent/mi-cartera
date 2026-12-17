// Real session projection/runtime/queue; every Cloud/SDK boundary is fictional memory.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {Window}=require('happy-dom'),Q=require('../core/offline-operation-queue'),S=require('../cloud/operational-sync'),T=require('../app/core/transaction-store');
const APP=path.join(__dirname,'../app'),ORG='v2-mi-cartera-pilot',UID='fixture-runtime-admin';
const deferred=()=>{let resolve;return {promise:new Promise(done=>resolve=done),resolve}};
async function fixture(source,{projectId='demo-mi-cartera-v2',barrier=null,reject=false,backendMode='functions',orgId=ORG}={}){
 const w=new Window({url:'https://fixture.invalid/',settings:{disableJavaScriptFileLoading:true,disableJavaScriptEvaluation:true}}),calls=[],documents=new Map(),clone=value=>value==null?value:JSON.parse(JSON.stringify(value));
 let auth={uid:UID,role:'admin',ready:true,authenticated:true,member:true,routeIds:[]};
 w.MI_CARTERA_V2_FIREBASE_TEMPLATE={projectId};w.MI_CARTERA_V2_PILOT_CONFIG={orgId,backendMode};w.firebaseAuthV2={auth:{currentUser:{uid:UID}}};
 w.MiCarteraV2AuthCloudGate={ORG:orgId,requireReady:()=>({...auth}),state:()=>({...auth})};
 Object.defineProperty(w.navigator,'locks',{configurable:true,value:{request:async(_name,_options,callback)=>callback()}});
 const c=vm.createContext(w),load=file=>vm.runInContext(fs.readFileSync(file,'utf8'),c,{filename:file});load(path.join(APP,'session-storage-v2.js'));
 async function activate(){w.MiCarteraV2SessionStorage.activate({projectId:w.MI_CARTERA_V2_FIREBASE_TEMPLATE.projectId,orgId,uid:auth.uid});const raw=JSON.parse(w.localStorage.getItem(w.MiCarteraV2SessionStorage.KEY));raw.session={actorId:auth.uid,role:auth.role};w.localStorage.setItem(w.MiCarteraV2SessionStorage.KEY,JSON.stringify(raw));await w.MiCarteraV2SessionStorage.confirm(w.MiCarteraV2SessionStorage.capture())}await activate();
 const adapter={runAtomic:async run=>{calls.push({type:'runAtomic'});if(barrier)await barrier.promise;if(reject)throw Object.assign(Error('NETWORK_UNAVAILABLE'),{code:'unavailable'});const draft=new Map([...documents].map(([key,value])=>[key,clone(value)])),result=await run({get:async key=>clone(draft.get(key)||null),set:async(key,value)=>draft.set(key,clone(value))});documents.clear();for(const [key,value]of draft)documents.set(key,value);return result;}};
 w.MiCarteraV2VersionGuard={requireReady(){}};w.MiCarteraV2PilotConfig={evaluate:()=>({ready:true})};w.MiCarteraV2FirestoreAdapter={createFirestoreAtomicAdapter:()=>adapter};
 w.MiCarteraV2Store=T;w.MiCarteraV2OfflineQueue=Q;w.MiCarteraV2OperationalSync=S;w.MiCarteraV2SyncBridge={configure(sync){this.sync=sync},status:()=>({pending:0})};
 load(path.join(__dirname,source));const runtime=w.MiCarteraV2CloudRuntime.configure({orgId,db:{},doc(){},runTransaction(){}});
 const input={operationId:'fixture-runtime-operation',type:'CASH_MOVEMENT',entities:[{collection:'entries',kind:'create',data:{id:'fixture-runtime-cash',amount:5,version:1}}]};
 return {w,runtime,input,calls,documents,activate,change:uid=>{auth={...auth,uid};w.firebaseAuthV2.auth.currentUser={uid};w.dispatchEvent(new w.CustomEvent('v2-auth-cloud-state',{detail:auth}))},close:()=>w.happyDOM.abort()};
}
for(const source of ['../cloud/runtime-cloud.js','../app/cloud/runtime-cloud.js']){
 test(source+' queued custody uses project/org/UID and leaves old queue bytes untouched',async()=>{const h=await fixture(source,{reject:true});try{const legacy='[{"id":"fixture-closed","status":"CERRADO_ADMIN","administrativeClosure":{"noReplay":true}}]';h.w.localStorage.setItem('mi-cartera-v2-cloud-operations:'+UID,legacy);const out=await h.w.MiCarteraV2SyncBridge.sync.submit(h.input);assert.equal(out.status,'QUEUED');const key='mi-cartera-v2-cloud-operations-scoped:'+encodeURIComponent(JSON.stringify(['demo-mi-cartera-v2',ORG,UID]));assert.equal(JSON.parse(h.w.localStorage.getItem(key))[0].id,h.input.operationId);assert.equal(h.w.localStorage.getItem('mi-cartera-v2-cloud-operations:'+UID),legacy);assert.equal(h.w.MiCarteraV2SessionStorage.pending(),true)}finally{await h.close()}});
 test(source+' a late generic ACK is rejected after A-B-A session generation changes',async()=>{const barrier=deferred(),h=await fixture(source,{barrier});try{const task=h.w.MiCarteraV2SyncBridge.sync.submit(h.input);await new Promise(done=>setImmediate(done));h.change('fixture-other-user');await h.activate();h.change(UID);await h.activate();barrier.resolve();await assert.rejects(task,/V2_.*(SCOPE|SESSION|ACTOR|TAB).*CHANGED/);assert.equal(h.calls.length,1);assert.equal(h.runtime.inspect().length,0)}finally{barrier.resolve();await h.close()}});
 test(source+' a runtime cannot write after another tab invalidates its projection',async()=>{const h=await fixture(source);try{h.w.dispatchEvent(new h.w.StorageEvent('storage',{key:h.w.MiCarteraV2SessionStorage.KEY}));await assert.rejects(h.w.MiCarteraV2SyncBridge.sync.submit(h.input),/V2_SESSION_OTHER_TAB_CHANGED/);assert.equal(h.calls.length,0)}finally{await h.close()}});
 test(source+' a runtime cannot write after the Firebase project changes for the same UID',async()=>{const h=await fixture(source);try{h.w.MI_CARTERA_V2_FIREBASE_TEMPLATE={projectId:'demo-other-project'};await assert.rejects(h.w.MiCarteraV2SyncBridge.sync.submit(h.input),/V2_.*(PROJECT|SCOPE|SESSION)/);assert.equal(h.calls.length,0)}finally{await h.close()}});
}

test('B2 keeps a pending financial operation in its project and organization for the same UID',async()=>{
 const first=await fixture('../app/cloud/runtime-cloud.js',{backendMode:'b2-compatible',reject:true});
 const second=await fixture('../app/cloud/runtime-cloud.js',{backendMode:'b2-compatible',projectId:'demo-mi-cartera-second-project'});
 try{
  const legacyKey='mi-cartera-v2-cloud-operations:'+UID;
  const legacy='[{"id":"legacy-pending","status":"PENDIENTE","operation":{"id":"legacy-pending","type":"CASH_MOVEMENT","actorId":"'+UID+'"}}]';
  first.w.localStorage.setItem(legacyKey,legacy);
  assert.equal((await first.w.MiCarteraV2SyncBridge.sync.submit(first.input)).status,'QUEUED');
  const key=first.w.MiCarteraV2SessionStorage.queueKey({projectId:'demo-mi-cartera-v2',orgId:ORG,uid:UID});
  const scoped=first.w.localStorage.getItem(key);
  assert.ok(scoped,'B2 must use the existing scoped key');
  assert.equal(first.w.localStorage.getItem(legacyKey),legacy);
  second.w.localStorage.setItem(key,scoped);
  second.w.localStorage.setItem(legacyKey,legacy);
  assert.equal(second.w.MiCarteraV2SessionStorage.pending(),false);
  assert.equal(second.runtime.inspect().length,0);
  assert.equal((await second.runtime.flush()).applied,0);
  assert.equal(second.calls.length,0);
  assert.equal(second.w.localStorage.getItem(key),scoped);
  assert.equal(second.w.localStorage.getItem(legacyKey),legacy);
 }finally{await first.close();await second.close();}
});

test('production B2 custody records the real atomic receipt and exact replay without callables',async()=>{
 const h=await fixture('../app/cloud/runtime-cloud.js',{backendMode:'b2-compatible'});let callable=0;
 try{
  h.w.firebaseFunctionsV2={recordFinancialOperation(){callable++;throw Error('SPARK_MUST_NOT_REQUIRE_CALLABLE')}};
  const expected=h.w.MiCarteraV2SyncBridge.sync.operation(h.input),out=await h.w.MiCarteraV2SyncBridge.sync.submit(h.input);
  assert.equal(out.status,'APPLIED');assert.equal(out.protocol,'b2-atomic-financial-v1');assert.equal(out.operation.id,h.input.operationId);assert.equal(out.operation.writeCount,1);assert.equal(out.operation.fingerprint,T.fingerprint(expected));
  const cash=h.documents.get('entries/fixture-runtime-cash');assert.deepEqual(cash,{...h.input.entities[0].data,updatedAt:cash.updatedAt});
  assert.deepEqual(h.documents.get('operations/'+h.input.operationId),out.operation);assert.equal(h.documents.size,2);assert.equal(h.runtime.inspect()[0].status,'SINCRONIZADO');
  const committed=JSON.stringify([...h.documents]);assert.equal((await h.w.MiCarteraV2SyncBridge.sync.submit(h.input)).status,'ALREADY_APPLIED');assert.equal(JSON.stringify([...h.documents]),committed);assert.equal(callable,0);
 }finally{await h.close();}
});

test('production B2 A-B-A session changes abort the entire transaction and preserve queued custody',async()=>{
 const barrier=deferred(),h=await fixture('../app/cloud/runtime-cloud.js',{backendMode:'b2-compatible',barrier});
 try{
  const task=h.w.MiCarteraV2SyncBridge.sync.submit(h.input);await new Promise(done=>setImmediate(done));
  const key=h.w.MiCarteraV2SessionStorage.queueKey({projectId:'demo-mi-cartera-v2',orgId:ORG,uid:UID}),pending=h.w.localStorage.getItem(key);assert.ok(pending);
  h.change('fixture-other-user');await h.activate();h.change(UID);await h.activate();barrier.resolve();
  await assert.rejects(task,/V2_.*(SCOPE|SESSION|ACTOR|TAB).*CHANGED/);assert.equal(h.calls.length,1);assert.equal(h.documents.size,0);assert.equal(h.w.localStorage.getItem(key),pending);
 }finally{barrier.resolve();await h.close();}
});

for(const invalidation of ['tab','project'])test('production B2 '+invalidation+' invalidation blocks financial submission before an atomic write',async()=>{
 const h=await fixture('../app/cloud/runtime-cloud.js',{backendMode:'b2-compatible'});
 try{
  if(invalidation==='tab')h.w.dispatchEvent(new h.w.StorageEvent('storage',{key:h.w.MiCarteraV2SessionStorage.KEY}));
  else h.w.MI_CARTERA_V2_FIREBASE_TEMPLATE={projectId:'demo-other-project'};
  await assert.rejects(h.w.MiCarteraV2SyncBridge.sync.submit(h.input),/V2_.*(PROJECT|SCOPE|SESSION|TAB)/);assert.equal(h.calls.length,0);assert.equal(h.documents.size,0);
 }finally{await h.close();}
});
