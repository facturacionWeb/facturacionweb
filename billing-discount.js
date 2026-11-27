(function startBillingDiscount(){
  'use strict';
  const service=DiscountService.create(db,()=>JSON.parse(sessionStorage.getItem('currentUser')||'null'));
  const el=id=>document.getElementById(id),money=value=>'$'+Number(value||0).toFixed(2);
  const labels={pendiente:'Pendiente',aprobada:'Aprobada',rechazada:'Rechazada',utilizada:'Utilizada',cancelada:'Cancelada',vencida:'Vencida'};
  const date=value=>DiscountPolicy.asDate(value)?.toLocaleString('es-NI',{timeZone:'America/Managua'})||'—';
  let busy=false;

  function readSale(){
    const invalidPrice = el('articleDiscountTable').querySelector('input:invalid');
    if(invalidPrice)throw new Error('Ingrese un precio de venta válido para cada artículo.');
    const config=getSelectedClientCreditConfig(),paymentType=el('paymentType').value;
    const paymentMethod=paymentType==='Credito'?`Crédito a ${config.diasCredito} días`:paymentType==='Transferencia'?`Transferencia - Banco: ${el('bankSelect').value} (#Ref: ${el('bankReference').value.trim()})`:'Efectivo';
    const items=Array.from(document.querySelectorAll('#invoiceItemsTable tbody tr')).map(row=>{
      const data=JSON.parse(row.children[0].querySelector('select').value),price=Number(row.children[2].querySelector('input').value);
      return{articleId:data.articleId,brand:data.marca||data.brand,model:data.modelo||data.model,imei:data.imei,imeiDocId:data.imeiDocId,
        imeiDocData:data.imeiDocData||{},quantity:1,price,listPrice:Number(data.precioLista??data.listPrice??data.precioVenta??data.price),
        discount:0,costo_compra:data.costo_compra||0,proveedorId:data.proveedorId||null};
    });
    return DiscountPolicy.normalizeSale({clientId:el('clientSelect').value,route:el('invoiceRoute').value,paymentType,paymentMethod,
      diasCredito:config.diasCredito,shipping:Number(el('shippingAmount').value),items});
  }

  function setBusy(value){busy=value;el('requestDiscountBtn').disabled=value;el('refreshDiscountRequestsBtn').disabled=value;el('myDiscountRequests').querySelectorAll('button').forEach(button=>button.disabled=value);}

  window.refreshArticleDiscounts=function refreshArticleDiscounts(){
    const body=el('articleDiscountTable').querySelector('tbody');body.replaceChildren();
    const rows=Array.from(document.querySelectorAll('#invoiceItemsTable tbody tr'));
    for(const row of rows){row.children[2].querySelector('input').disabled=true;row.children[3].querySelector('input').disabled=true;}
    const groups=new Map();
    for(const row of rows){const data=JSON.parse(row.children[0].querySelector('select').value),articleId=String(data.articleId||'');const listPrice=Number(data.precioLista??data.listPrice??data.precioVenta??data.price),price=Number(row.children[2].querySelector('input').value);if(!groups.has(articleId))groups.set(articleId,{articleId,label:`${data.marca||data.brand||''} ${data.modelo||data.model||''}`.trim(),listPrice,price,rows:[]});groups.get(articleId).rows.push(row);}
    const creditLocked=typeof recoveredDraftLocked!=='undefined'&&recoveredDraftLocked;
    for(const group of groups.values()){
      const tr=document.createElement('tr');const label=document.createElement('td');label.textContent=group.label;tr.appendChild(label);
      const count=document.createElement('td');count.textContent=String(group.rows.length);tr.appendChild(count);
      const list=document.createElement('td');list.textContent=money(group.listPrice);tr.appendChild(list);
      const requested=document.createElement('td');
      const input=document.createElement('input');
      input.type='number';
      input.min='0.01';
      input.step='0.01';
      input.required=true;
      input.value=group.price.toFixed(2);
      input.disabled=creditLocked;
      requested.appendChild(input);tr.appendChild(requested);const difference=document.createElement('td');tr.appendChild(difference);
      const showDifference = price => {
        const change=(price-group.listPrice)*group.rows.length;
        difference.textContent=change===0?'—':(change>0?'+':'−')+money(Math.abs(change));
      };
      input.addEventListener('input',()=>{
        if(input.validity.valid){
          const price=Number(input.value);
          for(const row of group.rows){
            const priceInput=row.children[2].querySelector('input');
            priceInput.value=price.toFixed(2);
            priceInput.dispatchEvent(new Event('input',{bubbles:true}));
          }
          showDifference(price);
        }
        updateRequestAvailability();
      });
      showDifference(group.price);
      body.appendChild(tr);
    }
    el('articleDiscountSection').hidden=!groups.size;updateRequestAvailability();
  };

  function updateRequestAvailability(){
    try{const sale=readSale();const has=sale.items.some(item=>item.price!==item.listPrice);const creditLocked=typeof recoveredDraftLocked!=='undefined'&&recoveredDraftLocked;el('requestDiscountBtn').disabled=busy||!has||creditLocked;}
    catch(_){el('requestDiscountBtn').disabled=true;}
  }

  async function requestDiscount(){
    if(busy)return;
    const reason=el('discountReason').value.trim();if(!reason){el('discountStatus').textContent='Indique el motivo del cambio de precio.';return;}
    setBusy(true);
    try{const sale=readSale();const clientName=clientNameMap[sale.clientId]||sale.clientId;await service.request(sale,reason,clientName);el('discountReason').value='';el('discountStatus').textContent='Solicitud enviada. La factura no puede emitirse con esos precios hasta recibir aprobación.';await loadMine();}
    catch(error){el('discountStatus').textContent=error.message;}
    finally{setBusy(false);updateRequestAvailability();}
  }

  async function cancelRequest(id){if(busy||!confirm('¿Cancelar esta solicitud de cambio de precio?'))return;setBusy(true);try{await service.cancel(id);await loadMine();}catch(error){alert(error.message);}finally{setBusy(false);}}

  async function restoreApproved(id){
    if(busy)return;
    if((document.querySelectorAll('#invoiceItemsTable tbody tr').length||invoicePreviewItems.length)&&!confirm('Se reemplazará la venta que está preparando. ¿Continuar?'))return;
    setBusy(true);
    try{const snap=await service.get(id);if(!snap.exists)throw new Error('La solicitud ya no existe.');const data={...snap.data(),id};if(DiscountPolicy.status(data)!=='aprobada'||DiscountPolicy.requiresNewApproval(data))throw new Error('La autorización ya no está vigente.');await loadClients();el('clientSelect').value=data.venta.clientId;if(!el('clientSelect').value)throw new Error('El cliente ya no existe.');renderPaymentOptions();el('paymentType').value=data.venta.paymentType;el('invoiceRoute').value=data.venta.route;document.querySelector('#invoiceItemsTable tbody').replaceChildren();invoicePreviewItems=data.venta.items.map(item=>({...item,marca:item.brand,modelo:item.model,precioVenta:item.price,precioLista:item.listPrice,discount:0}));saveInvoicePreviewItems();el('shippingAmount').value=data.venta.shipping;recalculateInvoice();$('#clientSelect').trigger('change.select2');updatePaymentUi();await refreshCreditDebt();el('discountStatus').textContent='Precios autorizados aplicados al borrador. Puede continuar con la factura.';}
    catch(error){alert(error.message);}
    finally{setBusy(false);window.refreshArticleDiscounts();}
  }

  async function loadMine(){
    const target=el('myDiscountRequests');
    try{const snapshot=await service.listMine();const rows=snapshot.docs.map(doc=>({...doc.data(),id:doc.id})).filter(data=>['pendiente','aprobada'].includes(DiscountPolicy.status(data))).sort((a,b)=>DiscountPolicy.asDate(b.creadaAt)-DiscountPolicy.asDate(a.creadaAt));target.replaceChildren();if(!rows.length){target.textContent='No tiene solicitudes de cambio de precio pendientes o aprobadas.';return;}for(const data of rows){const card=document.createElement('div');card.style.cssText='border:1px solid #ddd;padding:10px;margin:8px 0;border-radius:6px';const summary=DiscountPolicy.describeChanges(data.cambios);const text=document.createElement('p');const state=DiscountPolicy.status(data);text.textContent=`${data.clienteNombre} · ${summary} · ${labels[state]||state} · ${date(data.creadaAt)}${data.observacion?' · '+data.observacion:''}`;card.appendChild(text);if(DiscountPolicy.requiresNewApproval(data))text.textContent+=' · Requiere nueva solicitud';if(state==='pendiente'){const cancel=document.createElement('button');cancel.type='button';cancel.textContent='Cancelar solicitud';cancel.onclick=()=>cancelRequest(data.id);card.appendChild(cancel);}if(state==='aprobada'&&!DiscountPolicy.requiresNewApproval(data)){const apply=document.createElement('button');apply.type='button';apply.textContent='Recuperar venta con precios autorizados';apply.onclick=()=>restoreApproved(data.id);card.appendChild(apply);}target.appendChild(card);}}
    catch(error){target.textContent='No se pudieron cargar las solicitudes: '+error.message;}
  }

  async function findApproval(signature){const snapshot=await service.listMine();return snapshot.docs.map(doc=>({...doc.data(),id:doc.id})).filter(data=>DiscountPolicy.status(data)==='aprobada'&&!DiscountPolicy.requiresNewApproval(data)&&data.ventaFirma===signature).sort((a,b)=>DiscountPolicy.asDate(b.resueltaAt)-DiscountPolicy.asDate(a.resueltaAt))[0]||null;}

  window.createInvoiceWithApprovals=async function createInvoiceWithApprovals(){
    let signature,approval=null;
    try{
      const sale=readSale();
      signature=DiscountPolicy.signature(sale);
      if(sale.items.some(item=>item.price!==item.listPrice)){
        approval=await findApproval(signature);
        if(!approval){
          alert('Los cambios de precio requieren una autorización aprobada y vigente para esta venta.');
          return;
        }
      }
    }
    catch(error){alert(error.message);return;}
    const succeeded=await createInvoice(()=>{
      if(DiscountPolicy.signature(readSale())!==signature){
        throw new Error('La venta cambió. Revise los precios y vuelva a intentar.');
      }
    });
    if(succeeded&&approval){try{await service.consume(approval.id,signature);await loadMine();}catch(error){alert('La factura fue creada, pero no se pudo cerrar la autorización de precio: '+error.message);}}
    window.refreshArticleDiscounts();
  };

  window.addEventListener('load',async()=>{el('requestDiscountBtn').onclick=requestDiscount;el('refreshDiscountRequestsBtn').onclick=loadMine;new MutationObserver(mutations=>{if(mutations.some(mutation=>mutation.type==='childList'||(mutation.type==='attributes'&&mutation.target.disabled===false)))window.refreshArticleDiscounts();}).observe(document.querySelector('#invoiceItemsTable tbody'),{childList:true,subtree:true,attributes:true,attributeFilter:['disabled']});new MutationObserver(()=>window.refreshArticleDiscounts()).observe(el('clientSelect'),{attributes:true,attributeFilter:['disabled']});window.refreshArticleDiscounts();await loadMine();});
  window.addEventListener('focus',()=>{if(!busy)loadMine();});
})();
