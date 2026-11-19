(function(){
  const P=WarrantyPolicy;
  const db=firebase.firestore();
  const service=WarrantyService.create(db);
  let clients=[];
  let warranties=[];
  let currentWarranty=null;
  let busy=false;
  const el=id=>document.getElementById(id);
  const escapeHtml=value=>String(value??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#039;');
  const normalize=value=>String(value??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  const formatDate=value=>{const date=P.asDate(value);return date?date.toLocaleString('es-NI',{timeZone:'America/Managua',dateStyle:'medium',timeStyle:'short'}):'—'};
  const clientName=client=>[client.nombreCliente,client.nombreTienda].filter(Boolean).join(' - ')||'Cliente sin nombre';

  function switchTab(tab){
    const report=tab==='report';
    el('registerTab').classList.toggle('active',!report);el('reportTab').classList.toggle('active',report);
    el('registerPanel').classList.toggle('active',!report);el('reportPanel').classList.toggle('active',report);
    if(report)loadWarranties();
  }
  function setBusy(value){busy=value;el('saveWarrantyBtn').disabled=value;el('refreshWarrantiesBtn').disabled=value;el('detailActions').querySelectorAll('button').forEach(button=>button.disabled=value)}

  async function loadClients(){
    const snapshot=await db.collection('clientes').get({source:'server'});
    clients=snapshot.docs.map(doc=>({id:doc.id,...doc.data()})).sort((a,b)=>clientName(a).localeCompare(clientName(b),'es',{sensitivity:'base'}));
  }
  function renderClientResults(){
    const query=normalize(el('clientSearch').value.trim());
    const results=clients.filter(client=>!query||normalize(`${clientName(client)} ${client.telefono||''}`).includes(query)).slice(0,30);
    const box=el('clientResults');
    box.innerHTML=results.map(client=>`<button type="button" class="client-result" data-client-id="${escapeHtml(client.id)}"><strong>${escapeHtml(clientName(client))}</strong><br><small>Teléfono: ${escapeHtml(client.telefono||'No registrado')}</small></button>`).join('')||'<div class="client-result">No se encontraron clientes.</div>';
    box.classList.remove('hidden');
    box.querySelectorAll('[data-client-id]').forEach(button=>button.onclick=()=>selectClient(button.dataset.clientId));
  }
  function selectClient(id){
    const client=clients.find(item=>item.id===id);if(!client)return;
    el('clientId').value=id;el('clientSearch').value=clientName(client);el('clientResults').classList.add('hidden');
    el('selectedClient').innerHTML=`<strong>${escapeHtml(clientName(client))}</strong><br>Teléfono: ${escapeHtml(client.telefono||'No registrado')}`;
    el('selectedClient').classList.remove('hidden');
  }
  function readCreateForm(){return P.createInput({clientId:el('clientId').value,cedula:el('cedula').value,imei:el('imei').value,
    fechaCompra:el('fechaCompra').value,contrasenaEquipo:el('contrasenaEquipo').value,fallaReportada:el('fallaReportada').value,
    icloudUsuario:el('icloudUsuario').value,icloudContrasena:el('icloudContrasena').value})}
  function resetForm(){el('warrantyForm').reset();el('clientId').value='';el('selectedClient').classList.add('hidden');el('clientResults').classList.add('hidden')}

  function normalizePhone(value){
    let digits=String(value||'').replace(/\D/g,'');
    if(digits.length===8)digits='505'+digits;
    return digits;
  }
  function shareText(warranty){
    const icloud=warranty.icloudUsuario||warranty.icloudContrasena?`\nCuenta iCloud: ${warranty.icloudUsuario||'No indicada'}\nContraseña iCloud: ${warranty.icloudContrasena||'No indicada'}`:'';
    return `*Recepción de garantía ${warranty.numero}*\nCliente: ${warranty.cliente.nombre}\nCédula: ${warranty.cedula}\nIMEI: ${warranty.imei}\nFecha de compra: ${warranty.fechaCompra}\nFalla reportada: ${warranty.fallaReportada}\nContraseña del teléfono: ${warranty.contrasenaEquipo}${icloud}\nEstado: ${P.stateLabel(warranty.estado)}`;
  }
  function whatsappUrl(warranty){const phone=normalizePhone(warranty.cliente?.telefono);return `https://wa.me/${phone}?text=${encodeURIComponent(shareText(warranty))}`}

  async function submitWarranty(event){
    event.preventDefault();if(busy)return;
    let input,shareWindow=null;
    try{input=readCreateForm();shareWindow=window.open('about:blank','garantiaWhatsapp')}catch(error){el('formStatus').textContent=error.message;return}
    setBusy(true);el('formStatus').textContent='Guardando garantía…';
    try{
      const saved=await service.create(input);warranties.unshift(saved);resetForm();renderWarranties();openDetail(saved.id);
      el('formStatus').textContent=`Garantía ${saved.numero} registrada correctamente.`;
      if(shareWindow)shareWindow.location.href=whatsappUrl(saved);else window.open(whatsappUrl(saved),'_blank');
    }catch(error){if(shareWindow)shareWindow.close();console.error(error);el('formStatus').textContent=error.message}
    finally{setBusy(false)}
  }

  async function loadWarranties(){
    el('reportStatus').textContent='Cargando garantías…';
    try{const snapshot=await service.list();warranties=snapshot.docs.map(doc=>({id:doc.id,...doc.data()}));renderWarranties()}
    catch(error){console.error(error);el('reportStatus').textContent='No se pudieron cargar las garantías: '+error.message}
  }
  function filteredWarranties(){
    const state=el('stateFilter').value,query=normalize(el('warrantySearch').value.trim());
    return warranties.filter(item=>(!state||item.estado===state)&&(!query||normalize(`${item.numero} ${item.imei} ${item.cedula} ${item.cliente?.nombre} ${item.cliente?.tienda}`).includes(query)));
  }
  function resolutionLabel(item){return item.resolucion?.etiqueta||P.RESOLUTIONS[item.resolucion?.tipo]||'—'}
  function renderWarranties(){
    const counts=Object.fromEntries(Object.values(P.STATES).map(state=>[state,warranties.filter(item=>item.estado===state).length]));
    el('countReceived').textContent=counts.recibida||0;el('countWorkshop').textContent=counts.en_taller||0;el('countReady').textContent=counts.pendiente_entrega||0;el('countDelivered').textContent=counts.entregada||0;
    const rows=filteredWarranties();
    el('warrantiesBody').innerHTML=rows.map(item=>`<tr><td><strong>${escapeHtml(item.numero)}</strong></td><td>${escapeHtml(formatDate(item.recibidaAt))}</td><td>${escapeHtml(item.cliente?.nombre||'—')}<br><small>${escapeHtml(item.cliente?.telefono||'—')}</small></td><td>${escapeHtml(item.imei)}</td><td><span class="pill ${escapeHtml(item.estado)}">${escapeHtml(P.stateLabel(item.estado))}</span></td><td>${item.taller?`${escapeHtml(item.taller.nombre)}<br><small>Orden: ${escapeHtml(item.taller.ordenServicio)}</small>`:'—'}${item.resolucion?`<br><strong>${escapeHtml(resolutionLabel(item))}</strong>`:''}</td><td><button class="primary" type="button" data-detail-id="${escapeHtml(item.id)}">Ver / gestionar</button></td></tr>`).join('')||'<tr><td colspan="7">No hay garantías para los filtros seleccionados.</td></tr>';
    el('warrantiesBody').querySelectorAll('[data-detail-id]').forEach(button=>button.onclick=()=>openDetail(button.dataset.detailId));
    el('reportStatus').textContent=`${rows.length} garantía(s) encontrada(s).`;
  }

  function detailHtml(item){
    const resolution=item.resolucion;
    const history=(item.historial||[]).map(row=>`<li><strong>${escapeHtml(row.accion)}</strong> — ${escapeHtml(formatDate(row.fecha))}<br><small>${escapeHtml(row.usuario?.fullName||row.usuario?.username||'Usuario')} (${escapeHtml(row.usuario?.username||'')})${row.detalle?' · '+escapeHtml(row.detalle):''}</small></li>`).join('');
    const workshop=item.taller?`<section class="detail-section"><h3>Información del taller</h3><div class="detail-grid"><div><strong>Taller:</strong> ${escapeHtml(item.taller.nombre)}</div><div><strong>Orden de servicio:</strong> ${escapeHtml(item.taller.ordenServicio)}</div><div><strong>Enviado:</strong> ${escapeHtml(formatDate(item.enviadaTallerAt))}</div></div></section>`:'';
    const resolutionBlock=resolution?`<section class="detail-section"><h3>Resolución del taller</h3><div class="detail-grid"><div><strong>Resolución:</strong> ${escapeHtml(resolutionLabel(item))}</div><div><strong>Fecha:</strong> ${escapeHtml(formatDate(item.resueltaAt))}</div>${resolution.nuevoImei?`<div><strong>IMEI nuevo:</strong> ${escapeHtml(resolution.nuevoImei)}</div>`:''}${resolution.numeroNotaCredito?`<div><strong>Nota de crédito:</strong> ${escapeHtml(resolution.numeroNotaCredito)}</div>`:''}<div class="full"><strong>Observación:</strong> ${escapeHtml(resolution.observacion||'—')}</div></div></section>`:'';
    const signature=resolution?`<section class="detail-section delivery-document"><h3>Constancia de entrega</h3><p>El cliente declara haber recibido el equipo o la solución indicada en esta garantía.</p><div class="signature"><div>Firma del cliente</div><div>Firma de quien entrega</div></div></section>`:'';
    return `<header><h2>Garantía ${escapeHtml(item.numero)}</h2><p><strong>Estado:</strong> <span class="pill ${escapeHtml(item.estado)}">${escapeHtml(P.stateLabel(item.estado))}</span></p></header><section class="detail-section"><h3>Cliente y equipo</h3><div class="detail-grid"><div><strong>Cliente:</strong> ${escapeHtml(item.cliente?.nombre)}</div><div><strong>Tienda:</strong> ${escapeHtml(item.cliente?.tienda||'—')}</div><div><strong>Cédula:</strong> ${escapeHtml(item.cedula)}</div><div><strong>Teléfono:</strong> ${escapeHtml(item.cliente?.telefono)}</div><div><strong>IMEI:</strong> ${escapeHtml(item.imei)}</div><div><strong>Fecha de compra:</strong> ${escapeHtml(item.fechaCompra)}</div><div><strong>Recibida:</strong> ${escapeHtml(formatDate(item.recibidaAt))}</div><div><strong>Contraseña del teléfono:</strong> ${escapeHtml(item.contrasenaEquipo)}</div><div><strong>Usuario iCloud:</strong> ${escapeHtml(item.icloudUsuario||'No indicado')}</div><div><strong>Contraseña iCloud:</strong> ${escapeHtml(item.icloudContrasena||'No indicada')}</div><div class="full"><strong>Falla reportada:</strong> ${escapeHtml(item.fallaReportada)}</div></div></section>${workshop}${resolutionBlock}<section class="detail-section"><h3>Historial</h3><ol class="history">${history}</ol></section>${signature}`;
  }
  function openDetail(id){
    currentWarranty=warranties.find(item=>item.id===id);if(!currentWarranty)return;
    el('warrantyDocument').innerHTML=detailHtml(currentWarranty);renderDetailActions();
    el('workflowForm').classList.add('hidden');el('workflowForm').innerHTML='';el('detailStatus').textContent='';
    el('detailModal').classList.add('open');el('detailModal').setAttribute('aria-hidden','false');
  }
  function closeDetail(){el('detailModal').classList.remove('open');el('detailModal').setAttribute('aria-hidden','true');currentWarranty=null}
  function actionButton(label,className,handler){const button=document.createElement('button');button.type='button';button.className=className;button.textContent=label;button.onclick=handler;return button}
  function renderDetailActions(){
    const box=el('detailActions');box.replaceChildren();
    box.appendChild(actionButton('Compartir por WhatsApp','primary',shareWarrantyByWhatsapp));
    if(currentWarranty.estado===P.STATES.RECEIVED)box.appendChild(actionButton('Enviar a taller','success',showWorkshopForm));
    if(currentWarranty.estado===P.STATES.WORKSHOP)box.appendChild(actionButton('Registrar resolución','success',showResolutionForm));
    if([P.STATES.READY,P.STATES.DELIVERED].includes(currentWarranty.estado))box.appendChild(actionButton('Descargar documento de entrega (PDF)','secondary',downloadDeliveryPdf));
    if(currentWarranty.estado===P.STATES.READY)box.appendChild(actionButton('Confirmar entrega y cerrar','success',confirmDelivery));
  }
  function showWorkshopForm(){
    const box=el('workflowForm');box.classList.remove('hidden');box.innerHTML=`<h3>Enviar equipo al taller</h3><div class="grid"><div class="field"><label for="workshopName">Nombre del taller</label><input id="workshopName" maxlength="300"></div><div class="field"><label for="serviceOrder">Orden de servicio</label><input id="serviceOrder" maxlength="300"></div></div><div class="actions"><button id="saveWorkshopBtn" class="success" type="button">Guardar envío al taller</button></div>`;
    el('saveWorkshopBtn').onclick=saveWorkshop;
  }
  async function saveWorkshop(){
    if(busy)return;setBusy(true);el('detailStatus').textContent='Guardando envío al taller…';
    try{const saved=await service.sendToWorkshop(currentWarranty.id,{nombre:el('workshopName').value,ordenServicio:el('serviceOrder').value});replaceWarranty(saved);openDetail(saved.id)}
    catch(error){el('detailStatus').textContent=error.message}finally{setBusy(false)}
  }
  function showResolutionForm(){
    const options=Object.entries(P.RESOLUTIONS).map(([value,label])=>`<option value="${value}">${escapeHtml(label)}</option>`).join('');
    const box=el('workflowForm');box.classList.remove('hidden');box.innerHTML=`<h3>Registrar resolución del taller</h3><div class="grid"><div class="field"><label for="resolutionType">Resolución</label><select id="resolutionType"><option value="">Seleccione</option>${options}</select></div><div id="newImeiField" class="field hidden"><label for="newImei">IMEI del teléfono nuevo</label><input id="newImei" maxlength="80"></div><div id="creditNoteField" class="field hidden"><label for="creditNoteNumber">Número de nota de crédito</label><input id="creditNoteNumber" maxlength="150"></div><div class="field full"><label for="resolutionObservation">Observación del taller</label><textarea id="resolutionObservation" maxlength="4000"></textarea></div></div><div class="actions"><button id="saveResolutionBtn" class="success" type="button">Guardar resolución</button></div>`;
    el('resolutionType').onchange=()=>{el('newImeiField').classList.toggle('hidden',el('resolutionType').value!=='cambiado');el('creditNoteField').classList.toggle('hidden',el('resolutionType').value!=='nota_credito')};
    el('saveResolutionBtn').onclick=saveResolution;
  }
  async function saveResolution(){
    if(busy)return;setBusy(true);el('detailStatus').textContent='Guardando resolución…';
    try{const saved=await service.resolve(currentWarranty.id,{tipo:el('resolutionType').value,nuevoImei:el('newImei')?.value,numeroNotaCredito:el('creditNoteNumber')?.value,observacion:el('resolutionObservation').value});replaceWarranty(saved);openDetail(saved.id)}
    catch(error){el('detailStatus').textContent=error.message}finally{setBusy(false)}
  }
  async function confirmDelivery(){
    if(busy||!confirm('¿Confirma que el equipo o la solución fue entregada al cliente? Esta acción cerrará el caso.'))return;
    setBusy(true);el('detailStatus').textContent='Cerrando garantía…';
    try{const saved=await service.deliver(currentWarranty.id);replaceWarranty(saved);openDetail(saved.id)}
    catch(error){el('detailStatus').textContent=error.message}finally{setBusy(false)}
  }
  function replaceWarranty(saved){const index=warranties.findIndex(item=>item.id===saved.id);if(index>=0)warranties[index]=saved;else warranties.unshift(saved);renderWarranties()}

  function downloadBlob(blob,filename){const link=document.createElement('a');link.href=URL.createObjectURL(blob);link.download=filename;link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000)}
  async function downloadDeliveryPdf(){
    if(!currentWarranty||busy)return;
    setBusy(true);el('detailStatus').textContent='Generando documento PDF…';
    const documentNode=el('warrantyDocument');
    try{
      if(typeof html2canvas==='undefined'||!window.jspdf?.jsPDF)throw new Error('No se pudo cargar el generador de PDF. Intente nuevamente con conexión a internet.');
      const canvas=await html2canvas(documentNode,{backgroundColor:'#fff',scale:2,useCORS:true,logging:false});
      const {jsPDF}=window.jspdf;
      const pdf=new jsPDF({orientation:'portrait',unit:'mm',format:'a4'});
      const pageWidth=210,pageHeight=297,margin=12,usableWidth=pageWidth-(margin*2),usableHeight=pageHeight-(margin*2);
      const pagePixelHeight=Math.floor((canvas.width*usableHeight)/usableWidth);
      let sourceY=0,page=0;
      while(sourceY<canvas.height){
        const sliceHeight=Math.min(pagePixelHeight,canvas.height-sourceY);
        const slice=document.createElement('canvas');slice.width=canvas.width;slice.height=sliceHeight;
        slice.getContext('2d').drawImage(canvas,0,sourceY,canvas.width,sliceHeight,0,0,canvas.width,sliceHeight);
        const renderedHeight=(sliceHeight*usableWidth)/canvas.width;
        if(page>0)pdf.addPage();
        pdf.addImage(slice.toDataURL('image/png'),'PNG',margin,margin,usableWidth,renderedHeight,undefined,'FAST');
        sourceY+=sliceHeight;page++;
      }
      pdf.save(`entrega-garantia-${currentWarranty.numero}.pdf`);
      el('detailStatus').textContent='Documento PDF descargado correctamente.';
    }catch(error){console.error(error);el('detailStatus').textContent=error.message}
    finally{setBusy(false)}
  }
  async function shareWarrantyByWhatsapp(){
    if(!currentWarranty||busy)return;setBusy(true);el('detailStatus').textContent='Preparando comprobante…';
    const documentNode=el('warrantyDocument');
    try{
      if(typeof html2canvas==='undefined')throw new Error('No se pudo cargar el generador de imagen.');
      documentNode.classList.add('sharing');
      const canvas=await html2canvas(documentNode,{backgroundColor:'#fff',scale:2,useCORS:true});
      const blob=await new Promise((resolve,reject)=>canvas.toBlob(value=>value?resolve(value):reject(new Error('No se pudo generar la imagen.')),'image/png'));
      const filename=`garantia-${currentWarranty.numero}.png`,file=new File([blob],filename,{type:'image/png'});
      if(navigator.share&&navigator.canShare&&navigator.canShare({files:[file]}))await navigator.share({title:`Garantía ${currentWarranty.numero}`,text:shareText(currentWarranty),files:[file]});
      else{downloadBlob(blob,filename);window.open(whatsappUrl(currentWarranty),'_blank');el('detailStatus').textContent='Se descargó el comprobante para adjuntarlo en WhatsApp.'}
    }catch(error){if(error?.name!=='AbortError'){console.error(error);window.open(whatsappUrl(currentWarranty),'_blank');el('detailStatus').textContent='Se abrió WhatsApp con la información de la garantía.'}}
    finally{documentNode.classList.remove('sharing');setBusy(false)}
  }

  el('registerTab').onclick=()=>switchTab('register');el('reportTab').onclick=()=>switchTab('report');
  el('clientSearch').oninput=()=>{el('clientId').value='';el('selectedClient').classList.add('hidden');renderClientResults()};
  el('clientSearch').onfocus=renderClientResults;document.addEventListener('click',event=>{if(!event.target.closest('#clientSearch')&&!event.target.closest('#clientResults'))el('clientResults').classList.add('hidden')});
  el('warrantyForm').onsubmit=submitWarranty;el('warrantySearch').oninput=renderWarranties;el('stateFilter').onchange=renderWarranties;el('refreshWarrantiesBtn').onclick=loadWarranties;
  document.querySelectorAll('.summary-card').forEach(card=>card.onclick=()=>{el('stateFilter').value=card.dataset.state;renderWarranties()});
  el('closeDetailBtn').onclick=closeDetail;el('detailModal').onclick=event=>{if(event.target===el('detailModal'))closeDetail()};document.addEventListener('keydown',event=>{if(event.key==='Escape')closeDetail()});
  window.addEventListener('load',async()=>{try{await Promise.all([loadClients(),loadWarranties()])}catch(error){console.error(error);el('formStatus').textContent='No se pudieron cargar los datos: '+error.message}});
})();
