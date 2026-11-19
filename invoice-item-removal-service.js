(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./invoice-item-removal-policy.js'),require('./exchange-rate-policy.js'));
  else root.InvoiceItemRemovalService=factory(root.InvoiceItemRemovalPolicy,root.ExchangeRatePolicy);
})(typeof globalThis!=='undefined'?globalThis:this,function(P,X){
  'use strict';
  const COLLECTION='solicitudesRetiroItemFactura',server={source:'server'};
  function create(db,currentUser,clock=()=>new Date()){
    const requests=db.collection(COLLECTION),invoices=db.collection('facturas');
    const identity=user=>({username:user.username,fullName:user.fullName||''});
    async function actor(permission,tx){
      const session=currentUser();if(!session?.username)throw new Error('Sesión expirada. Inicie sesión nuevamente.');
      const ref=db.collection('users').doc(session.username),snap=tx?await tx.get(ref):await ref.get(server);
      if(!snap.exists||!snap.data().allowedPages?.includes(permission))throw new Error('No tiene permiso para esta operación.');
      return identity({...snap.data(),username:session.username});
    }
    async function clientName(invoice){
      if(!invoice.clientId)return'';const snap=await db.collection('clientes').doc(invoice.clientId).get(server);
      if(!snap.exists)return invoice.clientId;const data=snap.data();return `${data.nombreCliente||''} - ${data.nombreTienda||''}`.replace(/\s+-\s*$/,'').trim()||invoice.clientId;
    }
    async function request(invoiceId,itemIndex,expectedImei,reason){
      const user=await actor('facturas');if(!reason?.trim())throw new Error('Indique el motivo del retiro.');
      const invoiceSnap=await invoices.doc(invoiceId).get(server);if(!invoiceSnap.exists)throw new Error('La factura no existe.');
      const invoice=invoiceSnap.data();if(invoice.anulada===true)throw new Error('No se puede retirar un item de una factura anulada.');
      const calculated=P.result(invoice,itemIndex);
      if(String(calculated.item.imei)!==String(expectedImei||''))throw new Error('La factura cambió. Abra el detalle nuevamente.');
      const existing=await requests.where('invoiceId','==',invoiceId).get(server);
      if(existing.docs.some(doc=>doc.data().estado==='pendiente'&&String(doc.data().imei)===calculated.item.imei))throw new Error('Este IMEI ya tiene una solicitud de retiro pendiente.');
      const ref=requests.doc(),name=await clientName(invoice);
      await ref.set({version:1,estado:'pendiente',invoiceId,imei:calculated.item.imei,itemIndex,
        solicitante:user,motivo:reason.trim().slice(0,2000),creadaAt:clock(),factura:P.snapshot(invoice,invoiceId,name,itemIndex),facturaFirma:P.signature(invoice)});
      return ref.id;
    }
    async function decide(id,approve,observation,reviewedSignature){
      if(!observation?.trim())throw new Error('Indique una observación para la decisión.');
      return db.runTransaction(async tx=>{
        const reviewer=await actor(P.PERMISSION,tx),requestRef=requests.doc(id),requestSnap=await tx.get(requestRef);
        if(!requestSnap.exists||requestSnap.data().estado!=='pendiente')throw new Error('Esta solicitud ya fue resuelta o cancelada.');
        const data=requestSnap.data();if(data.solicitante.username===reviewer.username)throw new Error('No puede aprobar su propia solicitud.');
        if(reviewedSignature&&reviewedSignature!==data.facturaFirma)throw new Error('La solicitud cambió. Ábrala nuevamente.');
        const now=clock();
        if(!approve){tx.update(requestRef,{estado:'rechazada',resueltaPor:reviewer,observacion:observation.trim().slice(0,2000),resueltaAt:now});return}
        const invoiceRef=invoices.doc(data.invoiceId),invoiceSnap=await tx.get(invoiceRef);
        if(!invoiceSnap.exists)throw new Error('La factura ya no existe.');const invoice=invoiceSnap.data();
        if(invoice.anulada===true)throw new Error('La factura está anulada.');
        if(P.signature(invoice)!==data.facturaFirma)throw new Error('La factura cambió desde que se solicitó el retiro. Cancele la solicitud y cree otra.');
        const calculated=P.result(invoice,data.itemIndex);
        if(calculated.item.imei!==String(data.imei))throw new Error('El IMEI solicitado ya no coincide con la factura.');
        const inventoryId=calculated.item.imeiDocId||calculated.item.imei,inventoryRef=db.collection('Articulos_X_IMEI').doc(inventoryId),inventorySnap=await tx.get(inventoryRef);
        if(inventorySnap.exists&&String(inventorySnap.data().imei||'')!==calculated.item.imei)throw new Error(`El documento de inventario ${inventoryId} pertenece a otro IMEI.`);
        if(!inventorySnap.exists)tx.set(inventoryRef,{...(calculated.item.imeiDocData||{}),imei:calculated.item.imei,articleId:calculated.item.articleId,proveedorId:calculated.item.proveedorId||calculated.item.imeiDocData?.proveedorId||null});
        const audit={solicitudId:id,imei:calculated.item.imei,item:calculated.item,motivo:data.motivo,aprobadoPor:reviewer,fecha:now};
        tx.update(invoiceRef,{items:calculated.items,total:calculated.total,saldo:calculated.saldo,
          ...(Number(invoice.tipoCambio)>0?{totalCordobas:X.cordobas(calculated.total,invoice.tipoCambio)}:{}),
          retirosItems:[...(invoice.retirosItems||[]),audit],updatedAt:now});
        tx.update(requestRef,{estado:'aprobada',resueltaPor:reviewer,observacion:observation.trim().slice(0,2000),resueltaAt:now,ejecutadaAt:now});
      });
    }
    async function cancel(id){return db.runTransaction(async tx=>{
      const user=await actor('facturas',tx),ref=requests.doc(id),snap=await tx.get(ref);if(!snap.exists)return;
      const data=snap.data();if(data.solicitante.username!==user.username)throw new Error('La solicitud pertenece a otro usuario.');
      if(data.estado!=='pendiente')return;tx.update(ref,{estado:'cancelada',canceladaAt:clock(),canceladaPor:user});
    })}
    return{actor,request,decide,cancel,get:id=>requests.doc(id).get(server),getInvoice:id=>invoices.doc(id).get(server),
      listMine:async()=>{const user=await actor('facturas');return requests.where('solicitante.username','==',user.username).get(server)},
      listAll:async()=>{await actor(P.PERMISSION);return requests.get(server)}};
  }
  return{create,COLLECTION};
});
