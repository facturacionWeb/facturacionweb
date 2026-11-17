const {test}=require('node:test');
const assert=require('node:assert/strict');
const P=require('../invoice-void-policy.js');
const {create}=require('../invoice-void-service.js');
const memoryFirestore=require('./memory-firestore.js');
const NOW=new Date('2026-11-16T18:00:00Z');

function setup(){
  let now=NOW;
  const invoice={
    consecutivo:'F-100',clientId:'juan',route:'1',paymentType:'Credito',paymentMethod:'Crédito a 15 días',
    total:500,saldo:500,shipping:0,anulada:false,fecha:NOW,
    items:[{articleId:'phone',brand:'Marca',model:'Teléfono',imei:'111',imeiDocId:'stock1',quantity:1,
      price:500,discount:0,total:500,proveedorId:'prov',imeiDocData:{color:'negro'}}]
  };
  const db=memoryFirestore({
    'users/ana':{allowedPages:['facturas'],fullName:'Ana'},
    'users/luis':{allowedPages:['facturas'],fullName:'Luis'},
    'users/jefe':{allowedPages:['autorizacionesanulacion'],fullName:'Responsable'},
    'clientes/juan':{nombreCliente:'Juan',nombreTienda:'Tienda Juan'},
    'facturas/f1':invoice
  });
  return {db,invoice,
    seller:create(db,()=>({username:'ana'}),()=>now),
    other:create(db,()=>({username:'luis'}),()=>now),
    reviewer:create(db,()=>({username:'jefe'}),()=>now),
    advance:value=>now=value};
}

test('solicitar anulación no modifica factura ni inventario y evita duplicados',async()=>{
  const c=setup();
  const id=await c.seller.request('f1','Error en la venta');
  assert.equal(c.db.dump()['facturas/f1'].anulada,false);
  assert.equal(c.db.dump()['Articulos_X_IMEI/stock1'],undefined);
  await assert.rejects(c.other.request('f1','Otra solicitud'),/solicitud de anulación pendiente/);
  const mine=await c.seller.listMine();
  const others=await c.other.listMine();
  assert.deepEqual(mine.docs.map(doc=>doc.id),[id]);
  assert.equal(others.docs.length,0);
});

test('solicitante no puede aprobar su propia anulación',async()=>{
  const c=setup();
  await c.db.doc('users/ana').update({allowedPages:['facturas','autorizacionesanulacion']});
  const id=await c.seller.request('f1','Error');
  await assert.rejects(c.seller.decide(id,true,'Aprobar',P.signature(c.invoice)),/propia/);
  assert.equal(c.db.dump()['facturas/f1'].anulada,false);
});

test('rechazar conserva activa la factura y permite una nueva solicitud',async()=>{
  const c=setup();
  const id=await c.seller.request('f1','Error');
  const request=c.db.dump()['solicitudesAnulacionFactura/'+id];
  await c.reviewer.decide(id,false,'No procede',request.facturaFirma);
  assert.equal(c.db.dump()['solicitudesAnulacionFactura/'+id].estado,'rechazada');
  assert.equal(c.db.dump()['facturas/f1'].anulada,false);
  assert.ok(await c.seller.request('f1','Nueva justificación'));
});

test('aprobar anula factura y restaura inventario en la misma transacción',async()=>{
  const c=setup();
  const id=await c.seller.request('f1','Factura duplicada');
  const request=c.db.dump()['solicitudesAnulacionFactura/'+id];
  await c.reviewer.decide(id,true,'Anulación aprobada',request.facturaFirma);
  const saved=c.db.dump();
  assert.equal(saved['solicitudesAnulacionFactura/'+id].estado,'aprobada');
  assert.equal(saved['facturas/f1'].anulada,true);
  assert.equal(saved['facturas/f1'].solicitudAnulacionId,id);
  assert.deepEqual(saved['Articulos_X_IMEI/stock1'],{color:'negro',imei:'111',articleId:'phone',proveedorId:'prov'});
});

test('cambio de factura o conflicto de inventario impide toda la anulación',async()=>{
  const changed=setup();
  const changedId=await changed.seller.request('f1','Error');
  await changed.db.doc('facturas/f1').update({total:450});
  await assert.rejects(changed.reviewer.decide(changedId,true,'Aprobar',changed.db.dump()['solicitudesAnulacionFactura/'+changedId].facturaFirma),/factura cambió/);
  assert.equal(changed.db.dump()['facturas/f1'].anulada,false);

  const conflict=setup();
  const conflictId=await conflict.seller.request('f1','Error');
  await conflict.db.doc('Articulos_X_IMEI/stock1').set({imei:'999',articleId:'other'});
  await assert.rejects(conflict.reviewer.decide(conflictId,true,'Aprobar',conflict.db.dump()['solicitudesAnulacionFactura/'+conflictId].facturaFirma),/otro IMEI/);
  assert.equal(conflict.db.dump()['facturas/f1'].anulada,false);
  assert.equal(conflict.db.dump()['solicitudesAnulacionFactura/'+conflictId].estado,'pendiente');
});

test('el solicitante puede cancelar solamente su solicitud pendiente',async()=>{
  const c=setup();
  const id=await c.seller.request('f1','Error');
  await assert.rejects(c.other.cancel(id),/otro usuario/);
  await c.seller.cancel(id);
  assert.equal(c.db.dump()['solicitudesAnulacionFactura/'+id].estado,'cancelada');
  assert.equal(c.db.dump()['facturas/f1'].anulada,false);
});

test('dos decisiones simultáneas no ejecutan dos veces la anulación',async()=>{
  const c=setup();
  const id=await c.seller.request('f1','Error');
  const signature=c.db.dump()['solicitudesAnulacionFactura/'+id].facturaFirma;
  const result=await Promise.allSettled([
    c.reviewer.decide(id,true,'Sí',signature),c.reviewer.decide(id,false,'No',signature)
  ]);
  assert.equal(result.filter(item=>item.status==='fulfilled').length,1);
});
