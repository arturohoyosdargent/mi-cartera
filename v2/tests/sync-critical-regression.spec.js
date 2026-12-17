const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

const source=name=>fs.readFileSync(path.join(__dirname,'../app',name),'utf8');
// Published and worker responses share the release fixture, independently of the embedded guard.
const BUILD=JSON.parse(source('release.json')).build;
const deferred=()=>{let resolve,reject;const promise=new Promise((ok,no)=>{resolve=ok;reject=no});return {promise,resolve,reject}};
const turn=()=>new Promise(resolve=>setImmediate(resolve));

function refreshFixture(){
 const button={},fields=new Map([['manualRefreshButton',button]]),alerts=[];
 const state={syncs:0,renders:0,reloads:0,checks:0};
 const root={
  location:{reload(){state.reloads++}},
  MiCarteraV2AuthCloudGate:{state:()=>({ready:true})},
  MiCarteraV2CloudRehydration:{pending:()=>false,async rehydrate(){state.syncs++;await state.onRehydrate?.();return {status:'REHYDRATED'}}},
  MiCarteraV2SyncBridge:{status:()=>({pending:0})},
  V2UI:{render(){state.renders++}},
  MiCarteraV2VersionGuard:{
   async checkPublished(){state.checks++;await state.onCheck?.();return {updateAvailable:true}},
   async verify(){state.checks++;await state.onCheck?.();return {reason:'UPDATE_AVAILABLE',verified:false}}
  }
 };
 vm.runInNewContext(source('refresh-controller-v2.js'),{
  window:root,document:{readyState:'loading',addEventListener(){},getElementById:id=>fields.get(id),querySelector:()=>({id:'home'})},
  alert:message=>alerts.push(message),setTimeout(){}
 });
 return {state,fields,alerts,button,run:()=>root.MiCarteraV2Refresh.run(),unsaved:()=>root.MiCarteraV2Refresh.unsaved()};
}

// Removing one protected form ID from unsaved() must let these regressions fail.
for(const id of ['v2CollectionForm','v2RenewalHub','v2RenewalForm','v2RenewalReview']){
 test(`${id} blocks refresh before any cloud read until the form closes`,async()=>{
  const x=refreshFixture(),draft={amount:'125',review:true};
  x.fields.set(id,draft);
  assert.equal(x.unsaved(),true);
  await x.run();
  assert.equal(x.state.syncs,0);
  assert.equal(x.state.renders,0);
  assert.equal(x.state.checks,0);
  assert.equal(x.state.reloads,0);
  assert.equal(x.fields.get(id),draft);
  assert.match(x.alerts[0],/cobro|renovaci[oó]n/i);
  x.fields.delete(id);
  await x.run();
  assert.equal(x.state.syncs,1);
  assert.equal(x.state.reloads,1);
 });

 test(`${id} opened while rehydration waits blocks render and reload`,async()=>{
  const x=refreshFixture(),pending=deferred();
  x.state.onRehydrate=()=>pending.promise;
  const running=x.run();
  await turn();
  const draft={review:true};x.fields.set(id,draft);pending.resolve();
  await running;
  assert.equal(x.state.syncs,1);
  assert.equal(x.state.renders,0);
  assert.equal(x.state.checks,0);
  assert.equal(x.state.reloads,0);
  assert.equal(x.fields.get(id),draft);
  assert.match(x.button.title,/cobro|renovaci[oó]n/i);
 });

 test(`${id} opened while release checking waits blocks reload`,async()=>{
  const x=refreshFixture(),pending=deferred();
  x.state.onCheck=()=>pending.promise;
  const running=x.run();await turn();
  x.fields.set(id,{review:true});pending.resolve();await running;
  assert.equal(x.state.checks,1);
  assert.equal(x.state.reloads,0);
  assert.match(x.button.title,/cobro|renovaci[oó]n/i);
 });
}

function versionFixture({published=BUILD,workerBuild=BUILD,offline=false,ok=true,serviceWorker=true}={}){
 const badge={dataset:{}},button={},fields=new Map([['versionGuard',badge],['manualRefreshButton',button]]),alerts=[],requests=[],events=[],messages=new Set();
 const response=deferred(),workerReady=deferred(),workerReply=deferred();
 const state={published,workerBuild,offline,ok,registers:0,updates:0};
 const active={postMessage(message){if(message.type==='GET_BUILD')workerReply.promise.then(()=>{for(const listener of [...messages])listener({data:{type:'V2_BUILD',build:state.workerBuild},source:active})})}};
 const navigator={};
 if(serviceWorker)navigator.serviceWorker={
  controller:active,ready:workerReady.promise,
  addEventListener(type,listener){if(type==='message')messages.add(listener)},
  removeEventListener(type,listener){if(type==='message')messages.delete(listener)},
  async register(){state.registers++;return {active,async update(){state.updates++}}}
 };
 const root={dispatchEvent(event){events.push(event.detail)}};
 const context=vm.createContext({
  window:root,navigator,document:{readyState:'loading',addEventListener(){},getElementById:id=>fields.get(id),querySelector:()=>({id:'home'})},
  CustomEvent:class {constructor(type,{detail}){this.type=type;this.detail=detail}},console,
  setTimeout(fn,ms){if(ms===2500||ms===4000)queueMicrotask(fn)},
  alert:message=>alerts.push(message),
  fetch:async(url,options)=>{requests.push({url,options});await response.promise;if(state.offline)throw Error('OFFLINE');return {ok:state.ok,json:async()=>({build:state.published})}}
 });
 vm.runInContext(source('version-guard.js'),context);
 return {gate:root.MiCarteraV2VersionGuard,state,badge,button,fields,alerts,root,context,events,requests,response,workerReady,workerReply,
  release(){response.resolve();workerReady.resolve();workerReply.resolve()}};
}

// Prematurely marking verification true, bypassing release/SW, or gating auth on
// either network boundary must fail this test.
test('version stays operational and visibly checking until release and active worker both answer',async()=>{
 const x=versionFixture(),running=x.gate.verify();
 assert.equal(x.gate.requireReady(),true);
 assert.equal(x.gate.state().ready,true);
 assert.equal(x.gate.state().verified,false);
 assert.equal(x.gate.state().workerBuild,null);
 assert.match(x.badge.textContent,/^VERIFICANDO VERSIÓN/);
 assert.equal(x.badge.dataset.verified,'false');
 await turn();
 assert.equal(x.requests.length,1);
 assert.match(x.requests[0].url,/^\.\/release\.json\?ts=\d+$/);
 assert.equal(x.requests[0].options.cache,'no-store');
 x.response.resolve();x.workerReady.resolve();await turn();
 assert.equal(x.gate.state().verified,false);
 assert.match(x.badge.textContent,/^VERIFICANDO VERSIÓN/);
 x.workerReply.resolve();const result=await running;
 assert.equal(result.ready,true);assert.equal(result.verified,true);
 assert.equal(result.workerBuild,BUILD);
 assert.equal(result.publishedBuild,BUILD);
 assert.match(x.badge.textContent,/^VERSIÓN VERIFICADA/);
 assert.equal(x.badge.dataset.verified,'true');
 assert.ok(x.events.every(event=>event.ready===true));
 assert.equal(x.events[0].verified,false);
 assert.equal(x.events.at(-1).verified,true);
});

for(const [name,options] of [
 ['offline',{offline:true}],['HTTP error',{ok:false}],['invalid release',{published:{unexpected:true}}],
 ['published update',{published:'v2-published-next'}],['worker mismatch',{workerBuild:'v2-worker-old'}],
 ['missing service worker',{serviceWorker:false}]
])test(`${name} leaves finance ready without claiming version verification`,async()=>{
 const x=versionFixture(options),running=x.gate.verify();x.release();const result=await running;
 assert.equal(result.ready,true);
 assert.equal(x.gate.requireReady(),true);
 assert.equal(result.verified,false);
 assert.notEqual(result.reason,'READY');
 assert.doesNotMatch(x.badge.textContent,/^VERSIÓN VERIFICADA|OPERACIÓN BLOQUEADA/);
 assert.match(x.badge.textContent,/SIN VERIFICAR|ACTUALIZACIÓN DISPONIBLE/);
});

test('concurrent verification is single-flight and a later call retries independently',async()=>{
 const x=versionFixture(),first=x.gate.verify(),second=x.gate.verify();
 assert.equal(first,second);
 await turn();assert.equal(x.requests.length,1);
 x.release();await first;
 assert.equal(x.state.registers,1);
 const retry=x.gate.verify();assert.notEqual(retry,first);await retry;
 assert.equal(x.requests.length,2);
 assert.equal(x.state.registers,2);
 assert.equal(x.gate.state().verified,true);
});

function manualVersionFixture(options){
 const x=versionFixture(options);
 Object.assign(x.state,{syncs:0,renders:0,reloads:0});
 Object.assign(x.root,{
  location:{reload(){x.state.reloads++}},
  MiCarteraV2AuthCloudGate:{state:()=>({ready:true})},
  MiCarteraV2CloudRehydration:{pending:()=>false,async rehydrate(){x.state.syncs++;return {status:'REHYDRATED'}}},
  MiCarteraV2SyncBridge:{status:()=>({pending:0})},
  V2UI:{render(){x.state.renders++}}
 });
 vm.runInContext(source('refresh-controller-v2.js'),x.context);
 x.run=()=>x.root.MiCarteraV2Refresh.run();
 return x;
}

// A release-only manual check cannot recover the failed startup verification.
test('manual refresh retries offline startup and verifies the active worker with one new release fetch',async()=>{
 const x=manualVersionFixture({offline:true});x.release();await x.gate.verify();
 assert.equal(x.gate.state().verified,false);
 x.state.offline=false;const before=x.requests.length;await x.run();
 assert.equal(x.gate.state().verified,true);
 assert.match(x.badge.textContent,/^VERSIÓN VERIFICADA/);
 assert.equal(x.requests.length-before,1);
 assert.equal(x.state.registers,1);
 assert.equal(x.button.textContent,'✓ Actualizado');
 assert.equal(x.state.reloads,0);
});

test('manual refresh never claims success while the active worker still differs',async()=>{
 const x=manualVersionFixture({workerBuild:'v2-worker-old'});x.release();await x.gate.verify();
 const before=x.requests.length;await x.run();
 assert.equal(x.gate.state().verified,false);
 assert.equal(x.requests.length-before,1);
 assert.equal(x.button.textContent,'⚠ Revisar');
 assert.equal(x.button.disabled,false);
 assert.match(x.alerts.at(-1),/versi[oó]n/i);
 assert.equal(x.state.reloads,0);
});

test('a renewal form opened while manual verification awaits the worker prevents refresh success',async()=>{
 const x=manualVersionFixture();x.response.resolve();x.workerReady.resolve();
 const running=x.run();await turn();
 x.fields.set('v2RenewalForm',{review:true});x.workerReply.resolve();await running;
 assert.equal(x.button.textContent,'⚠ Pendiente');
 assert.match(x.button.title,/renovaci[oó]n/i);
 assert.equal(x.state.reloads,0);
 assert.ok(x.fields.has('v2RenewalForm'));
});
