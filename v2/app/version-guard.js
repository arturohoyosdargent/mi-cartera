// Mi Cartera PRO V2 — self-updating release freshness guard.
(function(root){'use strict';
const EMBEDDED_BUILD='v2-pilot-20261215-partner-grouped-interest-1';
const state={ready:false,verified:false,publishedBuild:EMBEDDED_BUILD,workerBuild:null,reason:'VERSION_NOT_VERIFIED'};
let verifyPromise=null;
const wait=(ms)=>new Promise(resolve=>setTimeout(resolve,ms));
async function checkPublished(){
 const response=await fetch('./release.json?ts='+Date.now(),{cache:'no-store'});
 if(!response.ok)throw new Error('RELEASE_UNAVAILABLE');
 const {build}=await response.json()||{};
 if(typeof build!=='string'||!build.trim())throw new Error('RELEASE_INVALID');
 const publishedBuild=build.trim();
 return {publishedBuild,updateAvailable:publishedBuild!==EMBEDDED_BUILD};
}
async function askBuild(sw){return new Promise((resolve,reject)=>{const done=e=>{if(e.data?.type==='V2_BUILD'){navigator.serviceWorker.removeEventListener('message',done);resolve(e.data.build)}};navigator.serviceWorker.addEventListener('message',done);sw.postMessage({type:'GET_BUILD'});setTimeout(()=>{navigator.serviceWorker.removeEventListener('message',done);reject(new Error('SERVICE_WORKER_BUILD_TIMEOUT'))},3000)})}
async function worker(expected){
 if(!('serviceWorker' in navigator))throw new Error('SERVICE_WORKER_UNAVAILABLE');
 const reg=await navigator.serviceWorker.register('./service-worker.js?build='+encodeURIComponent(expected),{scope:'./',updateViaCache:'none'});
 await reg.update();
 if(reg.waiting)reg.waiting.postMessage({type:'SKIP_WAITING'});
 if(reg.installing)await Promise.race([new Promise(resolve=>{reg.installing.addEventListener('statechange',()=>{if(['activated','redundant'].includes(reg.installing?.state))resolve()})}),wait(4000)]);
 await navigator.serviceWorker.ready;
 let sw=reg.active||navigator.serviceWorker.controller;
 if(!sw)throw new Error('SERVICE_WORKER_NOT_ACTIVE');
 // Prefer the registration's active worker. On installed PWAs, navigator.controller can
 // temporarily remain attached to the previous worker after a fresh Hosting release.
 let build=await askBuild(sw);
 if(build!==expected){
   if(reg.waiting)reg.waiting.postMessage({type:'SKIP_WAITING'});
   await Promise.race([new Promise(resolve=>navigator.serviceWorker.addEventListener('controllerchange',resolve,{once:true})),wait(2500)]);
   await reg.update();
   if(reg.waiting)reg.waiting.postMessage({type:'SKIP_WAITING'});
   await Promise.race([new Promise(resolve=>navigator.serviceWorker.addEventListener('controllerchange',resolve,{once:true})),wait(2500)]);
   sw=reg.active||navigator.serviceWorker.controller;
   if(sw)build=await askBuild(sw);
 }
 return build;
}
function paint(){const el=document.getElementById('versionGuard');if(!el)return;const label=state.verified?'VERSIÓN VERIFICADA':state.reason==='VERIFYING_VERSION'?'VERIFICANDO VERSIÓN':state.reason==='UPDATE_AVAILABLE'?'ACTUALIZACIÓN DISPONIBLE':'VERSIÓN SIN VERIFICAR';el.textContent=`${label} — ${state.publishedBuild}`;el.dataset.ready=String(state.ready);el.dataset.verified=String(state.verified)}
function publish(){paint();root.dispatchEvent(new CustomEvent('v2-version-state',{detail:{...state}}))}
function verify(){
 if(verifyPromise)return verifyPromise;
 // Operational readiness stays immediate so a network/SW check cannot block finance/auth startup.
 state.ready=true;state.verified=false;state.publishedBuild=EMBEDDED_BUILD;state.workerBuild=null;state.reason='VERIFYING_VERSION';
 verifyPromise=Promise.resolve().then(async()=>{
  try{
   const release=await checkPublished();state.publishedBuild=release.publishedBuild;
   if(release.updateAvailable)state.reason='UPDATE_AVAILABLE';
   else{
    state.workerBuild=await worker(EMBEDDED_BUILD);
    state.verified=state.workerBuild===EMBEDDED_BUILD;
    state.reason=state.verified?'READY':'SERVICE_WORKER_BUILD_MISMATCH';
   }
  }catch(e){state.reason=String(e?.message||e||'VERSION_NOT_VERIFIED')}
  publish();return {...state};
 }).finally(()=>{verifyPromise=null});
 publish();return verifyPromise;
}
function requireReady(){if(!state.ready){const e=new Error('V2_VERSION_NOT_READY');e.code='V2_VERSION_NOT_READY';e.detail={...state};throw e}return true}
root.MiCarteraV2VersionGuard={state:()=>({...state}),verify,requireReady,checkPublished};
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',verify);else verify();
})(window);
