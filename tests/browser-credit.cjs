/* Real browser UI smoke test. All network requests and Firebase data are mocked. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const root = path.resolve(__dirname,'..');
const seed = {
  'users/ana': {username:'ana',password:'test',allowedPages:['facturas'],fullName:'Ana'},
  'users/luis': {username:'luis',password:'test',allowedPages:['facturas'],fullName:'Luis'},
  'users/jefe': {username:'jefe',password:'test',allowedPages:['autorizacionescredito'],fullName:'Responsable'},
  'clientes/juan': {nombreCliente:'Juan',nombreTienda:'Tienda Juan',clienteCredito:true,diasCredito:15},
  'clientes/pedro': {nombreCliente:'Pedro',nombreTienda:'Tienda Pedro',clienteCredito:true,diasCredito:15},
  'Articulos/phone': {marca:'Marca',modelo:'Teléfono',precioVenta:500,precioCompra:300},
  'Articulos_X_IMEI/stock1': {imei:'111',articleId:'phone'},
  'Articulos_X_IMEI/stock2': {imei:'222',articleId:'phone'},
  'facturas/vencida': {clientId:'juan',paymentType:'Credito',anulada:false,saldo:100,total:200,fechaStr:'2020-01-01',diasCredito:15},
  'autorizacionesFacturacion/utilizada': {estado:'utilizada',solicitante:{username:'ana'},clienteNombre:'Juan',venta:{total:500},creadaAt:'2026-10-20T12:00:00Z'},
  'autorizacionesFacturacion/rechazada': {estado:'rechazada',solicitante:{username:'ana'},clienteNombre:'Pedro',venta:{total:600},creadaAt:'2026-10-20T13:00:00Z'},
  'autorizacionesFacturacion/cancelada': {estado:'cancelada',solicitante:{username:'ana'},clienteNombre:'Juan',venta:{total:700},creadaAt:'2026-10-20T14:00:00Z'},
  'autorizacionesFacturacion/vencida': {estado:'aprobada',venceAt:'2026-10-01T00:00:00Z',solicitante:{username:'ana'},clienteNombre:'Pedro',venta:{total:800},creadaAt:'2026-10-20T15:00:00Z'},
  'autorizacionesFacturacion/otro-vendedor': {estado:'aprobada',venceAt:'2099-01-01T00:00:00Z',solicitante:{username:'luis'},clienteNombre:'Juan',venta:{total:900},creadaAt:'2026-10-20T16:00:00Z'}
};
const errors = [];
const mockSDK = `
window.__db = memoryFirestore(${JSON.stringify(seed)});
window.firebase = { firestore: () => window.__db, apps: [{}] };
window.__alerts = [];
window.alert = message => window.__alerts.push(message);
window.confirm = () => true;
window.$ = selector => {
  const node = typeof selector === 'string' ? document.querySelector(selector) : selector;
  const api = { select2: () => api, off: name => {
    if (node?._jqHandlers?.[name]) node.removeEventListener(name.split('.')[0], node._jqHandlers[name]);
    return api;
  }, on: (name, callback) => {
    if (node) { (node._jqHandlers ||= {})[name] = callback; node.addEventListener(name.split('.')[0],callback); }
    return api;
  }, trigger: name => { if (!name.includes('.')) node?.dispatchEvent(new Event(name,{bubbles:true})); return api; } };
  return api;
};
sessionStorage.setItem('currentUser', JSON.stringify({username:'ana',fullName:'Ana',allowedPages:['facturas']}));
`;

(async () => {
  const browser = await chromium.launch({headless:true,...(process.env.BROWSER_PATH ? {executablePath:process.env.BROWSER_PATH} : {})});
  try {
    const context = await browser.newContext({timezoneId:'America/Managua'});
    await context.addInitScript({content: fs.readFileSync(path.join(__dirname,'memory-firestore.js'),'utf8') + '\n' + mockSDK});
    await context.route('**/*', async route => {
      const url=new URL(route.request().url());
      if (url.protocol === 'file:') return route.continue();
      if (url.hostname !== 'billing.test') {
        return route.fulfill({status:200,contentType:url.pathname.endsWith('.css')?'text/css':'text/javascript',body:''});
      }
      const file=path.join(root,decodeURIComponent(url.pathname));
      if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return route.fulfill({status:404,body:''});
      return route.fulfill({status:200,contentType:file.endsWith('.html')?'text/html':file.endsWith('.js')?'text/javascript':'application/octet-stream',body:fs.readFileSync(file)});
    });
    const page=await context.newPage();
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto('https://billing.test/facturas.html');
    await page.waitForFunction(()=>document.getElementById('clientSelect').options.length===2 && document.getElementById('myCreditRequests').textContent.includes('No tiene'));
    assert.equal(await page.locator('#myCreditRequests .credit-request-card').count(),0);
    await page.selectOption('#paymentType','Credito');
    await page.waitForFunction(()=>document.getElementById('creditStatus').textContent.includes('bloqueada'));
    assert.equal(await page.locator('#createInvoiceBtn').isDisabled(),true);
    await page.fill('#invoiceImei','111');
    await page.getByRole('button',{name:'Agregar IMEI',exact:true}).click();
    await page.waitForFunction(()=>document.querySelectorAll('#invoicePreviewTable tbody tr').length===1);
    await page.getByRole('button',{name:'Guardar Items Escaneados',exact:false}).click();
    await page.fill('#creditReason','Entrega acordada');
    await page.locator('#requestCreditBtn').click();
    await page.waitForFunction(()=>document.getElementById('creditStatus').textContent.includes('Pendiente'));
    assert.equal(await page.evaluate(()=>!!__db.dump()['Articulos_X_IMEI/stock1']),true);
    const saved=await page.evaluate(()=>__db.dump());
    const requestPath=Object.entries(saved).find(([k,v])=>k.startsWith('autorizacionesFacturacion/')&&v.estado==='pendiente')?.[0];
    assert.ok(requestPath);
    const requestId=requestPath.split('/')[1];

    const reviewer=await context.newPage();
    reviewer.on('pageerror',e=>errors.push(e.message));
    // Added after the default init script: reviewer has its own account and the submitted request.
    await reviewer.addInitScript({content:`window.__db = memoryFirestore(${JSON.stringify(saved)});sessionStorage.setItem('currentUser',JSON.stringify({username:'jefe',fullName:'Responsable',allowedPages:['autorizacionescredito']}));`});
    await reviewer.goto('https://billing.test/autorizacionescredito.html');
    await reviewer.getByRole('button',{name:'Ver solicitud',exact:true}).click();
    await reviewer.waitForFunction(()=>!document.getElementById('decisionForm').disabled);
    assert.match(await reviewer.locator('#currentDebt').textContent(),/100\.00/);
    await reviewer.fill('#decisionObservation','Entrega autorizada');
    await reviewer.locator('#approveRequest').click();
    await reviewer.waitForFunction(()=>document.getElementById('requestInfo').textContent.includes('Aprobada'));
    const approved=await reviewer.evaluate(id=>__db.dump()['autorizacionesFacturacion/'+id],requestId);

    // The reviewer page must also work when opened directly from Windows with file:///.
    const localReviewer=await context.newPage();
    localReviewer.on('pageerror',e=>errors.push(e.message));
    await localReviewer.addInitScript({content:`window.__db = memoryFirestore(${JSON.stringify(saved)});sessionStorage.setItem('currentUser',JSON.stringify({username:'jefe',fullName:'Responsable',allowedPages:['autorizacionescredito']}));`});
    await localReviewer.goto(pathToFileURL(path.join(root,'autorizacionescredito.html')).href);
    await localReviewer.waitForFunction(()=>document.getElementById('listStatus').textContent.includes('solicitud'));
    assert.equal(await localReviewer.getByRole('button',{name:'Ver solicitud',exact:true}).count(),1);
    await localReviewer.close();

    await page.evaluate(async ({requestPath,approved})=>{await __db.doc(requestPath).set(approved);},{requestPath,approved});
    await page.waitForFunction(()=>document.getElementById('creditStatus').textContent.includes('Aprobada')&&!document.getElementById('createInvoiceBtn').disabled);
    await page.locator('#createInvoiceBtn').click();
    await page.waitForFunction(()=>window.__alerts.includes('Factura creada con éxito.'));
    assert.equal(await page.evaluate(p=>__db.dump()[p].estado,requestPath),'utilizada');
    assert.equal(await page.evaluate(()=>!!__db.dump()['Articulos_X_IMEI/stock1']),false);
    assert.equal(await page.locator('#invoiceItemsTable tbody tr').count(),0);

    // Recovery is non-destructive and locks authorized terms; switching requests preserves both.
    await page.fill('#invoiceImei','222');
    await page.getByRole('button',{name:'Agregar IMEI',exact:true}).click();
    await page.waitForFunction(()=>document.querySelectorAll('#invoicePreviewTable tbody tr').length===1);
    await page.getByRole('button',{name:'Guardar Items Escaneados',exact:false}).click();
    await page.fill('#creditReason','Otra venta');
    await page.locator('#requestCreditBtn').click();
    await page.waitForFunction(()=>document.getElementById('creditStatus').textContent.includes('Pendiente'));
    const pendingId=await page.evaluate(()=>Object.entries(__db.dump()).find(([k,v])=>k.startsWith('autorizacionesFacturacion/')&&v.estado==='pendiente')[0].split('/')[1]);
    await page.evaluate(()=>{document.querySelector('#invoiceItemsTable tbody').replaceChildren();followCreditRequest(null);});
    await page.evaluate(id=>restoreCreditRequest(id),pendingId);
    assert.equal(await page.locator('#invoiceItemsTable tbody tr').count(),1);
    assert.equal(await page.locator('#shippingAmount').isDisabled(),true);
    assert.equal(await page.locator('#clientSelect').isDisabled(),true);
    assert.equal(await page.locator('#invoiceItemsTable input').first().isDisabled(),true);
    assert.equal(await page.evaluate(id=>__db.dump()['autorizacionesFacturacion/'+id].estado,pendingId),'pendiente');
    await page.evaluate(async id=>{
      const first=__db.dump()['autorizacionesFacturacion/'+id];
      await __db.doc('autorizacionesFacturacion/segunda-pendiente').set({...first,clientId:'pedro',clienteNombre:'Pedro - Tienda Pedro',venta:{...first.venta,clientId:'pedro'}});
      await loadMyCreditRequests();
    },pendingId);
    await page.evaluate(id=>restoreCreditRequest(id),pendingId);
    await page.evaluate(()=>restoreCreditRequest('segunda-pendiente'));
    assert.equal(await page.evaluate(id=>__db.dump()['autorizacionesFacturacion/'+id].estado,pendingId),'pendiente');
    assert.equal(await page.evaluate(()=>__db.dump()['autorizacionesFacturacion/segunda-pendiente'].estado),'pendiente');
    await page.locator('.credit-request-card').filter({hasText:'Juan'}).getByRole('button',{name:'Cancelar solicitud',exact:true}).click();
    await page.waitForFunction(id=>__db.dump()['autorizacionesFacturacion/'+id].estado==='cancelada',pendingId);
    await page.locator('.credit-request-card').filter({hasText:'Pedro'}).getByRole('button',{name:'Cancelar solicitud',exact:true}).click();
    await page.waitForFunction(()=>__db.dump()['autorizacionesFacturacion/segunda-pendiente'].estado==='cancelada');
    assert.equal(await page.locator('#myCreditRequests .credit-request-card').count(),0);
    assert.equal(await page.locator('#shippingAmount').isDisabled(),false);
    assert.equal(await page.locator('#invoiceItemsTable tbody tr').count(),1);
    await page.fill('#shippingAmount','25');

    // Contado ignores the failed debt query and still consumes stock only upon issue.
    await page.evaluate(()=>{__db.failDebt=true;});
    await page.selectOption('#paymentType','Efectivo');
    await page.waitForFunction(()=>!document.getElementById('createInvoiceBtn').disabled);
    await page.locator('#createInvoiceBtn').click();
    await page.waitForFunction(()=>!__db.dump()['Articulos_X_IMEI/stock2']);

    // Account statement loads the shared rule (guards against missing script tags).
    const report=await context.newPage();
    report.on('pageerror',e=>errors.push(e.message));
    await report.addInitScript({content:`sessionStorage.setItem('currentUser',JSON.stringify({username:'ana',allowedPages:['reporteestadoscuenta']}));`});
    await report.goto('https://billing.test/reporteestadoscuenta.html');
    await report.waitForFunction(()=>typeof CreditPolicy!=='undefined');
    const days=await report.evaluate(()=>getDiasRestantes({fechaStr:'2020-01-01',diasCredito:15}));
    assert.ok(days<0);
    await report.evaluate(()=>generateReport('juan'));
    assert.match(await report.locator('#reportTable tbody').textContent(),/100\.00/);
    assert.match(await report.locator('#reportTable tbody').textContent(),/Vencida/);

    // Existing username/password login is unchanged and exposes the new permission in the menu.
    const login=await context.newPage();
    login.on('pageerror',e=>errors.push(e.message));
    await login.addInitScript({content:"sessionStorage.removeItem('currentUser');"});
    await login.goto('https://billing.test/index.html');
    await login.fill('#username','jefe');
    await login.fill('#userPassword','test');
    await login.getByRole('button',{name:'Entrar',exact:false}).click();
    await login.waitForFunction(()=>document.getElementById('adminPanel').style.display==='block');
    assert.equal(await login.locator('[data-page="autorizacionescredito"]').isVisible(),true);
    assert.equal(await login.locator('[data-page="facturas"]').isVisible(),false);
    assert.deepEqual(errors,[]);
    console.log('Browser flow passed: request, review, approval, issuance, non-destructive recovery, explicit cancellation and cash exception. No production services contacted.');
    await context.close();
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
