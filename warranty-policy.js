(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  root.WarrantyPolicy=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  const COLLECTION='garantias';
  const PERMISSION='garantias';
  const STATES={
    RECEIVED:'recibida',
    WORKSHOP:'en_taller',
    READY:'pendiente_entrega',
    DELIVERED:'entregada'
  };
  const STATE_LABELS={
    recibida:'Recibida',
    en_taller:'En taller',
    pendiente_entrega:'Pendiente de entrega',
    entregada:'Entregada'
  };
  const RESOLUTIONS={
    fuera_garantia_mal_uso:'Fuera de garantía por mal uso',
    sin_cobertura:'Sin cobertura de garantía',
    reparado:'Reparado',
    cambiado:'Cambiado',
    nota_credito:'Nota de crédito'
  };

  function text(value,max=2000){return String(value??'').trim().slice(0,max)}
  function required(value,label,max){const result=text(value,max);if(!result)throw new Error(`${label} es obligatorio.`);return result}
  function asDate(value){
    if(value&&typeof value.toDate==='function')return value.toDate();
    if(value instanceof Date)return new Date(value.getTime());
    if(typeof value==='string'&&value){const date=new Date(value.length===10?`${value}T00:00:00`:value);return isNaN(date)?null:date}
    return null;
  }
  function day(value){
    const raw=required(value,'La fecha de compra',10);
    if(!/^\d{4}-\d{2}-\d{2}$/.test(raw)||!asDate(raw))throw new Error('La fecha de compra no es válida.');
    return raw;
  }
  function createInput(input){
    return{
      clientId:required(input?.clientId,'El cliente',150),
      cedula:required(input?.cedula,'El número de cédula',80),
      imei:required(input?.imei,'El IMEI',80),
      fallaReportada:required(input?.fallaReportada,'La falla reportada',4000),
      fechaCompra:day(input?.fechaCompra),
      contrasenaEquipo:required(input?.contrasenaEquipo,'La contraseña del teléfono',500),
      icloudUsuario:text(input?.icloudUsuario,500),
      icloudContrasena:text(input?.icloudContrasena,500)
    };
  }
  function workshopInput(input){return{
    nombre:required(input?.nombre,'El nombre del taller',300),
    ordenServicio:required(input?.ordenServicio,'La orden de servicio',300)
  }}
  function resolutionInput(input){
    const tipo=required(input?.tipo,'La resolución del taller',80);
    if(!RESOLUTIONS[tipo])throw new Error('La resolución seleccionada no es válida.');
    const result={tipo,etiqueta:RESOLUTIONS[tipo],observacion:text(input?.observacion,4000)};
    if(tipo==='cambiado')result.nuevoImei=required(input?.nuevoImei,'El IMEI del teléfono nuevo',80);
    if(tipo==='nota_credito')result.numeroNotaCredito=required(input?.numeroNotaCredito,'El número de nota de crédito',150);
    return result;
  }
  function assertState(warranty,expected){
    if(!warranty)throw new Error('La garantía no existe.');
    if(warranty.estado!==expected)throw new Error(`La garantía debe estar en estado ${STATE_LABELS[expected]}.`);
  }
  function nextState(current,action){
    const transitions={
      enviar_taller:{from:STATES.RECEIVED,to:STATES.WORKSHOP},
      resolver:{from:STATES.WORKSHOP,to:STATES.READY},
      entregar:{from:STATES.READY,to:STATES.DELIVERED}
    };
    const transition=transitions[action];
    if(!transition||transition.from!==current)throw new Error('La operación no corresponde al estado actual de la garantía.');
    return transition.to;
  }
  function stateLabel(value){return STATE_LABELS[value]||value||'Sin estado'}
  return{COLLECTION,PERMISSION,STATES,STATE_LABELS,RESOLUTIONS,text,asDate,day,createInput,workshopInput,resolutionInput,assertState,nextState,stateLabel};
});
