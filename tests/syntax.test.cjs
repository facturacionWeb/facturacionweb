const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const root = path.resolve(__dirname,'..');
for (const name of ['facturas.html','abonar.html','clientes.html','invoices.html','tasascambio.html','usuarios.html','index.html','reporteestadoscuenta.html','autorizacionescredito.html','autorizacionesanulacion.html','autorizacionesdescuentos.html']) {
  test(`${name}: scripts y recursos locales válidos`, () => {
    const html=fs.readFileSync(path.join(root,name),'utf8');
    const scripts=[...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
    for (const [,attrs,body] of scripts) {
      const src=attrs.match(/\bsrc=["']([^"']+)["']/)?.[1];
      if (src) {
        if (!src.startsWith('./')) continue;
        assert.ok(fs.existsSync(path.join(root,src)),`${name}: falta ${src}`);
        continue;
      }
      const result=spawnSync(process.execPath,['--check','--input-type=module'],{input:body,encoding:'utf8'});
      assert.equal(result.status,0,result.stderr);
    }
  });
}
for (const name of ['credit-policy.js','credit-service.js','billing-credit.js','credit-review.js','invoice-void-policy.js','invoice-void-service.js','billing-void.js','invoice-void-review.js','discount-policy.js','discount-service.js','billing-discount.js','discount-review.js','invoice-draft-store.js','billing-draft.js','exchange-rate-policy.js','exchange-rate-service.js','exchange-rate-display.js','auth.js']) {
  test(`${name}: sintaxis válida`, () => {
    const result=spawnSync(process.execPath,['--check','--input-type=module'],{input:fs.readFileSync(path.join(root,name),'utf8'),encoding:'utf8'});
    assert.equal(result.status,0,result.stderr);
  });
}
test('autorizacionescredito.html: la lógica funciona al abrirse con file://', () => {
  const html=fs.readFileSync(path.join(root,'autorizacionescredito.html'),'utf8');
  assert.match(html,/<script src=["']\.\/credit-review\.js["']><\/script>/);
  assert.doesNotMatch(html,/<script type=["']module["'] src=["']\.\/credit-review\.js["']/);
});
test('autorizacionesanulacion.html: la lógica funciona al abrirse con file://', () => {
  const html=fs.readFileSync(path.join(root,'autorizacionesanulacion.html'),'utf8');
  assert.match(html,/<script src=["']\.\/invoice-void-review\.js["']><\/script>/);
  assert.doesNotMatch(html,/<script type=["']module["'] src=["']\.\/invoice-void-review\.js["']/);
});
test('autorizacionesdescuentos.html: la lógica funciona al abrirse con file://', () => {
  const html=fs.readFileSync(path.join(root,'autorizacionesdescuentos.html'),'utf8');
  assert.match(html,/<script src=["']\.\/discount-review\.js["']><\/script>/);
  assert.doesNotMatch(html,/<script type=["']module["'] src=["']\.\/discount-review\.js["']/);
});
test('abonar.html: los abonos usan dólares y el equivalente de factura usa córdobas', () => {
  const html=fs.readFileSync(path.join(root,'abonar.html'),'utf8');
  assert.match(html,/Monto a Abonar \(\$\)/);
  assert.match(html,/Equivalente en córdobas \(C\$/);
  assert.match(html,/Equivalente abonado en córdobas/);
  assert.match(html,/Equivalente total en córdobas/);
  assert.match(html,/tipoCambio: appliedExchange\.tasa/);
  assert.match(html,/montoCordobas: ExchangeRatePolicy\.cordobas/);
});
test('reporteestadoscuenta.html: permite ocultar pagadas y comparte saldos en dólares y córdobas', () => {
  const html=fs.readFileSync(path.join(root,'reporteestadoscuenta.html'),'utf8');
  assert.match(html,/doc\.data\(\)\.paymentType === "Credito" && doc\.data\(\)\.anulada !== true/);
  assert.match(html,/id="showPaidInvoices"[^>]*checked/);
  assert.match(html,/filter\(row=>showPaid \|\| !row\.isPaid\)/);
  assert.match(html,/showPaidInvoices'\)\.onchange=renderStatementRows/);
  assert.match(html,/exchangeRateDisplay\.resolveInvoice\(inv\)/);
  assert.match(html,/id="totalDebtUsd"/);
  assert.match(html,/id="totalDebtCordobas"/);
  assert.match(html,/shareStatementByWhatsapp/);
  assert.match(html,/html2canvas\(report/);
});
test('usuarios.html: presenta los permisos en una tabla agrupada sin cambiar sus valores', () => {
  const html=fs.readFileSync(path.join(root,'usuarios.html'),'utf8');
  assert.match(html,/class="permissions-table"/);
  for (const group of ['Administración','Operaciones','Autorizaciones','Reportes']) {
    assert.match(html,new RegExp(`group:'${group}'`));
  }
  assert.match(html,/input id="permission-\$\{page\.key\}" type="checkbox" value="\$\{page\.key\}"/);
  assert.match(html,/querySelectorAll\('#pageList input:checked'\)/);
});
test('facturas.html: los documentos impresos se identifican como órdenes de despacho', () => {
  const html=fs.readFileSync(path.join(root,'facturas.html'),'utf8');
  assert.match(html,/Orden de despacho - \$\{invoiceId\}/);
  assert.match(html,/<title>Imprimir Orden de despacho<\/title>/);
  assert.match(html,/\[C\]<b>Orden de despacho<\/b>/);
  assert.match(html,/orden-de-despacho-\$\{consecutivo \|\| invoiceId\}\.png/);
});
test('facturas.html: no conserva el flujo de abonos retirado de la interfaz', () => {
  const html=fs.readFileSync(path.join(root,'facturas.html'),'utf8');
  for (const obsoleteName of [
    'loadCreditInvoicesForAbonos','updateAbonoAmount','registerAbono',
    'showAbonoReceipt','printAbonoReceipt','cancelAbono','abonoClientSelect',
    'abonoInvoiceSelect','abonoReceiptContainer'
  ]) assert.doesNotMatch(html,new RegExp(obsoleteName));
});
