(function startBillingVoid() {
  'use strict';
  const service = InvoiceVoidService.create(db, () => JSON.parse(sessionStorage.getItem('currentUser') || 'null'));
  const el = id => document.getElementById(id);
  const labels = { pendiente:'Pendiente', aprobada:'Aprobada', rechazada:'Rechazada', cancelada:'Cancelada' };
  const date = value => InvoiceVoidPolicy.asDate(value)?.toLocaleString('es-NI', { timeZone:'America/Managua' }) || '—';
  const money = value => 'C$' + Number(value || 0).toFixed(2);
  let selectedInvoiceId = null;
  let busy = false;

  function setBusy(value) {
    busy = value;
    el('submitVoidRequest').disabled = value;
    el('refreshVoidRequestsBtn').disabled = value;
    el('myVoidRequests').querySelectorAll('button').forEach(button => button.disabled = value);
  }

  window.anularInvoice = async function anularInvoice(invoiceId) {
    if (busy) return;
    try {
      const snap = await service.getInvoice(invoiceId);
      if (!snap.exists) throw new Error('La factura no existe.');
      const invoice = snap.data();
      if (invoice.anulada === true) throw new Error('La factura ya está anulada.');
      selectedInvoiceId = invoiceId;
      el('voidInvoiceInfo').textContent = `Factura ${invoice.consecutivo || invoiceId} · ${money(invoice.total)} · ${clientNameMap[invoice.clientId] || invoice.clientId}`;
      el('voidReason').value = '';
      el('voidRequestError').textContent = '';
      el('voidRequestDialog').showModal();
    } catch (error) { alert(error.message); }
  };

  async function submitRequest(event) {
    event.preventDefault();
    if (busy || !selectedInvoiceId) return;
    const reason = el('voidReason').value.trim();
    if (!reason) { el('voidRequestError').textContent = 'Indique el motivo de la anulación.'; return; }
    setBusy(true);
    try {
      await service.request(selectedInvoiceId, reason);
      el('voidRequestDialog').close();
      selectedInvoiceId = null;
      await loadMine();
      alert('Solicitud de anulación enviada. La factura continúa activa hasta que sea aprobada.');
    } catch (error) { el('voidRequestError').textContent = error.message; }
    finally { setBusy(false); }
  }

  async function cancelRequest(id) {
    if (busy || !confirm('¿Cancelar esta solicitud de anulación?')) return;
    setBusy(true);
    try { await service.cancel(id); await loadMine(); }
    catch (error) { alert(error.message); }
    finally { setBusy(false); }
  }

  async function loadMine() {
    const target = el('myVoidRequests');
    try {
      const snapshot = await service.listMine();
      const rows = snapshot.docs.map(doc => ({ ...doc.data(), id:doc.id }))
        .sort((a,b) => InvoiceVoidPolicy.asDate(b.creadaAt) - InvoiceVoidPolicy.asDate(a.creadaAt));
      target.replaceChildren();
      if (!rows.length) { target.textContent = 'No tiene solicitudes de anulación.'; return; }
      for (const data of rows.slice(0, 20)) {
        const card = document.createElement('div');
        card.style.cssText = 'border:1px solid #ddd;padding:10px;margin:8px 0;border-radius:6px';
        const text = document.createElement('p');
        text.textContent = `Factura ${data.factura?.consecutivo || data.invoiceId} · ${data.factura?.clienteNombre || ''} · ${money(data.factura?.total)} · ${labels[data.estado] || data.estado} · ${date(data.creadaAt)}${data.observacion ? ' · ' + data.observacion : ''}`;
        card.appendChild(text);
        if (data.estado === 'pendiente') {
          const cancel = document.createElement('button'); cancel.type='button'; cancel.textContent='Cancelar solicitud';
          cancel.disabled=busy; cancel.onclick=()=>cancelRequest(data.id); card.appendChild(cancel);
        }
        target.appendChild(card);
      }
    } catch (error) { target.textContent = 'No se pudieron cargar las solicitudes: ' + error.message; }
  }

  window.addEventListener('load', async () => {
    el('voidRequestForm').addEventListener('submit', submitRequest);
    el('closeVoidDialog').onclick = () => el('voidRequestDialog').close();
    el('refreshVoidRequestsBtn').onclick = loadMine;
    await loadMine();
  });
  window.addEventListener('focus', () => { if (!busy) { loadMine(); refreshFilteredInvoices(); } });
})();
