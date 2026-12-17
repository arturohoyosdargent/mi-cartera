const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {runtime:productionRuntime}=require('./production-spark-runtime-fixture.cjs');
const APP=path.join(__dirname,'../app');
const read=name=>fs.readFileSync(path.join(APP,name),'utf8');

test('production shell loads real financial modules in order before cloud runtime and Firebase bootstrap',()=>{
 const scripts=[...read('operational-shell.html').matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["']/g)].map(match=>match[1].replace(/^\.\//,''));
 const modules=['core/transaction-store.js','core/schedule-engine.js','core/partner-loans.js','cloud/spark-native-cash.js','cloud/spark-native-credit.js','cloud/spark-native-partners.js','cloud/spark-native-payment.js'];
 const sw=read('service-worker.js'),context=vm.createContext({});context.window=context;
 for(const name of modules){
  assert.equal(scripts.filter(script=>script===name).length,1,name+' loaded exactly once');
  for(const boundary of ['cloud/runtime-cloud.js','firebase-bootstrap.js']){
   assert.ok(scripts.includes(boundary),boundary+' is referenced');
   assert.ok(scripts.indexOf(name)<scripts.indexOf(boundary),name+' precedes '+boundary);
  }
  assert.ok(sw.includes("'./"+name+"'"),name+' is precached');
 }
 assert.ok(scripts.indexOf('core/schedule-engine.js')<scripts.indexOf('cloud/spark-native-credit.js'));
 assert.ok(scripts.indexOf('core/partner-loans.js')<scripts.indexOf('cloud/spark-native-partners.js'));
 for(const name of scripts.filter(name=>modules.includes(name)))vm.runInContext(read(name),context,{filename:name});
 assert.equal(typeof context.MiCarteraV2Store.fingerprint,'function');
 assert.equal(typeof context.MiCarteraV2Schedule.generateWithExtras,'function');
 assert.equal(typeof context.MiCarteraPartnerLoans.create,'function');
 assert.equal(typeof context.MiCarteraV2SparkCash.createSparkCash,'function');
 assert.equal(typeof context.MiCarteraV2SparkCredit.createSparkCreditStore,'function');
 assert.equal(typeof context.MiCarteraV2SparkPartners.createSparkPartnerStore,'function');
 assert.equal(typeof context.MiCarteraV2SparkPayment.createSparkPaymentStore,'function');
 const fingerprint=context.MiCarteraV2Store.fingerprint,operation={id:'module-check',type:'PAYMENT',writes:[{path:'payments/test',data:{amount:10}}]};
 assert.equal(fingerprint(operation),fingerprint(JSON.parse(JSON.stringify(operation))));
 assert.notEqual(fingerprint(operation),fingerprint({...operation,writes:[{path:'payments/test',data:{amount:11}}]}));
});

test('production Spark collector fixture boots real Store and SparkPayment without Functions or financial writes',()=>{
 let h;assert.doesNotThrow(()=>{h=productionRuntime({role:'cobrador'});});
 assert.equal(h.w.MiCarteraV2Store.fingerprint,require('../app/core/transaction-store').fingerprint);
 assert.equal(h.w.MiCarteraV2SparkPayment.createSparkPaymentStore,require('../app/cloud/spark-native-payment').createSparkPaymentStore);
 assert.equal(h.w.firebaseFunctionsV2,undefined);
 assert.equal(h.api.status().role,'cobrador');
 assert.equal(h.api.inspect().length,0);
 assert.equal(h.docs.size,0);
});
