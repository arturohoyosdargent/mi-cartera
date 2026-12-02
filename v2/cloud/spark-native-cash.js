// Technical liquidity positions. Only the protected release may initialize them.
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.MiCarteraV2SparkCash=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){'use strict';
const PROTOCOL='spark-cash-v1',DATED_PROTOCOL='spark-dated-cash-v1',MAX_CENTS=900000000000,key=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(v);
const need=(ok,message)=>{if(!ok)throw Error(message)};
const clone=value=>JSON.parse(JSON.stringify(value)),integer=value=>Number.isSafeInteger(value)&&value>=0&&value<=MAX_CENTS;
function day(value){need(typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T12:00:00Z'))&&new Date(value+'T12:00:00Z').toISOString().slice(0,10)===value,'INVALID_SPARK_CASH_DATE');return value}
function datedPosition(before,release,orgId,today){
 day(today);need(key(orgId)&&orgId.startsWith('v2-')&&release?.protocol==='SPARK_NATIVE_BASELINE'&&release.state==='ACTIVE'&&release.datedCashProtocol===DATED_PROTOCOL&&key(release.baselineId)&&(!release.orgId||release.orgId===orgId),'SPARK_DATED_CASH_BASELINE_REQUIRED');
 need(before?.id==='cash--'+before.accountId&&key(before.accountId)&&before.protocol===PROTOCOL&&before.recordType==='CASH_POSITION'&&before.baselineId===release.baselineId&&day(before.asOf)<=today&&Number.isSafeInteger(before.version)&&before.version>=1&&integer(before.availableCents)&&integer(before.reservedCents??0)&&integer(before.futureIncomeCents??0),'SPARK_DATED_CASH_BASELINE_REQUIRED');
 const result=clone(before);delete result.__firestoreId;return {...result,reservedCents:before.reservedCents??0,futureIncomeCents:before.futureIncomeCents??0};
}
function sourceInfo(sourcePath,source,orgId){
 const parts=String(sourcePath||'').split('/'),id=parts[3];need(parts.length===4&&parts[0]==='orgs'&&parts[1]===orgId&&['entries','expenses'].includes(parts[2])&&typeof id==='string'&&id.length>0&&id.length<=1500&&!['.','..'].includes(id)&&source?.id===id,'INVALID_SPARK_CASH_LEDGER');
 const account=source.cashAccountId||source.cashAttribution?.accountId,type=source.type||(parts[2]==='expenses'?'EGRESO':'');
 need(key(account)&&(!source.cashAccountId||!source.cashAttribution?.accountId||source.cashAccountId===source.cashAttribution.accountId)&&['INGRESO','EGRESO'].includes(type)&&(parts[2]!=='expenses'||type==='EGRESO')&&typeof source.amount==='number'&&source.amount>0&&source.amount===Math.round(source.amount*100)/100&&integer(Math.round(source.amount*100)),'INVALID_SPARK_CASH_LEDGER');
 day(source.date);return {id,accountId:account,type,date:source.date,amountCents:Math.round(source.amount*100)};
}
// Derived dated controls are immutable; maturity uses a separate once-only claim.
function planDatedCash({before,release,orgId,today,date,actorId,operationId,accountId,deltaCents,ledgerRows=[]}={}){
 const position=datedPosition(before,release,orgId,today);day(date);need(key(actorId)&&key(operationId)&&accountId===position.accountId&&Number.isSafeInteger(deltaCents)&&Math.abs(deltaCents)<=MAX_CENTS&&Array.isArray(ledgerRows),'INVALID_SPARK_CASH_REQUEST');need(position.lastOperationId!==operationId,'SPARK_CASH_OPERATION_COLLISION');
 const seen=new Set(),rows=ledgerRows.map(row=>{const info=sourceInfo(row.sourcePath,row.data,orgId);need(!seen.has(row.sourcePath)&&key(info.id)&&info.accountId===accountId&&info.date===date&&(deltaCents>0?info.type==='INGRESO':deltaCents<0&&info.type==='EGRESO'),'INVALID_SPARK_CASH_LEDGER');seen.add(row.sourcePath);return {...info,sourcePath:row.sourcePath};});
 need(rows.reduce((sum,row)=>sum+row.amountCents,0)===Math.abs(deltaCents),'INVALID_SPARK_CASH_LEDGER');const future=date>today,additionalWrites=[];
 position.availableCents+=deltaCents>0&&future?0:deltaCents;if(future&&deltaCents>0)position.futureIncomeCents+=deltaCents;if(future&&deltaCents<0)position.reservedCents-=deltaCents;
 need(integer(position.availableCents),'SPARK_CASH_INSUFFICIENT');need(integer(position.reservedCents)&&integer(position.futureIncomeCents),'INVALID_SPARK_CASH_LIMIT');position.version++;position.lastOperationId=operationId;
 if(future)for(const row of rows){const income=row.type==='INGRESO',id=(income?'cash-income--':'cash-reservation--')+row.id;additionalWrites.push({path:'financialControls/'+id,kind:'create',data:{id,protocol:DATED_PROTOCOL,recordType:income?'FUTURE_INCOME':'EXPENSE_RESERVATION',state:income?'PENDING':'RESERVED',accountId,amountCents:row.amountCents,date,sourcePath:row.sourcePath,operationId,actorId,baselineId:position.baselineId,version:1}});}
 return {position:{path:'financialControls/'+position.id,kind:'set',data:position},additionalWrites};
}
function planCashMaturity({before,release,orgId,today,actorId,control,source,existingClaim=null}={}){
 const position=datedPosition(before,release,orgId,today);need(key(actorId),'INVALID_SPARK_CASH_REQUEST');need(control?.baselineId===position.baselineId&&control.accountId===position.accountId,'SPARK_DATED_CASH_BASELINE_REQUIRED');
 const income=control.recordType==='FUTURE_INCOME',info=sourceInfo(control.sourcePath,source,orgId);need(typeof control.id==='string'&&/^[A-Za-z0-9_-]{1,1450}$/.test(control.id)&&control.protocol===DATED_PROTOCOL&&control.recordType===(income?'FUTURE_INCOME':'EXPENSE_RESERVATION')&&control.state===(income?'PENDING':'RESERVED')&&control.version===1&&integer(control.amountCents)&&control.amountCents>0&&info.accountId===control.accountId&&info.type===(income?'INGRESO':'EGRESO')&&info.date===control.date&&info.amountCents===control.amountCents,'INVALID_SPARK_CASH_LEDGER');
 need(day(control.date)<=today,'SPARK_CASH_MATURITY_NOT_DUE');const id='cash-maturity--'+control.id,claimData={id,protocol:DATED_PROTOCOL,recordType:'CASH_MATURITY',state:'APPLIED',controlId:control.id,sourcePath:control.sourcePath,accountId:control.accountId,amountCents:control.amountCents,baselineId:control.baselineId,actorId,version:1};
 if(existingClaim){need(Object.keys(claimData).every(k=>k==='actorId'?key(existingClaim.actorId):existingClaim[k]===claimData[k]),'SPARK_CASH_MATURITY_COLLISION');return {status:'ALREADY_APPLIED',position:{path:'financialControls/'+position.id,kind:'set',data:position},claim:{path:'financialControls/'+id,kind:'create',data:clone(existingClaim)},writes:[]};}
 need(position.lastOperationId!==id,'SPARK_CASH_MATURITY_COLLISION');if(income){position.availableCents+=control.amountCents;position.futureIncomeCents-=control.amountCents}else position.reservedCents-=control.amountCents;
 need(integer(position.availableCents)&&integer(position.futureIncomeCents)&&integer(position.reservedCents),'SPARK_DATED_CASH_BASELINE_REQUIRED');position.version++;position.lastOperationId=id;const cashWrite={path:'financialControls/'+position.id,kind:'set',data:position},claim={path:'financialControls/'+id,kind:'create',data:claimData};return {status:'APPLIED',position:cashWrite,claim,writes:[cashWrite,claim]};
}
function businessDate(){return new Intl.DateTimeFormat('en-CA',{timeZone:'America/Lima'}).format(new Date())}
const MANUAL_PROTOCOL='spark-manual-cash-v1';
function canonical(v){return Array.isArray(v)?'['+v.map(canonical).join(',')+']':v&&typeof v==='object'?'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}':JSON.stringify(v)}
function manualProposal(op,actorId){
 need(key(actorId)&&op?.actorId===actorId&&key(op.id)&&op.operationId===op.id&&op.type==='CASH_MOVEMENT'&&Array.isArray(op.writes)&&op.writes.length===2,'INVALID_MANUAL_CASH_OPERATION');
 const ledgers=op.writes.filter(w=>/^(entries|expenses)\//.test(w.path)),audits=op.writes.filter(w=>/^audit\//.test(w.path));
 need(ledgers.length===1&&audits.length===1,'INVALID_MANUAL_CASH_WRITES');const row=ledgers[0],a=audits[0],ledger=clone(row.data),audit={...clone(a.data),version:a.data?.version??1};
 need([row,a].every(w=>w.kind==='create'&&w.expectedVersion===0&&key(w.data?.id)&&w.path.split('/')[1]===w.data.id),'INVALID_MANUAL_CASH_WRITES');
 audit.role=String(audit.role||'').toLowerCase();const collection=row.path.split('/')[0];need(['INGRESO','EGRESO'].includes(ledger.type)&&collection===(ledger.type==='INGRESO'?'entries':'expenses')&&ledger.version===1&&ledger.ref===null,'INVALID_MANUAL_CASH_LEDGER');
 need(Object.keys(ledger).every(k=>['id','date','type','amount','category','concept','observation','ref','version','cashAccountId','operationId','nativeManualCashOperationId'].includes(k))&&(!ledger.cashAccountId||ledger.cashAccountId==='leader')&&(!ledger.operationId||ledger.operationId===op.id)&&(!ledger.nativeManualCashOperationId||ledger.nativeManualCashOperationId===op.id),'INVALID_MANUAL_CASH_ATTRIBUTION');
 day(ledger.date);need(typeof ledger.amount==='number'&&ledger.amount>0&&ledger.amount===Math.round(ledger.amount*100)/100&&integer(Math.round(ledger.amount*100)),'INVALID_MANUAL_CASH_AMOUNT');
 for(const [field,limit]of [['category',120],['concept',500],['observation',2000]])need(typeof ledger[field]==='string'&&ledger[field].length<=limit&&(field==='observation'||ledger[field].trim().length>0),'INVALID_MANUAL_CASH_TEXT');
 const detail={type:ledger.type,amount:ledger.amount,date:ledger.date,category:ledger.category,concept:ledger.concept,observation:ledger.observation};
 need(audit.actorId===actorId&&['admin','supervisor'].includes(audit.role)&&audit.action==='CASH_MOVEMENT'&&audit.entityType==='CASH'&&audit.entityId===ledger.id&&audit.operationId===op.id&&audit.version===1&&canonical(audit.detail)===canonical(detail)&&Object.keys(audit).every(k=>['id','actorId','role','action','entityType','entityId','operationId','detail','at','version'].includes(k)),'INVALID_MANUAL_CASH_AUDIT');
 return {id:op.id,type:op.type,actorId,collection,ledger:{...ledger,cashAccountId:'leader',operationId:op.id,nativeManualCashOperationId:op.id},audit};
}
function createManualCashStore({adapter,cash,actorId,stamp,validateSession=()=>{}}={}){
 need(adapter&&typeof adapter.runAtomic==='function'&&cash&&typeof cash.prepare==='function'&&typeof cash.commit==='function'&&typeof stamp==='function'&&key(actorId),'MANUAL_CASH_ADAPTER_REQUIRED');
 const guard=op=>validateSession(op),clean=v=>{const d=clone(v);if(d){delete d.__firestoreId;delete d.acceptedAt}return d};
 function accepted(record,p,status){need(record?.id===p.id&&record.protocol===MANUAL_PROTOCOL&&record.type===p.type&&record.actorId===actorId&&record.status==='APPLIED'&&record.proposalId===p.id&&record.writeCount===2&&record.appliedAt!=null&&!record.noReplay&&!record.administrativeClosure?.noReplay&&record.collection===p.collection&&canonical(record.ledger)===canonical(p.ledger)&&canonical(record.audit)===canonical(p.audit),'MANUAL_CASH_OPERATION_COLLISION');return {status,operation:record,result:{ledger:clone(p.ledger),audit:clone(p.audit),writes:[{path:p.collection+'/'+p.ledger.id,data:clone(p.ledger)},{path:'audit/'+p.audit.id,data:clone(p.audit)}]}};}
 return {async execute(op){try{guard(op);const p=manualProposal(op,actorId),result=await adapter.runAtomic(async tx=>{
  guard(op);const existing=await tx.get('operations/'+p.id);if(existing)return accepted(existing,p,'ALREADY_APPLIED');
  const ledgerPath=p.collection+'/'+p.ledger.id,auditPath='audit/'+p.audit.id;need(!await tx.get(ledgerPath)&&!await tx.get(auditPath),'MANUAL_CASH_DOCUMENT_EXISTS');
  const change=await cash.prepare(tx,{operationId:p.id,actorId,accountId:'leader',deltaCents:Math.round(p.ledger.amount*100)*(p.ledger.type==='INGRESO'?1:-1),date:p.ledger.date,ledgerRows:[{path:ledgerPath,data:p.ledger}]});guard(op);
  const record={id:p.id,type:p.type,protocol:MANUAL_PROTOCOL,actorId,status:'APPLIED',proposalId:p.id,writeCount:2,collection:p.collection,ledger:p.ledger,audit:p.audit,appliedAt:stamp()};
  await tx.set(ledgerPath,{...p.ledger,acceptedAt:stamp()});await tx.set(auditPath,{...p.audit,acceptedAt:stamp()});await cash.commit(tx,change);await tx.set('operations/'+p.id,record);guard(op);return accepted(record,p,'APPLIED');
 });guard(op);return result;}catch(error){const code=String(error?.code||'').replace(/^firestore\//,'');throw Object.assign(error,{code:code||'failed-precondition',noQueue:!['unavailable','deadline-exceeded','network-request-failed'].includes(code)})}}};
}
function createSparkCash({stamp,increment,today=businessDate,validateSession=()=>{},orgId,adapter,readDatedControls}={}){
 need(typeof stamp==='function'&&typeof today==='function','SPARK_CASH_ADAPTER_REQUIRED');
 const stamped=write=>({...write,data:{...write.data,acceptedAt:stamp()}});
 const guard=(id,actorId)=>validateSession({id,actorId});
 async function mature(controlId,{actorId}={}){
  need(typeof controlId==='string'&&/^[A-Za-z0-9_-]{1,1450}$/.test(controlId)&&adapter&&typeof adapter.runAtomic==='function'&&key(orgId),'SPARK_CASH_MATURITY_ADAPTER_REQUIRED');
  const claimId='cash-maturity--'+controlId;guard(claimId,actorId);
  const result=await adapter.runAtomic(async tx=>{
   guard(claimId,actorId);const release=await tx.get('financialControls/release'),control=await tx.get('financialControls/'+controlId);
   need(control?.id===controlId&&key(control.accountId),'INVALID_SPARK_CASH_LEDGER');
   const before=await tx.get('financialControls/cash--'+control.accountId),existingClaim=await tx.get('financialControls/'+claimId);
   const parts=String(control.sourcePath||'').split('/');need(parts.length===4&&parts[0]==='orgs'&&parts[1]===orgId&&['entries','expenses'].includes(parts[2]),'INVALID_SPARK_CASH_LEDGER');
   const source=await tx.get(parts.slice(2).join('/')),plan=planCashMaturity({before,release,orgId,today:today(),actorId,control,source,existingClaim});
   guard(claimId,actorId);for(const write of plan.writes){const value=stamped(write);await tx.set(value.path,value.data)}return {status:plan.status,controlId,claimId};
  });guard(claimId,actorId);return result;
 }
 return {mature,async matureDue({actorId,accountId}={}){
  need(key(actorId)&&key(accountId)&&typeof readDatedControls==='function','SPARK_CASH_MATURITY_DISCOVERY_REQUIRED');guard('cash-due--'+accountId,actorId);const date=day(today()),rows=await readDatedControls({actorId,accountId,today:date});
  need(Array.isArray(rows),'SPARK_CASH_MATURITY_DISCOVERY_REQUIRED');const due=rows.filter(row=>row&&row.protocol===DATED_PROTOCOL&&['FUTURE_INCOME','EXPENSE_RESERVATION'].includes(row.recordType)&&row.accountId===accountId&&typeof row.date==='string'&&row.date<=date).sort((a,b)=>a.date.localeCompare(b.date)||String(a.id).localeCompare(String(b.id)));
  const seen=new Set();let applied=0;for(const control of due){need(!seen.has(control.id),'SPARK_CASH_MATURITY_COLLISION');seen.add(control.id);const result=await mature(control.id,{actorId});if(result.status==='APPLIED')applied++}guard('cash-due--'+accountId,actorId);return {applied};
 },async prepare(tx,{operationId,actorId,accountId,deltaCents,date,ledgerRows=[]}){
  validateSession({id:operationId,actorId});
  need(key(operationId)&&key(actorId)&&key(accountId)&&Number.isSafeInteger(deltaCents)&&Math.abs(deltaCents)<=900000000000,'INVALID_SPARK_CASH_REQUEST');
  const businessDay=day(today());day(date);need(Array.isArray(ledgerRows),'INVALID_SPARK_CASH_LEDGER');
  // Current receipts retain the collector-safe increment without disclosing cash.
  // Other dated changes require the explicitly active matching dated baseline.
  const dated=key(orgId)&&date!==businessDay;
  need(date===businessDay||dated,'SPARK_DATED_CASH_CONTRACT_REQUIRED');
  if(dated&&!(date===businessDay&&deltaCents>0&&typeof increment==='function'&&typeof tx.update==='function')){
   const release=await tx.get('financialControls/release'),before=await tx.get('financialControls/cash--'+accountId);
   const rows=ledgerRows.map(row=>({...row,sourcePath:row.sourcePath||'orgs/'+orgId+'/'+row.path}));
   const plan=planDatedCash({before,release,orgId,today:businessDay,date,actorId,operationId,accountId,deltaCents,ledgerRows:rows});
   for(const write of plan.additionalWrites)need(!await tx.get(write.path),'SPARK_CASH_CONTROL_COLLISION');
   validateSession({id:operationId,actorId});return {...stamped(plan.position),additionalWrites:plan.additionalWrites.map(stamped)};
  }
  // A positive receipt needs no balance disclosure. Firestore rules validate the
  // existing protected baseline and exact increment in the same final transaction.
  if(deltaCents>0&&typeof increment==='function'&&typeof tx.update==='function')return {path:'financialControls/cash--'+accountId,kind:'update',data:{availableCents:increment(deltaCents),version:increment(1),lastOperationId:operationId,acceptedAt:stamp()}};
  const id='cash--'+accountId,path='financialControls/'+id,before=await tx.get(path);
  need(before&&before.id===id&&before.protocol===PROTOCOL&&before.recordType==='CASH_POSITION'&&before.accountId===accountId&&key(before.baselineId)&&before.asOf<=businessDay&&/^\d{4}-\d{2}-\d{2}$/.test(before.asOf)&&Number.isInteger(before.version)&&before.version>=1&&Number.isSafeInteger(before.availableCents)&&before.availableCents>=0,'SPARK_CASH_BASELINE_REQUIRED');
  need(before.lastOperationId!==operationId,'SPARK_CASH_OPERATION_COLLISION');
  const availableCents=before.availableCents+deltaCents;
  need(Number.isSafeInteger(availableCents)&&availableCents>=0&&availableCents<=900000000000,'SPARK_CASH_INSUFFICIENT');
  validateSession({id:operationId,actorId});
  const data={...before,availableCents,version:before.version+1,lastOperationId:operationId,acceptedAt:stamp()};delete data.__firestoreId;
  return {path,data};
 },async commit(tx,write){need(write&&/^financialControls\/cash--[A-Za-z0-9_-]{1,100}$/.test(write.path)&&Array.isArray(write.additionalWrites||[]),'INVALID_SPARK_CASH_WRITE');if(write.kind==='update'){need(typeof tx.update==='function','SPARK_CASH_UPDATE_ADAPTER_REQUIRED');await tx.update(write.path,write.data)}else await tx.set(write.path,write.data);for(const extra of write.additionalWrites||[]){need(extra?.kind==='create'&&/^financialControls\/cash-(income|reservation)--[A-Za-z0-9_-]{1,100}$/.test(extra.path),'INVALID_SPARK_CASH_WRITE');await tx.set(extra.path,extra.data)}}};
}
return {PROTOCOL,DATED_PROTOCOL,MANUAL_PROTOCOL,businessDate,planDatedCash,planCashMaturity,createSparkCash,manualProposal,createManualCashStore};
});
