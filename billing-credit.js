/* Integrates with the existing invoice editor; does not replace its login. */
'use strict';
const billingCredit = CreditService.create(db, () => JSON.parse(sessionStorage.getItem('currentUser') || 'null'));
let activeCreditRequest = null;
let stopCreditRequest = null;
let creditDebt = null;
let creditCheckVersion = 0;
let billingBusy = false;
let restoringCredit = false;
let recoveredDraftLocked = false;
let cancellation = Promise.resolve();
let invoiceOperation = null;
const creditEl = id => document.getElementById(id);
const creditMoney = n => 'C$' + Number(n).toFixed(2);
const creditDate = value => CreditPolicy.asDate(value)?.toLocaleString('es-NI', { timeZone: 'America/Managua' }) || '—';
const creditLabels = { pendiente: 'Pendiente', aprobada: 'Aprobada', rechazada: 'Rechazada', utilizada: 'Utilizada', cancelada: 'Cancelada', vencida: 'Vencida' };

function setRecoveredDraftLocked(locked) {
  recoveredDraftLocked = !!locked;
  for (const id of ['clientSelect', 'invoiceRoute', 'paymentType', 'bankSelect', 'bankReference',
    'invoiceImei', 'addInvoiceItemBtn', 'saveInvoicePreviewBtn', 'shippingAmount']) {
    const control = creditEl(id);
    if (control) control.disabled = recoveredDraftLocked;
  }
  document.querySelectorAll('#invoicePreviewTable input, #invoicePreviewTable button, #invoiceItemsTable input, #invoiceItemsTable select, #invoiceItemsTable button')
    .forEach(control => control.disabled = recoveredDraftLocked);
}

function readInvoiceDraft() {
  const config = getSelectedClientCreditConfig();
  const paymentType = creditEl('paymentType').value;
  if (paymentType === 'Credito' && !config.clienteCredito) throw new Error('El cliente no tiene crédito configurado.');
  const items = Array.from(document.querySelectorAll('#invoiceItemsTable tbody tr')).map(row => {
    const data = JSON.parse(row.children[0].querySelector('select').value);
    return {
      articleId: data.articleId, brand: data.marca, model: data.modelo, imei: data.imei,
      imeiDocId: data.imeiDocId, imeiDocData: data.imeiDocData || {},
      quantity: Number(row.children[1].querySelector('input').value),
      price: Number(row.children[2].querySelector('input').value),
      precioLista: data.precioLista ?? data.listPrice ?? data.precioVenta ?? data.price,
      discount: Number(row.children[3].querySelector('input').value),
      costo_compra: data.costo_compra || 0, proveedorId: data.proveedorId || data.imeiDocData?.proveedorId || null
    };
  });
  const paymentMethod = paymentType === 'Credito' ? `Crédito a ${config.diasCredito} días`
    : paymentType === 'Transferencia'
      ? `Transferencia - Banco: ${creditEl('bankSelect').value} (#Ref: ${creditEl('bankReference').value.trim()})` : 'Efectivo';
  return CreditPolicy.sale({
    clientId: creditEl('clientSelect').value, route: creditEl('invoiceRoute').value, currency: 'N/A',
    paymentType, paymentMethod, diasCredito: config.diasCredito, items,
    shipping: Number(creditEl('shippingAmount').value)
  });
}

function renderCreditGate() {
  const isCredit = creditEl('paymentType').value === 'Credito';
  const activeState = activeCreditRequest ? CreditPolicy.status(activeCreditRequest) : null;
  setRecoveredDraftLocked(!!activeCreditRequest && ['pendiente', 'aprobada'].includes(activeState));
  creditEl('creditGate').hidden = !isCredit && !activeCreditRequest;
  const lines = [];
  let approved = false;
  if (!isCredit) lines.push('La venta de contado no requiere autorización por mora.');
  else if (creditDebt?.error) lines.push('No se pudo verificar la deuda: ' + creditDebt.error);
  else if (!creditDebt) lines.push('Verificando deuda del cliente…');
  else if (!creditDebt.facturas.length) lines.push('Cliente sin deuda vencida. Puede emitir a crédito.');
  else {
    lines.push(`Venta a crédito bloqueada: ${creditDebt.facturas.length} factura(s) vencida(s), saldo ${creditMoney(creditDebt.total)}.`);
    for (const row of creditDebt.facturas) lines.push(`${row.consecutivo}: ${creditMoney(row.saldo)}, venció ${row.fechaVencimiento} (${row.diasAtraso} días).`);
  }
  if (activeCreditRequest) {
    const state = activeState;
    lines.push(`Solicitud ${activeCreditRequest.id}: ${creditLabels[state] || state}.`);
    if (['pendiente', 'aprobada'].includes(state)) lines.push('Borrador protegido. Para modificarlo, cancele la solicitud y habilite la edición.');
    if (activeCreditRequest.observacion) lines.push('Observación: ' + activeCreditRequest.observacion);
    if (state === 'aprobada') {
      lines.push('Válida hasta: ' + creditDate(activeCreditRequest.venceAt));
      try {
        CreditPolicy.assertApproval(activeCreditRequest, readInvoiceDraft(), JSON.parse(sessionStorage.getItem('currentUser') || 'null')?.username);
        approved = true;
      } catch (e) { lines.push(e.message); }
    }
  }
  creditEl('creditStatus').textContent = lines.join('\n');
  const blocked = isCredit && (!creditDebt || !!creditDebt.error || (creditDebt.facturas.length > 0 && !approved));
  const exchangeRateBlocked = window.exchangeRateReadyForBilling !== true;
  creditEl('createInvoiceBtn').disabled = billingBusy || blocked || exchangeRateBlocked;
  const live = activeCreditRequest && ['pendiente', 'aprobada', 'cancelando', 'errorCancelacion', 'sinConexion'].includes(CreditPolicy.status(activeCreditRequest));
  creditEl('requestCreditBtn').disabled = billingBusy || !isCredit || !creditDebt?.facturas?.length || !!live;
  creditEl('cancelCreditBtn').hidden = !live;
}

async function refreshCreditDebt() {
  const version = ++creditCheckVersion;
  const clientId = creditEl('clientSelect').value;
  creditDebt = null;
  renderCreditGate();
  if (creditEl('paymentType').value !== 'Credito' || !clientId) return;
  try {
    const result = await billingCredit.debt(clientId);
    if (version === creditCheckVersion) creditDebt = result;
  } catch (error) {
    if (version === creditCheckVersion) creditDebt = { error: error.message };
  }
  if (version === creditCheckVersion) renderCreditGate();
}

function followCreditRequest(data) {
  if (stopCreditRequest) stopCreditRequest();
  activeCreditRequest = data;
  if (!data) setRecoveredDraftLocked(false);
  invoiceOperation = data ? { invoiceId: data.invoiceId, consecutivo: generarConsecutivoFactura(), signature: CreditPolicy.signature(data.venta) } : null;
  if (data) {
    stopCreditRequest = db.collection(CreditService.COLLECTION).doc(data.id).onSnapshot(snap => {
      activeCreditRequest = snap.exists ? { ...snap.data(), id: snap.id } : null;
      renderCreditGate();
    }, error => {
      // Do not leave a stale approved badge actionable after a listener failure.
      activeCreditRequest = { ...data, estado: 'sinConexion', observacion: 'Actualice la solicitud: ' + error.message };
      renderCreditGate();
    });
  }
  renderCreditGate();
}

function setBillingBusy(busy) {
  billingBusy = busy;
  creditEl('invoiceDraftForm').disabled = busy;
  creditEl('myCreditRequests').querySelectorAll('button').forEach(button => button.disabled = busy);
  creditEl('refreshRequestsBtn').disabled = busy;
  renderCreditGate();
}

async function requestCreditAuthorization() {
  if (billingBusy) return;
  setBillingBusy(true);
  try {
    await cancellation;
    const draft = readInvoiceDraft();
    const reason = creditEl('creditReason').value;
    const id = await billingCredit.request(draft, reason);
    const snap = await billingCredit.get(id);
    followCreditRequest({ ...snap.data(), id });
    creditEl('creditReason').value = '';
    await loadMyCreditRequests();
  } catch (error) { alert(error.message); }
  finally { setBillingBusy(false); await refreshCreditDebt(); }
}

async function cancelCreditAuthorization() {
  if (billingBusy || !activeCreditRequest || !confirm('La solicitud será cancelada y podrá editar este borrador. ¿Continuar?')) return;
  setBillingBusy(true);
  try {
    await billingCredit.cancel(activeCreditRequest.id);
    cancellation = Promise.resolve();
    followCreditRequest(null);
    await loadMyCreditRequests();
  } catch (error) { alert(error.message); }
  finally { setBillingBusy(false); }
}

async function cancelListedCreditRequest(id) {
  if (billingBusy || !confirm('¿Cancelar esta solicitud de crédito?')) return;
  setBillingBusy(true);
  try {
    await billingCredit.cancel(id);
    if (activeCreditRequest?.id === id) followCreditRequest(null);
    await loadMyCreditRequests();
  } catch (error) { alert(error.message); }
  finally { setBillingBusy(false); }
}

async function loadMyCreditRequests() {
  const target = creditEl('myCreditRequests');
  try {
    const snapshot = await billingCredit.listMine();
    const rows = snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id }))
      .filter(row => ['pendiente', 'aprobada'].includes(CreditPolicy.status(row)))
      .sort((a,b) => CreditPolicy.asDate(b.creadaAt) - CreditPolicy.asDate(a.creadaAt));
    target.replaceChildren();
    if (!rows.length) target.textContent = 'No tiene solicitudes.';
    for (const row of rows) {
      const card = document.createElement('div');
      card.className = 'credit-request-card';
      const text = document.createElement('p');
      const state = CreditPolicy.status(row);
      text.textContent = `${row.clienteNombre} · ${creditMoney(row.venta.total)} · ${creditLabels[state] || state} · ${creditDate(row.creadaAt)}${row.observacion ? ' · ' + row.observacion : ''}`;
      card.appendChild(text);
      const recover = document.createElement('button');
      recover.textContent = 'Recuperar venta';
      recover.disabled = billingBusy;
      recover.onclick = () => restoreCreditRequest(row.id);
      card.appendChild(recover);
      const cancel = document.createElement('button');
      cancel.textContent = 'Cancelar solicitud';
      cancel.disabled = billingBusy;
      cancel.onclick = () => cancelListedCreditRequest(row.id);
      card.appendChild(cancel);
      target.appendChild(card);
    }
  } catch (error) { target.textContent = 'No se pudieron cargar las solicitudes: ' + error.message; }
}

async function restoreCreditRequest(id) {
  if (billingBusy) return;
  if ((document.querySelector('#invoiceItemsTable tbody tr') || invoicePreviewItems.length) && !confirm('Se reemplazará la venta que está preparando. ¿Continuar?')) return;
  setBillingBusy(true);
  restoringCredit = true;
  try {
    await cancellation;
    const snap = await billingCredit.get(id);
    const data = snap.data();
    const current = JSON.parse(sessionStorage.getItem('currentUser') || 'null');
    if (!snap.exists || data.solicitante.username !== current?.username) throw new Error('No puede recuperar esta solicitud.');
    if (['utilizada', 'cancelada'].includes(data.estado)) throw new Error('Esta solicitud ya fue utilizada o cancelada.');
    // Refresh configuration without rewriting the agreed terms in the saved request.
    await loadClients();
    creditEl('clientSelect').value = data.clientId;
    if (!creditEl('clientSelect').value) throw new Error('El cliente ya no existe.');
    renderPaymentOptions();
    creditEl('paymentType').value = 'Credito';
    creditEl('invoiceRoute').value = data.venta.route;
    document.querySelector('#invoiceItemsTable tbody').replaceChildren();
    invoicePreviewItems = data.venta.items.map(item => ({ ...item, marca: item.brand, modelo: item.model, precioVenta: item.price }));
    saveInvoicePreviewItems();
    creditEl('shippingAmount').value = data.venta.shipping;
    recalculateInvoice();
    $('#clientSelect').trigger('change.select2');
    followCreditRequest({ ...data, id });
    setRecoveredDraftLocked(true);
    updatePaymentUi();
    // Covers mutations queued while reconstructing table rows.
    await Promise.resolve();
  } catch (error) { alert(error.message); }
  finally {
    restoringCredit = false;
    setBillingBusy(false);
    await refreshCreditDebt();
  }
}

async function createInvoice(validatePrices) {
  if (billingBusy) return;
  setBillingBusy(true);
  let saved = false;
  try {
    await cancellation;
    validatePrices?.();
    const draft = readInvoiceDraft();
    const signature = CreditPolicy.signature(draft);
    if (!invoiceOperation || invoiceOperation.signature !== signature) {
      invoiceOperation = { invoiceId: db.collection('facturas').doc().id, consecutivo: generarConsecutivoFactura(), signature };
    }
    creditEl('createInvoiceBtn').textContent = 'Creando factura…';
    const result = await billingCredit.issue(draft, { ...invoiceOperation, requestId: activeCreditRequest?.id || null });
    saved = true;
    followCreditRequest(null);
    document.querySelector('#invoiceItemsTable tbody').replaceChildren();
    invoicePreviewItems = [];
    updateInvoicePreviewTable();
    creditEl('shippingAmount').value = '0';
    recalculateInvoice();
    // Clear the draft before rendering/printing; a presentation failure must not invite duplicate issuance.
    displayInvoice(result.id, result.invoice);
    refreshFilteredInvoices();
    await loadMyCreditRequests();
    alert('Factura creada con éxito.');
  } catch (error) {
    alert(saved ? 'La factura fue guardada, pero no se pudo actualizar la pantalla: ' + error.message : error.message);
  } finally {
    creditEl('createInvoiceBtn').textContent = 'Crear Factura 💵';
    setBillingBusy(false);
    await refreshCreditDebt();
  }
  return saved;
}

window.addEventListener('load', async () => {
  await window.billingClientsReady;
  creditEl('requestCreditBtn').onclick = requestCreditAuthorization;
  creditEl('cancelCreditBtn').onclick = cancelCreditAuthorization;
  creditEl('refreshDebtBtn').onclick = refreshCreditDebt;
  creditEl('refreshRequestsBtn').onclick = loadMyCreditRequests;
  creditEl('paymentType').addEventListener('change', refreshCreditDebt);
  $('#clientSelect').on('change.creditGate', refreshCreditDebt);
  window.addEventListener('focus', () => { if (!billingBusy) refreshCreditDebt(); });
  setInterval(renderCreditGate, 30000); // Expiry never depends on a scheduled job.
  await refreshCreditDebt();
  await loadMyCreditRequests();
});
