(function startRouteCutAuthorizationReview(){
  'use strict';
  const session=()=>JSON.parse(sessionStorage.getItem('currentUser')||'null');
  const access=session();
  if(!access){alert('Debe iniciar sesión.');location.href='index.html';return;}
  if(!access.allowedPages?.includes(RouteCutPolicy.AUTHORIZATION_PERMISSION)){alert('No tiene permiso para acceder a esta página.');location.href='index.html';return;}
  const db=firebase.firestore();
  const service=RouteCutAuthorizationService.create(db,session);
  const el=id=>document.getElementById(id);
  const labels={pendiente:'Pendiente',aprobada:'Aprobada',rechazada:'Rechazada',cancelada:'Cancelada'};
  const money=value=>'$'+Number(value||0).toLocaleString('es-NI',{minimumFractionDigits:2,maximumFractionDigits:2});
  const date=value=>RouteCutPolicy.asDate(value)?.toLocaleString('es-NI',{timeZone:'America/Managua'})||'—';
  let rows=[],selected=null,busy=false;

  function renderList(){
    const body=el('requestsBody');body.replaceChildren();
    for(const data of rows){
      if(el('requestFilter').value&&data.estado!==el('requestFilter').value)continue;
      const tr=document.createElement('tr');
      const summary=data.resumen||RouteCutPolicy.summarize([]);
      for(const value of [date(data.creadaAt),`${date(data.inicioAt)} — ${date(data.finAt)}`,
        data.solicitante.fullName||data.solicitante.username,money(summary.totalVentas?.monto),
        money(summary.totalAbonos?.monto),labels[data.estado]||data.estado]){
        const td=document.createElement('td');td.textContent=value;tr.appendChild(td);
      }
      const td=document.createElement('td'),button=document.createElement('button');button.type='button';button.textContent='Ver solicitud';button.disabled=busy;button.onclick=()=>showDetail(data.id);td.appendChild(button);tr.appendChild(td);body.appendChild(tr);
    }
    el('listStatus').textContent=body.children.length?`${body.children.length} solicitud(es).`:'No hay solicitudes en este estado.';
  }

  async function refresh(){
    if(busy)return;el('refreshList').disabled=true;el('listStatus').textContent='Cargando solicitudes…';
    try{
      const snapshot=await service.listAll();
      rows=snapshot.docs.map(doc=>({...doc.data(),id:doc.id})).sort((a,b)=>RouteCutPolicy.asDate(b.creadaAt)-RouteCutPolicy.asDate(a.creadaAt));
      renderList();
      if(selected)await showDetail(selected.id);
    }catch(error){rows=[];selected=null;el('requestsBody').replaceChildren();el('detail').hidden=true;el('listStatus').textContent=error.message;}
    finally{el('refreshList').disabled=false;}
  }

  async function showDetail(id){
    if(busy)return;el('detail').hidden=false;el('detailTitle').textContent='Cargando solicitud…';el('decisionForm').disabled=true;el('decisionError').textContent='';el('decisionObservation').value='';
    try{
      const snap=await service.get(id);if(!snap.exists)throw new Error('La solicitud ya no existe.');
      selected={...snap.data(),id};const data=selected,summary=data.resumen||RouteCutPolicy.summarize([]);
      el('detailTitle').textContent=`Corte solicitado por ${data.solicitante.fullName||data.solicitante.username}`;
      el('requestInfo').textContent=[`Solicitud: ${id} · ${labels[data.estado]||data.estado}`,
        `Solicitante: ${data.solicitante.fullName||data.solicitante.username} (${data.solicitante.username})`,
        `Ruta: ${data.solicitante.userLocation||'N/A'}`,`Período: ${date(data.inicioAt)} — ${date(data.finAt)}`,
        `Motivo: ${data.motivo}`,data.resueltaPor?`Resuelta por: ${data.resueltaPor.fullName||data.resueltaPor.username} · ${date(data.resueltaAt)}`:'',data.observacion?`Observación: ${data.observacion}`:''].filter(Boolean).join('\n');
      el('summaryBody').innerHTML=RouteCutPolicy.CATEGORY_ORDER.map(key=>`<tr><td>${RouteCutPolicy.CATEGORY_LABELS[key]}</td><td>${summary[key]?.cantidad||0}</td><td>${money(summary[key]?.monto)}</td></tr>`).join('');
      el('summaryTotal').textContent=`Ventas: ${money(summary.totalVentas?.monto)} · Abonos: ${money(summary.totalAbonos?.monto)} · Total: ${money(summary.totalGeneral)}`;
      el('movementsBody').innerHTML=(data.movimientos||[]).map(item=>`<tr><td>${date(item.fecha)}</td><td>${item.tipo}</td><td>${item.referencia}</td><td>${item.metodoPago}</td><td>${money(item.monto)}</td></tr>`).join('');
      const own=data.solicitante.username===session()?.username;
      el('decisionForm').disabled=data.estado!=='pendiente'||own;
      if(own)el('decisionError').textContent='No puede resolver su propia solicitud.';
    }catch(error){selected=null;el('decisionError').textContent=error.message;}
  }

  async function decide(approve){
    if(busy||!selected)return;const observation=el('decisionObservation').value.trim();
    if(!observation){el('decisionError').textContent='Indique una observación.';return;}
    const request=selected;busy=true;el('decisionForm').disabled=true;renderList();
    try{await service.decide(request.id,approve,observation,request.cuadreFirma);alert(approve?'Corte aprobado y realizado correctamente.':'Solicitud rechazada.');}
    catch(error){alert(error.message);}
    finally{busy=false;await refresh();}
  }

  el('requestFilter').onchange=renderList;el('refreshList').onclick=refresh;
  el('approveRequest').onclick=()=>decide(true);el('rejectRequest').onclick=()=>decide(false);
  window.addEventListener('focus',refresh);refresh();
})();
