const {test} = require('node:test');
const assert = require('node:assert/strict');
const P = require('../credit-policy.js');
const {create} = require('../credit-service.js');
const memoryFirestore = require('./memory-firestore.js');
const NOW = new Date('2026-10-21T18:00:00Z');
function setup() {
  let now = NOW;
  const db = memoryFirestore({
    'users/ana': {allowedPages:['facturas'],fullName:'Ana'},
    'users/luis': {allowedPages:['facturas'],fullName:'Luis'},
    'users/jefe': {allowedPages:['autorizacionescredito'],fullName:'Responsable'},
    'clientes/juan': {nombreCliente:'Juan',clienteCredito:true,diasCredito:15},
    'clientes/pedro': {nombreCliente:'Pedro',clienteCredito:true,diasCredito:15},
    'Articulos_X_IMEI/stock1': {imei:'111',articleId:'phone'},
    'Articulos_X_IMEI/stock2': {imei:'222',articleId:'phone'},
    'tasasCambio/historica': {fechaInicio:'2000-01-01',fechaFin:'2026-11-16',tasa:36.9,historica:true},
    'facturas/vencida': {clientId:'juan',paymentType:'Credito',anulada:false,saldo:100,total:200,fechaStr:'2026-10-01',diasCredito:15}
  });
  const seller = create(db, () => ({username:'ana'}), () => now);
  const other = create(db, () => ({username:'luis'}), () => now);
  const approver = create(db, () => ({username:'jefe'}), () => now);
  const draft = {clientId:'juan',route:'1',paymentType:'Credito',paymentMethod:'Crédito a 15 días',diasCredito:15,shipping:0,
    items:[{articleId:'phone',imei:'111',imeiDocId:'stock1',quantity:1,price:500,discount:0}]};
  return {db,seller,other,approver,draft,advance: value => now = value};
}
async function approve(ctx) {
  const id = await ctx.seller.request(ctx.draft,'Entrega acordada');
  await ctx.approver.decide(id,true,'Venta autorizada');
  const data = (await ctx.seller.get(id)).data();
  return {requestId:id,invoiceId:data.invoiceId,consecutivo:'test'};
}

test('vencimiento usa el día de Nicaragua, no horas ni zona del navegador', () => {
  assert.equal(P.day(new Date('2026-10-22T03:00:00Z')),'2026-10-21');
  assert.equal(P.remainingDays({fechaStr:'2026-10-01',diasCredito:20},NOW),0);
  assert.equal(P.remainingDays({fechaStr:'2026-10-01',diasCredito:19},NOW),-1);
  assert.equal(P.dueDay({fechaStr:'31/01/2024',paymentMethod:'Crédito a 30 días'}),'2024-03-01');
  assert.equal(P.dueDay({fecha:{seconds:Date.parse('2026-10-02T02:00:00Z')/1000},diasCredito:15}),'2026-10-16');
  assert.throws(() => P.dueDay({fechaStr:'2026-10-01'}),/Faltan/);
  assert.throws(() => P.dueDay({fechaVencimiento:'2026-02-30'}),/inválido/);
});
test('saldo respeta devoluciones y usa abonos solamente si falta el campo', () => {
  assert.equal(P.balance({total:100,saldo:20},[{amount:30}]),20);
  assert.equal(P.balance({total:100},[{amount:30}]),70);
  assert.equal(P.balance({total:100,saldo:0}),0);
  assert.throws(() => P.balance({total:100,saldo:'error'}));
});
test('mora excluye contado, anuladas y pagadas; soporta facturas históricas', async () => {
  const c=setup();
  await c.db.doc('facturas/cash').set({clientId:'juan',paymentType:'Efectivo',saldo:999});
  await c.db.doc('facturas/cancelled').set({clientId:'juan',paymentType:'Credito',anulada:true,saldo:999});
  await c.db.doc('facturas/paid').set({clientId:'juan',paymentType:'Credito',saldo:0});
  await c.db.doc('facturas/old').set({clientId:'juan',paymentType:'Credito',total:90,fechaStr:'01/10/2026',paymentMethod:'Crédito a 10 días'});
  await c.db.doc('facturas/old/abonos/a').set({amount:50});
  const result = await c.seller.debt('juan');
  assert.equal(result.facturas.length,2); assert.equal(result.total,140);
});
test('efectivo y transferencia se emiten sin consultar mora, incluso si falla esa consulta', async () => {
  for (const paymentType of ['Efectivo','Transferencia']) {
    const c=setup(); c.db.failDebt=true;
    const result=await c.seller.issue({...c.draft,paymentType,paymentMethod:paymentType},{invoiceId:'cash',consecutivo:'cash'});
    assert.equal(result.invoice.paymentType,paymentType);
    assert.equal(result.invoice.autorizacionId,undefined);
    assert.equal(c.db.dump()['Articulos_X_IMEI/stock1'],undefined);
  }
});
test('crédito sin mora emite sin autorización y guarda vencimiento', async () => {
  const c=setup();
  const result=await c.seller.issue({...c.draft,clientId:'pedro'},{invoiceId:'clean',consecutivo:'clean'});
  assert.equal(result.invoice.fechaVencimiento,'2026-11-05');
  assert.equal(result.invoice.tipoCambio,36.9);
  assert.equal(result.invoice.tipoCambioId,'historica');
  assert.equal(result.invoice.totalCordobas,18450);
});
test('sin tasa vigente no se emite la factura ni se descuenta el inventario', async () => {
  const c=setup();
  await c.db.doc('tasasCambio/historica').delete();
  await assert.rejects(c.seller.issue({...c.draft,clientId:'pedro'},{invoiceId:'sin-tasa',consecutivo:'sin-tasa'}),/No existe una tasa/);
  assert.ok(c.db.dump()['Articulos_X_IMEI/stock1']);
  assert.equal(c.db.dump()['facturas/sin-tasa'],undefined);
});
test('crédito con mora o deuda no verificable queda bloqueado sin descontar inventario', async () => {
  const c=setup();
  await assert.rejects(c.seller.issue(c.draft,{invoiceId:'blocked',consecutivo:'x'}),/vencidas/);
  c.db.failDebt=true;
  await assert.rejects(c.seller.issue(c.draft,{invoiceId:'blocked',consecutivo:'x'}),/conexión/);
  assert.ok(c.db.dump()['Articulos_X_IMEI/stock1']); assert.equal(c.db.dump()['facturas/blocked'],undefined);
});
test('solicitar y aprobar no emite ni descuenta inventario; tampoco permite autoaprobar', async () => {
  const c=setup();
  const id=await c.seller.request(c.draft,'Motivo');
  await c.db.doc('users/ana').update({allowedPages:['facturas','autorizacionescredito']});
  await assert.rejects(c.seller.decide(id,true,'Yo misma'),/propia/);
  await c.approver.decide(id,true,'Revisada');
  assert.ok(c.db.dump()['Articulos_X_IMEI/stock1']);
  assert.equal(Object.keys(c.db.dump()).filter(k=>/^facturas\/[^/]+$/.test(k)).length,1);
});
test('cada vendedor ve solo sus solicitudes y no duplica pendientes para el mismo cliente', async () => {
  const c=setup();
  const ownId=await c.seller.request(c.draft,'Primera solicitud');
  await assert.rejects(c.seller.request({...c.draft,shipping:10},'Duplicada'),/solicitud pendiente para este cliente/);
  const otherId=await c.other.request(c.draft,'Solicitud de otro vendedor');
  const mine=await c.seller.listMine();
  assert.deepEqual(mine.docs.map(doc=>doc.id),[ownId]);
  assert.notEqual(otherId,ownId);
  await c.approver.decide(ownId,true,'Aprobada');
  const nextId=await c.seller.request({...c.draft,shipping:10},'Nueva solicitud después de resolver');
  assert.notEqual(nextId,ownId);
});
test('autorización exige mismo cliente, vendedor, productos, importes y plazo', async () => {
  const c=setup(), options=await approve(c);
  await c.db.doc('facturas/pedro').set({...c.db.dump()['facturas/vencida'],clientId:'pedro'});
  for (const draft of [{...c.draft,clientId:'pedro'}, {...c.draft,shipping:5}, {...c.draft,route:'2'},
    {...c.draft,items:[{...c.draft.items[0],price:600}]}, {...c.draft,items:[{...c.draft.items[0],imei:'222',imeiDocId:'stock2'}]}]) {
    await assert.rejects(c.seller.issue(draft,options));
  }
  await assert.rejects(c.other.issue(c.draft,options),/vendedor/);
  assert.ok(c.db.dump()['Articulos_X_IMEI/stock1']);
});
test('aprobación se consume junto con factura e inventario; reintento es idempotente', async () => {
  const c=setup(), options=await approve(c);
  const results=await Promise.all([c.seller.issue(c.draft,options),c.seller.issue(c.draft,options)]);
  assert.equal(results[0].id,results[1].id);
  assert.equal(c.db.dump()['autorizacionesFacturacion/'+options.requestId].estado,'utilizada');
  assert.equal(c.db.dump()['facturas/'+options.invoiceId].autorizacionId,options.requestId);
  assert.equal(c.db.dump()['Articulos_X_IMEI/stock1'],undefined);
  await assert.rejects(c.seller.issue(c.draft,{...options,invoiceId:'another'}));
});
test('aprobación vencida, rechazada o cancelada no permite emitir', async () => {
  for (const state of ['vencida','rechazada','cancelada']) {
    const c=setup();
    const id=await c.seller.request(c.draft,'Motivo');
    if (state==='rechazada') await c.approver.decide(id,false,'No procede');
    else if (state==='cancelada') await c.seller.cancel(id);
    else { await c.approver.decide(id,true,'Sí'); c.advance(new Date('2026-10-22T18:00:00Z')); }
    const data=(await c.seller.get(id)).data();
    await assert.rejects(c.seller.issue(c.draft,{requestId:id,invoiceId:data.invoiceId,consecutivo:'x'}));
    assert.ok(c.db.dump()['Articulos_X_IMEI/stock1']);
  }
});
test('pago de deuda permite emisión normal y cierra solicitud sin consumir excepción', async () => {
  const c=setup(), options=await approve(c);
  await c.db.doc('facturas/vencida').update({saldo:0});
  const result=await c.seller.issue(c.draft,options);
  assert.equal(result.invoice.autorizacionId,undefined);
  assert.equal(c.db.dump()['autorizacionesFacturacion/'+options.requestId].estado,'cancelada');
});
test('retiro de permisos y falta de inventario impiden aprobación o emisión', async () => {
  const c=setup(), options=await approve(c);
  await c.db.doc('Articulos_X_IMEI/stock1').delete();
  await assert.rejects(c.seller.issue(c.draft,options),/disponible/);
  assert.equal(c.db.dump()['autorizacionesFacturacion/'+options.requestId].estado,'aprobada');
  await c.db.doc('users/ana').update({allowedPages:[]});
  await assert.rejects(c.seller.issue(c.draft,options),/permiso/);
  await c.db.doc('users/jefe').update({allowedPages:[]});
  await assert.rejects(c.approver.decide(options.requestId,true,'Sí'),/permiso/);
});
test('dos decisiones simultáneas no sobrescriben una decisión ya guardada', async () => {
  const c=setup(), id=await c.seller.request(c.draft,'Motivo');
  const result=await Promise.allSettled([c.approver.decide(id,true,'Sí'),c.approver.decide(id,false,'No')]);
  assert.equal(result.filter(r=>r.status==='fulfilled').length,1);
});
test('datos históricos incompletos bloquean crédito sin asumir que el cliente está al día', async () => {
  const c=setup(); await c.db.doc('facturas/vencida').update({diasCredito:null,fechaStr:null});
  await assert.rejects(c.seller.debt('juan'),/histórica/);
});
