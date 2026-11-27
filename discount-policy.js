(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;else root.DiscountPolicy=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  const PERMISSION='autorizacionesdescuentos';
  function money(value){const n=Number(value);if(!Number.isFinite(n))throw new Error('Hay un monto inválido.');return Math.round((n+Number.EPSILON)*100)/100;}
  function asDate(value){if(value==null)return null;const d=typeof value.toDate==='function'?value.toDate():typeof value.seconds==='number'?new Date(value.seconds*1000):value instanceof Date?value:new Date(value);return Number.isNaN(d.getTime())?null:d;}
  function normalizeSale(input){
    if(!input?.clientId||!input?.route)throw new Error('Seleccione cliente y ruta.');
    if(!Array.isArray(input.items)||!input.items.length)throw new Error('Agregue productos a la factura.');
    return {clientId:String(input.clientId),route:String(input.route),paymentType:String(input.paymentType||''),
      paymentMethod:String(input.paymentMethod||''),diasCredito:Number(input.diasCredito||0),shipping:money(input.shipping||0),
      items:input.items.map(item=>({articleId:String(item.articleId||''),brand:String(item.brand||item.marca||''),
        model:String(item.model||item.modelo||''),imei:String(item.imei||''),imeiDocId:String(item.imeiDocId||''),
        imeiDocData:item.imeiDocData||{},quantity:1,price:money(item.price??item.precioVenta),
        listPrice:money(item.listPrice??item.precioLista??item.price??item.precioVenta),discount:0,
        total:money(item.price??item.precioVenta),costo_compra:money(item.costo_compra||0),proveedorId:item.proveedorId||null}))};
  }
  function signature(input){
    const sale=normalizeSale(input);
    return JSON.stringify({clientId:sale.clientId,route:sale.route,paymentType:sale.paymentType,paymentMethod:sale.paymentMethod,
      diasCredito:sale.diasCredito,shipping:sale.shipping,items:sale.items.map(item=>({articleId:item.articleId,imei:item.imei,
        imeiDocId:item.imeiDocId,price:item.price,listPrice:item.listPrice}))});
  }
  function changes(input){
    const sale=normalizeSale(input),groups=new Map();
    for(const item of sale.items){
      if(!item.articleId||!item.imei||!item.imeiDocId)throw new Error('Hay productos sin referencia de inventario.');
      if(item.price<=0||item.listPrice<0)throw new Error('Revise el precio de venta y el precio de lista.');
      const current=groups.get(item.articleId);
      if(current&&(current.listPrice!==item.listPrice||current.requestedPrice!==item.price))throw new Error('Todos los IMEI del mismo artículo deben tener el mismo precio.');
      if(!current)groups.set(item.articleId,{articleId:item.articleId,brand:item.brand,model:item.model,
        quantity:0,listPrice:item.listPrice,requestedPrice:item.price,savingsPerItem:money(item.listPrice-item.price)});
      groups.get(item.articleId).quantity++;
    }
    const rows=[...groups.values()].filter(row=>row.requestedPrice!==row.listPrice);
    if(!rows.length)throw new Error('No hay cambios de precio para solicitar.');
    return rows.map(row=>({...row,totalSavings:money(row.savingsPerItem*row.quantity)}));
  }
  function requiresNewApproval(request){
    return !(request.version>=2) && (request.venta?.items||[]).some(item=>item.price>item.listPrice);
  }
  function describeChanges(rows=[]){
    const increases=rows.filter(row=>row.requestedPrice>row.listPrice).length;
    const discounts=rows.filter(row=>row.requestedPrice<row.listPrice).length;
    return [increases&&`${increases} aumento(s)`,discounts&&`${discounts} descuento(s)`].filter(Boolean).join(' · ');
  }
  function status(request,now=new Date()){
    if(request.estado==='aprobada'){
      const expiry=asDate(request.venceAt);if(!expiry||expiry.getTime()<=asDate(now).getTime())return'vencida';
    }
    return request.estado;
  }
  return{PERMISSION,money,asDate,normalizeSale,signature,changes,status,requiresNewApproval,describeChanges};
});
