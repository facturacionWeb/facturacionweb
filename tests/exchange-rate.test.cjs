const { test } = require('node:test');
const assert = require('node:assert/strict');
const P = require('../exchange-rate-policy.js');
const { create } = require('../exchange-rate-service.js');
const memoryFirestore = require('./memory-firestore.js');

test('encuentra la tasa en ambas fechas límite y calcula el equivalente', () => {
  const ranges = [{ id:'history', fechaInicio:'2000-01-01', fechaFin:'2026-11-16', tasa:36.9 }];
  assert.equal(P.findForDay(ranges,'2000-01-01').tasa,36.9);
  assert.equal(P.findForDay(ranges,'2026-11-16').id,'history');
  assert.equal(P.cordobas(12.34,36.9),455.35);
});

test('rechaza días sin tasa, rangos inválidos y rangos superpuestos', () => {
  const range = { fechaInicio:'2026-11-16', fechaFin:'2026-11-16', tasa:36.9 };
  assert.throws(() => P.findForDay([range],'2026-11-17'),/No existe/);
  assert.throws(() => P.range({ fechaInicio:'2026-11-18', fechaFin:'2026-11-17', tasa:36.9 }),/posterior/);
  assert.equal(P.overlaps(range,{ fechaInicio:'2026-11-16',fechaFin:'2026-11-20',tasa:37 }),true);
  assert.throws(() => P.findForDay([range,{...range,tasa:37}],'2026-11-16'),/más de una/);
});

test('administrador crea tasas sin cruces y un usuario sin permiso no puede hacerlo', async () => {
  const db = memoryFirestore({
    'users/admin': { fullName:'Admin', allowedPages:['tasascambio'] },
    'users/seller': { fullName:'Seller', allowedPages:['facturas'] },
    'tasasCambio/history': { fechaInicio:'2000-01-01', fechaFin:'2026-11-16', tasa:36.9, historica:true }
  });
  const admin = create(db,()=>({username:'admin'}),()=>new Date('2026-11-16T12:00:00Z'));
  const seller = create(db,()=>({username:'seller'}));
  const id = await admin.save({fechaInicio:'2026-11-17',fechaFin:'2026-11-17',tasa:37});
  assert.ok(id);
  await assert.rejects(admin.save({fechaInicio:'2026-11-16',fechaFin:'2026-11-18',tasa:38}),/cruza/);
  await assert.rejects(seller.save({fechaInicio:'2026-11-18',fechaFin:'2026-11-18',tasa:38}),/permiso/);
  assert.equal((await admin.list()).length,2);
});
