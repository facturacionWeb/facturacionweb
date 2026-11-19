const {test}=require('node:test');
const assert=require('node:assert/strict');
const P=require('../route-transfer-policy.js');
const {create}=require('../route-transfer-service.js');
const memoryFirestore=require('./memory-firestore.js');

function seed(){
  return {
    'users/emisor':{fullName:'Emisor',userLocation:'1',allowedPages:[P.PERMISSION,P.GENERATE_PERMISSION]},
    'users/receptor':{fullName:'Receptor',userLocation:'2',allowedPages:[P.PERMISSION]},
    'users/otra':{fullName:'Otra ruta',userLocation:'3',allowedPages:[P.PERMISSION]},
    'Articulos/a1':{marca:'Marca',modelo:'Modelo'},
    'Articulos_X_IMEI/i1':{imei:'111',articleId:'a1'},
    'Articulos_X_IMEI/i2':{imei:'222',articleId:'a1'},
    'Articulos_X_IMEI_X_Ruta/i1':{ID:'i1',IMEI:'111',Ruta:'1'}
  };
}

test('genera la hoja sin mover el IMEI y lo cambia de ruta únicamente al recibirlo',async()=>{
  const db=memoryFirestore(seed());
  const sender=create(db,()=>({username:'emisor'}),()=>new Date('2026-11-17T15:00:00Z'));
  const receiver=create(db,()=>({username:'receptor'}),()=>new Date('2026-11-17T15:10:00Z'));
  const item=await sender.inspectImei('111');
  const id=await sender.createTransfer('2',[item]);
  let stored=db.dump();
  assert.equal(stored['Articulos_X_IMEI_X_Ruta/i1'].Ruta,'1');
  assert.equal(stored[`transferenciasRuta/${id}`].estado,'pendiente');
  assert.equal(stored['transferenciasRutaPendientes/i1'].transferenciaId,id);
  assert.equal((await receiver.listVisible()).length,1);
  await receiver.acceptItem(id,'111');
  stored=db.dump();
  assert.equal(stored['Articulos_X_IMEI_X_Ruta/i1'].Ruta,'2');
  assert.equal(stored[`transferenciasRuta/${id}`].estado,'recibida');
  assert.equal(stored[`transferenciasRuta/${id}`].recibidosCount,1);
  assert.equal(stored['transferenciasRutaPendientes/i1'],undefined);
});

test('una ruta distinta no puede recibir y el emisor puede cancelar antes de iniciar',async()=>{
  const db=memoryFirestore(seed());
  const sender=create(db,()=>({username:'emisor'}));
  const other=create(db,()=>({username:'otra'}));
  const item=await sender.inspectImei('111');
  const id=await sender.createTransfer('2',[item]);
  await assert.rejects(other.acceptItem(id,'111'),/otra ruta/);
  await sender.cancelTransfer(id);
  const stored=db.dump();
  assert.equal(stored[`transferenciasRuta/${id}`].estado,'cancelada');
  assert.equal(stored['Articulos_X_IMEI_X_Ruta/i1'].Ruta,'1');
  assert.equal(stored['transferenciasRutaPendientes/i1'],undefined);
});

test('acepta IMEI de distintas ubicaciones y evita duplicarlos en otra hoja',async()=>{
  const db=memoryFirestore(seed());
  const sender=create(db,()=>({username:'emisor'}));
  const routed=await sender.inspectImei('111');
  const unassigned=await sender.inspectImei('222');
  const id=await sender.createTransfer('2',[routed,unassigned]);
  const stored=db.dump();
  assert.equal(stored[`transferenciasRuta/${id}`].origen,'VARIOS');
  assert.deepEqual(stored[`transferenciasRuta/${id}`].items.map(item=>item.rutaAnterior),['1','SIN RUTA']);
  await assert.rejects(sender.inspectImei('111'),/otra transferencia pendiente/);
});

test('el permiso de recepción no permite generar una transferencia',async()=>{
  const db=memoryFirestore(seed());
  const receiver=create(db,()=>({username:'receptor'}));
  await assert.rejects(receiver.inspectImei('111'),/permiso para generar/);
  assert.deepEqual(await receiver.listVisible(),[]);
});
