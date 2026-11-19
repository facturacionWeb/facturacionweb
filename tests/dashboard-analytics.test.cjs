const { test } = require('node:test');
const assert = require('node:assert/strict');
const Analytics = require('../dashboard-analytics.js');

test('facturación por cliente agrupa semana, mes y año y excluye anuladas', () => {
  const invoices = [
    { clientId:'juan', fecha:new Date(2026,0,6), total:100, anulada:false },
    { clientId:'juan', fecha:new Date(2026,0,8), total:150, anulada:false },
    { clientId:'juan', fecha:new Date(2026,1,3), total:200, anulada:false },
    { clientId:'juan', fecha:new Date(2026,1,4), total:80, anulada:true },
    { clientId:'maria', fecha:new Date(2026,0,8), total:500, anulada:false },
    { clientId:'juan', fecha:new Date(2025,11,31), total:900, anulada:false }
  ];
  const result = Analytics.clientBillingTotals(invoices, 'juan', 2026);
  assert.equal(result.annual, 450);
  assert.equal(result.months[0].total, 250);
  assert.equal(result.months[1].total, 200);
  assert.equal(result.weeks.find(week => week.start.getDate() === 5 && week.start.getMonth() === 0).total, 250);
});

test('teléfonos por marca cuenta cada IMEI y admite registros históricos por cantidad', () => {
  const invoices = [
    { fecha:'2026-03-01', anulada:false, items:[
      { brand:'Samsung', imei:'111', quantity:4 },
      { marca:'samsung', imei:'222', quantity:1 },
      { brand:'Apple', quantity:2 }
    ] },
    { fecha:'2026-03-02', anulada:true, items:[{ brand:'Samsung', imei:'333', quantity:1 }] },
    { fecha:'2025-03-02', anulada:false, items:[{ brand:'Samsung', imei:'444', quantity:1 }] }
  ];
  const totals = Analytics.brandPhoneTotals(invoices, 2026);
  assert.deepEqual(totals.map(row => [row.brand.toLowerCase(), row.units]), [['apple',2],['samsung',2]]);
});
