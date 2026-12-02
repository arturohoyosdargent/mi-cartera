'use strict';
// Injectable preparation only. This module cannot activate a release, alter
// originals, update existing controls, use credentials, or open network clients.
const {hash}=require('./spark-derived-baseline.cjs');
const SHA=/^[a-f0-9]{64}$/;
const KEY=/^[A-Za-z0-9_-]{1,100}$/;
const CONTROL=/^[A-Za-z0-9_-]{1,1500}$/;
const TYPES=new Set(['CASH_POSITION','FUTURE_INCOME','EXPENSE_RESERVATION','CREDIT_BASELINE','PARTNER_KEY_INDEX']);
function need(ok,code,detail=''){if(!ok){const e=new Error(code+(detail?': '+detail:''));e.code=code;throw e;}}
const copy=value=>JSON.parse(JSON.stringify(value));
function validate(plan,approval,adapter,batchSize){
 need(plan&&plan.schemaVersion===1&&plan.status==='PREPARED'&&plan.activationAllowed===false&&plan.originalFinancialRowsUnchanged===true&&KEY.test(plan.projectId||'')&&KEY.test(plan.orgId||'')&&SHA.test(plan.originalsFingerprint||'')&&SHA.test(plan.planSHA256||'')&&plan.inputSHA256Before===plan.inputSHA256After,'VALID_PREPARED_PLAN_REQUIRED');
 need(approval&&approval.projectId===plan.projectId&&approval.orgId===plan.orgId&&approval.planSHA256===plan.planSHA256&&approval.originalsFingerprint===plan.originalsFingerprint&&SHA.test(approval.writeFenceRulesSHA256||''),'DERIVED_PLAN_APPROVAL_REQUIRED');
 need(Number.isInteger(batchSize)&&batchSize>=1&&batchSize<=400,'DERIVED_BATCH_LIMIT_REQUIRED');
 need(adapter&&['readFence','readOriginalsFingerprint','readControls','createBatch'].every(name=>typeof adapter[name]==='function'),'DERIVED_PREPARATION_ADAPTER_REQUIRED');
 need(Array.isArray(plan.createIntents)&&plan.createIntents.length>0,'VALID_PREPARED_PLAN_REQUIRED');
 const root='orgs/'+plan.orgId+'/financialControls/',paths=new Set();let release;
 for(const i of plan.createIntents){
  need(i&&CONTROL.test(i.id||'')&&i.path===root+i.id&&!paths.has(i.path),'DERIVED_CONTROL_SCOPE_REQUIRED',i?.path);paths.add(i.path);
  need(i.operation==='create'&&i.precondition&&Object.keys(i.precondition).length===1&&i.precondition.exists===false,'DERIVED_CREATE_ONLY_REQUIRED',i.path);
  need(i.data&&i.data.id===i.id&&i.data.baselineId===plan.baselineId&&SHA.test(i.sha256||'')&&hash(i.data)===i.sha256,'DERIVED_CONTROL_HASH_MISMATCH',i.path);
  if(i.id==='release'){need(!release&&i.data.protocol==='SPARK_NATIVE_BASELINE'&&i.data.state==='PREPARED'&&i.data.active===false&&i.data.activationAllowed===false&&i.data.projectId===plan.projectId&&i.data.orgId===plan.orgId,'PREPARED_RELEASE_REQUIRED');release=i;}
  else need(TYPES.has(i.data.recordType)&&i.data.protocol!=='SPARK_NATIVE_BASELINE','DERIVED_CONTROL_SCOPE_REQUIRED',i.path);
 }
 need(release,'PREPARED_RELEASE_REQUIRED');
 need(hash(plan.createIntents.map(i=>({path:i.path,sha256:i.sha256})))===plan.planSHA256,'DERIVED_PLAN_HASH_MISMATCH');
 return release;
}
async function prepareDerivedControls({plan,approval,adapter,batchSize=400}={}){
 const heldRelease=copy(validate(plan,approval,adapter,batchSize));
 // Snapshot the approved in-memory values before yielding to an adapter.
 const approvedPlan=copy(plan),approved=copy(approval),intents=approvedPlan.createIntents.filter(i=>i.id!=='release'),created=[];
 async function guard(){
  const fence=await adapter.readFence();
  need(fence&&fence.projectId===approvedPlan.projectId&&fence.orgId===approvedPlan.orgId&&fence.financialWritesBlocked===true&&fence.rulesSHA256===approved.writeFenceRulesSHA256,'FINANCIAL_WRITE_FENCE_CHANGED');
  const original=await adapter.readOriginalsFingerprint();
  need(original===approved.originalsFingerprint,'ORIGINAL_FINANCIAL_ROWS_CHANGED');
 }
 async function controls(paths){
  const rows=await adapter.readControls(paths);
  need(Array.isArray(rows),'DERIVED_CONTROL_READBACK_MISMATCH');
  const allowed=new Set(paths),seen=new Set();
  for(const row of rows){need(row&&allowed.has(row.path)&&!seen.has(row.path)&&row.data&&typeof row.data==='object','DERIVED_CONTROL_READBACK_MISMATCH',row?.path);seen.add(row.path);}
  return rows;
 }
 // Include the held release in collision inventory. Even identical existing
 // documents require a separately designed resume protocol, never overwrite.
 const collisions=await controls(approvedPlan.createIntents.map(i=>i.path));
 need(collisions.length===0,'EXISTING_DERIVED_CONTROL',collisions.map(x=>x.path).join(','));
 try{
  for(let start=0;start<intents.length;start+=batchSize){
   await guard();
   const batch=intents.slice(start,start+batchSize);
   try{await adapter.createBatch(copy(batch),{projectId:approvedPlan.projectId,orgId:approvedPlan.orgId,planSHA256:approvedPlan.planSHA256,precondition:{exists:false}});}
   catch(cause){const precondition=[cause.code,cause.status,cause.body?.error?.status].some(code=>['ALREADY_EXISTS','FAILED_PRECONDITION',409,412].includes(code));const code=precondition?'DERIVED_CREATE_PRECONDITION_FAILED':'DERIVED_CREATE_FAILED';const e=new Error(code);e.code=code;e.cause=cause;e.attemptedPaths=batch.map(i=>i.path);throw e;}
   created.push(...batch.map(i=>({path:i.path,sha256:i.sha256})));
  }
  const readback=await controls(created.map(i=>i.path)),actual=new Map(readback.map(i=>[i.path,hash(i.data)]));
  need(actual.size===created.length&&created.every(i=>actual.get(i.path)===i.sha256),'DERIVED_CONTROL_READBACK_MISMATCH');
  await guard();
 }catch(e){e.preparedPaths=created.map(i=>i.path);e.planSHA256=approvedPlan.planSHA256;throw e;}
 const proof={status:'PREPARED',activationAllowed:false,projectId:approvedPlan.projectId,orgId:approvedPlan.orgId,planSHA256:approvedPlan.planSHA256,ledgerSnapshotSHA256:approvedPlan.ledgerSnapshotSHA256,originalsFingerprint:approved.originalsFingerprint,writeFenceRulesSHA256:approved.writeFenceRulesSHA256,created,heldRelease:copy(heldRelease)};
 return {...proof,proofSHA256:hash(proof)};
}
module.exports={prepareDerivedControls};
