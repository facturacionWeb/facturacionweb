(function startInvoiceItemRemovalReview(){
  const session=()=>JSON.parse(sessionStorage.getItem('currentUser')||'null'),access=session();
  if(!access){alert('Debe iniciar sesión.');window.location.href='index.html';return}
  if(!access.allowedPages?.includes(InvoiceItemRemovalPolicy.PERMISSION)){alert('No tiene permiso para acceder.');window.location.href='index.html';return}
  const db=firebase.firestore(),service=InvoiceItemRemovalService.create(db,session),el=id=>document.getElementById(id);
  const labels={pendiente:'Pendiente',aprobada:'Aprobada',rechazada:'Rechazada',cancelada:'Cancelada'},money=value=>'$'+Number(value||0).toFixed(2);
  const date=value=>InvoiceItemRemovalPolicy.asDate(value)?.toLocaleString('es-NI',{timeZone:'America/Managua'})||'—';
  let rows=[],selected=null,resolving=false,version=0;
  function render(){
    const body=el('requestsBody');body.replaceChildren();
    for(const data of rows){if(el('requestFilter').value&&data.estado!==el('requestFilter').value)continue;const tr=document.createElement('tr');
      for(const value of [date(data.creadaAt),data.factura?.consecutivo||data.invoiceId,data.factura?.clienteNombre||'',`${data.imei} / ${data.factura?.item?.brand||''} ${data.factura?.item?.model||''}`,data.solicitante?.fullName||data.solicitante?.username,labels[data.estado]||data.estado]){const td=document.createElement('td');td.textContent=value;tr.appendChild(td)}
      const td=document.createElement('td'),button=document.createElement('button');button.type='button';button.textContent='Ver solicitud';button.disabled=resolving;button.onclick=()=>show(data.id);td.appendChild(button);tr.appendChild(td);body.appendChild(tr)}
    el('listStatus').textContent=body.children.length?`${body.children.length} solicitud(es).`:'No hay solicitudes en este estado.';
  }
  async function refresh(){if(resolving)return;el('refreshList').disabled=true;el('listStatus').textContent='Cargando solicitudes…';try{const snapshot=await service.listAll();rows=snapshot.docs.map(doc=>({...doc.data(),id:doc.id})).sort((a,b)=>InvoiceItemRemovalPolicy.asDate(b.creadaAt)-InvoiceItemRemovalPolicy.asDate(a.creadaAt));render();if(selected)await show(selected.id)}catch(error){rows=[];selected=null;el('requestsBody').replaceChildren();el('detail').hidden=true;el('listStatus').textContent=error.message}finally{el('refreshList').disabled=false}}
  async function show(id){
    if(resolving)return;const current=++version;selected=null;el('detail').hidden=false;el('detailTitle').textContent='Cargando solicitud…';el('decisionForm').disabled=true;el('decisionError').textContent='';el('decisionObservation').value='';el('itemBody').replaceChildren();
    try{
      await service.actor(InvoiceItemRemovalPolicy.PERMISSION);const row=rows.find(item=>item.id===id),[requestSnap,invoiceSnap]=await Promise.all([service.get(id),service.getInvoice(row?.invoiceId||'')]);
      if(!requestSnap.exists)throw new Error('La solicitud ya no existe.');const data={...requestSnap.data(),id},invoice=invoiceSnap.exists?invoiceSnap.data():null;if(current!==version)return;selected=data;
      const changed=invoice&&InvoiceItemRemovalPolicy.signature(invoice)!==data.facturaFirma,item=data.factura.item;
      el('detailTitle').textContent=`Factura ${data.factura.consecutivo} · IMEI ${data.imei}`;
      el('requestInfo').textContent=[`Solicitud: ${id} · ${labels[data.estado]||data.estado}`,`Cliente: ${data.factura.clienteNombre}`,`Solicitante: ${data.solicitante.fullName||data.solicitante.username} (${data.solicitante.username})`,`Fecha: ${date(data.creadaAt)}`,`Motivo: ${data.motivo}`,data.resueltaPor?`Resuelta por: ${data.resueltaPor.fullName||data.resueltaPor.username} · ${date(data.resueltaAt)}`:'',data.observacion?`Observación: ${data.observacion}`:'',!invoice?'Advertencia: la factura ya no existe.':invoice.anulada?'La factura está anulada.':changed?'Advertencia: la factura cambió desde la solicitud.':'La factura coincide con la solicitud.'].filter(Boolean).join('\n');
      const tr=document.createElement('tr');for(const value of [`${item.brand} ${item.model}`,item.imei,money(item.price),`${item.discount}%`,money(item.total)]){const td=document.createElement('td');td.textContent=value;tr.appendChild(td)}el('itemBody').appendChild(tr);
      el('amountSummary').textContent=`Total actual: ${money(data.factura.total)} → Nuevo total: ${money(data.factura.resultado.total)} · Saldo actual: ${money(data.factura.saldo)} → Nuevo saldo: ${money(data.factura.resultado.saldo)}`;
      const own=data.solicitante.username===session()?.username;el('decisionForm').disabled=data.estado!=='pendiente'||own||!invoice||invoice.anulada===true||changed;if(own)el('decisionError').textContent='No puede resolver su propia solicitud.';
    }catch(error){if(current===version){selected=null;el('decisionError').textContent=error.message}}
  }
  async function decide(approve){if(resolving||!selected)return;const observation=el('decisionObservation').value.trim();if(!observation){el('decisionError').textContent='Indique una observación.';return}const reviewed=selected;resolving=true;el('decisionForm').disabled=true;render();try{await service.decide(reviewed.id,approve,observation,reviewed.facturaFirma);el('decisionError').textContent=approve?'Item retirado y devuelto al inventario.':'Solicitud rechazada.'}catch(error){alert(error.message)}finally{resolving=false;await refresh()}}
  el('requestFilter').onchange=render;el('refreshList').onclick=refresh;el('approveRequest').onclick=()=>decide(true);el('rejectRequest').onclick=()=>decide(false);refresh();
})();
