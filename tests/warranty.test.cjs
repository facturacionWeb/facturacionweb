const {test}=require('node:test');
const assert=require('node:assert/strict');
const P=require('../warranty-policy.js');
const WarrantyService=require('../warranty-service.js');
const memoryFirestore=require('./memory-firestore.js');

function setup(){
  let now=new Date('2026-11-17T15:00:00Z');
  const db=memoryFirestore({
    'users/ana':{fullName:'Ana Vendedora',allowedPages:[P.PERMISSION]},
    'users/sinpermiso':{fullName:'Sin permiso',allowedPages:[]},
    'clientes/juan':{nombreCliente:'Juan Pérez',nombreTienda:'Tienda Juan',telefono:'88887777'}
  });
  const service=WarrantyService.create(db,{getSession:()=>({username:'ana'}),clock:()=>now});
  return{db,service,advance:value=>now=value};
}
const input={clientId:'juan',cedula:'001-010190-0001A',imei:'111',fechaCompra:'2026-11-01',
  fallaReportada:'No enciende',contrasenaEquipo:'1234',icloudUsuario:'juan@icloud.com',icloudContrasena:'clave'};

test('garantía recorre todos los estados y conserva responsables y fechas',async()=>{
  const c=setup();
  const created=await c.service.create(input);
  assert.equal(created.estado,P.STATES.RECEIVED);
  assert.equal(created.cliente.nombre,'Juan Pérez');
  assert.equal(created.cedula,input.cedula);
  assert.equal(created.historial[0].usuario.username,'ana');

  c.advance(new Date('2026-11-18T15:00:00Z'));
  const workshop=await c.service.sendToWorkshop(created.id,{nombre:'Taller Central',ordenServicio:'OS-100'});
  assert.equal(workshop.estado,P.STATES.WORKSHOP);
  c.advance(new Date('2026-11-19T15:00:00Z'));
  const ready=await c.service.resolve(created.id,{tipo:'reparado',observacion:'Se cambió batería'});
  assert.equal(ready.estado,P.STATES.READY);
  c.advance(new Date('2026-11-20T15:00:00Z'));
  const delivered=await c.service.deliver(created.id);
  assert.equal(delivered.estado,P.STATES.DELIVERED);
  assert.deepEqual(delivered.historial.map(row=>row.estado),[P.STATES.RECEIVED,P.STATES.WORKSHOP,P.STATES.READY,P.STATES.DELIVERED]);
  assert.ok(delivered.historial.every(row=>row.usuario.username==='ana'&&row.fecha instanceof Date));
});

test('no permite saltar estados ni registrar dos garantías abiertas para el mismo IMEI',async()=>{
  const c=setup();
  const created=await c.service.create(input);
  await assert.rejects(c.service.resolve(created.id,{tipo:'reparado'}),/estado En taller/);
  await assert.rejects(c.service.create(input),/garantía abierta/);
});

test('resolución exige los datos condicionales',()=>{
  assert.throws(()=>P.resolutionInput({tipo:'cambiado'}),/IMEI del teléfono nuevo/);
  assert.throws(()=>P.resolutionInput({tipo:'nota_credito'}),/número de nota de crédito/);
  assert.equal(P.resolutionInput({tipo:'cambiado',nuevoImei:'222'}).nuevoImei,'222');
  assert.equal(P.resolutionInput({tipo:'nota_credito',numeroNotaCredito:'NC-1'}).numeroNotaCredito,'NC-1');
});
