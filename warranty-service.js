(function(root,factory){
  const api=factory(root.WarrantyPolicy);
  if(typeof module==='object'&&module.exports)module.exports=api;
  root.WarrantyService=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(P){
  function create(db,options={}){
    const clock=options.clock||(()=>new Date());
    const getSession=options.getSession||(()=>{try{return JSON.parse(sessionStorage.getItem('currentUser')||'null')}catch{return null}});
    const server={source:'server'};
    const collection=db.collection(P.COLLECTION);
    const identity=user=>({username:user.username,fullName:user.fullName||user.username});
    async function actor(tx){
      const session=getSession();
      if(!session?.username)throw new Error('Debe iniciar sesión nuevamente.');
      const ref=db.collection('users').doc(session.username);
      const snap=tx?await tx.get(ref):await ref.get(server);
      if(!snap.exists||!snap.data().allowedPages?.includes(P.PERMISSION))throw new Error('No tiene permiso para gestionar garantías.');
      return identity({...snap.data(),username:session.username});
    }
    function history(action,state,user,at,detail=''){return{accion:action,estado:state,usuario:user,fecha:at,detalle:detail}}
    function code(date,id){
      const y=date.getFullYear(),m=String(date.getMonth()+1).padStart(2,'0'),d=String(date.getDate()).padStart(2,'0');
      return `GAR-${y}${m}${d}-${id.slice(0,6).toUpperCase()}`;
    }
    async function createWarranty(input){
      const normalized=P.createInput(input);
      const user=await actor();
      const clientSnap=await db.collection('clientes').doc(normalized.clientId).get(server);
      if(!clientSnap.exists)throw new Error('El cliente seleccionado ya no existe.');
      const client=clientSnap.data();
      const name=P.text(client.nombreCliente,300);
      const phone=P.text(client.telefono,100);
      if(!name)throw new Error('El cliente seleccionado no tiene nombre.');
      if(!phone)throw new Error('El cliente seleccionado no tiene número de teléfono. Actualícelo antes de registrar la garantía.');
      const duplicateSnapshot=await collection.where('imei','==',normalized.imei).get(server);
      if(duplicateSnapshot.docs.some(doc=>doc.data().estado!==P.STATES.DELIVERED))throw new Error('Este IMEI ya tiene una garantía abierta.');
      const ref=collection.doc(),now=clock();
      const data={version:1,numero:code(now,ref.id),estado:P.STATES.RECEIVED,...normalized,
        cliente:{id:normalized.clientId,nombre:name,tienda:P.text(client.nombreTienda,300),telefono:phone},
        recibidaAt:now,creadaAt:now,actualizadaAt:now,creadaPor:user,
        historial:[history('Garantía recibida',P.STATES.RECEIVED,user,now,'Equipo recibido del cliente')]};
      await ref.set(data);
      return{id:ref.id,...data};
    }
    async function transition(id,expected,build){
      return db.runTransaction(async tx=>{
        const user=await actor(tx),ref=collection.doc(id),snap=await tx.get(ref);
        if(!snap.exists)throw new Error('La garantía ya no existe.');
        const current=snap.data();P.assertState(current,expected);
        const now=clock(),change=build(current,user,now);
        const saved={...current,...change,actualizadaAt:now,
          historial:[...(current.historial||[]),history(change.accionHistorial,change.estado,user,now,change.detalleHistorial||'')]};
        delete saved.accionHistorial;delete saved.detalleHistorial;
        tx.set(ref,saved);
        return{id,...saved};
      });
    }
    function sendToWorkshop(id,input){
      const workshop=P.workshopInput(input);
      return transition(id,P.STATES.RECEIVED,(current,user,now)=>({estado:P.nextState(P.STATES.RECEIVED,'enviar_taller'),taller:workshop,
        enviadaTallerAt:now,accionHistorial:'Enviada al taller',detalleHistorial:`${workshop.nombre} · Orden ${workshop.ordenServicio}`}));
    }
    function resolve(id,input){
      const resolution=P.resolutionInput(input);
      return transition(id,P.STATES.WORKSHOP,(current,user,now)=>({estado:P.nextState(P.STATES.WORKSHOP,'resolver'),resolucion:resolution,
        resueltaAt:now,accionHistorial:'Resolución registrada',detalleHistorial:resolution.etiqueta}));
    }
    function deliver(id){
      return transition(id,P.STATES.READY,(current,user,now)=>({estado:P.nextState(P.STATES.READY,'entregar'),entregadaAt:now,
        accionHistorial:'Equipo entregado',detalleHistorial:'Caso de garantía cerrado'}));
    }
    async function get(id){await actor();return collection.doc(id).get(server)}
    async function list(){await actor();return collection.orderBy('actualizadaAt','desc').get(server)}
    return{create:createWarranty,sendToWorkshop,resolve,deliver,get,list};
  }
  return{create};
});
