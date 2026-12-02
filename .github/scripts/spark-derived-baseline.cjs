'use strict';
// Pure admission/reconciliation and create planning. No credentials, SDK, network,
// filesystem writes, activation, or original financial-document mutations.
const {createHash}=require('node:crypto');
const {validateHistoricalPaymentLink}=require('./spark-historical-payment-link.cjs');
const {resolveLegacyCashAccount,validateCreditRollover}=require('./spark-bulk-reconciliation.cjs');
const Partner=require('../../v2/app/cloud/spark-native-partners.js');
const COLLECTIONS=['credits','payments','entries','expenses'];
const MAX_CENTS=900000000000;
const MONEY_FIELDS=['amount','capital','total','principalPaid','interestPaid','penaltyPaid','capitalAmount','interestAmount','penaltyAmount','agreedMoraAmount','netDisbursement','previousBalance','balanceAfterPayment'];
function need(ok,code,detail=''){if(!ok){const error=new Error(code+(detail?': '+detail:''));error.code=code;throw error;}}
function canonical(value){
 if(value===null||typeof value==='string'||typeof value==='boolean')return JSON.stringify(value);
 if(typeof value==='number'){need(Number.isFinite(value),'INVALID_SNAPSHOT_VALUE');return JSON.stringify(value);}
 if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';
 need(value&&Object.getPrototypeOf(value)===Object.prototype,'INVALID_SNAPSHOT_VALUE');
 return '{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+canonical(value[key])).join(',')+'}';
}
const hash=value=>createHash('sha256').update(canonical(value)).digest('hex');
function futureControlId(collection,id,type){need(['entries','expenses'].includes(collection)&&docId(id)&&['INGRESO','EGRESO'].includes(type),'INVALID_FUTURE_CONTROL_SOURCE');return (type==='INGRESO'?'cash-income--':'cash-reservation--')+hash([collection,id]).slice(0,40);}
function fingerprintOriginals(input){
 const rows={projectId:input.projectId,orgId:input.orgId};
 for(const collection of COLLECTIONS){need(Array.isArray(input[collection]),'LEDGER_COLLECTION_REQUIRED',collection);rows[collection]=input[collection].map(row=>{const {__readTime,__firestoreId,...data}=row;return data;}).sort((a,b)=>a.id.localeCompare(b.id));}
 return hash(rows);
}
const key=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(value);
const docId=value=>typeof value==='string'&&value.length>0&&value.length<=1500&&!value.includes('/')&&value!=='.'&&value!=='..';
function date(value){need(typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T12:00:00Z'))&&new Date(value+'T12:00:00Z').toISOString().slice(0,10)===value,'INVALID_BUSINESS_DATE',String(value));return value;}
function cents(value,label,positive=false){const n=Math.round(value*100);need(typeof value==='number'&&Number.isFinite(value)&&Number.isSafeInteger(n)&&Math.abs(value*100-n)<0.000001&&n>=0&&n<=MAX_CENTS&&(!positive||n>0),'INVALID_MONEY',label);return n;}
function add(a,b,label){const n=a+b;need(Number.isSafeInteger(n)&&Math.abs(n)<=MAX_CENTS,'MONEY_LIMIT_EXCEEDED',label);return n;}
function cashAccount(row,label,required=true,derived){
 const direct=row.cashAccountId,attribution=row.cashAttribution;
 need(attribution===undefined||attribution&&typeof attribution==='object'&&!Array.isArray(attribution)&&key(attribution.accountId),'AMBIGUOUS_CASH_ACCOUNT',label);
 const recorded=attribution&&attribution.accountId;
 need(direct===undefined||key(direct),'AMBIGUOUS_CASH_ACCOUNT',label);
 need(!direct||!recorded||direct===recorded,'CONTRADICTORY_CASH_ACCOUNT',label);
 const result=direct||recorded||(required&&derived?.legacyCashAccountMap?resolveLegacyCashAccount({projectId:derived.projectId,orgId:derived.orgId,map:derived.legacyCashAccountMap,row,collection:label.split('/')[0]}):undefined);
 need(!required||key(result),'AMBIGUOUS_CASH_ACCOUNT',label);
 return result;
}
function planDerivedBaseline(input){
 need(input&&typeof input==='object'&&!Array.isArray(input),'INVALID_LEDGER_SNAPSHOT');
 const inputSHA256Before=hash(input);
 need(key(input.projectId)&&key(input.orgId),'INVALID_BASELINE_SCOPE');
 const businessDate=date(input.businessDate),readTime=input.snapshotReadTime;
 need(typeof readTime==='string'&&/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(readTime)&&Number.isFinite(Date.parse(readTime)),'SNAPSHOT_READ_TIME_REQUIRED');
 need(new Date(Date.parse(readTime)-5*3600000).toISOString().slice(0,10)===businessDate,'SNAPSHOT_BUSINESS_DATE_MISMATCH');
 need(Array.isArray(input.existingControlIds),'EXISTING_CONTROL_INVENTORY_REQUIRED');
 const root='orgs/'+input.orgId+'/',controlRoot=root+'financialControls/';
 const originals={},maps={},counts={},operationIds=new Map(),logicalPayments=new Set();
 for(const collection of COLLECTIONS){
  need(Array.isArray(input[collection]),'LEDGER_COLLECTION_REQUIRED',collection);
  const map=new Map();
  for(const row of input[collection]){
   need(row&&typeof row==='object'&&!Array.isArray(row)&&docId(row.id),'INVALID_DOCUMENT_ID',collection);
   need(row.__firestoreId===undefined||row.__firestoreId===row.id,'CONTRADICTORY_DOCUMENT_ID',collection+'/'+row.id);
   need(!map.has(row.id),'DUPLICATE_DOCUMENT_ID',collection+'/'+row.id);map.set(row.id,row);
   need(row.__readTime===undefined||row.__readTime===readTime,'INCONSISTENT_SNAPSHOT_READ_TIME',collection+'/'+row.id);
   for(const field of MONEY_FIELDS)if(Object.hasOwn(row,field))cents(row[field],collection+'/'+row.id+'/'+field);
   const operation=row.operationId||row.businessOperationId;
   need(!row.operationId||!row.businessOperationId||row.operationId===row.businessOperationId,'CONTRADICTORY_BUSINESS_OPERATION',collection+'/'+row.id);
   if(operation){need(docId(operation),'INVALID_BUSINESS_OPERATION',collection+'/'+row.id);const op=collection+'/'+operation;need(!operationIds.has(op),'DUPLICATE_BUSINESS_OPERATION',op);operationIds.set(op,row.id);}
   if(collection==='payments'){const identity=row.paymentId||row.id;need(docId(identity)&&!logicalPayments.has(identity),'DUPLICATE_PAYMENT_ID',identity);logicalPayments.add(identity);}
  }
  originals[collection]=[...map.values()].sort((a,b)=>a.id.localeCompare(b.id));maps[collection]=map;counts[collection]=map.size;
 }
 const ledgerSnapshotSHA256=hash({projectId:input.projectId,orgId:input.orgId,businessDate,snapshotReadTime:readTime,...originals});
 const baselineId='spark-baseline-'+ledgerSnapshotSHA256.slice(0,32);
 const provenance={ledgerSnapshotSHA256,snapshotReadTime:readTime,businessDate,snapshotConsistency:'CALLER_SUPPLIED_SINGLE_READ_TIME'};
 const paymentTotals=new Map(),cashRows=[],receiptIds=new Set();
 for(const p of originals.payments){
  need(maps.credits.has(p.creditId),'PAYMENT_CREDIT_LINK_MISMATCH',p.id);date(p.date);
  const amount=cents(p.amount,'payments/'+p.id,true),capital=cents(p.capitalAmount,'payment capital '+p.id),interest=cents(p.interestAmount,'payment interest '+p.id),penalty=cents(p.penaltyAmount,'payment penalty '+p.id);
  need(capital+interest+penalty===amount,'PAYMENT_AMOUNT_MISMATCH',p.id);
  if(p.concept==='MORA'){const normal=maps.payments.get(p.normalPaymentId);need(capital===0&&interest===0&&penalty===amount&&normal&&normal.id!==p.id&&normal.concept!=='MORA'&&normal.creditId===p.creditId&&(!normal.moraPaymentId||normal.moraPaymentId===p.id)&&(!Object.hasOwn(normal,'agreedMoraAmount')||cents(normal.agreedMoraAmount,'agreed mora '+normal.id)===amount),'INVALID_MORA_LINK',p.id);}
  const totals=paymentTotals.get(p.creditId)||{capital:0,interest:0};totals.capital=add(totals.capital,capital,p.creditId);totals.interest=add(totals.interest,interest,p.creditId);paymentTotals.set(p.creditId,totals);
  const matches=p.cashMovementId?[maps.entries.get(p.cashMovementId)]:originals.entries.filter(e=>(e.ref===p.id||e.paymentId===p.id)&&e.type==='INGRESO');
  need(matches.length===1&&matches[0]&&!receiptIds.has(matches[0].id),'PAYMENT_CASH_LINK_MISMATCH',p.id);
  const entry=matches[0];receiptIds.add(entry.id);
  need(entry.ref===p.id&&(!entry.paymentId||entry.paymentId===p.id)&&(!entry.creditId||entry.creditId===p.creditId)&&entry.type==='INGRESO'&&cents(entry.amount,'payment receipt '+entry.id,true)===amount&&entry.date===p.date,'PAYMENT_CASH_LINK_MISMATCH',p.id);
  if(p.operationId&&entry.operationId!==p.operationId){
   need(Array.isArray(input.historicalPaymentLinks),'PAYMENT_CASH_LINK_MISMATCH',p.id);
   const proofs=input.historicalPaymentLinks.filter(control=>control?.paymentId===p.id);
   need(proofs.length===1,'PAYMENT_CASH_LINK_MISMATCH',p.id);
   validateHistoricalPaymentLink(proofs[0],{projectId:input.projectId,orgId:input.orgId,payment:p,entry,credit:maps.credits.get(p.creditId)});
  }
  const paymentAccount=cashAccount(p,'payments/'+p.id,false);if(paymentAccount)need(paymentAccount===cashAccount(entry,'entries/'+entry.id,true,input),'PAYMENT_CASH_LINK_MISMATCH',p.id);
 }
 for(const c of originals.credits){
  const capital=cents(c.capital,'credit capital '+c.id),total=cents(c.total,'credit total '+c.id),paidCapital=cents(c.principalPaid??0,'credit paid capital '+c.id),paidInterest=cents(c.interestPaid??0,'credit paid interest '+c.id);cents(c.penaltyPaid??0,'credit penalty '+c.id);
  need(total>=capital&&paidCapital<=capital&&paidInterest<=total-capital,'INVALID_CREDIT_BALANCE',c.id);
  need(Number.isSafeInteger(c.version)&&c.version>=1,'INVALID_CREDIT_VERSION',c.id);
  const recorded=paymentTotals.get(c.id)||{capital:0,interest:0};if(recorded.capital!==paidCapital||recorded.interest!==paidInterest){const proofs=(input.creditRolloverSettlements||[]).filter(p=>p.creditId===c.id);need(proofs.length===1,'CREDIT_PAYMENT_RECONCILIATION_FAILED',c.id);validateCreditRollover(proofs[0],{projectId:input.projectId,orgId:input.orgId,credit:c,successor:maps.credits.get(c.renewedTo),payments:originals.payments.filter(p=>p.creditId===c.id),expenses:originals.expenses});}
  need(Array.isArray(c.schedule),'INVALID_CREDIT_SCHEDULE',c.id);need(!['ACTIVO','ACTIVE'].includes(c.status)||total<=paidCapital+paidInterest||c.schedule.length>0,'ACTIVE_CREDIT_SCHEDULE_REQUIRED',c.id);let scheduled=0,schedulePaid=0;
  let regularNumber=0;const extraNumbers=new Set();c.schedule.forEach((row,index)=>{const amount=cents(row.amount,'schedule amount '+c.id),paid=cents(row.paid??0,'schedule paid '+c.id),balance=cents(row.balance,'schedule balance '+c.id);date(row.date);let validNumber;if(row.extra===true){validNumber=typeof row.number==='string'&&/^A[1-9][0-9]*$/.test(row.number)&&!extraNumbers.has(row.number);extraNumbers.add(row.number)}else{regularNumber++;validNumber=row.number===regularNumber}need(validNumber&&amount>=paid&&balance===amount-paid,'INVALID_SCHEDULE_BALANCE',c.id+'/'+index);scheduled=add(scheduled,amount,c.id);schedulePaid=add(schedulePaid,paid,c.id);});
  if(c.schedule.length){need(scheduled===total,'INVALID_SCHEDULE_TOTAL',c.id);if(['ACTIVO','ACTIVE'].includes(c.status))need(schedulePaid===paidCapital+paidInterest,'INVALID_SCHEDULE_PAID_TOTAL',c.id);}
 }
 const cashEffects=new Set();
 for(const collection of ['entries','expenses'])for(const row of originals[collection]){
  if(row.tombstone||row.deletedAt)continue;
  if(collection==='entries'&&row.partnerLoan?.historical===true&&row.partnerLoan.id===row.id&&row.type==='INGRESO'&&row.amount===0&&row.category==='PRESTAMO_SOCIO'){date(row.date);need(row.date===row.partnerLoan.date&&cents(row.partnerLoan.principal,'historical partner principal',true)>0,'INVALID_HISTORICAL_PARTNER_MASTER');continue;}
  const accountId=cashAccount(row,collection+'/'+row.id,true,input),amountCents=cents(row.amount,collection+'/'+row.id,true),day=date(row.date),type=row.type||(collection==='expenses'?'EGRESO':undefined);
  need(['INGRESO','EGRESO'].includes(type)&&(collection!=='expenses'||type==='EGRESO'),'INVALID_CASH_DIRECTION',collection+'/'+row.id);
  if(collection==='entries'&&(/^(COBRO_CUOTA|COBRO_INTERES|COBRO_MORA)$/.test(row.concept||'')||row.paymentId||maps.payments.has(row.ref)))need(receiptIds.has(row.id),'UNLINKED_PAYMENT_RECEIPT',row.id);
  const operation=row.operationId||row.businessOperationId;if(operation){const effect=operation+'/'+type+'/'+accountId;need(!cashEffects.has(effect),'DUPLICATE_CASH_EFFECT',effect);cashEffects.add(effect);}
  cashRows.push({collection,id:row.id,sourcePath:root+collection+'/'+row.id,sourceSHA256:hash(row),accountId,amountCents,date:day,type});
 }
 const accounts=new Map([['leader',{accountId:'leader',ledgerBalanceCents:0,reservedCents:0,futureIncomeCents:0,sourceRows:[]}]]);
 for(const row of cashRows){
  if(!accounts.has(row.accountId))accounts.set(row.accountId,{accountId:row.accountId,ledgerBalanceCents:0,reservedCents:0,futureIncomeCents:0,sourceRows:[]});
  const account=accounts.get(row.accountId);account.sourceRows.push({path:row.sourcePath,sha256:row.sourceSHA256});
  if(row.date>businessDate){if(row.type==='EGRESO')account.reservedCents=add(account.reservedCents,row.amountCents,row.accountId);else account.futureIncomeCents=add(account.futureIncomeCents,row.amountCents,row.accountId);}
  else account.ledgerBalanceCents=add(account.ledgerBalanceCents,row.type==='INGRESO'?row.amountCents:-row.amountCents,row.accountId);
 }
 const balances=[...accounts.values()].sort((a,b)=>a.accountId.localeCompare(b.accountId)).map(a=>{const availableCents=a.ledgerBalanceCents-a.reservedCents;need(availableCents>=0&&availableCents<=MAX_CENTS,'INSUFFICIENT_RECONCILED_CASH',a.accountId);return {...a,availableCents};});
 const reconciliation={counts,accounts:balances.map(({sourceRows,...a})=>a)},reconciliationSHA256=hash(reconciliation);
 const createIntents=[];
 function create(id,data){need(docId(id),'INVALID_CONTROL_ID',id);const record={id,baselineId,...data,provenance:{...provenance}};createIntents.push({operation:'create',id,path:controlRoot+id,precondition:{exists:false},data:record,sha256:hash(record)});}
 for(const a of balances)create('cash--'+a.accountId,{protocol:'spark-cash-v1',recordType:'CASH_POSITION',accountId:a.accountId,asOf:businessDate,version:1,availableCents:a.availableCents,reservedCents:a.reservedCents,futureIncomeCents:a.futureIncomeCents,lastOperationId:'',sourceCount:a.sourceRows.length,sourceRowsSHA256:hash(a.sourceRows)});
 for(const row of cashRows.filter(r=>r.date>businessDate))create(futureControlId(row.collection,row.id,row.type),{protocol:'spark-dated-cash-v1',recordType:row.type==='INGRESO'?'FUTURE_INCOME':'EXPENSE_RESERVATION',state:row.type==='INGRESO'?'PENDING':'RESERVED',accountId:row.accountId,amountCents:row.amountCents,date:row.date,sourcePath:row.sourcePath,sourceSHA256:row.sourceSHA256,version:1});
 for(const c of originals.credits)create('credit-baseline--'+hash(c.id).slice(0,40),{protocol:'spark-credit-baseline-v1',recordType:'CREDIT_BASELINE',creditId:c.id,creditVersion:c.version,sourcePath:root+'credits/'+c.id,sourceSHA256:hash(c)});
 const partnerClaims={};for(const master of originals.entries.filter(row=>row.partnerLoan&&!row.tombstone&&!row.deletedAt)){const k=Partner.naturalKey(master.partnerLoan);need(!Object.hasOwn(partnerClaims,k),'DUPLICATE_PARTNER_NATURAL_KEY',master.id);partnerClaims[k]=master.id;}
 create('partner-keys',{protocol:'spark-partners-v1',recordType:'PARTNER_KEY_INDEX',version:1,claims:partnerClaims,lastOperationId:''});
 create('release',{protocol:'SPARK_NATIVE_BASELINE',state:'PREPARED',active:false,projectId:input.projectId,orgId:input.orgId,creditIndexProtocol:'spark-credit-intent-v2',datedCashProtocol:'spark-dated-cash-v1',reconciliationSHA256,originalFinancialRowsUnchanged:true,activationAllowed:false});
 const existing=new Set(input.existingControlIds.map(id=>{need(typeof id==='string','INVALID_CONTROL_INVENTORY');const value=id.startsWith(controlRoot)?id.slice(controlRoot.length):id;need(docId(value),'INVALID_CONTROL_INVENTORY',id);return value;}));
 for(const intent of createIntents)need(!existing.has(intent.id),'EXISTING_CONTROL_COLLISION',intent.id);
 createIntents.sort((a,b)=>a.path.localeCompare(b.path));
 const inputSHA256After=hash(input);need(inputSHA256After===inputSHA256Before,'ORIGINALS_CHANGED_DURING_PLANNING');
 return {schemaVersion:1,status:'PREPARED',activationAllowed:false,projectId:input.projectId,orgId:input.orgId,businessDate,snapshotReadTime:readTime,baselineId,ledgerSnapshotSHA256,originalsFingerprint:fingerprintOriginals(input),inputSHA256Before,inputSHA256After,originalFinancialRowsUnchanged:true,reconciliation,reconciliationSHA256,createIntents,planSHA256:hash(createIntents.map(x=>({path:x.path,sha256:x.sha256})))};
}
module.exports={planDerivedBaseline,canonical,hash,futureControlId,fingerprintOriginals};
