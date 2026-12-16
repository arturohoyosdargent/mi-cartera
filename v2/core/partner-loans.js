(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.MiCarteraPartnerLoans=api})(globalThis,function(){
'use strict';
const clone=x=>JSON.parse(JSON.stringify(x));
function check(ok,message){if(!ok)throw Error(message)}
function money(n){check(n!==''&&Number.isFinite(Number(n)),'Importe inválido');return Math.round(Number(n)*100)/100}
function date(s){check(/^\d{4}-\d{2}-\d{2}$/.test(String(s)),'Fecha inválida');const d=new Date(s+'T12:00:00Z');check(!isNaN(d)&&d.toISOString().slice(0,10)===s,'Fecha inválida');return s}
function anniversary(start,months){date(start);const [y,m,d]=start.split('-').map(Number),last=new Date(Date.UTC(y,m-1+months+1,0)).getUTCDate();return new Date(Date.UTC(y,m-1+months,Math.min(d,last),12)).toISOString().slice(0,10)}
function create(x){const principal=money(x.principal),rate=money(x.rate);check(principal>0&&rate>0,'Capital e interés deben ser mayores a cero');check(String(x.id||'').trim()&&String(x.partner||'').trim(),'Falta socio o identificador');date(x.date);date(x.firstDue);check(x.firstDue>x.date,'El primer interés vence después de recibir el préstamo');const months=(Number(x.firstDue.slice(0,4))-Number(x.date.slice(0,4)))*12+Number(x.firstDue.slice(5,7))-Number(x.date.slice(5,7));check(months>=1&&anniversary(x.date,months)===x.firstDue,'El vencimiento debe coincidir con el día de la entrega');return {id:String(x.id),partner:String(x.partner).trim(),date:x.date,principal,rate,firstDue:x.firstDue,historical:!!x.historical,interestPayments:[],repayments:[],terms:[{from:x.firstDue,amount:money(principal*rate/100)}],closedAt:null}}
const effective=(x,asOf)=>!asOf||!x.date||x.date<=asOf;
function balance(l,asOf){if(asOf){date(asOf);if(l.date>asOf)return 0}return money(l.principal-l.repayments.filter(x=>effective(x,asOf)).reduce((s,x)=>s+x.amount,0))}
function schedule(l,until,asOf=until){
  date(until);date(asOf);
  const closedAt=l.closedAt&&l.closedAt<=asOf?l.closedAt:null,end=closedAt&&closedAt<until?closedAt:until,rows=[];
  // Each partial return appends one agreed term. A future return cannot change an earlier projection.
  const terms=l.terms.slice(0,1+l.repayments.filter(x=>effective(x,asOf)).length);
  const months=(Number(end.slice(0,4))-Number(l.date.slice(0,4)))*12+Number(end.slice(5,7))-Number(l.date.slice(5,7));check(months<=2400,'Intervalo demasiado amplio');
  for(let n=1;n<=months;n++){const d=anniversary(l.date,n);if(d<l.firstDue||d>end)continue;const term=terms.filter(x=>x.from<=d).at(-1);if(term)rows.push({date:d,amount:term.amount,paid:l.interestPayments.some(p=>p.due===d&&effective(p,asOf))})}return rows;
}
function due(l,until,asOf=until){return schedule(l,until,asOf).filter(x=>!x.paid)}
function nextDue(l,asOf){const unpaid=due(l,asOf);if(unpaid.length)return unpaid[0];if(l.closedAt&&l.closedAt<=asOf)return null;const horizon=anniversary(l.date,Math.max(1,(Number(asOf.slice(0,4))-Number(l.date.slice(0,4)))*12+Number(asOf.slice(5,7))-Number(l.date.slice(5,7)))+2);return due(l,horizon>l.firstDue?horizon:l.firstDue,asOf)[0]||null}
function payInterest(l,x){date(x.date);date(x.due);check(x.date>=x.due,'El interés todavía no vence');check(!l.interestPayments.some(p=>p.id===x.id||p.due===x.due),'Este interés ya fue pagado');const row=due(l,x.date).find(r=>r.date===x.due);check(row,'Vencimiento no pendiente');check(money(x.amount)===row.amount,'El importe no coincide con el interés de ese mes');const n=clone(l);n.interestPayments.push({id:String(x.id),date:x.date,due:x.due,amount:row.amount});return n}
function validId(value){return typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(value)}
function sumMoney(rows,get){let total=0;for(const row of rows){const value=get(row),cents=Math.round(value*100);check(typeof value==='number'&&Number.isFinite(value)&&value>=0&&Number.isSafeInteger(cents)&&value===cents/100,'Importe inválido');total+=cents;check(Number.isSafeInteger(total),'Importe total demasiado grande')}return total/100}
function groupInterest(masters,input){
  check(input&&typeof input==='object'&&validId(input.id),'Identificador de pago inválido');date(input.date);date(input.cutoffDate);check(input.cutoffDate>=input.date,'El corte no puede ser anterior al depósito');
  check(typeof input.operationNumber==='string'&&input.operationNumber.trim().length>0&&input.operationNumber.trim().length<=100&&!/[\u0000-\u001f\u007f]/.test(input.operationNumber),'Registra el número de operación');
  check(Array.isArray(masters)&&masters.length>0,'Selecciona un socio con entregas');check(Array.isArray(input.items)&&input.items.length>0&&input.items.length<=50,'Selecciona entre 1 y 50 cuotas de interés');
  const partner=masters[0]?.partnerLoan?.partner,source=new Map(),updated=new Map(),seen=new Set(),items=[];
  check(typeof partner==='string'&&partner.trim().length>0,'Socio inválido');
  for(const master of masters){check(master&&!master.tombstone&&validId(master.id)&&master.partnerLoan?.id===master.id&&master.partnerLoan.partner===partner&&!source.has(master.id),'Usa únicamente entregas del mismo socio, sin duplicados');check(Number.isInteger(master.version)&&master.version>=1,'Versión de entrega inválida');check(!master.partnerLoan.interestPayments.some(p=>p.paymentId===input.id||p.id===input.id),'Este pago agrupado ya fue registrado');source.set(master.id,master)}
  for(const [index,item] of input.items.entries()){
    check(item&&validId(item.loanId)&&source.has(item.loanId),'Entrega no encontrada para este socio');date(item.due);check(item.due<=input.date,'El interés todavía no vence');
    const key=item.loanId+'|'+item.due,journalId=input.id+'--'+index;check(!seen.has(key),'La cuota está seleccionada más de una vez');check(validId(journalId),'Identificador de pago demasiado largo');seen.add(key);
    const master=updated.get(item.loanId)||clone(source.get(item.loanId)),row=due(master.partnerLoan,input.date).find(r=>r.date===item.due);check(row&&row.amount>0,'Vencimiento no pendiente');
    const paid=payInterest(master.partnerLoan,{id:journalId,date:input.date,due:item.due,amount:row.amount});paid.interestPayments.at(-1).paymentId=input.id;
    master.partnerLoan=paid;master.version=source.get(item.loanId).version+1;updated.set(master.id,master);items.push({loanId:master.id,journalId,due:item.due,deliveryDate:paid.date,amount:row.amount});
  }
  const first=items[0].loanId,after=masters.map(master=>updated.get(master.id)||master),overdue=after.flatMap(master=>due(master.partnerLoan,input.cutoffDate));
  return {masters:Array.from(updated.values()),payment:{id:input.id,date:input.date,type:'EGRESO',amount:sumMoney(items,x=>x.amount),category:'INTERES_SOCIO',concept:'Pago agrupado de intereses · '+partner,ref:first,partnerLoanId:first,partner,partnerLoanIds:Array.from(updated.keys()),interestContextLoanIds:Array.from(source.keys()).sort(),version:1,groupedInterest:true,operationNumber:input.operationNumber.trim(),cutoffDate:input.cutoffDate,overdueInterestBalance:sumMoney(overdue,x=>x.amount),interestItems:items}};
}
function statement(masters,{partner,from,to}={}){
  check(Array.isArray(masters)&&typeof partner==='string'&&partner.trim().length>0,'Selecciona un socio');date(from);date(to);check(from<=to,'El inicio debe ser anterior o igual al fin');
  const paidInterests=[],pendingInterests=[],capitalReturns=[],seen=new Set(),inRange=value=>value>=from&&value<=to;
  for(const master of masters){
    const loan=master?.partnerLoan;if(!loan||master.tombstone||loan.partner!==partner||loan.date>to)continue;check(!seen.has(master.id),'Entrega duplicada en el estado de cuenta');seen.add(master.id);
    const row=(x,dueDate)=>({loanId:master.id,deliveryDate:loan.date,due:dueDate,date:x.date,amount:x.amount,paymentId:x.paymentId||x.id||''});
    for(const payment of loan.interestPayments)if(inRange(payment.date))paidInterests.push(row(payment,payment.due));
    for(const pending of due(loan,to,to))if(inRange(pending.date))pendingInterests.push(row({...pending,id:''},pending.date));
    for(const repayment of loan.repayments)if(inRange(repayment.date))capitalReturns.push(row(repayment,''));
  }
  const order=(a,b)=>a.date.localeCompare(b.date)||a.due.localeCompare(b.due)||a.deliveryDate.localeCompare(b.deliveryDate)||a.loanId.localeCompare(b.loanId);
  paidInterests.sort(order);pendingInterests.sort(order);capitalReturns.sort(order);
  return {partner,from,to,paidInterests,pendingInterests,capitalReturns,totals:{paidInterest:sumMoney(paidInterests,x=>x.amount),pendingInterest:sumMoney(pendingInterests,x=>x.amount),capitalReturned:sumMoney(capitalReturns,x=>x.amount)}};
}
function repay(l,x){date(x.date);check(x.date>=l.date,'La devolución no puede ser anterior al préstamo');check(!l.repayments.some(r=>r.id===x.id),'Devolución ya registrada');check(!l.repayments.some(r=>r.date>x.date),'Registra las devoluciones en orden de fecha');const amount=money(x.amount),pending=balance(l);check(amount>0&&amount<=pending,'La devolución excede el capital pendiente');const n=clone(l);if(amount<pending){check(x.nextMonthlyInterest!==undefined,'Confirma el próximo interés mensual acordado');const future=money(x.nextMonthlyInterest);check(future>0,'El próximo interés debe ser mayor a cero');const months=(Number(x.date.slice(0,4))-Number(l.date.slice(0,4)))*12+Number(x.date.slice(5,7))-Number(l.date.slice(5,7));let from=anniversary(l.date,Math.max(1,months));if(from<=x.date)from=anniversary(l.date,Math.max(1,months)+1);check(!l.interestPayments.some(p=>p.due>=from),'Hay intereses posteriores pagados; revisa las fechas');n.terms.push({from,amount:future});}else{check(!l.interestPayments.some(p=>p.due>x.date),'Hay intereses posteriores pagados; revisa las fechas');n.closedAt=x.date;}n.repayments.push({id:String(x.id),date:x.date,amount});return n}
function entry(l){return {id:l.id,date:l.date,type:'INGRESO',amount:l.historical?0:l.principal,category:'PRESTAMO_SOCIO',concept:'Préstamo de '+l.partner,ref:l.id,version:1,partnerLoan:clone(l)}}
function summary(movements,credits,asOf){date(asOf);const rows=movements.filter(x=>!x.tombstone&&effective(x,asOf)),loans=rows.filter(x=>x.partnerLoan&&x.partnerLoan.date<=asOf).map(x=>x.partnerLoan),cash=money(rows.reduce((n,m)=>n+(m.type==='INGRESO'?Number(m.amount||0):m.type==='EGRESO'?-Number(m.amount||0):0),0)),portfolioPrincipal=money(credits.filter(c=>!c.tombstone&&effective(c,asOf)&&['ACTIVO','ACTIVE'].includes(c.status)).reduce((n,c)=>n+Math.max(0,Number(c.capital||0)-Number(c.principalPaid||0)),0)),partnerPrincipal=money(loans.reduce((n,l)=>n+balance(l,asOf),0)),partnerInterestDue=money(loans.reduce((n,l)=>n+due(l,asOf).reduce((a,b)=>a+b.amount,0),0)),partnerInterestPaid=money(rows.filter(m=>m.type==='EGRESO'&&m.category==='INTERES_SOCIO').reduce((n,m)=>n+Number(m.amount||0),0));return {cash,portfolioPrincipal,partnerPrincipal,partnerInterestDue,partnerInterestPaid,netCapital:money(cash+portfolioPrincipal-partnerPrincipal-partnerInterestDue)}}
return {summary,create,balance,due,schedule,nextDue,payInterest,groupInterest,statement,repay,entry,anniversary,money,date};
});
