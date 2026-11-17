(function startInvoiceVoidReview() {
  const accessUser = JSON.parse(sessionStorage.getItem('currentUser') || 'null');
  if (!accessUser) { alert('Debes iniciar sesión para continuar.'); window.location.href = 'index.html'; return; }
  if (!accessUser.allowedPages?.includes(InvoiceVoidPolicy.PERMISSION)) {
    alert('No tienes permiso para acceder a esta página.'); window.location.href = 'index.html'; return;
  }
  const db = firebase.firestore();
  const session = () => JSON.parse(sessionStorage.getItem('currentUser') || 'null');
  const service = InvoiceVoidService.create(db, session);
  const el = id => document.getElementById(id);
  const labels = { pendiente:'Pendiente', aprobada:'Aprobada', rechazada:'Rechazada', cancelada:'Cancelada' };
  const money = value => 'C$' + Number(value || 0).toFixed(2);
  const date = value => InvoiceVoidPolicy.asDate(value)?.toLocaleString('es-NI', { timeZone:'America/Managua' }) || '—';
  let rows = [], selected = null, resolving = false, detailVersion = 0;

  function renderList() {
    const target = el('requestsBody'); target.replaceChildren();
    for (const data of rows) {
      if (el('requestFilter').value && data.estado !== el('requestFilter').value) continue;
      const row = document.createElement('tr');
      for (const value of [date(data.creadaAt), data.factura?.consecutivo || data.invoiceId,
        data.factura?.clienteNombre || data.factura?.clientId, data.solicitante.fullName || data.solicitante.username,
        money(data.factura?.total), labels[data.estado] || data.estado]) {
        const cell = document.createElement('td'); cell.textContent = value; row.appendChild(cell);
      }
      const cell = document.createElement('td'); const button = document.createElement('button');
      button.type = 'button'; button.textContent = 'Ver solicitud'; button.disabled = resolving;
      button.onclick = () => showDetail(data.id); cell.appendChild(button); row.appendChild(cell); target.appendChild(row);
    }
    el('listStatus').textContent = target.children.length ? `${target.children.length} solicitud(es).` : 'No hay solicitudes en este estado.';
  }

  async function refresh() {
    if (resolving) return;
    el('refreshList').disabled = true; el('listStatus').textContent = 'Cargando solicitudes…';
    try {
      const snapshot = await service.listAll();
      rows = snapshot.docs.map(doc => ({ ...doc.data(), id:doc.id }))
        .sort((a,b) => InvoiceVoidPolicy.asDate(b.creadaAt) - InvoiceVoidPolicy.asDate(a.creadaAt));
      renderList();
      if (selected) await showDetail(selected.id);
    } catch (error) {
      rows=[]; selected=null; el('requestsBody').replaceChildren(); el('detail').hidden=true; el('listStatus').textContent=error.message;
    } finally { el('refreshList').disabled=false; }
  }

  async function showDetail(id) {
    if (resolving) return;
    const version=++detailVersion; selected=null; el('detail').hidden=false;
    el('detailTitle').textContent='Cargando solicitud…'; el('decisionForm').disabled=true;
    el('decisionError').textContent=''; el('decisionObservation').value=''; el('invoiceItems').replaceChildren();
    try {
      await service.actor(InvoiceVoidPolicy.PERMISSION);
      const [requestSnap, invoiceSnap] = await Promise.all([service.get(id), service.getInvoice(rows.find(row=>row.id===id)?.invoiceId || '')]);
      if (!requestSnap.exists) throw new Error('La solicitud ya no existe.');
      const data={...requestSnap.data(),id};
      const currentInvoice = invoiceSnap.exists ? invoiceSnap.data() : null;
      if (version!==detailVersion) return;
      selected=data; const invoice=data.factura;
      el('detailTitle').textContent=`Factura ${invoice.consecutivo || data.invoiceId}`;
      const changed = currentInvoice && InvoiceVoidPolicy.signature(currentInvoice)!==data.facturaFirma;
      el('requestInfo').textContent=[
        `Solicitud: ${id} · ${labels[data.estado] || data.estado}`,
        `Cliente: ${invoice.clienteNombre}`,
        `Solicitante: ${data.solicitante.fullName || data.solicitante.username} (${data.solicitante.username})`,
        `Fecha: ${date(data.creadaAt)}`, `Motivo: ${data.motivo}`,
        data.resueltaPor ? `Resuelta por: ${data.resueltaPor.fullName || data.resueltaPor.username} · ${date(data.resueltaAt)}` : '',
        data.observacion ? `Observación: ${data.observacion}` : '',
        !currentInvoice ? 'Advertencia: la factura ya no existe.' : currentInvoice.anulada ? 'La factura ya está anulada.' : changed ? 'Advertencia: la factura cambió después de crear la solicitud.' : 'La factura continúa activa y coincide con la solicitud.'
      ].filter(Boolean).join('\n');
      for (const item of invoice.items || []) {
        const row=document.createElement('tr');
        for (const value of [`${item.brand} ${item.model} / ${item.imei}`,item.quantity,money(item.price),`${item.discount}%`,money(item.total)]) {
          const cell=document.createElement('td'); cell.textContent=value; row.appendChild(cell);
        }
        el('invoiceItems').appendChild(row);
      }
      el('invoiceTotal').textContent=`Envío: ${money(invoice.shipping)} · Total: ${money(invoice.total)} · Saldo: ${money(invoice.saldo)} · Pago: ${invoice.paymentType}`;
      const own=data.solicitante.username===session()?.username;
      el('decisionForm').disabled=data.estado!=='pendiente'||own||!currentInvoice||currentInvoice.anulada===true||changed;
      if (own) el('decisionError').textContent='No puede resolver su propia solicitud.';
    } catch (error) { if(version===detailVersion){ selected=null; el('decisionError').textContent=error.message; } }
  }

  async function decide(approve) {
    if (resolving||!selected) return;
    const observation=el('decisionObservation').value.trim();
    if(!observation){el('decisionError').textContent='Indique una observación.';return;}
    const reviewed=selected; resolving=true; el('decisionForm').disabled=true; el('refreshList').disabled=true; renderList();
    try {
      await service.decide(reviewed.id,approve,observation,reviewed.facturaFirma);
      el('decisionError').textContent=approve?'Factura anulada y productos devueltos al inventario.':'Solicitud rechazada.';
    } catch(error){alert(error.message);}
    finally{resolving=false;el('refreshList').disabled=false;await refresh();}
  }

  el('requestFilter').onchange=renderList; el('refreshList').onclick=refresh;
  el('approveRequest').onclick=()=>decide(true); el('rejectRequest').onclick=()=>decide(false);
  window.addEventListener('focus',refresh); refresh();
})();
