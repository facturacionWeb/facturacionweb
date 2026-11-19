const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const root = path.resolve(__dirname,'..');
for (const name of ['facturas.html','abonar.html','clientes.html','invoices.html','tasascambio.html','usuarios.html','index.html','dashboard.html','garantias.html','notascredito.html','reporteestadoscuenta.html','reportecortesruta.html','reporteauditoria.html','autorizacionescredito.html','autorizacionesanulacion.html','autorizacionesretiroitems.html','autorizacionesdescuentos.html','autorizacionescortesruta.html']) {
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
for (const name of ['audit-service.js','credit-policy.js','credit-service.js','billing-credit.js','credit-review.js','invoice-void-policy.js','invoice-void-service.js','billing-void.js','invoice-void-review.js','invoice-item-removal-policy.js','invoice-item-removal-service.js','billing-item-removal.js','invoice-item-removal-review.js','discount-policy.js','discount-service.js','billing-discount.js','discount-review.js','invoice-draft-store.js','billing-draft.js','exchange-rate-policy.js','exchange-rate-service.js','exchange-rate-display.js','route-cut-policy.js','route-cut-service.js','route-cut-authorization-service.js','route-cut-authorization-review.js','route-transfer-policy.js','route-transfer-service.js','dashboard-analytics.js','warranty-policy.js','warranty-service.js','warranty-page.js','auth.js']) {
  test(`${name}: sintaxis válida`, () => {
    const result=spawnSync(process.execPath,['--check','--input-type=module'],{input:fs.readFileSync(path.join(root,name),'utf8'),encoding:'utf8'});
    assert.equal(result.status,0,result.stderr);
  });
}
test('auditoría: registra operaciones sin alterar el resultado de los flujos',async()=>{
  const users=fs.readFileSync(path.join(root,'usuarios.html'),'utf8');
  const index=fs.readFileSync(path.join(root,'index.html'),'utf8');
  const report=fs.readFileSync(path.join(root,'reporteauditoria.html'),'utf8');
  const audit=require(path.join(root,'audit-service.js'));
  const event=audit.createEvent([
    {operation:'set',path:'facturas/F-100',data:{consecutivo:'F-100',total:25}},
    {operation:'set',path:'facturas/F-100/abonos/A-1',data:{monto:5,password:'no-conservar'}}
  ],{actor:{username:'vendedor',fullName:'Usuario Vendedor'},page:'facturas.html',operationId:'op-1'});
  assert.equal(event.accion,'FACTURA_CREADA');
  assert.equal(event.usuarioUsername,'vendedor');
  assert.equal(event.cantidadEfectos,2);
  assert.equal(event.efectos[1].datos.password,'[dato protegido]');
  class FakeDocumentReference{
    constructor(firestore,path){this.firestore=firestore;this.path=path}
    async set(data){if(this.path.startsWith('auditoriaSistema/')&&this.firestore.rejectAudit)throw new Error('auditoría no disponible');this.firestore.writes.push({path:this.path,data});return'resultado-original'}
    async update(data){this.firestore.writes.push({path:this.path,data});return'actualizado'}
    async delete(){this.firestore.writes.push({path:this.path});return'eliminado'}
  }
  class FakeFirestore{
    constructor(){this.writes=[];this.rejectAudit=false}
    collection(name){return{doc:()=>new FakeDocumentReference(this,`${name}/audit-id`)}}
  }
  function firestore(){}
  firestore.DocumentReference=FakeDocumentReference;
  firestore.FieldValue={serverTimestamp:()=>({serverTimestamp:true})};
  assert.equal(audit.install({firestore}),true);
  const fakeDb=new FakeFirestore(),businessRef=new FakeDocumentReference(fakeDb,'clientes/C-1');
  assert.equal(await businessRef.set({nombre:'Cliente'}),'resultado-original');
  assert.equal(fakeDb.writes.length,2);
  assert.equal(fakeDb.writes[1].path,'auditoriaSistema/audit-id');
  fakeDb.rejectAudit=true;
  const originalWarn=console.warn;console.warn=()=>{};
  try{assert.equal(await businessRef.update({telefono:'555'}),'actualizado')}finally{console.warn=originalWarn}
  assert.equal(fakeDb.writes.filter(row=>row.path==='clientes/C-1').length,2);
  assert.match(users,/key:'reporteauditoria',label:'Auditoría del sistema'/);
  assert.match(index,/data-page="reporteauditoria"[^>]*reporteauditoria\.html/);
  assert.match(report,/allowedPages\?\.includes\('reporteauditoria'\)/);
  assert.doesNotMatch(report,/<script type="module">/);
  assert.match(report,/collection\('auditoriaSistema'\)/);
  assert.match(report,/orderBy\('fecha','desc'\)/);
  for(const page of ['facturas.html','abonar.html','clientes.html','articulos.html','proveedores.html','usuarios.html','notascredito.html','garantias.html','tasascambio.html','cargamasivaimei.html','reportearticulosxruta.html','index.html','autorizacionescredito.html','autorizacionesanulacion.html','autorizacionesretiroitems.html','autorizacionesdescuentos.html','autorizacionescortesruta.html']){
    assert.match(fs.readFileSync(path.join(root,page),'utf8'),/src="\.\/audit-service\.js"/,`${page}: auditoría no instalada`);
  }
});
test('retiro de items: usa solicitud y permiso independiente sin retiro directo',()=>{
  const invoices=fs.readFileSync(path.join(root,'facturas.html'),'utf8');
  const users=fs.readFileSync(path.join(root,'usuarios.html'),'utf8');
  const index=fs.readFileSync(path.join(root,'index.html'),'utf8');
  const review=fs.readFileSync(path.join(root,'autorizacionesretiroitems.html'),'utf8');
  assert.match(invoices,/request-invoice-item-removal-btn/);
  assert.match(invoices,/billing-item-removal\.js/);
  assert.match(invoices,/Mis solicitudes de retiro de items/);
  assert.doesNotMatch(invoices,/function removeItemFromInvoice/);
  assert.doesNotMatch(invoices,/remove-invoice-item-btn/);
  assert.match(users,/key:'autorizacionesretiroitems',label:'Autorizar retiro de items de facturas'/);
  assert.match(index,/data-page="autorizacionesretiroitems"[^>]*autorizacionesretiroitems\.html/);
  assert.match(review,/invoice-item-removal-review\.js/);
  assert.match(review,/Aprobar retiro/);
});
test('garantías: página, permiso y acceso desde el menú están integrados',()=>{
  const html=fs.readFileSync(path.join(root,'garantias.html'),'utf8');
  const users=fs.readFileSync(path.join(root,'usuarios.html'),'utf8');
  const index=fs.readFileSync(path.join(root,'index.html'),'utf8');
  assert.match(html,/allowedPages\?\.includes\('garantias'\)/);
  assert.doesNotMatch(html,/<script type="module">.*auth\.js/s);
  assert.match(html,/id="warrantyForm"/);
  assert.match(html,/id="reportPanel"/);
  assert.match(html,/Guardar y compartir por WhatsApp/);
  assert.match(html,/jspdf@2\.5\.2/);
  assert.match(html,/warranty-service\.js/);
  const page=fs.readFileSync(path.join(root,'warranty-page.js'),'utf8');
  assert.match(page,/Descargar documento de entrega \(PDF\)/);
  assert.match(page,/pdf\.save\(`entrega-garantia-\$\{currentWarranty\.numero\}\.pdf`\)/);
  assert.match(users,/key:'garantias',label:'Gestionar garantías'/);
  assert.match(index,/data-page="garantias"[^>]*garantias\.html/);
});
test('notascredito.html: muestra los montos en dólares',()=>{
  const html=fs.readFileSync(path.join(root,'notascredito.html'),'utf8');
  assert.match(html,/<td>\$ \$\{nota\.monto\.toFixed\(2\)\}<\/td>/);
  assert.doesNotMatch(html,/<td>C\$ \$\{nota\.monto\.toFixed\(2\)\}<\/td>/);
});
test('dashboard.html: agrega análisis independientes por cliente y marca para el año actual',()=>{
  const html=fs.readFileSync(path.join(root,'dashboard.html'),'utf8');
  assert.match(html,/src="\.\/dashboard-analytics\.js"/);
  assert.match(html,/id="clientBillingSelect"/);
  assert.match(html,/id="clientBillingPeriod"/);
  assert.match(html,/id="clientBillingChart"/);
  assert.match(html,/id="brandPhoneSelect"/);
  assert.match(html,/id="brandPhoneTotal"/);
  assert.match(html,/select2@4\.1\.0-rc\.0/);
  assert.match(html,/activateSearchableSelect\(clientSelect, 'Buscar un cliente'/);
  assert.match(html,/activateSearchableSelect\(brandSelect, 'Buscar una marca'/);
  assert.match(html,/DashboardAnalytics\.clientBillingTotals/);
  assert.match(html,/DashboardAnalytics\.brandPhoneTotals/);
  assert.match(html,/invoice\?\.anulada !== true|brandPhoneTotals/);
});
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
test('reporteestadoscuenta.html: muestra movimientos contables y comparte el PDF en dólares y córdobas', () => {
  const html=fs.readFileSync(path.join(root,'reporteestadoscuenta.html'),'utf8');
  assert.match(html,/doc\.data\(\)\.paymentType === "Credito" && doc\.data\(\)\.anulada !== true/);
  assert.match(html,/id="showPaidInvoices"[^>]*checked/);
  assert.match(html,/filter\(row=>showPaid \|\| !row\.isPaid\)/);
  assert.match(html,/showPaidInvoices'\)\.onchange=renderStatementRows/);
  assert.match(html,/exchangeRateDisplay\.resolveInvoice\(inv\)/);
  assert.match(html,/id="totalDebtUsd"/);
  assert.match(html,/id="totalDebtCordobas"/);
  assert.match(html,/id="movementTable"/);
  assert.match(html,/buildStatementMovements/);
  assert.match(html,/Nueva venta a crédito/);
  assert.match(html,/Abono recibido/);
  assert.match(html,/id="downloadStatementPdfBtn"/);
  assert.match(html,/shareStatementByWhatsapp/);
  assert.match(html,/jspdf@2\.5\.2/);
  assert.match(html,/showHead:'everyPage'/);
  assert.match(html,/type:'application\/pdf'/);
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
  assert.match(html,/orden-de-despacho-\$\{safePdfFilePart\(reference\)\}\.pdf/);
  assert.match(html,/type: 'application\/pdf'/);
  assert.match(html,/showHead: 'everyPage'/);
  assert.match(html,/https:\/\/facturacionweb\.github\.io\/facturacionweb\/galaxia\.jpg/);
  assert.match(html,/pdf\.addImage\(logoData, 'JPEG'/);
});
test('facturas.html: no conserva el flujo de abonos retirado de la interfaz', () => {
  const html=fs.readFileSync(path.join(root,'facturas.html'),'utf8');
  for (const obsoleteName of [
    'loadCreditInvoicesForAbonos','updateAbonoAmount','registerAbono',
    'showAbonoReceipt','printAbonoReceipt','cancelAbono','abonoClientSelect',
    'abonoInvoiceSelect','abonoReceiptContainer'
  ]) assert.doesNotMatch(html,new RegExp(obsoleteName));
});
test('cuadre de ruta: usa último corte y solicita autorización independiente',()=>{
  const index=fs.readFileSync(path.join(root,'index.html'),'utf8');
  const users=fs.readFileSync(path.join(root,'usuarios.html'),'utf8');
  const history=fs.readFileSync(path.join(root,'reportecortesruta.html'),'utf8');
  const review=fs.readFileSync(path.join(root,'autorizacionescortesruta.html'),'utf8');
  assert.match(index,/RouteCutService\.create/);
  assert.match(index,/Solicitar autorización de corte/);
  assert.match(index,/routeCutAuthorization\.request/);
  assert.doesNotMatch(index,/routeCutService\.createCut/);
  assert.doesNotMatch(index,/hoyBounds|fechaStr','==', todayStr/);
  assert.match(index,/data-page="reportecortesruta"/);
  assert.match(index,/data-page="autorizacionescortesruta"/);
  assert.match(users,/key:'reportecortesruta'/);
  assert.match(users,/key:'autorizacionescortesruta'/);
  assert.match(history,/requireAccess\('reportecortesruta'\)/);
  assert.match(review,/<script src="\.\/route-cut-authorization-review\.js"><\/script>/);
  assert.match(review,/Aprobar y realizar corte/);
  const service=fs.readFileSync(path.join(root,'route-cut-service.js'),'utf8');
  assert.match(service,/missingGroupIndex/);
  assert.match(service,/collectionGroup\('abonos'\)\.get\(\{ source: 'server' \}\)/);
});
test('index.html: alterna entre lista y cuadrícula, conserva la preferencia y muestra iconos',()=>{
  const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
  assert.match(html,/id="menuViewToggle"[^>]*role="switch"/);
  assert.match(html,/id="menuOptions" class="menu-options"/);
  assert.match(html,/classList\.toggle\('menu-grid', Boolean\(useGrid\)\)/);
  assert.match(html,/localStorage\.setItem\('mainMenuView', useGrid \? 'grid' : 'list'\)/);
  assert.match(html,/#adminPanel\.menu-grid \.menu-options\{grid-template-columns:1fr\}/);
  for(const icon of ['🛡️ Autorizaciones de crédito','🚫 Autorizaciones de anulación','🏷️ Autorizaciones de descuentos','✅ Autorizaciones de cortes de ruta']) assert.match(html,new RegExp(icon));
});
test('cargamasivaimei.html: genera y recibe hojas de transferencia sin asignación inmediata',()=>{
  const html=fs.readFileSync(path.join(root,'cargamasivaimei.html'),'utf8');
  assert.match(html,/route-transfer-service\.js/);
  assert.match(html,/Generar transferencia/);
  assert.match(html,/Recibir transferencia/);
  assert.match(html,/service\.createTransfer/);
  assert.match(html,/service\.acceptItem/);
  assert.match(html,/service\.cancelTransfer/);
  assert.doesNotMatch(html,/id="originRoute"|Ruta de origen/);
  assert.match(html,/service\.createTransfer\(destination,pendingItems\)/);
  assert.match(html,/RouteTransferPolicy\.GENERATE_PERMISSION/);
  assert.match(html,/el\('sendTab'\)\.hidden=!canGenerate\(\)/);
  const users=fs.readFileSync(path.join(root,'usuarios.html'),'utf8');
  assert.match(users,/key:'generartransferenciasimei',label:'Generar transferencias de IMEI'/);
  assert.match(html,/finally\{busy=false;el\('addImei'\)\.disabled=false;renderPendingItems\(\)/);
  assert.match(html,/current\.allowedPages\?\.includes\('cargamasivaimei'\)/);
  assert.doesNotMatch(html,/<script type="module">.*auth\.js/s);
  assert.doesNotMatch(html,/collection\("Articulos_X_IMEI_X_Ruta"\).*\.set/s);
});
