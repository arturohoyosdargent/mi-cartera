'use strict';
// A receipt-link certificate has no financial effect. It never repairs originals.
const {createHash}=require('node:crypto');
const PROTOCOL='spark-historical-payment-link-v1',key=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(v),copy=v=>JSON.parse(JSON.stringify(v));
function need(ok,code){if(!ok){const error=Error(code);error.code=code;throw error}}
function canonical(v){if(v===null||typeof v!=='object')return JSON.stringify(v);return Array.isArray(v)?'['+v.map(canonical).join(',')+']':'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}'}
const hash=v=>createHash('sha256').update(canonical(v)).digest('hex');
function original(v){const d=copy(v);delete d.__readTime;delete d.__firestoreId;delete d.__updateTime;return d}
function cents(v){need(typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=9000000000&&v===Math.round(v*100)/100,'HISTORICAL_LINK_INVALID_AMOUNT');return Math.round(v*100)}
function account(v){const a=v.cashAccountId,b=v.cashAttribution?.accountId;need((a===undefined||key(a))&&(b===undefined||key(b))&&(!a||!b||a===b),'HISTORICAL_LINK_ACCOUNT_CONFLICT');return a||b||null}
function controlId(projectId,orgId,paymentId){return 'payment-link--'+hash([projectId,orgId,paymentId]).slice(0,40)}
function planHistoricalPaymentLink({projectId,orgId,payment:p,entry:e,credit:c,sourceUpdateTimes}={}){
 need(key(projectId)&&key(orgId)&&orgId.startsWith('v2-')&&p&&e&&c&&[p.id,e.id,c.id].every(key),'HISTORICAL_LINK_SCOPE_REQUIRED');
 need(p.creditId===c.id&&(!e.creditId||e.creditId===c.id)&&e.ref===p.id&&(!e.paymentId||e.paymentId===p.id)&&(!p.cashMovementId||p.cashMovementId===e.id)&&e.type==='INGRESO','HISTORICAL_LINK_REFERENCE_MISMATCH');
 need((p.operationId==='PAY|'+p.id||key(p.operationId))&&!Object.hasOwn(e,'operationId')&&!p.nativePaymentOperationId&&!p.nativeCreditOperationId&&!e.nativePaymentOperationId&&!e.nativeCreditOperationId&&!String(p.protocol||'').startsWith('spark-')&&!String(e.protocol||'').startsWith('spark-'),'HISTORICAL_LINK_NOT_APPROVED_LEGACY_GAP');
 const amountCents=cents(p.amount);need(amountCents>0&&cents(e.amount)===amountCents&&cents(p.capitalAmount)+cents(p.interestAmount)+cents(p.penaltyAmount)===amountCents,'HISTORICAL_LINK_AMOUNT_MISMATCH');
 need(typeof p.date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(p.date)&&!Number.isNaN(Date.parse(p.date+'T12:00:00Z'))&&new Date(p.date+'T12:00:00Z').toISOString().slice(0,10)===p.date&&e.date===p.date,'HISTORICAL_LINK_DATE_MISMATCH');
 const pa=account(p),ea=account(e);need(!pa||pa===ea,'HISTORICAL_LINK_ACCOUNT_MISMATCH');
 need(sourceUpdateTimes&&Object.keys(sourceUpdateTimes).length===3&&['payment','entry','credit'].every(k=>typeof sourceUpdateTimes[k]==='string'&&/^\d{4}-\d{2}-\d{2}T/.test(sourceUpdateTimes[k])&&Number.isFinite(Date.parse(sourceUpdateTimes[k]))),'HISTORICAL_LINK_SOURCE_VERSIONS_REQUIRED');
 const id=controlId(projectId,orgId,p.id),root='orgs/'+orgId+'/',data={id,protocol:PROTOCOL,recordType:'HISTORICAL_PAYMENT_LINK',state:'VERIFIED',version:1,projectId,orgId,paymentId:p.id,entryId:e.id,creditId:c.id,amountCents,date:p.date,paymentOperationId:p.operationId,entryOperationId:null,cashAccountId:ea,sourcePaths:{payment:root+'payments/'+p.id,entry:root+'entries/'+e.id,credit:root+'credits/'+c.id},sourceSHA256:{payment:hash(original(p)),entry:hash(original(e)),credit:hash(original(c))},sourceUpdateTimes:copy(sourceUpdateTimes),verification:{amount:true,credit:true,date:true,receiptReference:true,uniqueReceipt:true,uniqueConsumer:true},financialEffects:0,originalFinancialRowsUnchanged:true};
 return {operation:'create',id,path:root+'financialControls/'+id,precondition:{exists:false},data};
}
function validateHistoricalPaymentLink(record,sources){need(record&&record.protocol===PROTOCOL,'HISTORICAL_LINK_PROOF_REQUIRED');const expected=planHistoricalPaymentLink({...sources,sourceUpdateTimes:sources.sourceUpdateTimes||record.sourceUpdateTimes}).data,actual=copy(record);delete actual.createdAt;delete actual.__firestoreId;need(canonical(actual)===canonical(expected),'HISTORICAL_LINK_PROOF_MISMATCH');return true}
async function createHistoricalPaymentLink({projectId,orgId,paymentId,entryId,adapter}={}){
 need([projectId,orgId,paymentId,entryId].every(key)&&adapter&&typeof adapter.runAtomic==='function','HISTORICAL_LINK_ADAPTER_REQUIRED');
 return adapter.runAtomic(async tx=>{
  const p=await tx.get('payments/'+paymentId),e=await tx.get('entries/'+entryId);need(p&&e&&key(p.data.creditId),'HISTORICAL_LINK_SOURCE_MISSING');const c=await tx.get('credits/'+p.data.creditId);need(c,'HISTORICAL_LINK_SOURCE_MISSING');
  const receipts=new Map();for(const field of ['ref','paymentId'])for(const row of await tx.query('entries',field,paymentId))if(row.data.type==='INGRESO')receipts.set(row.data.id,row.data);
  need(receipts.size===1&&receipts.has(entryId),'HISTORICAL_LINK_RECEIPT_NOT_UNIQUE');
  for(const row of await tx.query('payments','cashMovementId',entryId))need(row.data.id===paymentId,'HISTORICAL_LINK_RECEIPT_ALREADY_CONSUMED');
  const id=controlId(projectId,orgId,paymentId);for(const row of await tx.query('financialControls','entryId',entryId))need(row.data.id===id,'HISTORICAL_LINK_CONTROL_COLLISION');
  const args={projectId,orgId,payment:p.data,entry:e.data,credit:c.data,sourceUpdateTimes:{payment:p.updateTime,entry:e.updateTime,credit:c.updateTime}},plan=planHistoricalPaymentLink(args),relative='financialControls/'+id,existing=await tx.get(relative);
  if(existing){validateHistoricalPaymentLink(existing.data,args);return {status:'ALREADY_VERIFIED',path:plan.path,control:existing.data,originalFinancialRowsUnchanged:true,writes:0}}
  await tx.create(relative,plan.data,{exists:false});return {status:'CREATED',path:plan.path,control:plan.data,originalFinancialRowsUnchanged:true,writes:1};
 });
}
module.exports={PROTOCOL,hash,controlId,planHistoricalPaymentLink,validateHistoricalPaymentLink,createHistoricalPaymentLink};
