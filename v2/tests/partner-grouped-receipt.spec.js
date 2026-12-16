const {test}=require('node:test'),a=require('node:assert/strict'),{boot}=require('./dom-harness.cjs');
const C=require('../core/partner-loans.js');
const PAYMENT='benji-group-test',DAY='2026-12-15';
async function setup(t){
 const h=await boot({fullShell:true,today:()=>DAY});t.after(()=>h.close());h.opened=[];h.shared=[];h.downloaded=[];
 h.w.open=url=>{h.opened.push(url);return {}};h.w.URL.createObjectURL=()=> 'blob:group-test';h.w.URL.revokeObjectURL=()=>{};
 h.w.HTMLAnchorElement.prototype.click=function(){h.downloaded.push(this.download)};
 const rows=[[8,100],[9,100],[13,100],[13,150]].map(([day,amount],i)=>{
  const date='2026-11-'+String(day).padStart(2,'0'),due='2026-12-'+String(day).padStart(2,'0'),id='benji-loan-'+i;
  const entry=C.entry(C.create({id,partner:'Benji',principal:amount*10,rate:10,date,firstDue:due}));
  entry.partnerPhone='51999111222';entry.partnerLoan.interestPayments.push({id:PAYMENT+'--'+i,date:DAY,due,amount,paymentId:PAYMENT});entry.version=2;return entry;
 });
 const payment={id:PAYMENT,date:DAY,type:'EGRESO',amount:450,category:'INTERES_SOCIO',concept:'Pago agrupado de intereses · Benji',ref:rows[0].id,partnerLoanId:rows[0].id,partner:'Benji',partnerLoanIds:rows.map(x=>x.id),groupedInterest:true,operationNumber:'DEP-TEST-450',cutoffDate:DAY,overdueInterestBalance:75,version:1,operationId:'group-operation-test',interestItems:rows.map((m,i)=>({loanId:m.id,journalId:PAYMENT+'--'+i,due:m.partnerLoan.interestPayments[0].due,deliveryDate:m.date,amount:m.partnerLoan.interestPayments[0].amount}))};
 const state=h.get();state.cashMovements=[...rows,payment];state.audit=[{operationId:payment.operationId,detail:{ids:[...payment.partnerLoanIds,PAYMENT]}}];h.set(state);return h;
}
async function drain(){for(let i=0;i<5;i++)await new Promise(r=>setImmediate(r))}
test('one grouped Benji receipt includes all four paid maturities and the immutable cutoff balance',async t=>{
 const h=await setup(t),receipt=h.w.MiCarteraV2PartnerReceipt.build(PAYMENT),before=JSON.stringify(h.get()),commits=h.commits.length;
 a.equal(receipt.amount,450);a.equal(receipt.partner,'Benji');a.equal(receipt.groupedInterest,true);a.equal(receipt.interestItems.length,4);a.equal(receipt.operationNumber,'DEP-TEST-450');a.equal(receipt.overdueInterestBalance,75);
 h.w.MiCarteraV2PartnerReceipt.preview(PAYMENT);await drain();const modal=h.w.document.getElementById('v2SharePreview');a.ok(modal);a.match(modal.textContent,/S\/ 450\.00/);a.match(modal.textContent,/DEP-TEST-450/);a.match(modal.textContent,/S\/ 75\.00/);a.equal(h.opened.length,0);a.equal(h.shared.length,0);a.equal(h.downloaded.length,0);
 for(const item of receipt.interestItems){a.ok(h.drawn.includes(h.w.MiCarteraV2ShareCard.fmt(item.due)));a.ok(h.drawn.includes(h.w.MiCarteraV2ShareCard.fmt(item.deliveryDate)))}
 a.ok(h.drawn.includes('DEP-TEST-450'));a.ok(h.drawn.includes('S/ 450.00'));a.ok(h.drawn.includes('S/ 75.00'));
 a.equal(JSON.stringify(h.get()),before);a.equal(h.commits.length,commits);
 const state=h.get();state.cashMovements[0].partnerLoan.interestPayments.push({id:'later-payment',date:'2027-01-08',due:'2027-01-08',amount:100});h.set(state);a.deepEqual(JSON.parse(JSON.stringify(h.w.MiCarteraV2PartnerReceipt.build(PAYMENT))),JSON.parse(JSON.stringify(receipt)));
});
test('grouped receipt rejects mixed partners, duplicate items and mismatched journals or totals',async t=>{
 const h=await setup(t),original=h.get();for(const mutate of [d=>d.cashMovements[0].partnerLoan.partner='Otro socio',d=>d.cashMovements.at(-1).interestItems.push(d.cashMovements.at(-1).interestItems[0]),d=>d.cashMovements[0].partnerLoan.interestPayments[0].paymentId='other',d=>d.cashMovements.at(-1).amount=449,d=>d.cashMovements.at(-1).interestItems[0].deliveryDate='2026-10-08']){const state=JSON.parse(JSON.stringify(original));mutate(state);h.set(state);a.throws(()=>h.w.MiCarteraV2PartnerReceipt.build(PAYMENT),/historial|coincide|agrupado|socio|cuota/i)}
});
test('download is explicit and independent of file sharing; WhatsApp sharing sends one file only on click',async t=>{
 const h=await setup(t);Object.defineProperty(h.w.navigator,'share',{configurable:true,value:async value=>{h.shared.push(value)}});Object.defineProperty(h.w.navigator,'canShare',{configurable:true,value:()=>true});
 const before=JSON.stringify(h.get()),commits=h.commits.length;h.w.MiCarteraV2PartnerReceipt.preview(PAYMENT);await drain();let modal=h.w.document.getElementById('v2SharePreview');const download=[...modal.querySelectorAll('button')].find(b=>b.textContent==='Descargar comprobante');a.ok(download);download.click();await drain();a.equal(h.downloaded.length,1);a.equal(h.shared.length,0);a.equal(h.opened.length,0);
 const share=[...modal.querySelectorAll('button')].find(b=>b.textContent==='Compartir por WhatsApp');a.ok(share);share.click();await drain();a.equal(h.shared.length,1);a.equal(h.shared[0].files.length,1);a.match(h.shared[0].text,/Benji/);a.match(h.shared[0].text,/450/);a.equal(h.opened.length,0);a.equal(JSON.stringify(h.get()),before);a.equal(h.commits.length,commits);
});
test('desktop WhatsApp fallback downloads the sole receipt for manual attachment without recording again',async t=>{
 const h=await setup(t),before=JSON.stringify(h.get()),commits=h.commits.length;h.w.MiCarteraV2PartnerReceipt.preview(PAYMENT);await drain();const modal=h.w.document.getElementById('v2SharePreview');[...modal.querySelectorAll('button')].find(b=>b.textContent==='Compartir por WhatsApp').click();await drain();a.equal(h.downloaded.length,1);a.equal(h.opened.length,1);a.match(h.opened[0],/^https:\/\/wa.me\/51999111222/);a.match(modal.textContent,/adjunta/i);a.equal(JSON.stringify(h.get()),before);a.equal(h.commits.length,commits);
});
test('the single PNG expands for fifty installments and long partner and operation text without clipping',async t=>{
 const h=await setup(t),frames=[];
 h.w.HTMLCanvasElement.prototype.getContext=function(){const canvas=this,frame={canvas,lines:[]},ctx={font:'17px Arial',textAlign:'left'};frames.push(frame);ctx.measureText=value=>({width:String(value).length*(Number(ctx.font.match(/(\d+)px/)?.[1])||17)*0.55});ctx.fillText=(value,x,y)=>frame.lines.push({value:String(value),x,y,width:ctx.measureText(value).width,align:ctx.textAlign});return new Proxy(ctx,{get:(o,key)=>key in o?o[key]:(()=>{}),set:(o,key,value)=>{o[key]=value;return true}})};
 const base=h.w.MiCarteraV2PartnerReceipt.build(PAYMENT),receipt={...base,partner:'Socio '.repeat(33).trim(),operationNumber:'W'.repeat(100),amount:45000,interestItems:Array.from({length:50},(_,i)=>({...base.interestItems[i%4],amount:900}))};
 await h.w.MiCarteraV2ShareCard.partnerReceipt(receipt);const frame=frames.at(-1);a.equal(frame.canvas.width,720);a.ok(frame.canvas.height>4800);a.equal(frame.lines.filter(row=>row.value==='Vencimiento').length,50);a.equal(frame.lines.filter(row=>row.value==='Entrega asociada').length,50);
 for(const row of frame.lines){a.ok(row.y<frame.canvas.height&&row.y>=0,'text stays vertically within the single image');const right=row.align==='center'?row.x+row.width/2:row.x+row.width;a.ok(right<=704,'text stays within the image: '+row.value)}
});
test('changing contact invalidates an open preview while reopening uses the current contact and retained payment snapshot',async t=>{
 const h=await setup(t),old=h.w.MiCarteraV2PartnerReceipt.build(PAYMENT);h.w.MiCarteraV2PartnerReceipt.preview(PAYMENT);await drain();const modal=h.w.document.getElementById('v2SharePreview'),download=[...modal.querySelectorAll('button')].find(b=>b.textContent==='Descargar comprobante'),state=h.get();state.cashMovements[0].partnerPhone='51999444555';h.set(state);download.click();await drain();a.equal(h.downloaded.length,0);a.match(modal.textContent,/cambió/);const reopened=h.w.MiCarteraV2PartnerReceipt.build(PAYMENT);a.equal(reopened.phone,'51999444555');a.equal(reopened.partner,old.partner);a.equal(reopened.amount,old.amount);a.equal(reopened.overdueInterestBalance,old.overdueInterestBalance);a.deepEqual(JSON.parse(JSON.stringify(reopened.interestItems)),JSON.parse(JSON.stringify(old.interestItems)));
});
