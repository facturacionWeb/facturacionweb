const {test}=require('node:test');
const assert=require('node:assert/strict');
const P=require('../discount-policy.js');
const {create}=require('../discount-service.js');
const memoryFirestore=require('./memory-firestore.js');
const NOW=new Date('2026-11-16T18:00:00Z');

function setup(){let now=NOW;const db=memoryFirestore({'users/ana':{allowedPages:['facturas'],fullName:'Ana'},'users/luis':{allowedPages:['facturas'],fullName:'Luis'},'users/jefe':{allowedPages:['autorizacionesdescuentos'],fullName:'Jefe'}});const sale={clientId:'juan',route:'1',paymentType:'Efectivo',paymentMethod:'Efectivo',diasCredito:0,shipping:0,items:[
  {articleId:'phone',brand:'Marca',model:'Teléfono',imei:'111',imeiDocId:'s1',quantity:1,price:450,listPrice:500,discount:0},
  {articleId:'phone',brand:'Marca',model:'Teléfono',imei:'222',imeiDocId:'s2',quantity:1,price:450,listPrice:500,discount:0}
]};return{db,sale,seller:create(db,()=>({username:'ana'}),()=>now),other:create(db,()=>({username:'luis'}),()=>now),reviewer:create(db,()=>({username:'jefe'}),()=>now),advance:value=>now=value};}

test('descuento se agrupa por artículo y aplica a todos sus IMEI',()=>{const c=setup(),changes=P.changes(c.sale);assert.equal(changes.length,1);assert.equal(changes[0].quantity,2);assert.equal(changes[0].requestedPrice,450);assert.equal(changes[0].totalSavings,100);assert.throws(()=>P.changes({...c.sale,items:[c.sale.items[0],{...c.sale.items[1],price:440}]}),/mismo precio/);});

test('una solicitud reúne aumentos y descuentos de la misma venta',async()=>{
  const {sale,seller,db}=setup();
  const increased={...sale.items[1],articleId:'other',price:550};
  const unchanged=sale.items.map(item=>({...item,price:500}));
  assert.throws(()=>P.changes({...sale,items:unchanged}),/No hay cambios de precio/);
  const mixed={...sale,items:[sale.items[0],increased]};
  const id=await seller.request(mixed,'Promoción','Juan');
  const request=db.dump()['solicitudesDescuentoFactura/'+id];
  assert.deepEqual(request.cambios.map(row=>[row.articleId,row.totalSavings]),[['phone',50],['other',-50]]);
  assert.equal(request.venta.items[1].price,550);
  assert.notEqual(request.ventaFirma,P.signature({...mixed,items:[sale.items[0],{...increased,price:560}]}));
});

test('autoriza un aumento puntual y conserva la compatibilidad con descuentos anteriores',async()=>{
  const {sale,seller,reviewer,db}=setup();
  const increased={...sale,items:sale.items.map(item=>({...item,price:550}))};
  const signature=P.signature(increased);
  const id=await seller.request(increased,'Precio acordado','Juan');
  const ref=db.doc('solicitudesDescuentoFactura/'+id);
  const request=(await ref.get()).data();
  assert.equal(request.cambios[0].quantity,2);
  assert.deepEqual(request.cambios.map(row=>row.requestedPrice),[550]);
  assert.equal(P.requiresNewApproval({...request,version:1,venta:sale}),false);
  await ref.update({version:1});
  await assert.rejects(reviewer.decide(id,true,'Autorizado',signature),/nueva solicitud/);
  await ref.update({version:2});
  await reviewer.decide(id,true,'Autorizado',signature);
  await assert.rejects(seller.consume(id,P.signature({...increased,shipping:5})),/cambió/);
  await seller.consume(id,signature);
  await assert.rejects(seller.consume(id,signature),/vigente/);
});

test('un vendedor no duplica solicitudes pendientes para el mismo cliente y solo ve las propias',async()=>{const c=setup();const id=await c.seller.request(c.sale,'Promoción','Juan');await assert.rejects(c.seller.request({...c.sale,shipping:10},'Otra','Juan'),/pendiente para este cliente/);const otherId=await c.other.request(c.sale,'Otra persona','Juan');assert.notEqual(id,otherId);const mine=await c.seller.listMine();assert.deepEqual(mine.docs.map(doc=>doc.id),[id]);});

test('solicitante no puede autoaprobar y rechazo no autoriza precios',async()=>{const c=setup();await c.db.doc('users/ana').update({allowedPages:['facturas','autorizacionesdescuentos']});const id=await c.seller.request(c.sale,'Promoción','Juan');const sig=P.signature(c.sale);await assert.rejects(c.seller.decide(id,true,'Sí',sig),/propia/);await c.reviewer.decide(id,false,'No procede',sig);assert.equal(c.db.dump()['solicitudesDescuentoFactura/'+id].estado,'rechazada');await assert.rejects(c.seller.consume(id,sig),/vigente/);});

test('aprobación dura 24 horas, coincide con la venta y se utiliza una vez',async()=>{const c=setup();const id=await c.seller.request(c.sale,'Promoción','Juan'),sig=P.signature(c.sale);await c.reviewer.decide(id,true,'Aprobado',sig);await assert.rejects(c.seller.consume(id,P.signature({...c.sale,shipping:5})),/cambió/);await c.seller.consume(id,sig);assert.equal(c.db.dump()['solicitudesDescuentoFactura/'+id].estado,'utilizada');await assert.rejects(c.seller.consume(id,sig),/vigente/);
  const c2=setup(),id2=await c2.seller.request(c2.sale,'Promoción','Juan'),sig2=P.signature(c2.sale);await c2.reviewer.decide(id2,true,'Aprobado',sig2);c2.advance(new Date('2026-11-17T18:00:00Z'));await assert.rejects(c2.seller.consume(id2,sig2),/vigente/);});

test('solicitante puede cancelar una solicitud pendiente o aprobada',async()=>{const c=setup();const id=await c.seller.request(c.sale,'Promoción','Juan');await c.seller.cancel(id);assert.equal(c.db.dump()['solicitudesDescuentoFactura/'+id].estado,'cancelada');const id2=await c.seller.request(c.sale,'Promoción','Juan');await c.reviewer.decide(id2,true,'Sí',P.signature(c.sale));await c.seller.cancel(id2);assert.equal(c.db.dump()['solicitudesDescuentoFactura/'+id2].estado,'cancelada');});
