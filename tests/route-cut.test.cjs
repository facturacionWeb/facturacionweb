const {test}=require('node:test');
const assert=require('node:assert/strict');
const P=require('../route-cut-policy.js');
const {create}=require('../route-cut-service.js');
const authorization=require('../route-cut-authorization-service.js');
const memoryFirestore=require('./memory-firestore.js');

test('el período incluye el inicio y excluye el instante final',()=>{
  const start=new Date('2026-11-16T18:00:00Z');
  const end=new Date('2026-11-17T18:30:00Z');
  assert.equal(P.inPeriod(start,start,end),true);
  assert.equal(P.inPeriod(new Date(end.getTime()-1),start,end),true);
  assert.equal(P.inPeriod(end,start,end),false);
});

test('resume ventas y abonos por forma de pago y omite crédito y anuladas',()=>{
  const start=new Date('2026-11-16T00:00:00Z'),end=new Date('2026-11-18T00:00:00Z');
  const invoices=[
    {id:'f1',data:{fecha:new Date('2026-11-16T12:00:00Z'),paymentType:'Efectivo',total:10,anulada:false,usuario:{username:'ana'}}},
    {id:'f2',data:{fecha:new Date('2026-11-17T12:00:00Z'),paymentType:'Transferencia',total:20,anulada:false,usuario:{username:'ana'}}},
    {id:'f3',data:{fecha:new Date('2026-11-17T13:00:00Z'),paymentType:'Credito',total:50,anulada:false,usuario:{username:'ana'}}},
    {id:'f4',data:{fecha:new Date('2026-11-17T14:00:00Z'),paymentType:'Efectivo',total:99,anulada:true,usuario:{username:'ana'}}}
  ];
  const payments=[
    {id:'a1',data:{dateTime:new Date('2026-11-17T15:00:00Z'),metodoPago:'Efectivo',amount:5,usuario:{username:'ana'}}},
    {id:'a2',data:{dateTime:new Date('2026-11-17T16:00:00Z'),metodoPago:'Transferencia',amount:7,usuario:{username:'ana'}}},
    {id:'a3',data:{dateTime:new Date('2026-11-17T17:00:00Z'),metodoPago:'NotaCredito',amount:8,usuario:{username:'ana'}}}
  ];
  const movements=[...invoices.map(row=>P.invoiceMovement(row,'ana',start,end)),...payments.map(row=>P.paymentMovement(row,'ana',start,end))].filter(Boolean);
  const summary=P.summarize(movements);
  assert.equal(movements.length,4);
  assert.deepEqual(summary.totalVentas,{cantidad:2,monto:30});
  assert.deepEqual(summary.totalAbonos,{cantidad:2,monto:12});
  assert.equal(summary.totalGeneral,42);
});

test('el corte requiere aprobación de otra persona y no reutiliza el período',async()=>{
  const activation=new Date('2026-11-17T06:00:00Z');
  const end=new Date('2026-11-17T18:30:00Z');
  const invoiceDate=new Date('2026-11-17T18:00:00Z');
  const db=memoryFirestore({
    'users/ana':{fullName:'Ana',allowedPages:[P.AUTHORIZATION_PERMISSION]},
    'users/revisor':{fullName:'Revisor',allowedPages:[P.AUTHORIZATION_PERMISSION]},
    'configuracion/cortesRuta':{activoDesde:activation},
    'facturas/f1':{fecha:invoiceDate,paymentType:'Efectivo',total:10,anulada:false,consecutivo:'F1',usuario:{username:'ana'}}
  });
  const preview={username:'ana',fullName:'Ana',start:activation,end,movements:[
    {tipo:'venta',categoria:'ventasEfectivo',referencia:'F1',documento:'facturas/f1',fecha:invoiceDate,metodoPago:'Efectivo',monto:10}
  ]};
  const seller=authorization.create(db,()=>({username:'ana',fullName:'Ana'}),()=>new Date('2026-11-17T18:31:00Z'));
  const reviewer=authorization.create(db,()=>({username:'revisor',fullName:'Revisor'}),()=>new Date('2026-11-17T18:32:00Z'));
  const requestId=await seller.request(preview,'Cierre de caja');
  let stored=db.dump();
  assert.equal(stored[`solicitudesCorteRuta/${requestId}`].estado,'pendiente');
  assert.equal(stored['estadoCortesRuta/ana'].solicitudPendienteId,requestId);
  assert.equal(Object.keys(stored).some(path=>path.startsWith('cortesRuta/')),false);
  await assert.rejects(seller.decide(requestId,true,'Aprobado'),/propia solicitud/);
  await reviewer.decide(requestId,true,'Valores revisados');
  stored=db.dump();
  const cutPath=Object.keys(stored).find(path=>path.startsWith('cortesRuta/'));
  assert.ok(cutPath);
  assert.equal(stored[cutPath].resumen.totalGeneral,10);
  assert.equal(stored[`solicitudesCorteRuta/${requestId}`].estado,'aprobada');
  assert.equal(stored['estadoCortesRuta/ana'].ultimoCorteId,cutPath.split('/')[1]);
  assert.equal(stored['estadoCortesRuta/ana'].solicitudPendienteId,null);
  await assert.rejects(seller.request(preview,'Repetir'),/período cambió/);
});

test('el vendedor puede cancelar su solicitud pendiente sin crear el corte',async()=>{
  const activation=new Date('2026-11-17T06:00:00Z');
  const db=memoryFirestore({
    'users/ana':{fullName:'Ana',allowedPages:[]},
    'configuracion/cortesRuta':{activoDesde:activation}
  });
  const preview={username:'ana',fullName:'Ana',start:activation,end:new Date('2026-11-17T19:00:00Z'),movements:[
    {tipo:'venta',categoria:'ventasEfectivo',referencia:'F2',documento:'facturas/f2',fecha:new Date('2026-11-17T18:30:00Z'),metodoPago:'Efectivo',monto:20}
  ]};
  const seller=authorization.create(db,()=>({username:'ana',fullName:'Ana'}));
  const requestId=await seller.request(preview,'Fin de turno');
  await seller.cancel(requestId);
  const stored=db.dump();
  assert.equal(stored[`solicitudesCorteRuta/${requestId}`].estado,'cancelada');
  assert.equal(stored['estadoCortesRuta/ana'].solicitudPendienteId,null);
  assert.equal(Object.keys(stored).some(path=>path.startsWith('cortesRuta/')),false);
});
