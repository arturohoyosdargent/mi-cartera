// Mi Cartera PRO V2 — single branded visual language for proposal, credit, receipt and collection reminder sharing.
(function(root){
  'use strict';

  const D=root.MiCarteraV2Dates||{};
  const money=n=>'S/ '+Number(n||0).toLocaleString('es-PE',{minimumFractionDigits:2,maximumFractionDigits:2});
  const frequencyLabel=f=>({daily:'Diaria',weekly:'Semanal',biweekly:'Quincenal',monthly:'Mensual'}[f]||'Sin especificar');
  const fmt=s=>{
    if(!s)return '-';
    const v=D.normalize?.(s)||String(s).slice(0,10);
    try{return new Date(v+'T12:00:00').toLocaleDateString('es-PE')}catch{return v}
  };
  const installmentStatus=q=>{
    const balance=D.balance?.(q)??Number(q?.balance??(Number(q?.amount||0)-Number(q?.paid||0)));
    if(balance<=0)return 'PAGADA';
    const date=D.fromInstallment?.(q)||String(q?.date||'');
    if(date&&date<(D.today?.()||new Date().toISOString().slice(0,10)))return 'VENCIDA';
    return q?.status||'PENDIENTE';
  };
  function creditTotals(cr){
    const qs=Array.isArray(cr?.schedule)?cr.schedule:[];
    if(qs.length){
      const total=qs.reduce((s,q)=>s+Number(q.amount||0),0);
      const balance=qs.reduce((s,q)=>s+((D.balance?.(q) ?? Math.max(0,Number(q.balance ?? q.amount ?? 0)))),0);
      return {total,paid:Math.max(0,total-balance),balance};
    }
    const total=Number(cr?.total||0);
    const paid=Number(cr?.principalPaid||0)+Number(cr?.interestPaid||0)+Number(cr?.penaltyPaid||0);
    return {total,paid,balance:Math.max(0,total-paid)};
  }
  const installmentBalance=installment=>D.balance?.(installment)??Math.max(0,Number(installment?.balance??installment?.amount??0));
  const installmentDate=installment=>D.fromInstallment?.(installment)||D.normalize?.(installment?.date)||String(installment?.date||'').slice(0,10);
  function pendingSchedule(schedule){
    return schedule.map((installment,index)=>({...installment,number:installment.number??installment.n??index+1}))
      .filter(installment=>installmentBalance(installment)>0)
      .sort((left,right)=>(installmentDate(left)||'9999-12-31').localeCompare(installmentDate(right)||'9999-12-31')||String(left.number).localeCompare(String(right.number),'es',{numeric:true}));
  }
  function paidSummary(schedule){return `Cuotas pagadas: ${schedule.filter(installment=>installmentBalance(installment)<=0).length} de ${schedule.length}`;}
  function pendingHeading(pending){return pending.length?`Próximas ${Math.min(6,pending.length)} de ${pending.length} cuotas pendientes`:'Sin cuotas pendientes';}
  function canvas(title,subtitle,client){
    const cv=document.createElement('canvas');
    cv.width=900;cv.height=1280;
    const x=cv.getContext('2d');
    x.fillStyle='#f4f9fc';x.fillRect(0,0,900,1280);
    x.fillStyle='#1197dc';x.fillRect(28,24,844,138);
    x.fillStyle='#fff';x.font='700 36px Arial';x.fillText('PRÉSTAMO YA',58,73);
    x.font='700 23px Arial';x.fillText(title,58,116);
    x.font='16px Arial';x.fillText(subtitle,58,143);
    x.fillStyle='#e8f5fb';round(x,38,184,824,102,18);
    txt(x,'Cliente',62,218,15,false,'#6b737b');
    txt(x,client?.name||client||'Cliente',62,252,25,true,'#17345f');
    if(client?.phone)txt(x,'Teléfono: '+client.phone,500,250,17,false,'#17345f');
    return {cv,x};
  }
  function round(x,a,b,w,h,r){
    x.beginPath();
    if(typeof x.roundRect==='function'){x.roundRect(a,b,w,h,r);}
    else{
      const q=Math.max(0,Math.min(Number(r)||0,w/2,h/2));
      x.moveTo(a+q,b);x.lineTo(a+w-q,b);x.quadraticCurveTo(a+w,b,a+w,b+q);
      x.lineTo(a+w,b+h-q);x.quadraticCurveTo(a+w,b+h,a+w-q,b+h);
      x.lineTo(a+q,b+h);x.quadraticCurveTo(a,b+h,a,b+h-q);
      x.lineTo(a,b+q);x.quadraticCurveTo(a,b,a+q,b);
    }
    x.closePath();x.fill();
  }
  function txt(x,s,a,b,z=18,bold=false,color='#17345f',align='left'){
    x.fillStyle=color;x.font=`${bold?'700':'400'} ${z}px Arial`;x.textAlign=align;x.fillText(String(s??''),a,b);
  }
  function metric(x,label,value,col,row,color='#087bd1'){
    const a=62+col*405,b=340+row*92;
    txt(x,label,a,b,15,false,'#6b737b');
    txt(x,value,a,b+31,23,true,color);
  }
  function footer(x){
    x.fillStyle='#e8f5fb';round(x,38,1160,824,72,16);
    txt(x,'¡Gracias por confiar en nosotros!',62,1191,18,true,'#087bd1');
    txt(x,'Juntos hacemos tus metas posibles.',62,1217,14,false,'#17345f');
    txt(x,'PRÉSTAMO YA · CONFIANZA · COMPROMISO · TU PROGRESO',450,1260,12,true,'#087bd1','center');
  }
  function proposal(d,clientArg){
    const fallbackRows=Array.from({length:Math.max(0,Number(d.term)||0)},(_,i)=>({number:i+1,date:advance(d.first,i,d.freq),amount:i===Number(d.term)-1?Math.max(0,Number(d.total||0)-Number(d.installment||0)*Math.max(0,Number(d.term)-1)):Number(d.installment||0)})),schedule=Array.isArray(d.schedule)&&d.schedule.length?d.schedule:fallbackRows,pending=pendingSchedule(schedule),rows=pending.slice(0,6),totals=creditTotals({...d,schedule});
    const isExtra=q=>Boolean(q.extra)||String(q.type||'').toUpperCase()==='ADICIONAL'||String(q.paymentType||'').toUpperCase()==='ADICIONAL'||/^A\d+$/i.test(String(q.number??q.n??'')),extraCount=schedule.filter(isExtra).length,normalCount=schedule.length-extraCount,extraHeight=100+Math.max(0,rows.length-4)*38;
    const cv=document.createElement('canvas');cv.width=720;cv.height=1080+extraHeight;const x=cv.getContext('2d'),client=clientArg||d.client;
    x.fillStyle='#f8fcff';x.fillRect(0,0,720,cv.height);
    x.fillStyle='#1197dc';round(x,18,18,684,126,18);x.strokeStyle='#fff';x.lineWidth=3;x.strokeRect(42,43,24,18);x.beginPath();x.moveTo(48,49);x.lineTo(60,49);x.moveTo(48,56);x.lineTo(57,56);x.stroke();txt(x,'PRÉSTAMO YA',78,62,29,true,'#fff');txt(x,'Tu aliado en soluciones financieras',42,91,14,false,'#fff');txt(x,d.kind==='renewal'?'PROPUESTA DE RENOVACIÓN':'PROPUESTA DE CRÉDITO',42,123,16,true,'#fff');
    x.fillStyle='#e8f5fb';x.beginPath();x.arc(360,205,42,0,Math.PI*2);x.fill();x.strokeStyle='#087bd1';x.lineWidth=5;x.beginPath();x.moveTo(326,205);x.lineTo(348,190);x.lineTo(370,209);x.lineTo(394,191);x.stroke();txt(x,'¡Estamos listos para apoyarte!',360,258,25,true,'#17345f','center');
    x.fillStyle='#eef8fd';round(x,36,286,648,105,18);txt(x,'Cliente',58,320,13,false,'#6b737b');txt(x,client?.name||'Cliente',58,349,20,true);if(client?.phone)txt(x,'Tel. '+client.phone,430,349,14,false,'#17345f');
    x.fillStyle='#eef8fd';round(x,36,414,648,214,18);
    txt(x,d.kind==='renewal'?'Nuevo capital':'Monto del crédito',58,448,13,false,'#6b737b');txt(x,money(d.capital),58,480,27,true,'#087bd1');txt(x,'Cuota',390,448,13,false,'#6b737b');txt(x,money(d.installment),390,480,22,true,'#087bd1');
    txt(x,'Plazo',58,522,13,false,'#6b737b');txt(x,extraCount?`${normalCount} cuotas normales + ${extraCount} ${extraCount===1?'adicional':'adicionales'}`:`${d.term} cuotas`,58,550,extraCount?15:19,true);txt(x,'Total a pagar',390,522,13,false,'#6b737b');txt(x,money(d.total),390,550,19,true,'#087bd1');
    txt(x,d.kind==='renewal'?'Saldo anterior':'Interés',58,590,13,false,'#6b737b');txt(x,d.kind==='renewal'?money(d.previousBalance):`${Number(d.rate||0)}%`,58,616,18,true);txt(x,'Primera cuota',390,590,13,false,'#6b737b');txt(x,fmt(d.first),390,616,18,true);
    x.fillStyle='#edf9f0';round(x,36,650,648,84,18);
    if(d.kind==='renewal'&&Number.isFinite(d.netDisbursement)&&d.netDisbursement>=0){
      txt(x,'Neto a desembolsar',58,676,14,true,'#187536');txt(x,money(d.netDisbursement),58,711,25,true,'#187536');
      txt(x,'Frecuencia',390,676,13,false,'#6b737b');txt(x,frequencyLabel(d.freq),390,711,19,true);
    }else{x.strokeStyle='#187536';x.lineWidth=3;x.beginPath();x.moveTo(70,712);x.lineTo(70,681);x.quadraticCurveTo(53,686,56,671);x.quadraticCurveTo(72,671,70,688);x.quadraticCurveTo(87,684,88,669);x.quadraticCurveTo(71,671,70,693);x.stroke();txt(x,'Tu esfuerzo de hoy construye nuevas oportunidades.',100,688,16,true,'#187536');txt(x,'Pequeños pasos, grandes logros.',100,714,14,false,'#187536');}
    txt(x,`Interés: ${Number(d.rate||0)}% · ${frequencyLabel(d.freq)}`,58,762,14,true);
    txt(x,paidSummary(schedule),58,792,14,true);
    txt(x,'Total abonado',58,822,13,false,'#6b737b');txt(x,money(totals.paid),58,849,19,true,'#187536');txt(x,'Saldo pendiente',390,822,13,false,'#6b737b');txt(x,money(totals.balance),390,849,19,true,'#b83232');
    txt(x,pendingHeading(pending),58,882,18,true);txt(x,'#',58,916,13,true);txt(x,'Tipo',112,916,13,true);txt(x,'Fecha',250,916,13,true);txt(x,'Cuota',400,916,13,true);txt(x,'Saldo cuota',550,916,13,true);
    rows.forEach((q,i)=>{const y=950+i*38;txt(x,q.number,58,y,13);txt(x,isExtra(q)?'ADICIONAL':'CUOTA',112,y,12);txt(x,fmt(installmentDate(q)),250,y,13);txt(x,money(q.amount),400,y,13,false,'#087bd1');txt(x,money(installmentBalance(q)),550,y,13);});
    txt(x,'¡Gracias por tu confianza!',360,1012+extraHeight,18,true,'#087bd1','center');x.fillStyle='#1197dc';x.fillRect(18,1034+extraHeight,684,28);return blob(cv);
  }
  function advance(first,i,freq){
    if(!i)return first;
    const p=root.MiCarteraV2CreditFormParity;
    if(freq==='monthly')return p?.addMonths?.(first,i)||first;
    return p?.addDays?.(first,i*({daily:1,weekly:7,biweekly:14}[freq]||1))||first;
  }
  function credit(cr,c){
    const schedule=Array.isArray(cr.schedule)?cr.schedule:[],pending=pendingSchedule(schedule),rows=pending.slice(0,6),cv=document.createElement('canvas'),cardH=Math.max(790,760+rows.length*38);cv.width=720;cv.height=cardH;const x=cv.getContext('2d'),t=creditTotals(cr);
    x.fillStyle='#f8fcff';x.fillRect(0,0,720,cardH);x.fillStyle='#1197dc';round(x,18,18,684,126,18);
    txt(x,'▱  PRÉSTAMO YA',42,62,29,true,'#fff');txt(x,'Tu aliado en soluciones financieras',42,91,14,false,'#fff');txt(x,'DETALLE DEL CRÉDITO',42,123,16,true,'#fff');
    x.fillStyle='#eef8fd';round(x,36,174,648,100,18);txt(x,'Cliente',58,207,13,false,'#6b737b');txt(x,c?.name||'Cliente',58,238,20,true);if(c?.phone)txt(x,'Tel. '+c.phone,430,238,14,false,'#17345f');
    x.fillStyle='#eef8fd';round(x,36,298,648,190,18);txt(x,'Capital',58,334,13,false,'#6b737b');txt(x,money(cr.capital),58,365,24,true,'#087bd1');txt(x,'Total',390,334,13,false,'#6b737b');txt(x,money(t.total),390,365,20,true,'#087bd1');
    txt(x,'Total abonado',58,414,13,false,'#6b737b');txt(x,money(t.paid),58,444,20,true,'#187536');txt(x,'Saldo actual',390,414,13,false,'#6b737b');txt(x,money(t.balance),390,444,20,true,t.balance>0?'#b83232':'#187536');
    txt(x,paidSummary(schedule),58,477,13,true);
    x.fillStyle='#edf9f0';round(x,36,512,648,78,18);
    if(cr.renewedFrom&&Number.isFinite(cr.netDisbursement)&&cr.netDisbursement>=0){
      txt(x,'Neto a desembolsar',58,538,14,true,'#187536');txt(x,money(cr.netDisbursement),58,572,24,true,'#187536');
      txt(x,Number.isFinite(cr.previousBalance)?'Saldo anterior':'Frecuencia',390,538,13,false,'#6b737b');txt(x,Number.isFinite(cr.previousBalance)?money(cr.previousBalance):frequencyLabel(cr.freq),390,572,19,true);
    }else{x.strokeStyle='#087bd1';x.lineWidth=3;x.beginPath();x.arc(70,548,9,0,Math.PI*2);x.moveTo(70,557);x.lineTo(70,571);x.stroke();txt(x,'Mantén tus cuotas al día para conservar tu crédito disponible.',100,551,14,true,'#187536');txt(x,'Estamos contigo en cada paso.',100,574,13,false,'#187536');}
    txt(x,`Interés: ${Number(cr.rate||0)}% · ${frequencyLabel(cr.freq)}`,58,612,14,true);
    txt(x,pendingHeading(pending),58,638,18,true);txt(x,'#',52,675,13,true);txt(x,'Fecha',98,675,13,true);txt(x,'Cuota',270,675,13,true);txt(x,'Saldo',430,675,13,true);txt(x,'Estado',565,675,13,true);
    rows.forEach((q,i)=>{const y=712+i*38,s=installmentStatus(q);txt(x,q.number??q.n??i+1,52,y,12);txt(x,fmt(D.fromInstallment?.(q)||q.date),98,y,12);txt(x,money(q.amount),270,y,12,false,'#087bd1');txt(x,money(D.balance?.(q)??q.balance??q.amount),430,y,12);txt(x,s,565,y,11,true,s==='PAGADA'?'#187536':'#b83232');});
    const footY=cardH-42;txt(x,'¡Gracias por tu confianza!',360,footY-18,18,true,'#087bd1','center');x.fillStyle='#1197dc';x.fillRect(18,footY,684,20);return blob(cv);
  }
  function receiptInstallmentApplications(p,cr){
    const rows=p?.installmentApplications,total=Number(p?.totalInstallments||(cr?.schedule||[]).length||0);
    if(!Array.isArray(rows)||!rows.length||!Number.isInteger(total)||total<1)return [];
    let previous=0,applied=0;
    for(const q of rows){
      const n=Number(q?.number),amount=Number(q?.amount),before=Number(q?.balanceBefore),after=Number(q?.balanceAfter);
      if(!Number.isInteger(n)||n<=previous||n>total||!Number.isFinite(amount)||amount<=0||!Number.isFinite(before)||before<=0||!Number.isFinite(after)||after<0||Math.abs(before-after-amount)>0.005)return [];
      if(q.status!==(after<=0.005?'PAGADA':'PARCIAL'))return [];
      previous=n;applied+=amount;
    }
    if(!Number.isFinite(Number(p?.amount))||Math.abs(applied-Number(p.amount))>0.005)return [];
    return rows;
  }
  function receiptInstallmentIndex(p,cr){
    const rows=receiptInstallmentApplications(p,cr);
    if(rows.length)return Number(rows[0].number);
    if(Object.prototype.hasOwnProperty.call(p||{},'installmentApplications'))return 0;
    const total=Number(p?.totalInstallments||(cr?.schedule||[]).length||0),n=Number(p?.installmentFrom||p?.installmentNumber||p?.installmentNo||p?.quotaNumber||0),from=Number(p?.installmentFrom||n),to=Number(p?.installmentTo||n);
    // Historical endpoints cannot prove which intermediate quotas were applied.
    return Number.isInteger(total)&&Number.isInteger(n)&&n>0&&n<=total&&from===n&&to===n?n:0;
  }function receiptInstallmentDate(p,cr){const qs=Array.isArray(cr?.schedule)?cr.schedule:[],i=receiptInstallmentIndex(p,cr);const q=i>0?qs[i-1]:null;return D.fromInstallment?.(q)||q?.date||p?.installmentDate||p?.dueDate||''}
  function receiptInstallmentNumbers(rows){const consecutive=rows.every((q,i)=>!i||Number(q.number)===Number(rows[i-1].number)+1);return consecutive&&rows.length>1?`${rows[0].number}–${rows[rows.length-1].number}`:rows.map(q=>q.number).join(', ');}
  function receiptInstallmentLabel(p,cr){
    if(String(p?.concept||'').toUpperCase()!=='CUOTA')return p?.concept||'PAGO';
    const qs=Array.isArray(cr?.schedule)?cr.schedule:[],total=Number(p?.totalInstallments||qs.length||0),current=receiptInstallmentIndex(p,cr);
    if(!current)return 'CUOTA SIN IDENTIFICAR';
    const rows=receiptInstallmentApplications(p,cr);
    if(rows.length)return `${rows.length>1?'CUOTAS':'CUOTA'} ${receiptInstallmentNumbers(rows)} DE ${total}${rows.some(q=>q.status==='PARCIAL')?' · PARCIAL':''}`;
    return `CUOTA ${current} DE ${total}`;
  }
  function receiptInstallmentDetails(p,cr){
    if(String(p?.concept||'').toUpperCase()!=='CUOTA')return '';
    const rows=receiptInstallmentApplications(p,cr);
    if(!rows.length)return receiptInstallmentIndex(p,cr)?'Detalle de aplicación no registrado.':'';
    return rows.map(q=>`Cuota ${q.number}: ${money(q.amount)} · ${q.status==='PAGADA'?'COMPLETADA':`PARCIAL (pendiente ${money(q.balanceAfter)})`}`).join('\n');
  }
  function receiptAmounts(p){
    const concept=String(p?.concept||'').toUpperCase();
    const amount=Number(p?.amount||0);
    const agreed=p?.agreedMoraAmount;
    const mora=concept==='CUOTA'&&p?.moraPaymentId&&Number.isFinite(agreed)&&agreed>0?agreed:0;
    return {amount,mora,total:amount+mora,moraOnly:concept==='MORA'};
  }
  function receiptTotals(p,cr){
    const totals=creditTotals(cr),balance=p?.balanceAfterPayment;
    return Number.isFinite(balance)&&balance>=0?{...totals,balance}:totals;
  }
  function receiptLine(x,label,a,b,width,size=18){
    let z=size;
    if(typeof x.measureText==='function'){while(z>9){x.font=`700 ${z}px Arial`;const measured=x.measureText(String(label));if(!Number.isFinite(measured?.width)||measured.width<=width)break;z--;}}
    txt(x,label,a,b,z,true);
  }
  function receiptGraphicDetails(p,cr){
    const rows=receiptInstallmentApplications(p,cr);
    return rows.length?receiptInstallmentDetails(p,cr).split('\n'):[];
  }
  function receipt(p,c,cr,partner){
    const amounts=receiptAmounts(p),moraHeight=amounts.mora?70:0;
    const cv=document.createElement('canvas'),applicationLines=receiptGraphicDetails(p,cr),extra=Math.max(0,applicationLines.length-2)*20,summaryHeight=cr?80:0;cv.width=720;cv.height=1080+extra+moraHeight+summaryHeight;const x=cv.getContext('2d'),firstName=String(c?.name||'').trim().split(/\s+/)[0]||'cliente',t=cr?receiptTotals(p,cr):null;
    x.fillStyle='#f8fcff';x.fillRect(0,0,720,cv.height);
    x.fillStyle='#1197dc';round(x,18,18,684,126,18);
    txt(x,'▱  PRÉSTAMO YA',42,62,29,true,'#fff');txt(x,'Tu aliado en soluciones financieras',42,91,14,false,'#fff');txt(x,'COMPROBANTE DE PAGO',42,123,16,true,'#fff');
    x.fillStyle='#e8f5fb';x.beginPath();x.arc(360,210,44,0,Math.PI*2);x.fill();x.strokeStyle='#087bd1';x.lineWidth=5;x.beginPath();x.moveTo(326,210);x.lineTo(348,195);x.lineTo(370,214);x.lineTo(394,196);x.stroke();txt(x,`¡Gracias, ${firstName}!`,360,268,31,true,'#17345f','center');txt(x,'Hemos registrado correctamente',360,300,17,false,'#17345f','center');txt(x,partner?'el pago a tu favor.':'tu pago.',360,324,17,false,'#17345f','center');
    x.fillStyle='#eef8fd';round(x,36,350,648,292+extra+moraHeight,18);
    x.strokeStyle='#087bd1';x.lineWidth=3;x.beginPath();x.arc(68,382,8,0,Math.PI*2);x.moveTo(54,407);x.quadraticCurveTo(68,392,82,407);x.stroke();txt(x,partner?'Socio':'Cliente',94,382,13,false,'#6b737b');txt(x,c?.name||'Cliente',94,407,19,true);
    x.strokeStyle='#087bd1';x.lineWidth=3;x.strokeRect(58,443,20,20);x.beginPath();x.moveTo(63,453);x.lineTo(73,453);x.moveTo(68,448);x.lineTo(68,458);x.stroke();txt(x,amounts.moraOnly?'Mora cobrada':partner?'Monto pagado':'Monto recibido',94,443,13,false,'#6b737b');txt(x,money(amounts.total),94,474,28,true,'#087bd1');
    x.strokeStyle='#087bd1';x.lineWidth=3;x.strokeRect(58,514,22,20);x.beginPath();x.moveTo(58,521);x.lineTo(80,521);x.stroke();txt(x,'Fecha de pago',94,514,13,false,'#6b737b');txt(x,fmt(p?.date),94,539,18,true);const installment=String(p?.concept||'').toUpperCase()==='CUOTA'?receiptInstallmentLabel(p,cr):'';if(installment){txt(x,'Cuota correspondiente a',390,514,13,false,'#6b737b');receiptLine(x,installment,390,539,270);}
    x.strokeStyle='#087bd1';x.lineWidth=3;x.strokeRect(58,573,22,18);x.beginPath();x.moveTo(63,579);x.lineTo(75,579);x.moveTo(63,585);x.lineTo(72,585);x.stroke();txt(x,'Concepto',94,573,13,false,'#6b737b');receiptLine(x,applicationLines.length?'PAGO DE CUOTAS':receiptInstallmentLabel(p,cr),94,598,270);
    if(partner){txt(x,'Capital original',390,443,13,false,'#6b737b');txt(x,money(partner.principal),390,472,20,true,'#087bd1');if(partner.due){txt(x,'Vencimiento',390,514,13,false,'#6b737b');txt(x,fmt(partner.due),390,539,18,true);}txt(x,'Entrega',390,573,13,false,'#6b737b');txt(x,fmt(partner.deliveryDate),390,598,18,true);}
    applicationLines.forEach((line,i)=>receiptLine(x,line,58,620+i*20,604,12));
    if(amounts.mora){
      txt(x,'Pago normal',94,657+extra,13,false,'#6b737b');txt(x,money(amounts.amount),94,684+extra,20,true);
      txt(x,'Mora cobrada',390,657+extra,13,false,'#6b737b');txt(x,money(amounts.mora),390,684+extra,20,true);
    }
    if(t){txt(x,'Total del crédito',390,443,13,false,'#6b737b');txt(x,money(t.total),390,472,20,true,'#087bd1');txt(x,Number.isFinite(p?.balanceAfterPayment)?'Saldo posterior':'Saldo actual',390,573,13,false,'#6b737b');txt(x,money(t.balance),390,598,20,true,'#b83232');}
    if(cr){x.save();x.translate(0,extra+moraHeight);txt(x,'Resumen actual del crédito',58,680,14,true);txt(x,paidSummary(Array.isArray(cr.schedule)?cr.schedule:[]),58,705,13,true);txt(x,'Total abonado',390,680,13,false,'#6b737b');txt(x,money(creditTotals(cr).paid),390,710,19,true,'#187536');x.restore();}
    x.save();x.translate(0,extra+moraHeight+summaryHeight);
    x.fillStyle='#edf9f0';round(x,36,666,648,112,18);x.strokeStyle='#187536';x.lineWidth=3;x.beginPath();x.moveTo(70,725);x.lineTo(70,694);x.quadraticCurveTo(52,699,56,684);x.quadraticCurveTo(72,684,70,701);x.quadraticCurveTo(87,697,88,682);x.quadraticCurveTo(71,684,70,706);x.stroke();txt(x,partner?'Gracias por acompañarnos con tu confianza':'Tus pagos puntuales nos ayudan a mantener tu crédito disponible',102,704,14,true,'#187536');txt(x,partner?'y permitirnos seguir creciendo juntos.':'y seguir creciendo juntos.',102,734,16,true,'#187536');
    txt(x,'¡Gracias por tu confianza!',360,835,19,true,'#087bd1','center');txt(x,'PRÉSTAMO YA · CONFIANZA · COMPROMISO · TU PROGRESO',360,884,11,true,'#087bd1','center');
    x.fillStyle='#1197dc';x.beginPath();x.moveTo(18,920);x.quadraticCurveTo(180,965,360,930);x.quadraticCurveTo(540,895,702,940);x.lineTo(702,1018);x.quadraticCurveTo(520,985,360,1012);x.quadraticCurveTo(180,1040,18,1002);x.closePath();x.fill();
    txt(x,partner?'Tu confianza nos acerca a nuevas oportunidades.':'Tu pago nos acerca a nuevas oportunidades.',360,974,14,true,'#fff','center');
    x.restore();
    return blob(cv);
  }
  function evaluation(report,client){
    const {cv,x}=canvas('ESTADO DE CRÉDITO','Información orientativa · Sujeta a aprobación administrativa',client);
    metric(x,'Estado de crédito',report.label,0,0,report.color==='RED'?'#b83232':report.color==='GREEN'?'#187536':'#886900');
    metric(x,'Línea recomendada',report.suggestedCreditLine==null?'Revisión administrativa':money(report.suggestedCreditLine),0,2);
    txt(x,'Mantener tus pagos puntuales permite mejorar',62,700,22,true,'#187536');
    txt(x,'progresivamente tu calificación y acceder a una línea mayor.',62,738,20,false,'#17345f');
    txt(x,'Esta recomendación no constituye aprobación de un crédito.',62,820,18,false,'#6b737b');
    footer(x);return blob(cv);
  }
  function reminder(d,c){
    const cv=document.createElement('canvas');cv.width=720;cv.height=1080;const x=cv.getContext('2d'),due=D.normalize?.(d?.date)||String(d?.date||'').slice(0,10),today=D.today?.()||localToday(),overdue=Boolean(due&&due<today),state=overdue?'VENCIDA':'PENDIENTE';
    x.fillStyle='#f8fcff';x.fillRect(0,0,720,1080);x.fillStyle='#1197dc';round(x,18,18,684,126,18);txt(x,'▱  PRÉSTAMO YA',42,62,29,true,'#fff');txt(x,'Tu aliado en soluciones financieras',42,91,14,false,'#fff');txt(x,'RECORDATORIO DE PAGO',42,123,16,true,'#fff');
    x.fillStyle='#e8f5fb';x.beginPath();x.arc(360,210,43,0,Math.PI*2);x.fill();x.strokeStyle='#087bd1';x.lineWidth=4;x.beginPath();x.arc(360,208,18,Math.PI,0);x.moveTo(342,208);x.lineTo(342,226);x.lineTo(378,226);x.lineTo(378,208);x.moveTo(353,232);x.quadraticCurveTo(360,240,367,232);x.stroke();txt(x,'Recordatorio de tu cuota',360,270,27,true,'#17345f','center');txt(x,'Estamos para ayudarte a mantener tu crédito al día.',360,305,15,false,'#17345f','center');
    x.fillStyle='#eef8fd';round(x,36,340,648,118,18);txt(x,'Cliente',58,375,13,false,'#6b737b');txt(x,c?.name||d?.clientName||'Cliente',58,405,20,true);if(c?.phone)txt(x,'Tel. '+c.phone,430,405,14,false,'#17345f');
    x.fillStyle='#fff5f3';round(x,36,486,648,190,18);txt(x,'Monto pendiente',58,526,13,false,'#6b737b');txt(x,money(d?.amount),58,562,29,true,'#b83232');txt(x,'Fecha de vencimiento',390,526,13,false,'#6b737b');txt(x,fmt(d?.date),390,558,19,true);txt(x,'Estado',58,618,13,false,'#6b737b');txt(x,state,58,648,19,true,overdue?'#b83232':'#087bd1');txt(x,'Tipo',390,618,13,false,'#6b737b');txt(x,'CUOTA',390,648,18,true);
    x.fillStyle='#edf9f0';round(x,36,712,648,126,18);x.strokeStyle='#187536';x.lineWidth=3;x.beginPath();x.moveTo(70,770);x.lineTo(70,742);x.quadraticCurveTo(52,746,55,730);x.quadraticCurveTo(72,730,70,748);x.quadraticCurveTo(88,744,88,728);x.quadraticCurveTo(70,730,70,752);x.stroke();txt(x,'Mantener tus pagos al día fortalece tu historial',102,752,15,true,'#187536');txt(x,'y nos permite seguir acompañándote con tu crédito.',102,780,15,true,'#187536');txt(x,'Si ya realizaste el pago, puedes ignorar este recordatorio.',102,814,12,false,'#4b6b58');
    txt(x,'¡Gracias por tu confianza!',360,914,19,true,'#087bd1','center');txt(x,'PRÉSTAMO YA · CONFIANZA · COMPROMISO · TU PROGRESO',360,950,11,true,'#087bd1','center');x.fillStyle='#1197dc';x.beginPath();x.moveTo(18,980);x.quadraticCurveTo(180,1020,360,992);x.quadraticCurveTo(540,964,702,1004);x.lineTo(702,1062);x.lineTo(18,1062);x.closePath();x.fill();return blob(cv);
  }
  function partnerReceipt(r){
    if(r.future===true||r.date>root.MiCarteraV2Dates.today())throw Error('Este registro tiene una fecha futura. El comprobante estará disponible desde la fecha del pago.');
    if(r.groupedInterest){
      const items=r.interestItems,rowHeight=84;
      if(!Array.isArray(items)||!items.length||items.length>50)throw Error('Falta el detalle de cuotas del pago agrupado.');
      const cv=document.createElement('canvas');cv.width=720;const x=cv.getContext('2d');
      const lines=(value,size)=>{x.font='700 '+size+'px Arial';const out=[];let line='';for(const char of String(value)){if(line&&x.measureText(line+char).width>600){out.push(line);line=char}else line+=char}out.push(line);return out};
      const nameLines=lines(r.partner,24),operationLines=lines(r.operationNumber,17),nameExtra=Math.max(0,nameLines.length-1)*28,operationExtra=Math.max(0,operationLines.length-2)*23,extra=nameExtra+operationExtra,firstY=448+extra;
      cv.height=firstY+items.length*rowHeight+210;
      x.fillStyle='#f8fcff';x.fillRect(0,0,720,cv.height);x.fillStyle='#1197dc';round(x,18,18,684,126,18);
      txt(x,'▱  PRÉSTAMO YA',42,62,29,true,'#fff');txt(x,'COMPROBANTE DE PAGO',42,99,18,true,'#fff');txt(x,'PAGO AGRUPADO DE INTERESES',42,126,16,true,'#fff');
      x.fillStyle='#eef8fd';round(x,36,166,648,238+extra,18);txt(x,'Socio',58,196,15,false,'#6b737b');nameLines.forEach((line,index)=>txt(x,line,58,225+index*28,24,true));
      txt(x,'Total pagado',58,261+nameExtra,15,false,'#6b737b');receiptLine(x,money(r.amount),58,294+nameExtra,300,30);txt(x,'Fecha real del depósito',390,261+nameExtra,15,false,'#6b737b');txt(x,fmt(r.date),390,294+nameExtra,21,true);
      txt(x,'Número de operación',58,334+nameExtra,15,false,'#6b737b');operationLines.forEach((line,index)=>txt(x,line,58,365+nameExtra+index*23,17,true));
      txt(x,'Cuotas de interés cubiertas · '+items.length,42,433+extra,18,true);
      items.forEach((item,index)=>{const top=firstY+index*rowHeight;x.fillStyle=index%2?'#f2f8fc':'#e8f5fb';round(x,36,top,648,74,12);txt(x,'Vencimiento',54,top+25,14,false,'#6b737b');txt(x,fmt(item.due),54,top+53,19,true);txt(x,'Entrega asociada',274,top+25,14,false,'#6b737b');txt(x,fmt(item.deliveryDate),274,top+53,19,true);txt(x,'Importe',500,top+25,14,false,'#6b737b');receiptLine(x,money(item.amount),500,top+53,166,19)});
      const bottom=firstY+items.length*rowHeight+18;x.fillStyle='#edf9f0';round(x,36,bottom,648,96,16);txt(x,'Saldo de intereses vencidos al '+fmt(r.cutoffDate),54,bottom+30,17,true,'#187536');txt(x,money(r.overdueInterestBalance),54,bottom+66,25,true,'#187536');txt(x,'¡Gracias por tu confianza!',360,cv.height-40,20,true,'#087bd1','center');
      return blob(cv);
    }
    return receipt({amount:r.amount,date:r.date,concept:r.kind==='INTERES_SOCIO'?'INTERESES':'DEVOLUCIÓN DE CAPITAL'},{name:r.partner},null,r);
  }
  function accountStatement(report){
    const cv=document.createElement('canvas'),firstY=392,rowHeight=105;
    cv.width=720;cv.height=firstY+Math.max(1,report.rows.length)*rowHeight+52;
    const x=cv.getContext('2d');
    const amount=value=>value===null?'Por revisar':money(value);
    x.fillStyle='#f8fcff';x.fillRect(0,0,720,cv.height);
    x.fillStyle='#1197dc';round(x,18,18,684,105,18);
    txt(x,'PRÉSTAMO YA',42,62,29,true,'#fff');
    txt(x,'ESTADO DE CUENTA',42,99,18,true,'#fff');
    receiptLine(x,report.client?.name||'Cliente',42,166,636,23);
    txt(x,'Al '+fmt(report.asOf)+' · '+report.activeCount+' créditos activos',42,194,16);
    x.fillStyle='#e8f5fb';round(x,36,213,648,139,16);
    txt(x,'Deuda total acumulada',54,239,15,true);
    txt(x,amount(report.totalDebt),54,273,24,true,'#087bd1');
    txt(x,'Exigible a la fecha',375,239,15,true);
    txt(x,amount(report.amountDue),375,273,24,true,'#b83232');
    txt(x,'Cuotas vencidas',54,302,15,true);
    txt(x,amount(report.totalArrears),54,334,24,true,'#b83232');
    txt(x,'Mora cobrada al corte',375,302,15,true);
    txt(x,amount(report.moraCollected),375,334,24,true,'#087bd1');
    const title=report.filter==='upcoming'?'Próximas cuotas · hasta '+fmt(report.through):'Todos los créditos activos';
    txt(x,title,42,379,16,true);
    if(!report.rows.length)txt(x,report.filter==='upcoming'?'Sin cuotas pendientes en este período.':'Sin créditos activos.',52,444,18);
    report.rows.forEach((row,index)=>{
      const top=firstY+rowHeight*index;
      x.fillStyle=index%2?'#f2f8fc':'#eaf5fc';round(x,36,top,648,95,13);
      receiptLine(x,'Crédito '+row.id,52,top+25,616,17);
      txt(x,'Vencimiento',52,top+48,13,true);
      txt(x,row.maturity?fmt(row.maturity):'Por revisar',52,top+73,15);
      txt(x,'Cuota pendiente',173,top+48,13,true);
      txt(x,amount(row.installmentAmount),173,top+73,15);
      if(row.installmentDate)txt(x,fmt(row.installmentDate),173,top+89,11);
      txt(x,'Saldo',309,top+48,13,true);
      txt(x,amount(row.balance),309,top+73,15,true);
      txt(x,'Cuotas vencidas',430,top+48,13,true);
      txt(x,amount(row.arrears),430,top+73,15,true,row.arrears>0?'#b83232':'#17345f');
      txt(x,'Mora cobrada',558,top+48,13,true);
      txt(x,amount(row.moraCollected),558,top+73,15,true);
    });
    txt(x,'Cuotas vencidas incluidas en el exigible. Mora cobrada al corte, incluidos créditos liquidados.',42,cv.height-24,13,false,'#49637d');
    return blob(cv);
  }
  function blob(cv){
    return new Promise((resolve,reject)=>{
      try{
        if(typeof cv.toBlob==='function'){
          cv.toBlob(b=>b?resolve(b):reject(new Error('CANVAS_BLOB_EMPTY')),'image/png');
          return;
        }
        const data=cv.toDataURL('image/png'),parts=data.split(','),bin=atob(parts[1]),bytes=new Uint8Array(bin.length);
        for(let i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i);
        resolve(new Blob([bytes],{type:'image/png'}));
      }catch(e){reject(e)}
    })
  }
  root.MiCarteraV2ShareCard={proposal,credit,receipt,partnerReceipt,reminder,evaluation,accountStatement,money,fmt,installmentStatus,creditTotals,receiptAmounts,receiptTotals,receiptInstallmentLabel,receiptInstallmentDate,receiptInstallmentApplications,receiptInstallmentDetails};
})(window);




 
// qa-retrigger: final consolidated validation

