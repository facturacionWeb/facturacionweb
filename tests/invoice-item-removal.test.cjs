const {test}=require('node:test');
const assert=require('node:assert/strict');
const P=require('../invoice-item-removal-policy.js');
const {create}=require('../invoice-item-removal-service.js');
const memoryFirestore=require('./memory-firestore.js');

function setup(){
  let now=new Date('2026-11-18T15:00:00Z');
  const invoice={consecutivo:'F-200',clientId:'juan',route:'1',paymentType:'Credito',total:310,saldo:210,shipping:10,anulada:false,tipoCambio:36.9,
    items:[
      {articleId:'a1',brand:'Marca',model:'Uno',imei:'111',imeiDocId:'stock1',quantity:1,price:100,discount:0,total:100,proveedorId:'prov1',imeiDocData:{color:'azul'}},
      {articleId:'a2',brand:'Marca',model:'Dos',imei:'222',imeiDocId:'stock2',quantity:1,price:200,discount:0,total:200,imeiDocData:{color:'negro'}}
    ]};
  const db=memoryFirestore({'users/ana':{fullName:'Ana',allowedPages:['facturas']},'users/jefe':{fullName:'Jefe',allowedPages:[P.PERMISSION]},'clientes/juan':{nombreCliente:'Juan',nombreTienda:'Tienda'},'facturas/f1':invoice});
  return{db,invoice,seller:create(db,()=>({username:'ana'}),()=>now),reviewer:create(db,()=>({username:'jefe'}),()=>now),advance:value=>now=value};
}

test('solicitar retiro no cambia factura ni inventario y evita duplicados',async()=>{
  const c=setup(),id=await c.seller.request('f1',0,'111','Error de IMEI');
  const stored=c.db.dump();assert.equal(stored['facturas/f1'].items.length,2);assert.equal(stored['Articulos_X_IMEI/stock1'],undefined);
  assert.equal(stored[`solicitudesRetiroItemFactura/${id}`].estado,'pendiente');
  await assert.rejects(c.seller.request('f1',0,'111','Duplicada'),/solicitud de retiro pendiente/);
});

test('aprobar retira solo el IMEI solicitado, recalcula y deja auditoría',async()=>{
  const c=setup(),id=await c.seller.request('f1',0,'111','Cliente entregó otro equipo');
  const request=c.db.dump()[`solicitudesRetiroItemFactura/${id}`];
  c.advance(new Date('2026-11-18T16:00:00Z'));await c.reviewer.decide(id,true,'Aprobado',request.facturaFirma);
  const stored=c.db.dump(),invoice=stored['facturas/f1'];
  assert.deepEqual(invoice.items.map(item=>item.imei),['222']);assert.equal(invoice.total,210);assert.equal(invoice.saldo,110);assert.equal(invoice.totalCordobas,7749);
  assert.deepEqual(stored['Articulos_X_IMEI/stock1'],{color:'azul',imei:'111',articleId:'a1',proveedorId:'prov1'});assert.equal(invoice.retirosItems[0].solicitudId,id);assert.equal(stored[`solicitudesRetiroItemFactura/${id}`].estado,'aprobada');
});

test('no permite autoaprobar ni aprobar si la factura cambió',async()=>{
  const own=setup();await own.db.doc('users/ana').update({allowedPages:['facturas',P.PERMISSION]});const ownId=await own.seller.request('f1',0,'111','Error');const ownReq=own.db.dump()[`solicitudesRetiroItemFactura/${ownId}`];
  await assert.rejects(own.seller.decide(ownId,true,'Aprobar',ownReq.facturaFirma),/propia/);
  const changed=setup(),id=await changed.seller.request('f1',0,'111','Error'),request=changed.db.dump()[`solicitudesRetiroItemFactura/${id}`];await changed.db.doc('facturas/f1').update({total:300});
  await assert.rejects(changed.reviewer.decide(id,true,'Aprobar',request.facturaFirma),/factura cambió/);assert.equal(changed.db.dump()['facturas/f1'].items.length,2);
});

test('rechazar o cancelar conserva la factura',async()=>{
  const rejected=setup(),id=await rejected.seller.request('f1',1,'222','Revisar'),request=rejected.db.dump()[`solicitudesRetiroItemFactura/${id}`];await rejected.reviewer.decide(id,false,'No procede',request.facturaFirma);assert.equal(rejected.db.dump()['facturas/f1'].items.length,2);
  const cancelled=setup(),cancelId=await cancelled.seller.request('f1',0,'111','Error');await cancelled.seller.cancel(cancelId);assert.equal(cancelled.db.dump()[`solicitudesRetiroItemFactura/${cancelId}`].estado,'cancelada');assert.equal(cancelled.db.dump()['facturas/f1'].items.length,2);
});
