'use strict';
const assert=require('node:assert/strict'),{boot}=require('./dom-harness.cjs'),clone=x=>JSON.parse(JSON.stringify(x));
function fixture(){const schedule=Array.from({length:24},(_,i)=>({number:i+1,date:'2026-11-25',amount:25,paid:i<3?25:0,balance:i<3?0:25,status:i<3?'PAGADA':'PENDIENTE'}));return {clients:[{id:'c1',name:'Fictitious client',routeId:'r1'}],credits:[{id:'cr1',clientId:'c1',routeId:'r1',workerId:'',capital:500,total:600,rate:20,principalPaid:62.5,interestPaid:12.5,penaltyPaid:0,status:'ACTIVO',version:3,schedule}],payments:[],cashMovements:[],audit:[],session:{actorId:'test-admin',role:'ADMIN'}};}
async function environment(options={}){const h=await boot({state:fixture(),today:()=> '2026-12-02'}),docs=options.docs||new Map([['credits/cr1',clone(h.get().credits[0])]]);let lose=options.loseAck,calls=0;const captured=[];
 if(options.role){const d=h.get();d.session.role=options.role.toUpperCase();h.set(d);h.setAuth({uid:'test-admin',role:options.role,ready:true,authenticated:true,member:true,routeIds:['r1']});}h.w.MiCarteraV2SparkPayment=require('../app/cloud/spark-native-payment');h.w.firestoreV2={serverTimestamp:()=> 'fictional-server-stamp'};
 const adapter=options.adapter||{async runAtomic(fn){calls++;const next=new Map([...docs].map(([k,v])=>[k,clone(v)]));const out=await fn({get:async p=>clone(next.get(p)||null),set:async(p,v)=>next.set(p,clone(v))});docs.clear();for(const [k,v]of next)docs.set(k,v);options.onCommit?.(h,docs);if(lose){lose=false;throw Object.assign(Error('lost ack'),{code:'unavailable'})}return out;}};
 h.w.MI_CARTERA_V2_PILOT_CONFIG.backendMode='b2-compatible';h.w.MiCarteraV2PilotConfig={evaluate:()=>({ready:true})};h.w.MiCarteraV2FirestoreAdapter={createFirestoreAtomicAdapter:()=>adapter};h.w.firebaseFunctionsV2={recordInstallment(){throw Error('UNDEPLOYED_CALLABLE_MUST_NOT_BE_USED')}};
 for(const p of ['app/core/transaction-store.js','app/core/sync-errors.js','app/core/offline-operation-queue.js','app/cloud/operational-sync.js','app/cloud/runtime-cloud.js'])h.load(p);
 h.w.MiCarteraV2SyncBridge.configure=sync=>{h.w.MiCarteraV2SyncBridge.submit=async input=>{captured.push(clone(input));return sync.submit(input)};h.sync=sync};
 h.runtime=h.w.MiCarteraV2CloudRuntime.configure({orgId:'v2-mi-cartera-pilot',db:{}});
 return {...h,docs,captured,calls:()=>calls};
}
async function collect(h,mora=0,amount=25){const promise=h.w.MiCarteraV2DurableActions.collect('cr1');await new Promise(r=>setImmediate(r));h.w.document.querySelector('#v2CollectionAmount').value=String(amount);if(mora)h.w.document.querySelector('#v2CollectionMora').value=String(mora);h.w.document.querySelector('#v2CollectionEntry').dispatchEvent(new h.w.Event('submit',{bubbles:true,cancelable:true}));await new Promise(r=>setImmediate(r));const button=h.w.document.querySelector('#v2CollectionConfirm');assert.ok(button,'confirmation exists');button.click();await promise;}

module.exports={environment,collect,fixture};
