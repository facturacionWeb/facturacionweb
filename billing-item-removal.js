(function startBillingItemRemoval(){
  'use strict';
  const service=InvoiceItemRemovalService.create(db,()=>JSON.parse(sessionStorage.getItem('currentUser')||'null'));
  const el=id=>document.getElementById(id),labels={pendiente:'Pendiente',aprobada:'Aprobada',rechazada:'Rechazada',cancelada:'Cancelada'};
  const date=value=>InvoiceItemRemovalPolicy.asDate(value)?.toLocaleString('es-NI',{timeZone:'America/Managua'})||'—';
  const money=value=>'$'+Number(value||0).toFixed(2);
  let selected=null,busy=false;
  function setBusy(value){busy=value;el('submitItemRemovalRequest').disabled=value;el('refreshItemRemovalRequestsBtn').disabled=value;el('myItemRemovalRequests').querySelectorAll('button').forEach(button=>button.disabled=value)}
  async function openRequest(invoiceId,itemIndex,imei){
    if(busy)return;
    try{
      const snap=await service.getInvoice(invoiceId);if(!snap.exists)throw new Error('La factura no existe.');
      const invoice=snap.data(),calculated=InvoiceItemRemovalPolicy.result(invoice,itemIndex);
      if(calculated.item.imei!==String(imei||''))throw new Error('La factura cambió. Abra el detalle nuevamente.');
      selected={invoiceId,itemIndex,imei};
      el('itemRemovalInfo').textContent=`Factura ${invoice.consecutivo||invoiceId} · ${calculated.item.brand} ${calculated.item.model} · IMEI ${imei} · ${money(calculated.item.total)}`;
      el('itemRemovalReason').value='';el('itemRemovalError').textContent='';el('itemRemovalDialog').showModal();
    }catch(error){alert(error.message)}
  }
  async function submit(event){
    event.preventDefault();if(busy||!selected)return;const reason=el('itemRemovalReason').value.trim();
    if(!reason){el('itemRemovalError').textContent='Indique el motivo del retiro.';return}
    setBusy(true);
    try{await service.request(selected.invoiceId,selected.itemIndex,selected.imei,reason);el('itemRemovalDialog').close();selected=null;await loadMine();alert('Solicitud enviada. El IMEI permanecerá en la factura hasta que sea aprobada.')}
    catch(error){el('itemRemovalError').textContent=error.message}finally{setBusy(false)}
  }
  async function cancel(id){if(busy||!confirm('¿Cancelar esta solicitud de retiro?'))return;setBusy(true);try{await service.cancel(id);await loadMine()}catch(error){alert(error.message)}finally{setBusy(false)}}
  async function loadMine(){
    const target=el('myItemRemovalRequests');
    try{
      const snapshot=await service.listMine(),rows=snapshot.docs.map(doc=>({...doc.data(),id:doc.id})).sort((a,b)=>InvoiceItemRemovalPolicy.asDate(b.creadaAt)-InvoiceItemRemovalPolicy.asDate(a.creadaAt));
      target.replaceChildren();if(!rows.length){target.textContent='No tiene solicitudes de retiro de items.';return}
      for(const data of rows.slice(0,30)){
        const card=document.createElement('div');card.style.cssText='border:1px solid #ddd;padding:10px;margin:8px 0;border-radius:6px';
        const text=document.createElement('p');text.textContent=`Factura ${data.factura?.consecutivo||data.invoiceId} · IMEI ${data.imei} · ${data.factura?.item?.brand||''} ${data.factura?.item?.model||''} · ${money(data.factura?.item?.total)} · ${labels[data.estado]||data.estado} · ${date(data.creadaAt)}${data.observacion?' · '+data.observacion:''}`;card.appendChild(text);
        if(data.estado==='pendiente'){const button=document.createElement('button');button.type='button';button.textContent='Cancelar solicitud';button.onclick=()=>cancel(data.id);card.appendChild(button)}
        target.appendChild(card);
      }
    }catch(error){target.textContent='No se pudieron cargar las solicitudes: '+error.message}
  }
  document.addEventListener('click',event=>{const button=event.target.closest('.request-invoice-item-removal-btn');if(button)openRequest(button.dataset.invoiceId,Number(button.dataset.index),button.dataset.imei)});
  window.addEventListener('load',async()=>{el('itemRemovalRequestForm').onsubmit=submit;el('closeItemRemovalDialog').onclick=()=>el('itemRemovalDialog').close();el('refreshItemRemovalRequestsBtn').onclick=loadMine;await loadMine()});
  window.addEventListener('focus',()=>{if(!busy){loadMine();refreshFilteredInvoices()}});
})();
