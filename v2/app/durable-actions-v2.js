// Mi Cartera PRO V2 — durable operational actions. Local committed state changes only after durable sync acceptance.
(function(root){'use strict';const K='mi-cartera-v2-validation-state',F=root.MiCarteraV2Financial,S=root.MiCarteraV2Schedule,A=root.MiCarteraV2AccessAudit,B=root.MiCarteraV2SyncBridge,G=root.MiCarteraV2VersionGuard,H=root.MiCarteraV2AuthCloudGate,D=root.MiCarteraV2OperationCommitGate;if(!F||!S||!A||!D)return;const $=id=>document.getElementById(id),money=F.money,today=()=>root.MiCarteraV2Dates?.today?.()||(()=>{const d=new Date(),p=n=>String(n).padStart(2,'0');return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}`})(),id=p=>p+'-'+Date.now()+'-'+Math.random().toString(36).slice(2,7),load=()=>{let d={};try{d=JSON.parse(localStorage.getItem(K)||'{}')}catch{};for(const k of ['clients','credits','payments','cashMovements','audit'])d[k]=Array.isArray(d[k])?d[k]:[];d.session=d.session||{actorId:'admin-local-v2',role:A.ROLES.ADMIN};return d},save=d=>{localStorage.setItem(K,JSON.stringify(d));root.MiCarteraV2CreditFormParity?.refreshClientOptions?.();root.MiCarteraV2CreditFormParity?.updateClientTools?.();root.V2UI?.render?.();root.MiCarteraV2Cards?.render?.();root.MiCarteraV2AdminParity?.render?.()},permit=(d,p)=>A.requirePermission(String(d.session?.role||'').toUpperCase(),p);async function commit(type,entities,audit,operationId){return D.submit({bridge:B,versionGuard:G,authGate:H,operation:{operationId,type,entities,audit},onStatus:s=>{const e=$('syncStatus');if(e)e.textContent=s}})}function ae(d,action,entityType,entityId,op,detail){return A.event({id:id('audit'),actorId:d.session.actorId,role:d.session.role,action,entityType,entityId,operationId:op,detail})}function active(d,creditId){const c=d.credits.find(x=>x.id===creditId);if(!c||c.status!==F.STATUS.ACTIVE)throw new Error('CREDIT_NOT_ACTIVE');return c}function routeId(c){return String(c.routeId||c.route||'').trim()}function cashEntity(m){return {collection:m.type==='INGRESO'?'entries':'expenses',kind:'create',data:m}}
// Client/credit ACKs must retain payments and renewals accepted while they were pending.
function creationScope(d){try{return collectionScope(d)}catch{throw Error('La sesión y la cartera local no coinciden. Vuelve a abrir el formulario después de sincronizar.');}}
function assertCreationScope(d,expected){if(creationScope(d)!==expected)throw Error('La sesión cambió mientras se guardaba la operación. No se aplicó a la cartera actual.');}
function creationRow(rows,value,prior){
 const matches=rows.filter(row=>row.id===value.id),key=collectionEntityKey(matches[0]),nextKey=collectionEntityKey(value);
 const sameCloudAudit=['CLIENTS_IMPORTED','CREDIT_CREATED'].includes(value.action)&&value.version===undefined&&key===collectionEntityKey({...value,version:1});
 if(matches.length>1||prior&&(matches.length!==1||key!==collectionEntityKey(prior)&&key!==nextKey)||!prior&&matches.length&&key!==nextKey&&!sameCloudAudit)throw Error('Existe un conflicto o una revisión local distinta en el registro confirmado. Sincroniza la cartera antes de continuar.');
 return matches[0];
}
function mergeCreationResult(expected,changes,audit,acknowledgement,operationId,clientId){
 if(root.MI_CARTERA_V2_PILOT_CONFIG?.backendMode==='spark-native'&&changes.some(change=>change.collection==='credits'&&!change.prior)){
  const plannedCredit=changes.find(change=>change.collection==='credits').value,plannedCash=changes.find(change=>change.collection==='cashMovements')?.value;
  const ack=acknowledgement,record=ack?.operation,result=ack?.result,n=result?.credit,m=result?.expense,a=result?.audit;
  const same=(x,y)=>collectionEntityKey(x)===collectionEntityKey(y),fail=()=>{throw Error('La confirmación del crédito está incompleta o contiene otro desembolso.');};
  if(!['APPLIED','ALREADY_APPLIED'].includes(ack?.status)||record?.id!==operationId||record.type!=='CREDIT_CREATE'||record.protocol!=='spark-credit-v1'||record.proposalId!==operationId||record.status!=='APPLIED'||record.actorId!==H?.state?.().uid||record.writeCount!==3||!n||!m||!a||result.oldCredit||result.payment||result.entry)fail();
  if(Object.keys(plannedCredit).some(name=>!same(n[name],plannedCredit[name]))||n.nativeCreditOperationId!==operationId||n.version!==1||n.status!=='ACTIVO'||String(n.workerId||'').trim()!==String(plannedCredit.workerId||'').trim()||!plannedCash||Object.keys(plannedCash).some(name=>!same(m[name],plannedCash[name])))fail();
  if(m.actorId!==record.actorId||m.userId!==record.actorId||m.operationId!==operationId||m.creditId!==n.id||m.cashAccountId!=='leader'||a.version!==1||a.actorId!==record.actorId||String(a.role).toLowerCase()!==String(H?.state?.().role).toLowerCase()||Object.keys(audit).filter(name=>!['role','version'].includes(name)).some(name=>!same(a[name],audit[name])))fail();
  changes=[{collection:'credits',value:JSON.parse(JSON.stringify(n))},{collection:'cashMovements',value:JSON.parse(JSON.stringify(m))}];audit=JSON.parse(JSON.stringify(a));
 }

 for(const acknowledgedId of [acknowledgement?.operationId,acknowledgement?.operation?.id])if(acknowledgedId&&String(acknowledgedId)!==operationId)throw Error('La confirmación recibida corresponde a otra operación. Sincroniza la cartera antes de continuar.');
 const current=load();assertCreationScope(current,expected);
 if(clientId&&current.clients.filter(row=>row.id===clientId).length!==1)throw Error('El cliente cambió o ya no está en la cartera actual. Sincroniza la cartera antes de continuar.');
 const entities=[...changes,{collection:'audit',value:audit}],prepared=entities.map(change=>({...change,existing:creationRow(current[change.collection],change.value,change.prior)}));
 for(const change of prepared){if(change.existing){if(collectionEntityKey(change.existing)!==collectionEntityKey(change.value))Object.assign(change.existing,change.value);}else current[change.collection].push(change.value);}
 save(current);return current;
}

// Client imports have one confirmation, one durable operation and one audit event.
const clientImportAttempts=new WeakMap();
let importingClients=false;
function checkClientImport(draft,attempt){
 const storage=root.MiCarteraV2SessionStorage,core=root.MiCarteraV2ClientImportCore;
 const session=storage?.state(),auth=H?.requireReady(),token=draft?.token;
 const role=String(session?.role||'').toLowerCase();
 if(!core||!token||session?.ready!==true||!['admin','supervisor'].includes(role)||
   auth?.uid!==token.uid||String(auth.role).toLowerCase()!==role||
   session.uid!==token.uid||session.orgId!==token.orgId||session.projectId!==token.projectId){
  throw Error('La sesión cambió o no tiene permiso para importar clientes.');
 }
 let existingClients=storage.readCurrentClients(token);
 if(attempt){
  const importedIds=new Set(attempt.operation.entities.map(({data})=>data.id));
  existingClients=existingClients.filter(client=>!importedIds.has(client?.id));
 }
 const prepared=core.prepare(draft.rows,{existingClients,hasOmittedCells:draft.hasOmittedCells===true});
 if(!prepared.eligible)throw Error(prepared.issues[0]||'Vuelve a revisar el archivo antes de importar.');
 return {clients:prepared.clients,role};
}
async function importClients(draft,isCurrent=()=>true){
 if(importingClients)throw Error('Ya se está guardando una importación.');
 if(root.MI_CARTERA_V2_PILOT_CONFIG?.backendMode!=='b2-compatible'||root.MI_CARTERA_V2_PILOT_CONFIG?.allowClientImport===false)throw Error('La importación no está disponible en esta versión.');
 importingClients=true;
 try{
  if(!isCurrent())throw Error('La vista previa cambió. Vuelve a revisar el archivo.');
  let attempt=clientImportAttempts.get(draft);
  const first=checkClientImport(draft,attempt),scope=creationScope(load()),count=first.clients.length;
  const noun=count===1?'cliente nuevo':'clientes nuevos';
  if(root.confirm('¿Guardar '+count+' '+noun+' en tu cartera? Se registrará la importación y las rutas quedarán por asignar.')!==true){
   return {status:'CANCELLED'};
  }
  if(!isCurrent())throw Error('La vista previa cambió. Vuelve a revisar el archivo.');
  const {clients,role}=checkClientImport(draft,attempt);
  assertCreationScope(load(),scope);
  const clientKey=collectionEntityKey(clients);
  if(clientKey!==collectionEntityKey(first.clients)||attempt&&clientKey!==attempt.clientKey)throw Error('El lote cambió. Vuelve a revisar el archivo.');
  if(!attempt){
   const uuid=()=>root.crypto.randomUUID(),operationId='import-'+uuid(),at=new Date().toISOString();
   const entities=clients.map(client=>({collection:'clients',kind:'create',data:{...client,id:'cli-'+uuid(),version:1}}));
   const audit=A.event({id:'audit-'+uuid(),at,actorId:draft.token.uid,role,
    action:'CLIENTS_IMPORTED',entityType:'CLIENT_IMPORT',entityId:operationId,operationId,
    detail:{count,clientIds:entities.map(entity=>entity.data.id)}});
   const operation={operationId,type:'CLIENT_IMPORT',createdAt:at,entities,audit};
   attempt={operation,clientKey};
   clientImportAttempts.set(draft,attempt);
  }
  const {operation}=attempt;
  const ack=await D.submit({bridge:B,versionGuard:G,authGate:H,operation});
  if(!['APPLIED','ALREADY_APPLIED'].includes(ack?.status)||ack.operation?.id!==operation.operationId||
   ack.operation.type!==operation.type||ack.operation.actorId!==draft.token.uid){
   throw Error('No se pudo verificar la confirmación. Reintenta desde la misma vista previa.');
  }
  clientImportAttempts.delete(draft);
  try{
   root.MiCarteraV2SessionStorage.readCurrentClients(draft.token);
   const changes=operation.entities.map(entity=>({collection:'clients',value:entity.data}));
   mergeCreationResult(scope,changes,operation.audit,ack,operation.operationId);
   return {status:'IMPORTED',count};
  }catch{
   return {status:'CONFIRMED_REFRESH',count};
  }
 }finally{importingClients=false}
}

async function addClient(){try{const d=load();permit(d,'CLIENT_WRITE');const expectedCreationScope=creationScope(d);const editingId=String($('fName')?.dataset.clientId||'').trim(),existing=editingId?d.clients.find(x=>x.id===editingId):null;if(editingId&&!existing)throw new Error('CLIENT_EDIT_TARGET_NOT_FOUND');const name=$('fName').value.trim(),phone=$('fPhone').value.trim();if(!name||!phone)throw new Error('Nombre y teléfono son obligatorios.');const dni=String($('fDni').value||'').trim(),digits=v=>String(v||'').replace(/\D/g,''),duplicate=d.clients.find(x=>x.id!==editingId&&((dni&&String(x.dni||'').trim()===dni)||(digits(phone)&&digits(x.phone)===digits(phone))));if(duplicate)throw new Error('Ya existe un cliente con este DNI o teléfono: '+duplicate.name+'.');const route=String($('fRoute').value||'').trim();if(existing&&route!==String(existing.routeId||existing.route||'').trim()&&d.credits.some(credit=>credit&&!credit.tombstone&&String(credit.clientId)===String(existing.id)))throw Error('Para cambiar la ruta de un cliente con créditos, usa Rutas / Gestores e incluye toda su cartera.');const c={...(existing||{}),id:existing?.id||id('cli'),name,phone,dni,address:$('fAddress').value.trim(),guarantor:$('fGuarantor')?.value.trim()||'',guarantorPhone:$('fGuarantorPhone')?.value.trim()||'',reference:$('fReference')?.value.trim()||'',route,routeId:route,location:$('fLocation')?.value.trim()||'',version:Number(existing?.version||0)+1},op=id('op'),action=existing?'CLIENT_UPDATED':'CLIENT_CREATED',type=existing?'CLIENT_UPDATE':'CLIENT_CREATE',kind=existing?'update':'create',audit=ae(d,action,'CLIENT',c.id,op,{name,routeId:c.routeId});const beforeSubmit=load();assertCreationScope(beforeSubmit,expectedCreationScope);if(existing){const latest=creationRow(beforeSubmit.clients,c,existing);if(collectionEntityKey(latest)!==collectionEntityKey(existing))throw Error('El cliente cambió mientras preparabas la edición. Sincroniza la cartera antes de continuar.');}const acknowledgement=await commit(type,[{collection:'clients',kind,data:c}],audit,op);mergeCreationResult(expectedCreationScope,[{collection:'clients',value:c,prior:existing}],audit,acknowledgement,op);root.MiCarteraV2CustomerExperience?.resetForm?.();root.show?.('clients')}catch(e){alert(e.message)}}
let creditSaving=false,pendingCredit=null;
async function addCredit(){
 if(creditSaving)return alert('El crédito ya se está guardando. Espera un momento.');
 creditSaving=true;
 try{
  const d=load();permit(d,'CREDIT_WRITE');
  const scope=creationScope(d),q=$('cClient').value.trim();
  if(pendingCredit&&pendingCredit.scope!==scope)pendingCredit=null;
  const client=root.MiCarteraV2CreditFormParity?.resolveClient?.(q,d.clients)||d.clients.find(c=>c.id===q)||d.clients.find(c=>String(c.name).toLowerCase()===q.toLowerCase());
  if(!client)throw Error('Cliente no encontrado.');const nativeMode=root.MI_CARTERA_V2_PILOT_CONFIG?.backendMode==='spark-native';if(nativeMode&&typeof root.MiCarteraV2CloudRuntime?.pendingNativeCredit!=='function')throw Error('V2_NATIVE_CREDIT_CUSTODY_REQUIRED');const savedCreation=nativeMode?root.MiCarteraV2CloudRuntime.pendingNativeCredit(client.id,d.credits.map(row=>row.id)):null,savedCredit=nativeWrite(savedCreation,'credits','create')?.data;
  const capital=money($('cCapital').value),rate=Number($('cRate').value||0),term=Number($('cTerm').value);
  const freq=$('cFreq').value,first=$('cFirst').value,restDay=$('cRestDay')?.value??'';
  if(!(capital>0)||!Number.isInteger(term)||term<1||!first)throw Error('Completa capital, cuotas y primera fecha.');
  const monthly=freq==='monthly',date=monthly?String($('cDate')?.value||today()).trim():(savedCredit?.date||today());
  if(monthly){
   const error=root.MiCarteraV2Dates.monthlyCreditDateError(date,first);
   if(error)throw Error(error);
  }
  const accepted=$('cAccepted');
  if(!accepted?.checked)throw Error('Debes confirmar la aceptación del cliente antes de guardar.');
  const total=money(capital*(1+rate/100)),planned=root.MiCarteraV2CreditFormParity?.plan?.({capital,rate,term,freq,date,firstPaymentDate:first,restDay});
  if(planned?.error)throw Error('Corrige el cronograma: '+planned.error);
  const schedule=planned?.schedule?.length?planned.schedule:S.generate({total,term,freq,firstPaymentDate:first,restDay});
  const terms={clientId:client.id,capital,total,rate,term,freq,restDay,
   firstPaymentDate:monthly?(schedule.find(row=>!row.extra)?.date||first):first,schedule,
   ...(monthly||nativeMode?{date,requestedFirstPaymentDate:first,maturity:schedule.at(-1)?.date||''}:{})};
  const key=collectionEntityKey(terms);
  if(pendingCredit&&pendingCredit.key!==key)throw Error('Queda un crédito pendiente de confirmación. Vuelve a los datos del envío anterior y reintenta el guardado.');
  if(!pendingCredit&&savedCreation){const credit=savedCredit,movement=nativeWrite(savedCreation,'expenses','create')?.data,audit=nativeWrite(savedCreation,'audit','create')?.data;if(!credit||!movement||!audit||Object.keys(terms).some(name=>collectionEntityKey(terms[name])!==collectionEntityKey(credit[name])))throw Error('Queda un crédito pendiente con otras condiciones. Revisa su confirmación antes de guardar otro.');pendingCredit={scope,key,credit,movement,op:savedCreation.id,audit};}if(!pendingCredit){
   const credit={...terms,id:id('cre'),routeId:routeId(client),...(client.workerId?{workerId:String(client.workerId).trim()}:{}),
    principalPaid:0,interestPaid:0,penaltyPaid:0,status:F.STATUS.ACTIVE,version:1};
   const movement={id:id('cash'),date,type:'EGRESO',amount:capital,concept:'DESEMBOLSO_CREDITO',ref:credit.id,routeId:credit.routeId,version:1};
   const op=id('op'),audit=ae(d,'CREDIT_CREATED','CREDIT',credit.id,op,{clientId:client.id,capital,accepted:true,routeId:credit.routeId,restDay,...(monthly?{date}:{})});
   pendingCredit={scope,key,credit,movement,op,audit};
  }
  const {credit,movement,op,audit}=pendingCredit;
  assertCreationScope(load(),scope);
  let acknowledgement;
  try{
   acknowledgement=await commit('CREDIT_CREATE',[{collection:'credits',kind:'create',data:credit},cashEntity(movement)],audit,op);
  }catch(error){
   if(!error?.retryable&&!root.MiCarteraV2SyncErrors?.classify?.(error)?.retry&&!/timeout/i.test(String(error?.code||error?.message||'')))pendingCredit=null;
   throw error;
  }
  mergeCreationResult(scope,[{collection:'credits',value:credit},{collection:'cashMovements',value:movement}],audit,acknowledgement,op,client.id);
  pendingCredit=null;
  accepted.checked=false;
  root.show?.('credits');
 }catch(error){alert(error.message)}finally{creditSaving=false}
}
// Protect payment acknowledgements from changed identities and stale local snapshots.
const collectionOwnerKey='mi-cartera-v2-local-owner';
function collectionAuthKey(){
 const gate=root.MiCarteraV2AuthCloudGate,a=gate?.state?.()||{};
 return JSON.stringify([a.uid,String(a.role||'').toUpperCase(),a.ready===true,a.authenticated!==false,a.member!==false,a.workerId||'',Array.isArray(a.routeIds)?a.routeIds.map(String).sort():[],gate?.ORG||'',root.firebaseAuthV2?.auth?.currentUser?.uid||'',localStorage.getItem(collectionOwnerKey)]);
}
let collectionAuthRevision=0,lastCollectionAuthKey=collectionAuthKey();
function trackCollectionAuth(){const next=collectionAuthKey();if(next!==lastCollectionAuthKey){lastCollectionAuthKey=next;collectionAuthRevision++}}
root.addEventListener?.('v2-auth-cloud-state',trackCollectionAuth);
root.addEventListener?.('storage',event=>{if(event?.key===collectionOwnerKey&&event.oldValue!==event.newValue){collectionAuthRevision++;lastCollectionAuthKey=collectionAuthKey()}});
function collectionScope(d){
 trackCollectionAuth();
 const gate=root.MiCarteraV2AuthCloudGate,a=gate?.state?.(),uid=String(a?.uid||''),role=String(a?.role||'').toUpperCase();
 if(!a?.ready||a.authenticated===false||a.member===false||!uid||root.firebaseAuthV2?.auth?.currentUser?.uid!==uid||localStorage.getItem(collectionOwnerKey)!==uid||String(d.session?.actorId||'')!==uid||String(d.session?.role||'').toUpperCase()!==role)throw Error('La sesión y la cartera local no coinciden. Vuelve a abrir el cobro después de sincronizar.');
 gate.requireReady();
 return JSON.stringify([lastCollectionAuthKey,collectionAuthRevision,uid,role]);
}
function assertCollectionScope(d,expected){if(collectionScope(d)!==expected)throw Error('La sesión cambió mientras se guardaba el cobro. No se aplicó a la cartera actual.');}
function collectionEntityKey(value){
 function canonical(v){if(Array.isArray(v))return v.map(canonical);if(v&&typeof v==='object')return Object.fromEntries(Object.keys(v).sort().filter(k=>!['updatedAt','acceptedAt','__firestoreId'].includes(k)).map(k=>[k,canonical(v[k])]));return v}
 return JSON.stringify(canonical(value));
}
function collectionCredit(d,prior,next){
 const matches=d.credits.filter(row=>row.id===prior.id),key=collectionEntityKey(matches[0]);
 if(matches.length!==1||key!==collectionEntityKey(prior)&&(!next||key!==collectionEntityKey(next)))throw Error('La revisión local del crédito cambió. Sincroniza la cartera antes de volver a cobrar.');
 return matches[0];
}
function mergeCollectionResult(expected,prior,next,payment,movement,audit,moraPayment,moraEntry){
 const current=load();assertCollectionScope(current,expected);
 const credit=collectionCredit(current,prior,next),entities=[[current.payments,payment],[current.cashMovements,movement],[current.audit,audit]];
 if(moraPayment)entities.push([current.payments,moraPayment],[current.cashMovements,moraEntry]);
 for(const [rows,value] of entities){
  const matches=rows.filter(row=>row.id===value.id);
  const expected=rows===current.audit&&value.version===undefined&&matches[0]?.version===1?{...value,version:1}:value;
  if(matches.length>1||matches.length&&collectionEntityKey(matches[0])!==collectionEntityKey(expected))throw Error('Existe un conflicto local en el cobro confirmado. Sincroniza la cartera antes de continuar.');
 }
 if(collectionEntityKey(credit)!==collectionEntityKey(next))Object.assign(credit,next);
 for(const [rows,value] of entities)if(!rows.some(row=>row.id===value.id))rows.push(value);
 save(current);return current;
}

function acceptedCollection(ack,prior,next,payment,movement,audit,operationId,moraPayment,moraEntry){
 const collectorProof=root.MI_CARTERA_V2_PILOT_CONFIG?.backendMode==='b2-compatible'&&String(H?.state?.().role).toLowerCase()==='cobrador';
 if(root.MI_CARTERA_V2_PILOT_CONFIG?.backendMode==='b2-compatible'&&!collectorProof){
  // A Firestore transaction receipt confirms the exact proposal, including all
  // cash and audit writes. It is not the callable backend's canonical result.
  const create=(collection,data)=>({kind:'create',path:collection+'/'+data.id,data,expectedVersion:0});
  const writes=[{kind:'set',path:'credits/'+next.id,data:next,expectedVersion:Number(prior.version||1)},create('payments',payment),create('entries',movement)];
  if(moraPayment)writes.push(create('payments',moraPayment),create('entries',moraEntry));
  writes.push(create('audit',audit));const record=ack?.operation,store=root.MiCarteraV2Store;
  if(!store?.fingerprint||ack?.protocol!=='b2-atomic-payment-v1'||!['APPLIED','ALREADY_APPLIED'].includes(ack.status)||record?.id!==operationId||record.type!=='PAYMENT'||record.status!=='APPLIED'||record.writeCount!==writes.length||!record.appliedAt||record.fingerprint!==store.fingerprint({id:operationId,type:'PAYMENT',writes}))throw Error('La confirmación de Firestore no coincide con el cobro. Sincroniza antes de continuar.');
  return {credit:next,payment,entry:movement,audit,moraPayment,moraEntry};
 }
 if(!ack?.result){if(['b2-compatible','spark-native'].includes(root.MI_CARTERA_V2_PILOT_CONFIG?.backendMode))throw Error('La confirmación del servidor no contiene el cobro canónico. Sincroniza la cartera antes de continuar.');return {credit:next,payment,entry:movement,audit,moraPayment,moraEntry};}
 const result=ack.result,c=result.credit,p=result.payment,m=result.entry,a=result.audit;
 if(!c||c.id!==prior.id||c.version!==Number(prior.version||1)+1||!p||p.id!==payment.id||p.creditId!==prior.id||p.userId!==payment.userId||p.amount!==payment.amount||p.operationId!==operationId||p.routeId!==c.routeId||p.workerId!==String(c.workerId||'').trim()||p.workerAttribution?.source!=='CREDIT_ASSIGNMENT_AT_PAYMENT'||!m||m.ref!==p.id||m.amount!==p.amount||m.date!==p.date||!a||a.entityId!==p.id||a.actorId!==p.userId||a.operationId!==operationId)throw Error('La confirmación del servidor contiene un cobro distinto. Sincroniza la cartera antes de continuar.');
 const native=root.MI_CARTERA_V2_PILOT_CONFIG?.backendMode==='spark-native'||collectorProof;
 const input={creditId:prior.id,paymentId:payment.id,operationId,amount:payment.amount,expectedVersion:Number(prior.version||1),...(moraPayment?{moraAmount:moraPayment.amount,moraPaymentId:moraPayment.id}:{})};
 if(!native&&root.MiCarteraV2CloudRuntime?.assertPaymentAcknowledgement)root.MiCarteraV2CloudRuntime.assertPaymentAcknowledgement(ack,input);
 // The UI remains closed to incomplete or malformed confirmations even if its
 // bridge was replaced/reconfigured while a form was open.
 const amount=value=>typeof value==='number'&&Number.isFinite(value)&&value>=0&&Number.isSafeInteger(Math.round(value*100))&&Math.abs(value*100-Math.round(value*100))<1e-6,cents=value=>Math.round(value*100),fail=()=>{throw Error('La confirmación del servidor contiene un cobro distinto. Sincroniza la cartera antes de continuar.');};
 if(!['APPLIED','ALREADY_APPLIED'].includes(ack.status)||ack.operation?.id!==operationId||ack.operation.type!=='PAYMENT'||ack.operation.actorId!==p.userId||ack.operation.status!=='APPLIED'||(native?(ack.operation.protocol!=='spark-payment-v1'||ack.operation.proposalId!==operationId):ack.operation.source!=='V2_PAYMENT_ENDPOINT')||ack.operation.writeCount!==(moraPayment?6:4)||(!native&&collectionEntityKey(ack.operation.result)!==collectionEntityKey(result))||p.version!==1||p.clientId!==c.clientId||p.concept!=='CUOTA'||(native?p.method!==payment.method:p.method!=='V2_SERVER')||!/^\d{4}-\d{2}-\d{2}$/.test(p.date)||!['amount','capitalAmount','interestAmount','penaltyAmount','balanceAfterPayment'].every(key=>amount(p[key]))||p.penaltyAmount!==0||cents(p.capitalAmount)+cents(p.interestAmount)!==cents(p.amount)||!['capital','total','principalPaid','interestPaid','penaltyPaid'].every(key=>amount(c[key]))||p.capitalAmount>c.principalPaid||p.interestAmount>c.interestPaid||c.principalPaid>c.capital||!Array.isArray(c.schedule)||!c.schedule.length||!Array.isArray(p.installmentApplications)||!p.installmentApplications.length||p.totalInstallments!==c.schedule.length)fail();
 let balance=0,total=0,applied=0,previous=0;
 for(const q of c.schedule){if(!['amount','paid','balance'].every(key=>amount(q[key]))||cents(q.paid)+cents(q.balance)!==cents(q.amount))fail();balance+=cents(q.balance);total+=cents(q.amount);}
 for(const row of p.installmentApplications){const q=c.schedule[row.number-1];if(!q||!Number.isInteger(row.number)||row.number<=previous||!['amount','balanceBefore','balanceAfter'].every(key=>amount(row[key]))||row.amount<=0||cents(row.balanceBefore)-cents(row.balanceAfter)!==cents(row.amount)||row.balanceAfter!==q.balance||row.status!==(row.balanceAfter===0?'PAGADA':'PARCIAL')||q.status!==row.status)fail();previous=row.number;applied+=cents(row.amount);}
 if(total!==cents(c.total)||balance!==cents(p.balanceAfterPayment)||applied!==cents(p.amount)||c.status!==(balance===0?'PAGADO':'ACTIVO')||p.installmentNumber!==p.installmentNo||p.installmentNumber!==p.installmentFrom||p.installmentFrom!==p.installmentApplications[0].number||p.installmentTo!==p.installmentApplications.at(-1).number)fail();
 function entry(value,reference,concept,op){if(!value||value.id!==(native?(reference.cashMovementId|| (reference.id===p.id?movement.id:moraEntry?.id)):'entry-'+reference.id)||value.ref!==reference.id||value.version!==1||value.type!=='INGRESO'||value.concept!==concept||value.amount!==reference.amount||value.date!==p.date||value.routeId!==c.routeId||(native?(value.actorId!==p.userId||value.userId!==p.userId):value.userId!==p.userId)||value.operationId!==op||native&&(value.creditId!==c.id||value.cashAccountId!==(String(c.workerId||'').trim()||'leader')))fail();}
 entry(m,p,'COBRO_CUOTA',operationId);
 if(a.id!==(native?audit.id:'audit-'+operationId)||a.version!==1||a.action!=='PAYMENT_RECORDED'||a.entityType!=='PAYMENT'||String(a.role).toLowerCase()!==String(H?.state?.().role||'').toLowerCase()||a.detail?.creditId!==c.id||a.detail.amount!==p.amount||a.detail.capitalAmount!==p.capitalAmount||a.detail.interestAmount!==p.interestAmount||a.detail.routeId!==c.routeId||a.detail.workerId!==p.workerId)fail();
 if(moraPayment){const mp=result.moraPayment;if(!mp||mp.id!==moraPayment.id||mp.creditId!==c.id||mp.clientId!==c.clientId||mp.normalPaymentId!==p.id||mp.operationId!==operationId+'-mora'||mp.amount!==moraPayment.amount||mp.penaltyAmount!==mp.amount||mp.capitalAmount!==0||mp.interestAmount!==0||mp.concept!=='MORA'||mp.version!==1||mp.date!==p.date||mp.userId!==p.userId||mp.routeId!==p.routeId||mp.workerId!==p.workerId||collectionEntityKey(mp.workerAttribution)!==collectionEntityKey(p.workerAttribution)||mp.balanceAfterPayment!==p.balanceAfterPayment||p.agreedMoraAmount!==mp.amount||p.moraPaymentId!==mp.id||a.detail.moraAmount!==mp.amount||a.detail.moraPaymentId!==mp.id||!amount(a.detail.totalReceived)||cents(a.detail.totalReceived)!==cents(p.amount)+cents(mp.amount)||a.detail.moraWithinAgreement!==true)fail();entry(result.moraEntry,mp,'COBRO_MORA',operationId+'-mora');}
 else if(result.moraPayment||result.moraEntry||p.agreedMoraAmount||p.moraPaymentId)fail();
 return JSON.parse(JSON.stringify(result));
}

function collectionAllocation(c,amount,paymentId,date){
 const schedule=JSON.parse(JSON.stringify(c.schedule||[])),scheduleBalance=money(schedule.reduce((sum,q)=>sum+money(q.balance??q.amount??0),0));
 const r=F.allocateInstallment(c,{id:paymentId,amount,date},scheduleBalance),next={...r.credit,version:Number(c.version||1)+1},installmentApplications=[];
 let left=amount,firstTouched=0,lastTouched=0;
 for(let qi=0;qi<schedule.length;qi++){
  const q=schedule[qi];if(left<=0)break;const bal=money(q.balance??q.amount);if(bal<=0)continue;
  const used=money(Math.min(left,bal));if(used>0){if(!firstTouched)firstTouched=qi+1;lastTouched=qi+1}
  q.paid=money((q.paid||0)+used);q.balance=money(bal-used);q.status=q.balance===0?'PAGADA':'PARCIAL';
  if(used>0)installmentApplications.push({number:qi+1,amount:used,balanceBefore:bal,balanceAfter:q.balance,status:q.status});left=money(left-used);
 }
 next.schedule=schedule;Object.assign(r.payment,{version:1,creditId:c.id,installmentNumber:firstTouched,installmentNo:firstTouched,installmentFrom:firstTouched,installmentTo:lastTouched,totalInstallments:schedule.length,installmentApplications,balanceAfterPayment:money(schedule.reduce((sum,q)=>sum+money(q.balance??q.amount??0),0))});
 return {payment:r.payment,next,scheduleBalance};
}
function nativePending(type,c){if(root.MI_CARTERA_V2_PILOT_CONFIG?.backendMode!=='spark-native')return null;const runtime=root.MiCarteraV2CloudRuntime;if(typeof runtime?.pendingNativeOperation!=='function')throw Error('V2_SPARK_PENDING_CUSTODY_REQUIRED');return runtime.pendingNativeOperation(type,c.id,Number(c.version||1));}
function nativeWrite(operation,collection,kind,concept){return operation?.writes?.find(w=>w.path.startsWith(collection+'/')&&(!kind||w.kind===kind)&&(!concept||w.data.concept===concept));}
function nativeRenewalMatches(operation,credit){if(!operation)return;const saved=nativeWrite(operation,'credits','create')?.data;if(!saved)throw Error('V2_SPARK_PENDING_REVIEW_REQUIRED');for(const key of ['id','clientId','capital','total','rate','term','freq','date','restDay','requestedFirstPaymentDate','firstPaymentDate','maturity','renewalMode','previousBalance','netDisbursement','schedule'])if(collectionEntityKey(saved[key])!==collectionEntityKey(credit[key]))throw Error('La renovación pendiente tiene otras condiciones. Revisa su confirmación antes de preparar otra.');}
function allowsManualMora(d){
 return ['b2-compatible','spark-native'].includes(root.MI_CARTERA_V2_PILOT_CONFIG?.backendMode)&&[A.ROLES.ADMIN,A.ROLES.SUPERVISOR].includes(String(d.session?.role||'').toUpperCase());
}
let collectionForm=null;
function collectionInput(c,client,expected,allowMora,pendingIntent){
 const schedule=c.schedule||[],balance=money(schedule.reduce((sum,q)=>sum+money(q.balance??q.amount??0),0)),first=schedule.find(q=>money(q.balance??q.amount)>0),firstAmount=money(first?.balance??first?.amount??0);
 if(!(balance>0))throw Error('SCHEDULE_BALANCE_EMPTY');
 if(collectionForm){collectionForm.focus();throw Error('Termina o cancela el cobro abierto antes de preparar otro.');}
 const panel=document.createElement('section'),previousFocus=document.activeElement,esc=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
 panel.id='v2CollectionForm';panel.className='card';panel.tabIndex=-1;panel.setAttribute('role','region');panel.setAttribute('aria-labelledby','v2CollectionTitle');
 Object.assign(panel.style,{position:'relative',overflowY:'auto',background:'#f5f8fa',padding:'18px',boxSizing:'border-box',margin:'10px 0',borderRadius:'16px'});
 const moraField=allowMora?'<label for="v2CollectionMora">Mora acordada S/</label><input class="input" id="v2CollectionMora" name="mora" type="number" inputmode="decimal" min="0" step="0.01" aria-describedby="v2CollectionError" value="'+Number(pendingIntent?.moraAmount||0).toFixed(2)+'">':'';
 panel.innerHTML='<div style="max-width:720px;margin:0 auto"><button type="button" class="btn" id="v2CollectionCancel">← Cancelar cobro</button><h2 id="v2CollectionTitle">Cobrar cuota</h2><div class="card"><b>'+esc(client.name||'Cliente')+'</b><div class="metric">Saldo pendiente: S/ '+balance.toFixed(2)+'</div></div><p id="v2CollectionError" role="alert" tabindex="-1" style="color:#b42318"></p><form id="v2CollectionEntry" novalidate><label for="v2CollectionAmount">Importe a cobrar S/</label><input class="input" id="v2CollectionAmount" name="amount" type="number" inputmode="decimal" min="0.01" max="'+balance.toFixed(2)+'" step="0.01" required aria-describedby="v2CollectionHelp v2CollectionError" value="'+(firstAmount||Math.min(balance,F.principalBalance(c))).toFixed(2)+'">'+moraField+'<p class="metric" id="v2CollectionHelp">Revisa la aplicación del importe antes de confirmar. El cobro se registra únicamente después de confirmar y recibir la aceptación de guardado.</p><button type="submit" class="btn green" id="v2CollectionReview" style="width:100%;min-height:58px">Revisar cobro</button></form><div id="v2CollectionReviewHost"></div></div>';
 const activePage=document.querySelector('.page.active'),focusedCard=previousFocus?.closest?.('[data-credit-id], [data-id]'),matches=row=>row&&(String(row.dataset.creditId)===String(c.id)||String(row.dataset.id)===String(c.id));
 const card=matches(focusedCard)?focusedCard:[...(activePage||document).querySelectorAll('[data-credit-id], [data-id]')].find(matches);
 if(card)card.insertAdjacentElement('afterend',panel);else (activePage||document.body).appendChild(panel);collectionForm=panel;
 const get=id=>panel.querySelector('#'+id),input=get('v2CollectionAmount'),moraInput=get('v2CollectionMora'),entry=get('v2CollectionEntry'),error=get('v2CollectionError');
 if(pendingIntent)input.value=Number(pendingIntent.amount).toFixed(2);
 function clearError(){error.textContent='';input.removeAttribute('aria-invalid');moraInput?.removeAttribute('aria-invalid')}
 function fail(e,field){error.textContent=e.message;field?.setAttribute('aria-invalid','true');error.focus()}
 function currentAmount(){const raw=String(input.value||'').trim(),number=Number(raw),amount=money(number);if(!raw||!Number.isFinite(number)||!(number>0)||!(amount>0))throw Error('Escribe un importe válido mayor a S/ 0.00.');if(number>balance)throw Error('El importe no puede superar el saldo pendiente de S/ '+balance.toFixed(2)+'.');if(Math.abs(number-amount)>0.0000001)throw Error('Escribe el importe con un máximo de dos decimales.');return amount}
 function currentMora(amountToCollect){
  const raw=String(moraInput?.value||'').trim();
  if(moraInput?.validity?.badInput||raw&&!/^(?:[0-9]+(?:\.[0-9]{1,2})?|\.[0-9]{1,2})$/.test(raw))throw Error('Escribe una mora acordada igual o mayor a cero, con un máximo de dos decimales.');
  const amount=Number(raw);
  if(!Number.isSafeInteger(Math.round(amount*100)))throw Error('El importe de mora acordada es demasiado alto.');
  if(amount>0){
   const dates=root.MiCarteraV2Dates,date=today(),hasOverdue=schedule.some(q=>dates?.isOverdue(q,date));
   if(!hasOverdue)throw Error('Para registrar mora acordada debe haber al menos una cuota vencida pendiente.');
   if(!Number.isSafeInteger(Math.round((amount+amountToCollect)*100)))throw Error('El total con la mora acordada es demasiado alto.');
  }
  return amount;
 }
 function assertCurrent(){const current=load();assertCollectionScope(current,expected);permit(current,'PAYMENT_WRITE');collectionCredit(current,c)}
 input.addEventListener('input',clearError);moraInput?.addEventListener('input',clearError);
 return new Promise(resolve=>{
  let finished=false,removalObserver=null;
  const scopeEvents=['v2-auth-cloud-state','v2-session-storage-state','storage'];
  function scopeChanged(){try{assertCurrent()}catch{finish(null)}}
  function finish(value){if(finished)return;finished=true;for(const name of scopeEvents)root.removeEventListener(name,scopeChanged);removalObserver?.disconnect();panel.remove();if(collectionForm===panel)collectionForm=null;if(previousFocus?.isConnected)previousFocus.focus();resolve(value)}
  for(const name of scopeEvents)root.addEventListener(name,scopeChanged);
  if(typeof root.MutationObserver==='function'){
   const page=panel.closest('.page');
   removalObserver=new root.MutationObserver(()=>{if(!panel.isConnected||page&&!page.classList.contains('active'))finish(null)});
   removalObserver.observe(document.body,{childList:true,subtree:true});
   if(page)removalObserver.observe(page,{attributes:true,attributeFilter:['class']});
  }
  get('v2CollectionCancel').onclick=()=>finish(null);panel.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();finish(null)}});
  entry.onsubmit=event=>{
   event.preventDefault();if(finished||get('v2CollectionReviewPanel'))return;
   let amount,mora,allocation;clearError();try{amount=currentAmount()}catch(e){return fail(e,input)}
   try{mora=currentMora(amount)}catch(e){return fail(e,moraInput)}
   try{assertCurrent();allocation=collectionAllocation(c,amount,'collection-review',today())}catch(e){return fail(e)}
   const payment=allocation.payment,review=document.createElement('div');review.id='v2CollectionReviewPanel';review.setAttribute('aria-labelledby','v2CollectionReviewTitle');
   const moraReview=mora>0?'<div>Mora acordada: <b>S/ '+mora.toFixed(2)+'</b></div><div>Total a recibir: <b>S/ '+money(amount+mora).toFixed(2)+'</b></div><p class="metric">Al confirmar declaras que la mora fue acordada con el cliente y que verificaste el límite legal aplicable.</p>':'';
   review.innerHTML='<button type="button" class="btn" id="v2CollectionBack">← Volver y editar</button><h3 id="v2CollectionReviewTitle" tabindex="-1">Revisar cobro</h3><div class="card"><b>'+esc(client.name||'Cliente')+'</b><div>Importe a registrar: <b>S/ '+amount.toFixed(2)+'</b></div>'+moraReview+'<div>Saldo antes del pago: <b>S/ '+balance.toFixed(2)+'</b></div><div>Saldo después del pago: <b>S/ '+payment.balanceAfterPayment.toFixed(2)+'</b></div><div>Aplicado a capital: <b>S/ '+payment.capitalAmount.toFixed(2)+'</b></div><div>Aplicado a interés: <b>S/ '+payment.interestAmount.toFixed(2)+'</b></div>'+(Math.abs(amount-firstAmount)>0.005?'<p class="metric">Atención: el importe es diferente a la cuota pendiente de S/ '+firstAmount.toFixed(2)+'.</p>':'')+'<div style="overflow:auto"><table style="width:100%;font-size:13px"><caption>Aplicación a las cuotas pendientes</caption><thead><tr><th scope="col">Cuota</th><th scope="col">Saldo anterior</th><th scope="col">Importe aplicado</th><th scope="col">Saldo después</th></tr></thead><tbody>'+payment.installmentApplications.map(row=>'<tr><th scope="row">'+row.number+'</th><td>S/ '+row.balanceBefore.toFixed(2)+'</td><td>S/ '+row.amount.toFixed(2)+'</td><td>S/ '+row.balanceAfter.toFixed(2)+'</td></tr>').join('')+'</tbody></table></div></div><button type="button" class="btn green" id="v2CollectionConfirm" style="width:100%;min-height:58px">Confirmar y registrar cobro</button><p class="metric">Al confirmar autorizas registrar este importe. Hasta entonces, los registros permanecen sin cambios.</p>';
   entry.hidden=true;get('v2CollectionReviewHost').appendChild(review);get('v2CollectionReviewTitle').focus();
   get('v2CollectionBack').onclick=()=>{review.remove();entry.hidden=false;clearError();input.focus()};
   get('v2CollectionConfirm').onclick=()=>{
    if(finished)return;clearError();let checked,checkedMora;try{checked=currentAmount()}catch(e){return fail(e,input)}
    try{checkedMora=currentMora(checked)}catch(e){return fail(e,moraInput)}
    if(checked!==amount||checkedMora!==mora)return fail(Error('El importe cambió. Vuelve a editar y revisar el cobro.'));
    try{assertCurrent()}catch(e){return fail(e)}
    get('v2CollectionConfirm').disabled=true;finish({amount,mora});
   };
  };
  input.focus();panel.scrollIntoView?.({block:'nearest'});
 });
}
let collecting=new Set();const collectionAttempts=new Map();
async function collect(creditId){
 if(collecting.has(String(creditId)))return alert('Este cobro ya se está procesando. Espera un momento.');
 collecting.add(String(creditId));
 try{
  const d=load();permit(d,'PAYMENT_WRITE');const expectedCollectionScope=collectionScope(d),c=active(d,creditId),client=d.clients.find(x=>x.id===c.clientId)||{};
  const priorKey=collectionEntityKey(c),recovered=root.MiCarteraV2CloudRuntime?.pendingPayment?.(c.id,Number(c.version||1));
  let attempt=collectionAttempts.get(String(creditId));
  if(attempt&&(attempt.scope!==expectedCollectionScope||attempt.priorKey!==priorKey)){collectionAttempts.delete(String(creditId));attempt=null;}
  if(attempt&&recovered?.operation)attempt.operation=recovered.operation;
  if(attempt?.blocked)throw Error('El cobro anterior requiere revisión. Sincroniza la cartera antes de continuar.');
  const input=await collectionInput(c,client,expectedCollectionScope,allowsManualMora(d),recovered||attempt);if(input===null)return;
  const {amount,mora}=input,date=recovered?.date||attempt?.date||today();
  if(recovered&&(recovered.amount!==amount||(recovered.moraAmount||0)!==mora)||attempt&&(attempt.amount!==amount||attempt.moraAmount!==mora))throw Error('Hay un cobro pendiente con otro importe. Sincroniza y revisa su confirmación antes de registrar otro.');
  if(!attempt){attempt={scope:expectedCollectionScope,priorKey,amount,moraAmount:mora,operationId:recovered?.operationId||id('op'),paymentId:recovered?.paymentId||id('pay'),moraPaymentId:mora?(recovered?.moraPaymentId||id('pay')):null,date,operation:recovered?.operation||null};collectionAttempts.set(String(creditId),attempt);}
  const op=attempt.operationId;
  const {payment,next}=collectionAllocation(c,amount,attempt.paymentId,date);payment.operationId=op;payment.routeId=c.routeId||'';payment.userId=d.session.actorId;payment.workerId=String(c.workerId||'').trim();payment.workerAttribution={source:'CREDIT_ASSIGNMENT_AT_PAYMENT'};
  const m={id:nativeWrite(attempt.operation,'entries','create','COBRO_CUOTA')?.data.id||id('cash'),date,type:'INGRESO',amount,concept:'COBRO_CUOTA',ref:payment.id,routeId:payment.routeId,version:1};
  const entities=[{collection:'credits',kind:'set',data:next},{collection:'payments',kind:'create',data:payment},cashEntity(m)];
  const detail={creditId,amount,capitalAmount:payment.capitalAmount,interestAmount:payment.interestAmount,routeId:payment.routeId,workerId:payment.workerId,collectionFlow:'collection-permission-v1'};
  let moraPayment,moraEntry;
  if(mora>0){
   moraPayment={id:attempt.moraPaymentId,operationId:op+'-mora',normalPaymentId:payment.id,creditId:c.id,clientId:c.clientId,date,amount:mora,capitalAmount:0,interestAmount:0,penaltyAmount:mora,concept:'MORA',routeId:payment.routeId,userId:payment.userId,workerId:payment.workerId,workerAttribution:payment.workerAttribution,balanceAfterPayment:payment.balanceAfterPayment,version:1};
   moraEntry={id:nativeWrite(attempt.operation,'entries','create','COBRO_MORA')?.data.id||id('cash'),date,type:'INGRESO',amount:mora,concept:'COBRO_MORA',ref:moraPayment.id,routeId:payment.routeId,version:1};
   Object.assign(payment,{operationId:op,agreedMoraAmount:mora,moraPaymentId:moraPayment.id});
   entities.push({collection:'payments',kind:'create',data:moraPayment},cashEntity(moraEntry));
   Object.assign(detail,{moraAmount:mora,moraPaymentId:moraPayment.id,totalReceived:money(amount+mora),moraWithinAgreement:true});
  }
  const audit=nativeWrite(attempt.operation,'audit','create')?.data||ae(d,'PAYMENT_RECORDED','PAYMENT',payment.id,op,detail);
  const beforeSubmit=load();assertCollectionScope(beforeSubmit,expectedCollectionScope);collectionCredit(beforeSubmit,c);
  if(moraPayment&&!allowsManualMora(beforeSubmit))throw Error('La mora acordada ya no está disponible para esta sesión.');
  let acknowledgement;
  try{acknowledgement=await commit('PAYMENT',entities,audit,op);}catch(error){if(/PERMISSION_DENIED|UNAUTHENTICATED|FAILED_PRECONDITION|VERSION_CONFLICT|OPERATION_ID_COLLISION|ALREADY_EXISTS|INVALID_ARGUMENT|NOT_FOUND/.test((String(error?.code||'')+' '+String(error?.message||'')).toUpperCase().replace(/-/g,'_')))attempt.blocked=true;throw error;}
  for(const acknowledgedId of [acknowledgement?.operationId,acknowledgement?.operation?.id])if(acknowledgedId&&String(acknowledgedId)!==op)throw Error('La confirmación del cobro corresponde a otra operación. Sincroniza la cartera antes de continuar.');
  const accepted=acceptedCollection(acknowledgement,c,next,payment,m,audit,op,moraPayment,moraEntry),committed=mergeCollectionResult(expectedCollectionScope,c,accepted.credit,accepted.payment,accepted.entry,accepted.audit,accepted.moraPayment,accepted.moraEntry),committedCredit=committed.credits.find(x=>x.id===creditId);
  collectionAttempts.delete(String(creditId));
  root.dispatchEvent(new root.Event('mi-cartera-v2-payment-recorded'));
  root.MiCarteraV2SharePreview?.previewPayment?root.MiCarteraV2SharePreview.previewPayment(accepted.payment.id):root.MiCarteraV2PaymentReceipt?.share?.(accepted.payment,committed.clients.find(x=>x.id===committedCredit.clientId)||{},committedCredit);
 }catch(e){alert(e.message)}finally{collecting.delete(String(creditId))}
}
function renewalDebt(c){const schedule=Array.isArray(c?.schedule)?c.schedule:[];if(schedule.length)return money(schedule.reduce((sum,q)=>sum+money(q.balance??Math.max(0,Number(q.amount||0)-Number(q.paid||0))),0));return money(Math.max(0,Number(c.total||0)-Number(c.principalPaid||0)-Number(c.interestPaid||0)-Number(c.penaltyPaid||0)))}function closeRenewalHub(){document.getElementById('v2RenewalHub')?.remove()}function openRenewal(creditId){try{const d=load(),c=active(d,creditId),client=d.clients.find(x=>x.id===c.clientId)||{},debt=renewalDebt(c);closeRenewalHub();const panel=document.createElement('div');panel.id='v2RenewalHub';panel.className='card';Object.assign(panel.style,{position:'fixed',inset:'0',zIndex:'9999',margin:'0',borderRadius:'0',overflowY:'auto',background:'#f5f8fa',padding:'18px',boxSizing:'border-box'});panel.innerHTML='<div style="max-width:560px;margin:0 auto"><button class="btn" id="v2RenewBack">← Volver</button><div class="card"><h2 style="margin-top:0">Renovar crédito</h2><b>'+String(client.name||'Cliente').replace(/[&<>"]/g,'')+'</b><div class="metric">Capital original: S/ '+money(c.capital).toFixed(2)+' · Saldo actual: S/ '+debt.toFixed(2)+'</div><div class="metric">Elige cómo deseas preparar la renovación. La operación no se registra hasta confirmar.</div></div><button class="btn blue" id="v2ChooseInterest" style="width:100%;min-height:74px;margin:8px 0;font-size:18px">🔄 Renovar solo interés / saldo</button><button class="btn green" id="v2ChooseCapital" style="width:100%;min-height:74px;margin:8px 0;font-size:18px">♻ Renovar capital</button><div class="metric" style="padding:12px">Después podrás revisar las condiciones y la ficha antes de compartirla con el cliente.</div></div>';document.body.appendChild(panel);panel.querySelector('#v2RenewBack').onclick=closeRenewalHub;panel.querySelector('#v2ChooseInterest').onclick=()=>{closeRenewalHub();renewInterest(creditId)};panel.querySelector('#v2ChooseCapital').onclick=()=>{closeRenewalHub();refinance(creditId)};return true}catch(e){alert(e.message);return false}}
function closeRenewalForm(){document.getElementById('v2RenewalForm')?.remove()}
function renewalScheduleLabel(value){
  const extras=value.schedule.filter(q=>q.extra).length;
  return extras?`${value.term} cuotas normales + ${extras} ${extras===1?'adicional':'adicionales'}`:String(value.term);
}
function renewalScheduleTable(schedule){
  return '<div style="overflow:auto"><table style="width:100%;font-size:13px"><caption>CRONOGRAMA · '+schedule.length+' pagos</caption><thead><tr><th>#</th><th>Fecha</th><th>Tipo</th><th>Importe</th><th>Saldo</th></tr></thead><tbody>'+schedule.map(q=>'<tr><td>'+q.number+'</td><td>'+q.date+'</td><td>'+(q.extra?'ADICIONAL':'CUOTA')+'</td><td>S/ '+money(q.amount).toFixed(2)+'</td><td>S/ '+money(q.balance).toFixed(2)+'</td></tr>').join('')+'</tbody></table></div>';
}
function acceptedRenewalSchedule(credit,input){
  if(money(input.capital)!==money(credit.capital)||money(input.total)!==money(credit.total)||!Array.isArray(input.schedule)||!input.schedule.length||money(input.schedule.reduce((sum,q)=>sum+Number(q.amount),0))!==money(credit.total))throw new Error('El cronograma no coincide con la propuesta aceptada. Vuelve a revisar la renovación.');
  return JSON.parse(JSON.stringify(input.schedule));
}
function renewalInput(c,mode){
  const proposalOwnerUid=root.MiCarteraV2AuthCloudGate?.state?.().uid;
  closeRenewalForm();
  const d=load(),client=d.clients.find(x=>x.id===c.clientId)||{},balance=renewalDebt(c),panel=document.createElement('div');
  panel.id='v2RenewalForm';panel.setAttribute('role','region');
  Object.assign(panel.style,{position:'relative',overflowY:'auto',background:'#f5f8fa',padding:'18px',boxSizing:'border-box',margin:'10px 0',borderRadius:'16px'});
  const esc=v=>String(v??'').replace(/[&<>"]/g,'');
  const interestToCollect=money(F.principalBalance(c)*(Number(c.rate||0)/100)),defaultCapital=mode==='INTEREST'?F.principalBalance(c):Math.max(balance,Number(c.capital||balance));
  panel.innerHTML='<div style="max-width:720px;margin:0 auto"><button class="btn" id="v2RenewCancel">← Volver</button><h2>Renovación de crédito</h2><div class="card"><b>'+esc(client.name||'Cliente')+'</b><div class="metric">'+(mode==='INTEREST'?'Renovación solo interés / saldo':'Renovación de capital')+'</div><div class="metric">Crédito actual: Capital S/ '+money(c.capital).toFixed(2)+' · Saldo pendiente S/ '+balance.toFixed(2)+'</div></div><div class="card"><div class="row"><div><label>Fecha del crédito</label><input class="input" id="v2RenewDate" type="date" value="'+today()+'"></div><div><label>Primera fecha de pago</label><input class="input" id="v2RenewFirstDate" type="date" min="'+today()+'" value="'+today()+'"></div></div><div class="row"><div><label>Capital S/</label><input class="input" id="v2RenewCapital" type="number" step="0.01" value="'+money(defaultCapital).toFixed(2)+'" '+(mode==='INTEREST'?'readonly':'')+'></div><div><label>Interés %</label><input class="input" id="v2RenewRate" type="number" step="0.01" value="'+Number(c.rate||0)+'"></div></div><div class="row"><div><label>Cuotas normales</label><input class="input" id="v2RenewTerm" type="number" min="1" value="'+Number(c.term||1)+'"></div><div><label>Frecuencia</label><select class="select" id="v2RenewFreq"><option value="daily">Diaria</option><option value="weekly">Semanal</option><option value="biweekly">Quincenal</option><option value="monthly">Mensual</option></select></div></div><div class="row"><div><label>Día de descanso</label><select class="select" id="v2RenewRest"><option value="">Sin descanso</option><option value="0">Domingo</option><option value="1">Lunes</option><option value="2">Martes</option><option value="3">Miércoles</option><option value="4">Jueves</option><option value="5">Viernes</option><option value="6">Sábado</option></select></div><div><label>Vencimiento estimado</label><input class="input" id="v2RenewMaturity" type="date" readonly></div></div><div class="card"><b>Cuota adicional (opcional)</b><p class="metric">Se resta del total antes de repartir las cuotas normales. La deuda total no aumenta. Define el importe y la fecha de la adicional de esta renovación.</p><div id="v2RenewExtraRows"></div><button id="v2RenewAddExtra" type="button" class="btn">＋ Agregar cuota adicional</button></div><div class="grid"><div class="card metric">Total nuevo<b id="v2RenewTotal">S/ 0.00</b></div><div class="card metric">'+(mode==='INTEREST'?'Capital renovado':'Neto a desembolsar')+'<b id="v2RenewNet">S/ 0.00</b></div></div><div id="v2RenewSchedule" class="card"></div><button class="btn green" id="v2RenewReview" style="width:100%;min-height:58px">Revisar propuesta</button><p class="metric">Revisar propuesta NO registra la renovación. Podrás compartirla con el cliente antes de confirmar.</p></div></div>';
  const card=document.querySelector(`[data-credit-id="${c.id}"]`)||document.querySelector(`[data-id="${c.id}"]`)||document.querySelector(`[onclick*="${c.id}"]`)?.closest('.card');
  if(card)card.insertAdjacentElement('afterend',panel);else document.body.appendChild(panel);
  const get=id=>panel.querySelector('#'+id),extraRows=[];let automaticFirstDate=true;
  get('v2RenewFreq').value=String(c.freq||'weekly');get('v2RenewRest').value=String(c.restDay??'');
  function syncFirstDate(){
    const date=get('v2RenewDate').value,monthly=get('v2RenewFreq').value==='monthly',first=get('v2RenewFirstDate'),next=new Date(date+'T12:00:00Z');
    if(Number.isNaN(next.getTime())){first.min='';return}
    if(monthly){
      const followingDay=new Date(next);followingDay.setUTCDate(followingDay.getUTCDate()+1);first.min=followingDay.toISOString().slice(0,10);
      const day=next.getUTCDate();next.setUTCDate(1);next.setUTCMonth(next.getUTCMonth()+1);
      const last=new Date(Date.UTC(next.getUTCFullYear(),next.getUTCMonth()+1,0)).getUTCDate();next.setUTCDate(Math.min(day,last));
    }else first.min=date;
    if(automaticFirstDate)first.value=monthly?next.toISOString().slice(0,10):date;
  }
  syncFirstDate();
  function plan(){
    const value={date:get('v2RenewDate').value,capital:money(get('v2RenewCapital').value),rate:Number(get('v2RenewRate').value||0),term:Number(get('v2RenewTerm').value),freq:get('v2RenewFreq').value,restDay:get('v2RenewRest').value,firstPaymentDate:get('v2RenewFirstDate').value};
    if(!(value.date&&value.capital>0&&value.term>0&&value.firstPaymentDate))throw new Error('Completa fecha, capital, cuotas y primera fecha de pago.');
    if(value.firstPaymentDate<value.date)throw new Error('La primera cuota no puede ser anterior a la fecha del crédito.');
    if(value.freq==='monthly'&&value.firstPaymentDate===value.date)throw new Error('La primera cuota mensual debe ser posterior a la fecha del crédito.');
    value.extraPayments=extraRows.map(fields=>{
      const date=fields.date.value,amount=Number(fields.amount.value);
      if(!date||!Number.isFinite(amount)||money(amount)<=0)throw new Error('Completa la fecha y un importe mayor a S/ 0.00 de cada cuota adicional, o quítala.');
      if(date<value.date)throw new Error('La cuota adicional no puede ser anterior a la fecha del crédito.');
      return {date,amount:money(amount)};
    });
    value.total=money(value.capital*(1+value.rate/100));
    const input={total:value.total,term:value.term,freq:value.freq,firstPaymentDate:value.firstPaymentDate,restDay:value.restDay,extraPayments:value.extraPayments};
    value.schedule=value.extraPayments.length?S.generateWithExtras(input):S.generate(input);
    value.maturity=value.schedule[value.schedule.length-1]?.date||'';
    return value;
  }
  function calc(){
    const capital=money(get('v2RenewCapital').value),rate=Number(get('v2RenewRate').value||0),total=money(capital*(1+rate/100));
    get('v2RenewTotal').textContent='S/ '+total.toFixed(2);get('v2RenewNet').textContent='S/ '+(mode==='INTEREST'?capital:money(capital-balance)).toFixed(2);
    try{const value=plan();get('v2RenewMaturity').value=value.maturity;get('v2RenewSchedule').innerHTML='<b>'+renewalScheduleLabel(value)+'</b> · '+({daily:'Diaria',weekly:'Semanal',biweekly:'Quincenal',monthly:'Mensual'}[value.freq]||'Sin especificar')+renewalScheduleTable(value.schedule)}
    catch(e){get('v2RenewMaturity').value='';get('v2RenewSchedule').innerHTML='<p class="metric">Corrige el cronograma: '+esc(e.message)+'</p>'}
  }
  get('v2RenewAddExtra').onclick=()=>{
    const row=document.createElement('div');row.className='card';row.setAttribute('data-v2-renew-extra-row','');
    row.innerHTML='<b>Cuota adicional</b><div class="row"><div><label>Fecha</label><input class="input" type="date" data-v2-renew-extra-date></div><div><label>Importe S/</label><input class="input" type="number" min="0.01" step="0.01" data-v2-renew-extra-amount></div></div><button type="button" class="btn" data-v2-renew-extra-remove>Quitar cuota adicional</button>';
    const fields={row,date:row.querySelector('[data-v2-renew-extra-date]'),amount:row.querySelector('[data-v2-renew-extra-amount]')};
    extraRows.push(fields);get('v2RenewExtraRows').appendChild(row);
    for(const field of [fields.date,fields.amount]){field.addEventListener('input',calc);field.addEventListener('change',calc)}
    row.querySelector('[data-v2-renew-extra-remove]').onclick=()=>{extraRows.splice(extraRows.indexOf(fields),1);row.remove();calc()};calc();
  };
  ['v2RenewDate','v2RenewCapital','v2RenewRate','v2RenewTerm','v2RenewFirstDate','v2RenewFreq','v2RenewRest'].forEach(id=>{const update=()=>{if(id==='v2RenewFirstDate')automaticFirstDate=false;if(id==='v2RenewDate'||id==='v2RenewFreq')syncFirstDate();calc()};get(id)?.addEventListener('input',update);get(id)?.addEventListener('change',update)});calc();
  return new Promise(resolve=>{
    get('v2RenewCancel').onclick=()=>{root.MiCarteraV2ClientShare?.close?.();root.MiCarteraV2SharePreview?.close?.();panel.remove();resolve(null)};
    get('v2RenewReview').onclick=()=>{
      let value;try{value=plan()}catch(e){return alert(e.message)}
      if(mode==='REFINANCE'&&value.capital<balance)return alert('El capital no puede ser menor que el saldo pendiente de S/ '+balance.toFixed(2));
      const total=value.total,net=mode==='INTEREST'?0:money(value.capital-balance),freqLabel=({daily:'Diaria',weekly:'Semanal',biweekly:'Quincenal',monthly:'Mensual'}[value.freq]||'Sin especificar'),label=renewalScheduleLabel(value);
      const review=document.createElement('div');review.id='v2RenewalReview';
      Object.assign(review.style,{position:'fixed',inset:'0',zIndex:'10001',overflowY:'auto',background:'#f5f8fa',padding:'18px',boxSizing:'border-box'});
      review.innerHTML='<div style="max-width:640px;margin:0 auto"><button class="btn" id="v2ReviewBack">← Volver y editar</button><h2>Propuesta de renovación</h2><div class="card"><b>'+esc(client.name||'Cliente')+'</b><div class="metric">'+(mode==='INTEREST'?'Solo interés / saldo':'Renovación de capital')+'</div><div style="margin-top:10px">Saldo anterior: <b>S/ '+balance.toFixed(2)+'</b></div><div>Nuevo capital: <b>S/ '+value.capital.toFixed(2)+'</b></div>'+(mode==='INTEREST'?'<div>Interés a cobrar: <b>S/ '+interestToCollect.toFixed(2)+'</b></div>':'')+'<div>Interés: <b>'+value.rate+'%</b></div><div>Total nuevo: <b>S/ '+total.toFixed(2)+'</b></div><div>Cuotas: <b>'+label+'</b> · '+freqLabel+'</div><div>Primera cuota: <b>'+value.schedule[0].date+'</b></div><div>Vencimiento: <b>'+value.maturity+'</b></div>'+(mode==='REFINANCE'?'<div>Neto a desembolsar: <b>S/ '+net.toFixed(2)+'</b></div>':'')+renewalScheduleTable(value.schedule)+'</div><button class="btn blue" id="v2ShareRenewal" style="width:100%;min-height:58px;margin:8px 0">📤 Compartir propuesta por WhatsApp</button><label class="card" style="display:block;margin-top:12px"><input type="checkbox" id="v2RenewAccepted"> <b>El cliente aceptó la propuesta</b><div class="metric">Marca esta casilla únicamente después de recibir la aceptación del cliente.</div></label><button class="btn green" id="v2ConfirmRenewal" style="width:100%;min-height:58px" disabled>Confirmar renovación</button><p class="metric">Hasta confirmar, el crédito actual permanece sin cambios.</p></div>';
      document.body.appendChild(review);
      review.querySelector('#v2ReviewBack').onclick=()=>{root.MiCarteraV2ClientShare?.close?.();root.MiCarteraV2SharePreview?.close?.();review.remove()};
      review.querySelector('#v2ShareRenewal').onclick=()=>{
        const ownerUid=proposalOwnerUid,assertOwner=()=>{const auth=root.MiCarteraV2AuthCloudGate?.state?.();if(!ownerUid||!auth?.ready||auth.uid!==ownerUid)throw Error('La sesión cambió. Vuelve a abrir la propuesta.');};
        try{assertOwner()}catch(e){return alert(e.message)}
        const firstName=String(client.name||'cliente').trim().split(/\s+/)[0]||'cliente',installment=money(value.schedule.find(q=>!q.extra)?.amount||0);
        const message=`Hola ${firstName}, te comparto tu propuesta de renovación. ¿Me confirmas si estás de acuerdo?`;
        const graphic={kind:'renewal',capital:value.capital,total,rate:value.rate,term:value.term,freq:value.freq,first:value.schedule[0].date,installment,schedule:value.schedule,previousBalance:balance,netDisbursement:net,renewalMode:mode};
        const share=async edited=>{
          assertOwner();const preparationToken=root.MiCarteraV2ClientShare?.begin?.(),blob=await root.MiCarteraV2ShareCard?.proposal?.(graphic,client);assertOwner();
          if(!blob)throw new Error('No se pudo generar la ficha gráfica de renovación.');
          const file=new File([blob],'prestamo-ya-propuesta-renovacion.png',{type:'image/png'});
          if(root.MiCarteraV2ClientShare)return root.MiCarteraV2ClientShare.send({preparationToken,ownerUid,client,text:String(edited||'').trim(),title:'PRÉSTAMO YA · Propuesta de renovación',file});
          throw new Error('No se pudo cargar el panel de compartir. Vuelve a abrir la propuesta.');
        };
        const summary='<b>Cliente:</b> '+esc(client.name||'Cliente')+'<br><b>Tipo:</b> '+(mode==='INTEREST'?'Solo interés / saldo':'Renovación de capital')+'<br><b>Saldo anterior:</b> S/ '+balance.toFixed(2)+' · <b>Nuevo capital:</b> S/ '+value.capital.toFixed(2)+'<br><b>Neto a desembolsar:</b> S/ '+net.toFixed(2)+'<br><b>Total nuevo:</b> S/ '+total.toFixed(2)+' · <b>Cuotas:</b> '+label+' '+freqLabel+renewalScheduleTable(value.schedule);
        if(root.MiCarteraV2SharePreview?.open){root.MiCarteraV2SharePreview.open({title:'Vista previa · Propuesta de renovación',summary,message,client,prepare:()=>root.MiCarteraV2ShareCard.proposal(graphic,client),fileName:'renovacion',editableMessage:true,send:share});return}
        share(message).catch(e=>{if(e?.name!=='AbortError')alert(String(e?.message||e||'No se pudo compartir la propuesta gráfica.'))});
      };
      const accepted=review.querySelector('#v2RenewAccepted'),confirmBtn=review.querySelector('#v2ConfirmRenewal');
      accepted.onchange=()=>confirmBtn.disabled=!accepted.checked;
      confirmBtn.onclick=()=>{if(!accepted.checked)return;review.remove();panel.remove();resolve(value)};
    };
  });
}

// Renewal proposals and acknowledgements use the same authenticated revision as payments.
function renewalScope(d){
 try{return collectionScope(d)}catch{throw Error('La sesión y la cartera local no coinciden. Vuelve a abrir la renovación después de sincronizar.');}
}
function assertRenewalScope(d,expected){if(renewalScope(d)!==expected)throw Error('La sesión cambió mientras se preparaba o guardaba la renovación. No se aplicó a la cartera actual.');}
function renewalCredit(d,prior,next){
 const matches=d.credits.filter(row=>row.id===prior.id),key=collectionEntityKey(matches[0]);
 if(matches.length!==1||key!==collectionEntityKey(prior)&&(!next||key!==collectionEntityKey(next)))throw Error('El crédito cambió desde que preparaste la propuesta. Sincroniza la cartera y revisa una nueva renovación.');
 return matches[0];
}
function mergeRenewalResult(expected,prior,result,payment,cash,audit,acknowledgement,operationId){
 if(root.MI_CARTERA_V2_PILOT_CONFIG?.backendMode==='b2-compatible'){
  const create=(collection,data)=>({kind:'create',path:collection+'/'+data.id,data,expectedVersion:0}),writes=[{kind:'set',path:'credits/'+result.oldCredit.id,data:result.oldCredit,expectedVersion:Number(prior.version||1)},create('credits',result.newCredit)];
  if(payment)writes.push(create('payments',payment));for(const m of cash)writes.push(create(m.type==='INGRESO'?'entries':'expenses',m));writes.push(create('audit',audit));const ack=acknowledgement,record=ack?.operation,store=root.MiCarteraV2Store;
  if(!store?.fingerprint||ack?.protocol!=='b2-atomic-financial-v1'||!['APPLIED','ALREADY_APPLIED'].includes(ack.status)||record?.id!==operationId||record.type!==(payment?'INTEREST_RENEWAL':'REFINANCE')||record.status!=='APPLIED'||record.writeCount!==writes.length||!record.appliedAt||record.fingerprint!==store.fingerprint({id:operationId,type:record.type,writes}))throw Error('La confirmación de Firestore no coincide con la renovación. Sincroniza antes de continuar.');
 }
 for(const acknowledgedId of [acknowledgement?.operationId,acknowledgement?.operation?.id])if(acknowledgedId&&String(acknowledgedId)!==operationId)throw Error('La confirmación recibida corresponde a otra operación. Sincroniza la cartera antes de continuar.');

 if(root.MI_CARTERA_V2_PILOT_CONFIG?.backendMode==='spark-native'){
  const ack=acknowledgement,accepted=ack?.result,op=ack?.operation,type=payment?'INTEREST_RENEWAL':'REFINANCE',n=accepted?.credit,o=accepted?.oldCredit;
  const same=(x,y)=>collectionEntityKey(x)===collectionEntityKey(y),fail=()=>{throw Error('La confirmación de la renovación está incompleta o no coincide con la propuesta.');};
  if(!accepted||!['APPLIED','ALREADY_APPLIED'].includes(ack.status)||op?.id!==operationId||op.type!==type||op.protocol!=='spark-credit-v1'||op.proposalId!==operationId||op.actorId!==String(H?.state?.().uid)||op.status!=='APPLIED'||op.writeCount!==(payment?5:cash.length?4:3)||!n||!o)fail();
  for(const key of ['id','clientId','capital','total','rate','term','freq','date','version','status','principalPaid','interestPaid','penaltyPaid','renewedFrom','renewedTo','renewedAt','previousBalance','netDisbursement','restDay','requestedFirstPaymentDate','firstPaymentDate','maturity','renewalMode','schedule','operationId'])if(!same(n[key],result.newCredit[key])||!same(o[key],result.oldCredit[key]))fail();
  if(o.nativeCreditOperationId!==operationId||n.nativeCreditOperationId!==operationId||n.routeId!==result.newCredit.routeId||String(n.workerId||'')!==String(prior.workerId||'')||!accepted.audit||accepted.audit.id!==audit.id||accepted.audit.version!==1||accepted.audit.actorId!==op.actorId||accepted.audit.operationId!==operationId||accepted.audit.entityId!==n.id||accepted.audit.action!==(payment?'INTEREST_RENEWAL':'CREDIT_REFINANCED')||String(accepted.audit.role).toLowerCase()!==String(H?.state?.().role).toLowerCase())fail();
  if(payment){const p=accepted.payment;if(!p)fail();for(const key of ['id','creditId','clientId','amount','date','concept','capitalAmount','interestAmount','penaltyAmount','operationId','userId','routeId','version'])if(!same(p[key],payment[key]))fail();if(String(p.workerId||'')!==String(prior.workerId||'')||p.workerAttribution?.source!=='CREDIT_ASSIGNMENT_AT_RENEWAL'||accepted.expense)fail();}
  else if(accepted.payment||accepted.entry)fail();
  const movement=payment?accepted.entry:accepted.expense;if(cash.length){if(!movement)fail();for(const key of ['id','ref','date','type','amount','concept','routeId','version'])if(!same(movement[key],cash[0][key]))fail();if(movement.actorId!==op.actorId||movement.userId!==op.actorId||movement.operationId!==operationId||movement.cashAccountId!=='leader')fail();}else if(movement)fail();
  result={oldCredit:JSON.parse(JSON.stringify(o)),newCredit:JSON.parse(JSON.stringify(n))};payment=accepted.payment||null;cash=movement?[movement]:[];audit=accepted.audit;
 }
 if(payment&&acknowledgement?.operation?.source==='V2_INTEREST_RENEWAL_ENDPOINT'){
  const ack=acknowledgement,accepted=ack?.result,op=ack?.operation,o=accepted?.oldCredit,n=accepted?.newCredit,p=accepted?.payment,m=accepted?.entry,a=accepted?.audit;
  const same=(x,y)=>collectionEntityKey(x)===collectionEntityKey(y),fail=()=>{throw Error('La confirmación del servidor contiene una renovación distinta. Sincroniza la cartera antes de continuar.');};
  if(!accepted||!['APPLIED','ALREADY_APPLIED'].includes(ack.status)||op?.id!==operationId||op.type!=='INTEREST_RENEWAL'||op.source!=='V2_INTEREST_RENEWAL_ENDPOINT'||op.status!=='APPLIED'||op.actorId!==payment.userId||op.writeCount!==5||!same(op.result,accepted))fail();
  if(!o||o.id!==prior.id||o.version!==Number(prior.version||1)+1||o.status!=='RENOVADO'||o.renewedTo!==result.newCredit.id||!same(o.schedule,prior.schedule)||o.principalPaid!==result.oldCredit.principalPaid||o.interestPaid!==result.oldCredit.interestPaid||!n||n.id!==result.newCredit.id||n.version!==1||n.renewedFrom!==prior.id||n.clientId!==prior.clientId||n.status!=='ACTIVO')fail();
  for(const key of ['capital','total','rate','term','freq','date','principalPaid','interestPaid','penaltyPaid','previousBalance','netDisbursement','requestedFirstPaymentDate','firstPaymentDate','maturity','restDay','renewalMode','schedule'])if(!same(n[key],result.newCredit[key]))fail();
  if(!p||p.id!==payment.id||p.version!==1||p.creditId!==prior.id||p.clientId!==prior.clientId||p.operationId!==operationId||p.userId!==payment.userId||p.date!==payment.date||p.amount!==payment.amount||p.interestAmount!==p.amount||p.capitalAmount!==0||p.penaltyAmount!==0||p.concept!=='INTERES'||p.method!=='V2_SERVER'||p.routeId!==n.routeId||p.workerId!==String(n.workerId||'').trim()||p.workerAttribution?.source!=='CREDIT_ASSIGNMENT_AT_RENEWAL')fail();
  if(!m||m.id!==cash[0]?.id||m.version!==1||m.ref!==p.id||m.type!=='INGRESO'||m.concept!=='COBRO_INTERES'||m.amount!==p.amount||m.date!==p.date||m.routeId!==p.routeId||m.userId!==p.userId||m.operationId!==operationId||!a||a.id!=='audit-'+operationId||a.version!==1||a.actorId!==p.userId||String(a.role).toLowerCase()!==String(H?.state?.().role||'').toLowerCase()||a.action!=='INTEREST_RENEWAL'||a.entityType!=='CREDIT'||a.entityId!==n.id||a.operationId!==operationId||a.detail?.from!==prior.id||a.detail.interest!==p.amount||a.detail.term!==n.term||a.detail.freq!==n.freq)fail();
  result=JSON.parse(JSON.stringify(accepted));payment=result.payment;cash=[result.entry];audit=result.audit;
 }
 const current=load();assertRenewalScope(current,expected);
 const predecessor=renewalCredit(current,prior,result.oldCredit),entities=[[current.credits,result.newCredit],[current.audit,audit]];
 if(current.credits.some(row=>row.renewedFrom===prior.id&&row.id!==result.newCredit.id))throw Error('Este crédito ya tiene otra renovación. Sincroniza la cartera antes de continuar.');
 if(payment)entities.push([current.payments,payment]);
 for(const movement of cash)entities.push([current.cashMovements,movement]);
 for(const [rows,value] of entities){const matches=rows.filter(row=>row.id===value.id);if(matches.length>1||matches.length&&collectionEntityKey(matches[0])!==collectionEntityKey(value))throw Error('Existe un conflicto local en la renovación confirmada. Sincroniza la cartera antes de continuar.');}
 if(collectionEntityKey(predecessor)!==collectionEntityKey(result.oldCredit))Object.assign(predecessor,result.oldCredit);
 for(const [rows,value] of entities)if(!rows.some(row=>row.id===value.id))rows.push(value);
 save(current);return current;
}

const renewing=new Set();async function renewInterest(creditId){if(renewing.has(String(creditId)))return alert('Esta renovación ya se está procesando. Espera un momento.');renewing.add(String(creditId));try{const d=load();permit(d,'CREDIT_WRITE');permit(d,'PAYMENT_WRITE');const expectedRenewalScope=renewalScope(d),c=active(d,creditId),input=await renewalInput(c,'INTEREST');if(!input)return;const beforeSubmit=load();assertRenewalScope(beforeSubmit,expectedRenewalScope);renewalCredit(beforeSubmit,c);const pending=nativePending('INTEREST_RENEWAL',c);const interest=money(F.principalBalance(c)*(Number(c.rate||0)/100)),newId=nativeWrite(pending,'credits','create')?.data.id||id('cre'),paymentId=nativeWrite(pending,'payments','create')?.data.id||id('pay'),op=pending?.id||id('op'),r=F.interestRenewal(c,{interestAmount:interest,newCreditId:newId,paymentId,date:input.date,rate:input.rate,term:input.term,freq:input.freq,method:'V2_DURABLE',operationId:op});r.oldCredit.version=Number(c.version||1)+1;r.newCredit.version=1;r.payment.version=1;r.newCredit.routeId=routeId(c);if(c.beneficiaryReference!=null)r.newCredit.beneficiaryReference=String(c.beneficiaryReference);if(c.workerId)r.newCredit.workerId=String(c.workerId).trim();r.newCredit.renewalMode='INTEREST';r.newCredit.previousBalance=renewalDebt(c);r.newCredit.netDisbursement=0;r.newCredit.restDay=input.restDay??c.restDay??'';r.payment.routeId=routeId(c);r.payment.userId=d.session.actorId;r.payment.workerId=String(c.workerId||'').trim();r.payment.workerAttribution={source:'CREDIT_ASSIGNMENT_AT_RENEWAL'};r.newCredit.firstPaymentDate=input.firstPaymentDate;r.newCredit.schedule=acceptedRenewalSchedule(r.newCredit,input);r.newCredit.requestedFirstPaymentDate=input.firstPaymentDate;r.newCredit.firstPaymentDate=r.newCredit.schedule[0]?.date||input.firstPaymentDate;r.newCredit.maturity=r.newCredit.schedule[r.newCredit.schedule.length-1]?.date||'';nativeRenewalMatches(pending,r.newCredit);const m={id:nativeWrite(pending,'entries','create')?.data.id||id('cash'),date:input.date,type:'INGRESO',amount:interest,concept:'COBRO_INTERES',ref:r.payment.id,routeId:routeId(c),version:1},audit=nativeWrite(pending,'audit','create')?.data||ae(d,'INTEREST_RENEWAL','CREDIT',r.newCredit.id,op,{from:creditId,interest,term:input.term,freq:input.freq});const acknowledgement=await commit('INTEREST_RENEWAL',[{collection:'credits',kind:'set',data:r.oldCredit},{collection:'credits',kind:'create',data:r.newCredit},{collection:'payments',kind:'create',data:r.payment},cashEntity(m)],audit,op);mergeRenewalResult(expectedRenewalScope,c,r,r.payment,[m],audit,acknowledgement,op);root.MiCarteraV2SharePreview?.previewCredit?.(r.newCredit.id)}catch(e){alert(e.message)}finally{renewing.delete(String(creditId))}}async function refinance(creditId){if(renewing.has(String(creditId)))return alert('Esta renovación ya se está procesando. Espera un momento.');renewing.add(String(creditId));try{const d=load();permit(d,'CREDIT_WRITE');const expectedRenewalScope=renewalScope(d),c=active(d,creditId),balance=renewalDebt(c),input=await renewalInput(c,'REFINANCE');if(!input)return;const beforeSubmit=load();assertRenewalScope(beforeSubmit,expectedRenewalScope);renewalCredit(beforeSubmit,c);if(input.capital<balance)throw new Error('El monto a renovar no puede ser menor que la deuda pendiente de S/ '+balance.toFixed(2));const pending=nativePending('REFINANCE',c);const newCapital=input.capital,newId=nativeWrite(pending,'credits','create')?.data.id||id('cre'),op=pending?.id||id('op'),r=F.refinance(c,{newCreditId:newId,newCapital,previousBalance:balance,date:input.date,rate:input.rate,term:input.term,freq:input.freq,operationId:op});r.oldCredit.version=Number(c.version||1)+1;r.newCredit.version=1;r.newCredit.routeId=routeId(c);if(c.beneficiaryReference!=null)r.newCredit.beneficiaryReference=String(c.beneficiaryReference);if(c.workerId)r.newCredit.workerId=String(c.workerId).trim();r.newCredit.renewalMode='REFINANCE';r.newCredit.previousBalance=r.previousBalance;r.newCredit.netDisbursement=r.cashDisbursed;r.newCredit.restDay=input.restDay??c.restDay??'';r.newCredit.firstPaymentDate=input.firstPaymentDate;r.newCredit.term=input.term;r.newCredit.freq=input.freq;r.newCredit.schedule=acceptedRenewalSchedule(r.newCredit,input);r.newCredit.requestedFirstPaymentDate=input.firstPaymentDate;r.newCredit.firstPaymentDate=r.newCredit.schedule[0]?.date||input.firstPaymentDate;r.newCredit.maturity=r.newCredit.schedule[r.newCredit.schedule.length-1]?.date||'';nativeRenewalMatches(pending,r.newCredit);const entities=[{collection:'credits',kind:'set',data:r.oldCredit},{collection:'credits',kind:'create',data:r.newCredit}],localCash=[];if(r.cashDisbursed>0){const m={id:nativeWrite(pending,'expenses','create')?.data.id||id('cash'),date:input.date,type:'EGRESO',amount:r.cashDisbursed,concept:'DESEMBOLSO_REFINANCIAMIENTO',ref:r.newCredit.id,routeId:routeId(c),version:1};entities.push(cashEntity(m));localCash.push(m)}const audit=nativeWrite(pending,'audit','create')?.data||ae(d,'CREDIT_REFINANCED','CREDIT',r.newCredit.id,op,{from:creditId,previousBalance:r.previousBalance,newCapital,cashDisbursed:r.cashDisbursed,term:input.term,freq:input.freq});const acknowledgement=await commit('REFINANCE',entities,audit,op);mergeRenewalResult(expectedRenewalScope,c,r,null,localCash,audit,acknowledgement,op);root.MiCarteraV2SharePreview?.previewCredit?.(r.newCredit.id)}catch(e){alert(e.message)}finally{renewing.delete(String(creditId))}}const cashIdentity=()=>{const a=H?.state?.()||{};return JSON.stringify([a.uid,a.role,a.ready,a.workerId,a.routeIds,H?.ORG])};let cashAuthRevision=0,lastCashIdentity=cashIdentity();function trackCashAuth(){const next=cashIdentity();if(next!==lastCashIdentity){lastCashIdentity=next;cashAuthRevision++}}root.addEventListener?.('v2-auth-cloud-state',trackCashAuth);const cashScope=d=>{trackCashAuth();return JSON.stringify([d.session,localStorage.getItem('mi-cartera-v2-local-owner'),cashIdentity(),cashAuthRevision])};function requireCashScope(d){const a=H?.state?.(),owner=localStorage.getItem('mi-cartera-v2-local-owner');if(a?.uid&&(String(d.session?.actorId||'')!==String(a.uid)||(owner&&owner!==String(a.uid))||String(d.session?.role||'').toLowerCase()!==String(a.role||'').toLowerCase()))throw new Error('La sesión y la cartera local no coinciden. Espera a que termine la sincronización.')}let cashSaving=false;async function manualCash(type,input){if(cashSaving)throw new Error('El movimiento ya se está guardando. Espera un momento.');cashSaving=true;try{if(!['INGRESO','EGRESO'].includes(type))throw new Error('Tipo de movimiento inválido');const d=load();permit(d,'CASH_WRITE');requireCashScope(d);const expectedScope=cashScope(d),supplied=input&&typeof input==='object';const date=String(supplied?input.date:prompt('Fecha del movimiento (AAAA-MM-DD):',today())||'').trim();if(!date)return;if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||root.MiCarteraV2Dates?.normalize?.(date)!==date)throw new Error('Fecha inválida. Usa AAAA-MM-DD.');const raw=supplied?input.amount:prompt(type==='INGRESO'?'Monto de ingreso de capital/caja:':'Monto del egreso / gasto:');if(raw===null||raw==='')return;const amount=money(raw);if(!(amount>0)||!Number.isFinite(amount))throw new Error('Monto inválido');const defaultCategory=type==='INGRESO'?'APORTE_CAPITAL':'OTROS_GASTOS';const category=String(supplied?input.category:prompt('Categoría:',defaultCategory)||'').trim()||defaultCategory;const concept=String(supplied?input.concept:prompt('Concepto / detalle:',category)||'').trim()||category;const observation=String(supplied?(input.observation||''):(prompt('Observación (opcional):','')||'')).trim();const native=root.MI_CARTERA_V2_PILOT_CONFIG?.backendMode==='spark-native',runtime=root.MiCarteraV2CloudRuntime;if(native&&typeof runtime?.pendingManualCash!=='function')throw Error('V2_NATIVE_CASH_CUSTODY_REQUIRED');const pending=native?runtime.pendingManualCash(d.cashMovements.map(row=>row.id)):null,saved=pending?.writes?.find(w=>w.path.startsWith('entries/')||w.path.startsWith('expenses/'))?.data,terms={date,type,amount,category,concept,observation};if(pending&&(!saved||Object.keys(terms).some(k=>saved[k]!==terms[k])))throw Error('Queda un movimiento de caja pendiente con otros datos. Revisa su confirmación antes de guardar otro.');const m=saved||{id:id('cash'),...terms,ref:null,version:1},op=pending?.id||id('op'),audit=pending?.writes?.find(w=>w.path.startsWith('audit/'))?.data||ae(d,'CASH_MOVEMENT','CASH',m.id,op,{type,amount,date,category:m.category,concept:m.concept,observation:m.observation});const ack=await commit('CASH_MOVEMENT',[cashEntity(m)],audit,op);let accepted=m,acceptedAudit=audit;if(native){accepted=ack?.result?.ledger;acceptedAudit=ack?.result?.audit;if(ack?.operation?.protocol!=='spark-manual-cash-v1'||ack.operation.id!==op||!accepted||accepted.id!==m.id||accepted.operationId!==op||accepted.nativeManualCashOperationId!==op||accepted.cashAccountId!=='leader'||Object.keys(terms).some(k=>accepted[k]!==terms[k])||acceptedAudit?.id!==audit.id||acceptedAudit.actorId!==d.session.actorId||acceptedAudit.operationId!==op)throw Error('V2_NATIVE_CASH_ACK_INVALID');}const latest=load();if(cashScope(latest)!==expectedScope)throw new Error('La sesión cambió mientras se guardaba el movimiento. No se aplicó a la cartera actual.');const existing=latest.cashMovements.find(x=>x.id===accepted.id);if(native&&existing&&(existing.nativeManualCashOperationId!==op||Object.keys(terms).some(k=>existing[k]!==terms[k])))throw Error('V2_NATIVE_CASH_LOCAL_COLLISION');if(!existing)latest.cashMovements.push(accepted);if(!latest.audit.some(x=>x.id===acceptedAudit.id))latest.audit.push(acceptedAudit);save(latest);return accepted}catch(e){alert(e.message);throw e}finally{cashSaving=false}}function acceptance(){if($('cAccepted'))return;const saveBtn=$('saveCredit');if(!saveBtn)return;const box=document.createElement('label');box.className='card';box.style.display='block';box.innerHTML='<input id="cAccepted" type="checkbox"> <b>Cliente aceptó la propuesta y condiciones del crédito</b><br><span class="metric">Sin esta confirmación, Guardar crédito V2 permanece bloqueado.</span>';saveBtn.closest('.row')?.before(box)}function install(){acceptance();if(!root.V2UI)return;Object.assign(root.V2UI,{addClient,addCredit,collect,renewInterest,refinance,manualCash});root.V2UI.openRenewal=openRenewal;const a=$('saveClient'),b=$('saveCredit');if(a)a.onclick=addClient;if(b)b.onclick=addCredit}document.addEventListener('DOMContentLoaded',install);root.addEventListener?.('load',install);root.MiCarteraV2DurableActions={install,addClient,importClients,addCredit,collect,openRenewal,renewInterest,refinance,manualCash,renewalDebt};})(window);
