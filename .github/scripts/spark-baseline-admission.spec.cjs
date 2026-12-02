'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {planDerivedBaseline}=require('./spark-derived-baseline.cjs');
test('refuses derived activation controls for an active positive-balance credit without a schedule',()=>{
 const snapshot={projectId:'demo-spark-transition',orgId:'v2-mi-cartera-pilot',businessDate:'2026-11-30',snapshotReadTime:'2026-11-30T17:00:00.000Z',existingControlIds:[],credits:[{id:'fixture-active',capital:100,total:120,principalPaid:0,interestPaid:0,penaltyPaid:0,status:'ACTIVO',version:1,schedule:[]}],payments:[],entries:[{id:'fixture-opening',date:'2026-11-30',amount:1000,type:'INGRESO',cashAccountId:'leader'}],expenses:[]};
 const before=JSON.stringify(snapshot);
 assert.throws(()=>planDerivedBaseline(snapshot),error=>error.code==='ACTIVE_CREDIT_SCHEDULE_REQUIRED');
 assert.equal(JSON.stringify(snapshot),before);
});
