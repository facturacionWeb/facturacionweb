(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.InvoiceItemRemovalPolicy=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  const PERMISSION='autorizacionesretiroitems';
  function asDate(value){
    if(value==null)return null;
    const date=typeof value.toDate==='function'?value.toDate():typeof value.seconds==='number'?new Date(value.seconds*1000):value instanceof Date?value:new Date(value);
    return Number.isNaN(date.getTime())?null:date;
  }
  function money(value){const number=Number(value);if(!Number.isFinite(number))throw new Error('La factura contiene un monto inválido.');return Math.round((number+Number.EPSILON)*100)/100}
  function itemSnapshot(item){return{
    articleId:String(item?.articleId||''),brand:String(item?.brand||''),model:String(item?.model||''),imei:String(item?.imei||''),
    imeiDocId:String(item?.imeiDocId||item?.imei||''),quantity:Number(item?.quantity||0),price:money(item?.price||0),
    discount:Number(item?.discount||0),total:money(item?.total||0),proveedorId:item?.proveedorId||null,imeiDocData:item?.imeiDocData||{}
  }}
  function signature(invoice){return JSON.stringify({
    anulada:invoice?.anulada===true,clientId:String(invoice?.clientId||''),consecutivo:String(invoice?.consecutivo||''),
    total:money(invoice?.total||0),saldo:money(invoice?.saldo??invoice?.total??0),shipping:money(invoice?.shipping||0),
    tipoCambio:Number(invoice?.tipoCambio||0),items:(invoice?.items||[]).map(item=>{const row=itemSnapshot(item);return{articleId:row.articleId,imei:row.imei,imeiDocId:row.imeiDocId,quantity:row.quantity,price:row.price,discount:row.discount,total:row.total}})
  })}
  function result(invoice,itemIndex){
    const items=invoice?.items||[],item=items[itemIndex];
    if(!item)throw new Error('El item seleccionado ya no existe en la factura.');
    if(!item.imei||!item.articleId)throw new Error('El item no tiene IMEI o artículo asociado.');
    const remaining=items.filter((_,index)=>index!==itemIndex);
    const total=money(remaining.reduce((sum,row)=>sum+Number(row.total||0),0)+Number(invoice.shipping||0));
    const currentBalance=Number(invoice.saldo!==undefined?invoice.saldo:invoice.total)||0;
    const balance=money(Math.max(currentBalance-Number(item.total||0),0));
    return{item:itemSnapshot(item),itemIndex,items:remaining,total,saldo:balance};
  }
  function snapshot(invoice,id,clientName,itemIndex){
    const calculated=result(invoice,itemIndex);
    return{id,consecutivo:String(invoice.consecutivo||id),clientId:String(invoice.clientId||''),clienteNombre:clientName||String(invoice.clientId||''),
      route:String(invoice.route||''),paymentType:String(invoice.paymentType||''),total:money(invoice.total||0),saldo:money(invoice.saldo??invoice.total??0),
      shipping:money(invoice.shipping||0),fecha:invoice.fecha||null,item:calculated.item,itemIndex,
      resultado:{total:calculated.total,saldo:calculated.saldo}}
  }
  return{PERMISSION,asDate,money,itemSnapshot,signature,result,snapshot};
});
