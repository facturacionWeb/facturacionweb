/* Browser flow for invoice annulment. Network and Firestore are fully mocked. */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'..');
const seed={
  'users/ana':{username:'ana',password:'test',allowedPages:['facturas'],fullName:'Ana'},
  'users/jefe':{username:'jefe',password:'test',allowedPages:['autorizacionesanulacion'],fullName:'Responsable'},
  'clientes/juan':{nombreCliente:'Juan',nombreTienda:'Tienda Juan',clienteCredito:true,diasCredito:15},
  'facturas/f1':{consecutivo:'F-100',clientId:'juan',route:'1',paymentType:'Efectivo',paymentMethod:'Efectivo',
    total:500,saldo:500,shipping:0,anulada:false,fecha:'2026-11-16T12:00:00Z',
    items:[{articleId:'phone',brand:'Marca',model:'Teléfono',imei:'111',imeiDocId:'stock1',quantity:1,
      price:500,discount:0,total:500,proveedorId:'prov',imeiDocData:{color:'negro'}}]}
};
const errors=[];
const baseMock=`
window.__db=memoryFirestore(${JSON.stringify(seed)});
window.firebase={firestore:()=>window.__db,apps:[{}]};
window.__alerts=[];
window.alert=message=>window.__alerts.push(message);
window.confirm=()=>true;
window.$=selector=>{
 const node=typeof selector==='string'?document.querySelector(selector):selector;
 const api={select2:()=>api,off:()=>api,on:(name,callback)=>{if(node)node.addEventListener(name.split('.')[0],callback);return api;},trigger:name=>{if(!name.includes('.'))node?.dispatchEvent(new Event(name,{bubbles:true}));return api;}};
 return api;
};
sessionStorage.setItem('currentUser',JSON.stringify({username:'ana',fullName:'Ana',allowedPages:['facturas']}));
`;

(async()=>{
  const browser=await chromium.launch({headless:true,...(process.env.BROWSER_PATH?{executablePath:process.env.BROWSER_PATH}:{})});
  try{
    const context=await browser.newContext({timezoneId:'America/Managua'});
    await context.addInitScript({content:fs.readFileSync(path.join(__dirname,'memory-firestore.js'),'utf8')+'\n'+baseMock});
    await context.route('**/*',async route=>{
      const url=new URL(route.request().url());
      if(url.hostname!=='billing.test')return route.fulfill({status:200,contentType:url.pathname.endsWith('.css')?'text/css':'text/javascript',body:''});
      const file=path.join(root,decodeURIComponent(url.pathname));
      if(!file.startsWith(root)||!fs.existsSync(file)||fs.statSync(file).isDirectory())return route.fulfill({status:404,body:''});
      return route.fulfill({status:200,contentType:file.endsWith('.html')?'text/html':file.endsWith('.js')?'text/javascript':'application/octet-stream',body:fs.readFileSync(file)});
    });

    const seller=await context.newPage(); seller.on('pageerror',error=>errors.push(error.message));
    await seller.goto('https://billing.test/facturas.html');
    await seller.waitForFunction(()=>document.getElementById('myVoidRequests').textContent.includes('No tiene'));
    await seller.evaluate(()=>anularInvoice('f1'));
    await seller.waitForFunction(()=>document.getElementById('voidRequestDialog').open);
    await seller.fill('#voidReason','Factura emitida por error');
    await seller.locator('#submitVoidRequest').click();
    await seller.waitForFunction(()=>document.getElementById('myVoidRequests').textContent.includes('Pendiente'));
    assert.equal(await seller.evaluate(()=>__db.dump()['facturas/f1'].anulada),false);
    assert.equal(await seller.evaluate(()=>!!__db.dump()['Articulos_X_IMEI/stock1']),false);
    const saved=await seller.evaluate(()=>__db.dump());
    const requestPath=Object.keys(saved).find(key=>key.startsWith('solicitudesAnulacionFactura/'));
    assert.ok(requestPath);
    const requestId=requestPath.split('/')[1];

    const reviewer=await context.newPage(); reviewer.on('pageerror',error=>errors.push(error.message));
    await reviewer.addInitScript({content:`window.__db=memoryFirestore(${JSON.stringify(saved)});sessionStorage.setItem('currentUser',JSON.stringify({username:'jefe',fullName:'Responsable',allowedPages:['autorizacionesanulacion']}));`});
    await reviewer.goto('https://billing.test/autorizacionesanulacion.html');
    await reviewer.getByRole('button',{name:'Ver solicitud',exact:true}).click();
    await reviewer.waitForFunction(()=>!document.getElementById('decisionForm').disabled);
    assert.match(await reviewer.locator('#requestInfo').textContent(),/Factura continúa activa|factura continúa activa/i);
    await reviewer.fill('#decisionObservation','Anulación autorizada');
    await reviewer.locator('#approveRequest').click();
    await reviewer.waitForFunction(()=>document.getElementById('requestInfo').textContent.includes('Aprobada'));
    const approved=await reviewer.evaluate(id=>({
      request:__db.dump()['solicitudesAnulacionFactura/'+id],invoice:__db.dump()['facturas/f1'],stock:__db.dump()['Articulos_X_IMEI/stock1']
    }),requestId);
    assert.equal(approved.request.estado,'aprobada');
    assert.equal(approved.invoice.anulada,true);
    assert.equal(approved.invoice.solicitudAnulacionId,requestId);
    assert.equal(approved.stock.imei,'111');

    const login=await context.newPage(); login.on('pageerror',error=>errors.push(error.message));
    await login.addInitScript({content:"sessionStorage.removeItem('currentUser');"});
    await login.goto('https://billing.test/index.html');
    await login.fill('#username','jefe'); await login.fill('#userPassword','test');
    await login.getByRole('button',{name:'Entrar',exact:false}).click();
    await login.waitForFunction(()=>document.getElementById('adminPanel').style.display==='block');
    assert.equal(await login.locator('[data-page="autorizacionesanulacion"]').isVisible(),true);
    assert.equal(await login.locator('[data-page="autorizacionescredito"]').isVisible(),false);

    // A session created before assigning the permission refreshes its access from Firestore.
    const staleSession=await context.newPage(); staleSession.on('pageerror',error=>errors.push(error.message));
    await staleSession.addInitScript({content:"sessionStorage.setItem('currentUser',JSON.stringify({username:'jefe',fullName:'Responsable',allowedPages:[]}));"});
    await staleSession.goto('https://billing.test/index.html');
    await staleSession.waitForFunction(()=>document.getElementById('adminPanel').style.display==='block');
    assert.equal(await staleSession.locator('[data-page="autorizacionesanulacion"]').isVisible(),true);
    assert.deepEqual(errors,[]);
    console.log('Browser flow passed: request, independent approval, atomic invoice annulment, inventory restoration and permission isolation.');
    await context.close();
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
