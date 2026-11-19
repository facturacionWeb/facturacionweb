(function(root,factory){
  const api=factory(root);
  if(typeof module==='object'&&module.exports)module.exports=api;
  else{
    root.AuditService=api;
    if(root.firebase)api.install(root.firebase);
  }
})(typeof globalThis!=='undefined'?globalThis:this,function(root){
  'use strict';

  const COLLECTION='auditoriaSistema';
  const VERSION=1;
  const SENSITIVE_KEY=/(password|contrase(?:n|ñ)a|icloud|token|secret|credential|credencial)/i;
  const LABELS={
    create:'Creado',update:'Actualizado',delete:'Eliminado',set:'Guardado'
  };
  const MODULES={
    facturas:'Facturación',clientes:'Clientes',users:'Usuarios',Articulos:'Artículos',
    Articulos_X_IMEI:'Inventario IMEI',Articulos_X_IMEI_X_Ruta:'Inventario por ruta',
    proveedores:'Proveedores',Facturas_Proveedores:'Compras a proveedores',
    notasCredito:'Notas de crédito',tasasCambio:'Tasas de cambio',garantias:'Garantías',
    autorizacionesFacturacion:'Autorizaciones de crédito',solicitudesAnulacionFactura:'Autorizaciones de anulación',
    solicitudesDescuentoFactura:'Autorizaciones de descuento',solicitudesRetiroItemFactura:'Autorizaciones de retiro',
    solicitudesCorteRuta:'Autorizaciones de corte',cortesRuta:'Cortes de ruta',
    transferenciasRuta:'Transferencias de IMEI',configuracion:'Configuración'
  };
  const PRIORITY={
    FACTURA_CREADA:100,FACTURA_ANULADA:100,ABONO_APLICADO:98,ABONO_ELIMINADO:98,
    CORTE_DE_RUTA_REALIZADO:96,TRANSFERENCIA_DE_IMEI_CREADA:94,GARANTIA_GUARDADA:92,
    AUTORIZACION_RESUELTA:90,USUARIO_GUARDADO:88,USUARIO_ELIMINADO:88,
    CLIENTE_GUARDADO:86,CLIENTE_ELIMINADO:86,ARTICULO_GUARDADO:84,ARTICULO_ELIMINADO:84
  };

  function session(){
    try{
      const data=JSON.parse(root.sessionStorage?.getItem('currentUser')||'null');
      return data&&data.username?{
        username:String(data.username),fullName:String(data.fullName||''),userLocation:String(data.userLocation||'')
      }:{username:'sin-sesion',fullName:'',userLocation:''};
    }catch(_){return{username:'sesion-no-disponible',fullName:'',userLocation:''}}
  }

  function operationId(){
    if(root.crypto?.randomUUID)return root.crypto.randomUUID();
    return `audit-${Date.now()}-${Math.random().toString(36).slice(2,10)}`;
  }

  function clean(value,depth=0){
    if(value==null||typeof value==='boolean'||typeof value==='number')return value;
    if(typeof value==='string')return value.slice(0,1000);
    if(value instanceof Date)return value.toISOString();
    if(typeof value?.toDate==='function'){
      try{return value.toDate().toISOString()}catch(_){return'[fecha-servidor]'}
    }
    if(depth>=4)return'[detalle omitido]';
    if(Array.isArray(value)){
      const rows=value.slice(0,20).map(row=>clean(row,depth+1));
      if(value.length>20)rows.push(`[${value.length-20} elemento(s) adicional(es)]`);
      return rows;
    }
    if(typeof value==='object'){
      const result={};
      for(const [key,row] of Object.entries(value)){
        if(SENSITIVE_KEY.test(key)){result[key]='[dato protegido]';continue}
        if(typeof row==='function'||row===undefined)continue;
        result[key]=clean(row,depth+1);
      }
      return result;
    }
    return String(value).slice(0,1000);
  }

  function updatePayload(args){
    if(args.length===1&&args[0]&&typeof args[0]==='object')return args[0];
    const result={};
    for(let index=0;index<args.length;index+=2)result[String(args[index])]=args[index+1];
    return result;
  }

  function baseAction(rootCollection,operation,payload,pathParts){
    const nested=pathParts[2]||'';
    const state=String(payload?.estado||'').toLowerCase();
    if(rootCollection==='facturas'&&nested==='abonos'){
      return operation==='delete'?'ABONO_ELIMINADO':operation==='update'?'ABONO_ACTUALIZADO':'ABONO_APLICADO';
    }
    if(rootCollection==='facturas'){
      if(operation==='delete')return'FACTURA_ELIMINADA';
      if(payload?.anulada===true)return'FACTURA_ANULADA';
      return operation==='set'?'FACTURA_CREADA':'FACTURA_ACTUALIZADA';
    }
    if(rootCollection.startsWith('autorizaciones')||rootCollection.startsWith('solicitudes')){
      if(['aprobada','rechazada','cancelada','utilizada'].includes(state))return'AUTORIZACION_RESUELTA';
      return'AUTORIZACION_GUARDADA';
    }
    if(rootCollection==='cortesRuta')return'CORTE_DE_RUTA_REALIZADO';
    if(rootCollection==='transferenciasRuta')return operation==='set'?'TRANSFERENCIA_DE_IMEI_CREADA':'TRANSFERENCIA_DE_IMEI_ACTUALIZADA';
    if(rootCollection==='garantias')return'GARANTIA_GUARDADA';
    const singular={clientes:'CLIENTE',users:'USUARIO',Articulos:'ARTICULO',Articulos_X_IMEI:'IMEI',
      Articulos_X_IMEI_X_Ruta:'RUTA_DE_IMEI',proveedores:'PROVEEDOR',Facturas_Proveedores:'FACTURA_DE_PROVEEDOR',
      notasCredito:'NOTA_DE_CREDITO',tasasCambio:'TASA_DE_CAMBIO',configuracion:'CONFIGURACION'}[rootCollection];
    if(singular)return`${singular}_${operation==='delete'?'ELIMINADO':operation==='update'?'ACTUALIZADO':'GUARDADO'}`;
    return`DOCUMENTO_${operation==='delete'?'ELIMINADO':operation==='update'?'ACTUALIZADO':'GUARDADO'}`;
  }

  function reference(path,payload){
    return String(payload?.consecutivo||payload?.numero||payload?.codigo||payload?.reference||payload?.imei||path.split('/').pop()||'').slice(0,250);
  }

  function describeAction(code){
    return code.toLowerCase().split('_').map(word=>word.charAt(0).toUpperCase()+word.slice(1)).join(' ');
  }

  function classify(entry){
    const parts=String(entry.path||'').split('/');
    const rootCollection=parts[0]||'desconocido';
    const action=baseAction(rootCollection,entry.operation,entry.data,parts);
    return{
      ...entry,module:MODULES[rootCollection]||rootCollection,action,
      actionLabel:describeAction(action),reference:reference(entry.path,entry.data),
      priority:PRIORITY[action]||50
    };
  }

  function createEvent(entries,context={}){
    const classified=(entries||[]).filter(entry=>entry?.path&&!String(entry.path).startsWith(COLLECTION+'/')).map(classify);
    if(!classified.length)return null;
    const primary=[...classified].sort((a,b)=>b.priority-a.priority)[0];
    const actor=context.actor||session();
    const page=context.page||root.location?.pathname?.split('/').pop()||'';
    return{
      version:VERSION,operationId:context.operationId||operationId(),fechaCliente:new Date().toISOString(),
      usuario:actor,usuarioUsername:actor.username,usuarioNombre:actor.fullName||actor.username,
      modulo:primary.module,accion:primary.action,accionLabel:primary.actionLabel,
      entidad:{path:primary.path,tipo:primary.path.split('/')[0],id:primary.path.split('/').pop(),referencia:primary.reference},
      resumen:`${primary.actionLabel}${primary.reference?` · ${primary.reference}`:''}${classified.length>1?` · ${classified.length} cambios relacionados`:''}`,
      pagina:page,efectos:classified.slice(0,60).map(row=>({
        operacion:row.operation,path:row.path,modulo:row.module,accion:row.action,referencia:row.reference,datos:clean(row.data)
      })),cantidadEfectos:classified.length
    };
  }

  function install(firebase){
    const firestore=firebase?.firestore;
    const DocRef=firestore?.DocumentReference;
    if(!DocRef?.prototype||DocRef.prototype.__systemAuditInstalled)return false;
    const originalSet=DocRef.prototype.set;
    const originalUpdate=DocRef.prototype.update;
    const originalDelete=DocRef.prototype.delete;
    const originalBatch=firestore.Firestore?.prototype?.batch;
    const originalRunTransaction=firestore.Firestore?.prototype?.runTransaction;
    const batchContexts=new WeakMap(),transactionContexts=new WeakMap();

    async function persist(db,entries){
      try{
        const event=createEvent(entries);
        if(!event)return;
        event.fecha=firestore.FieldValue?.serverTimestamp?firestore.FieldValue.serverTimestamp():new Date();
        const ref=db.collection(COLLECTION).doc();
        await originalSet.call(ref,event);
      }catch(error){console.warn('No se pudo registrar la auditoría de la operación:',error)}
    }

    DocRef.prototype.set=async function(data,options){
      const result=options===undefined?await originalSet.call(this,data):await originalSet.call(this,data,options);
      if(!String(this.path).startsWith(COLLECTION+'/'))await persist(this.firestore,[{operation:'set',path:this.path,data}]);
      return result;
    };
    DocRef.prototype.update=async function(...args){
      const result=await originalUpdate.apply(this,args);
      if(!String(this.path).startsWith(COLLECTION+'/'))await persist(this.firestore,[{operation:'update',path:this.path,data:updatePayload(args)}]);
      return result;
    };
    DocRef.prototype.delete=async function(){
      const result=await originalDelete.call(this);
      if(!String(this.path).startsWith(COLLECTION+'/'))await persist(this.firestore,[{operation:'delete',path:this.path,data:null}]);
      return result;
    };

    const WriteBatch=firestore.WriteBatch;
    if(WriteBatch?.prototype){
      const set=WriteBatch.prototype.set,update=WriteBatch.prototype.update,remove=WriteBatch.prototype.delete,commit=WriteBatch.prototype.commit;
      WriteBatch.prototype.set=function(ref,data,options){const ctx=batchContexts.get(this);if(ctx)ctx.entries.push({operation:'set',path:ref.path,data});return options===undefined?set.call(this,ref,data):set.call(this,ref,data,options)};
      WriteBatch.prototype.update=function(ref,...args){const ctx=batchContexts.get(this);if(ctx)ctx.entries.push({operation:'update',path:ref.path,data:updatePayload(args)});return update.call(this,ref,...args)};
      WriteBatch.prototype.delete=function(ref){const ctx=batchContexts.get(this);if(ctx)ctx.entries.push({operation:'delete',path:ref.path,data:null});return remove.call(this,ref)};
      WriteBatch.prototype.commit=async function(){const ctx=batchContexts.get(this);const result=await commit.call(this);if(ctx)await persist(ctx.db,ctx.entries);return result};
    }

    const Transaction=firestore.Transaction;
    if(Transaction?.prototype){
      const set=Transaction.prototype.set,update=Transaction.prototype.update,remove=Transaction.prototype.delete;
      Transaction.prototype.set=function(ref,data,options){const ctx=transactionContexts.get(this);if(ctx)ctx.push({operation:'set',path:ref.path,data});return options===undefined?set.call(this,ref,data):set.call(this,ref,data,options)};
      Transaction.prototype.update=function(ref,...args){const ctx=transactionContexts.get(this);if(ctx)ctx.push({operation:'update',path:ref.path,data:updatePayload(args)});return update.call(this,ref,...args)};
      Transaction.prototype.delete=function(ref){const ctx=transactionContexts.get(this);if(ctx)ctx.push({operation:'delete',path:ref.path,data:null});return remove.call(this,ref)};
    }

    const Firestore=firestore.Firestore;
    if(Firestore?.prototype&&originalBatch){
      Firestore.prototype.batch=function(){const batch=originalBatch.call(this);batchContexts.set(batch,{db:this,entries:[]});return batch};
    }
    if(Firestore?.prototype&&originalRunTransaction){
      Firestore.prototype.runTransaction=async function(callback,options){
        let committed=[];
        const wrapped=tx=>{committed=[];transactionContexts.set(tx,committed);return callback(tx)};
        const result=options===undefined?await originalRunTransaction.call(this,wrapped):await originalRunTransaction.call(this,wrapped,options);
        await persist(this,committed);
        return result;
      };
    }

    Object.defineProperty(DocRef.prototype,'__systemAuditInstalled',{value:true,configurable:false});
    return true;
  }

  return{COLLECTION,VERSION,clean,classify,createEvent,install};
});
