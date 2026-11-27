(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./discount-policy.js'));else root.DiscountService=factory(root.DiscountPolicy);
})(typeof globalThis!=='undefined'?globalThis:this,function(P){
  'use strict';
  const COLLECTION='solicitudesDescuentoFactura',server={source:'server'};
  function create(db,currentUser,clock=()=>new Date()){
    const requests=db.collection(COLLECTION);
    const identity=user=>({username:user.username,fullName:user.fullName||''});
    async function actor(permission,tx){const session=currentUser();if(!session?.username)throw new Error('Sesión expirada. Inicie sesión nuevamente.');const ref=db.collection('users').doc(session.username);const snap=tx?await tx.get(ref):await ref.get(server);if(!snap.exists||!snap.data().allowedPages?.includes(permission))throw new Error('No tiene permiso para esta operación.');return identity({...snap.data(),username:session.username});}
    async function request(saleInput,reason,clientName=''){
      const user=await actor('facturas'),sale=P.normalizeSale(saleInput),changes=P.changes(sale);
      if(!reason?.trim())throw new Error('Indique el motivo del cambio de precio.');
      const mine=await requests.where('solicitante.username','==',user.username).get(server);
      if(mine.docs.some(doc=>{const data=doc.data();return data.clientId===sale.clientId&&data.estado==='pendiente';}))throw new Error('Ya tiene una solicitud de cambio de precio pendiente para este cliente.');
      const ref=requests.doc();
      await ref.set({version:2,estado:'pendiente',solicitante:user,clientId:sale.clientId,clienteNombre:clientName||sale.clientId,
        venta:sale,cambios:changes,ventaFirma:P.signature(sale),motivo:reason.trim().slice(0,2000),creadaAt:clock()});
      return ref.id;
    }
    async function decide(id,approve,observation,reviewedSignature){
      if(!observation?.trim())throw new Error('Indique una observación para la decisión.');
      return db.runTransaction(async tx=>{
        const reviewer=await actor(P.PERMISSION,tx),ref=requests.doc(id),snap=await tx.get(ref);
        if(!snap.exists||snap.data().estado!=='pendiente')throw new Error('Esta solicitud ya fue resuelta o cancelada.');
        const data=snap.data();
        if(data.solicitante.username===reviewer.username)throw new Error('No puede aprobar su propia solicitud.');
        if(reviewedSignature&&data.ventaFirma!==reviewedSignature)throw new Error('La solicitud cambió. Ábrala nuevamente.');
        if(approve&&P.requiresNewApproval(data))throw new Error('El vendedor debe enviar una nueva solicitud que incluya los aumentos de precio.');
        const now=clock();
        tx.update(ref,{estado:approve?'aprobada':'rechazada',resueltaPor:reviewer,observacion:observation.trim().slice(0,2000),resueltaAt:now,venceAt:approve?new Date(now.getTime()+24*60*60*1000):null});
      });
    }
    async function cancel(id){return db.runTransaction(async tx=>{const user=await actor('facturas',tx),ref=requests.doc(id),snap=await tx.get(ref);if(!snap.exists)return;const data=snap.data();if(data.solicitante.username!==user.username)throw new Error('La solicitud pertenece a otro usuario.');if(!['pendiente','aprobada'].includes(data.estado))return;tx.update(ref,{estado:'cancelada',canceladaAt:clock(),canceladaPor:user});});}
    async function consume(id,targetSignature){return db.runTransaction(async tx=>{const user=await actor('facturas',tx),ref=requests.doc(id),snap=await tx.get(ref);if(!snap.exists)throw new Error('La autorización de precio ya no existe.');const data=snap.data();if(data.solicitante.username!==user.username)throw new Error('La autorización pertenece a otro vendedor.');if(P.status(data,clock())!=='aprobada'||P.requiresNewApproval(data))throw new Error('La autorización de precio no está vigente para estos cambios.');if(data.ventaFirma!==targetSignature)throw new Error('La venta cambió y ya no coincide con los precios autorizados.');tx.update(ref,{estado:'utilizada',utilizadaAt:clock()});});}
    return{actor,request,decide,cancel,consume,get:id=>requests.doc(id).get(server),listMine:async()=>{const user=await actor('facturas');return requests.where('solicitante.username','==',user.username).get(server);},listAll:async()=>{await actor(P.PERMISSION);return requests.get(server);}};
  }
  return{create,COLLECTION};
});
