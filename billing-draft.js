(function startInvoiceDrafts() {
  'use strict';

  const el = id => document.getElementById(id);
  const currentUser = () => {
    try { return JSON.parse(sessionStorage.getItem('currentUser') || 'null'); }
    catch (_) { return null; }
  };
  let draftStore = null;
  let storageError = null;
  try { draftStore = InvoiceDraftStore.create(localStorage, currentUser); }
  catch (error) { storageError = error; }
  let ready = false;
  let restoring = false;
  let saveTimer = null;

  function status(message, hasDraft = false, error = false) {
    const target = el('invoiceDraftStatus');
    const text = el('invoiceDraftStatusText');
    const discard = el('discardInvoiceDraftBtn');
    text.textContent = message;
    target.classList.toggle('error', error);
    discard.hidden = !hasDraft;
  }

  function itemFromRow(row) {
    const data = JSON.parse(row.children[0].querySelector('select').value);
    const price = Number(row.children[2].querySelector('input').value);
    return {
      ...data,
      precioVenta: price,
      precioLista: Number(data.precioLista ?? data.listPrice ?? data.precioVenta ?? data.price ?? price),
      discount: 0,
      total: price
    };
  }

  function capture() {
    return {
      clientId: el('clientSelect').value,
      route: el('invoiceRoute').value,
      paymentType: el('paymentType').value,
      bank: el('bankSelect').value,
      bankReference: el('bankReference').value,
      shipping: el('shippingAmount').value,
      creditReason: el('creditReason').value,
      discountReason: el('discountReason').value,
      previewItems: invoicePreviewItems.map(item => ({ ...item })),
      items: Array.from(document.querySelectorAll('#invoiceItemsTable tbody tr')).map(itemFromRow)
    };
  }

  function saveNow() {
    if (!ready || restoring) return;
    clearTimeout(saveTimer);
    saveTimer = null;
    if (!draftStore) {
      status('El navegador no permite guardar borradores: ' + storageError.message, false, true);
      return;
    }
    try {
      const record = draftStore.save(capture());
      if (!record) {
        status('La factura se guardará automáticamente cuando agregue un IMEI.');
        return;
      }
      const time = new Date(record.updatedAt).toLocaleTimeString('es-NI', { hour: '2-digit', minute: '2-digit' });
      status(`Borrador guardado automáticamente a las ${time}.`, true);
    } catch (error) {
      status('No se pudo guardar el borrador: ' + error.message, true, true);
    }
  }

  function scheduleSave() {
    if (!ready || restoring) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 200);
  }

  function setValue(id, value) {
    const control = el(id);
    if (control && value !== undefined && value !== null) control.value = String(value);
  }

  async function restore() {
    if (!draftStore) {
      ready = true;
      status('El navegador no permite guardar borradores: ' + storageError.message, false, true);
      return;
    }
    let record;
    try { record = draftStore.load(); }
    catch (error) {
      ready = true;
      status('No se pudo consultar el borrador: ' + error.message, false, true);
      return;
    }
    if (!record) {
      ready = true;
      status('La factura se guardará automáticamente cuando agregue un IMEI.');
      return;
    }

    restoring = true;
    try {
      const draft = record.draft;
      if (draft.clientId && !Array.from(el('clientSelect').options).some(option => option.value === draft.clientId)) {
        throw new Error('El cliente del borrador ya no existe. El borrador se conservó sin cambios.');
      }
      setValue('clientSelect', draft.clientId);
      renderPaymentOptions();
      if (Array.from(el('paymentType').options).some(option => option.value === draft.paymentType)) {
        setValue('paymentType', draft.paymentType);
      }
      setValue('invoiceRoute', draft.route);
      setValue('bankSelect', draft.bank);
      setValue('bankReference', draft.bankReference);
      setValue('shippingAmount', draft.shipping ?? 0);
      setValue('creditReason', draft.creditReason);
      setValue('discountReason', draft.discountReason);

      document.querySelector('#invoiceItemsTable tbody').replaceChildren();
      invoicePreviewItems = Array.isArray(draft.items) ? draft.items.map(item => ({ ...item })) : [];
      if (invoicePreviewItems.length) saveInvoicePreviewItems();
      invoicePreviewItems = Array.isArray(draft.previewItems) ? draft.previewItems.map(item => ({ ...item })) : [];
      updateInvoicePreviewTable();
      recalculateInvoice();
      updatePaymentUi();
      $('#clientSelect').trigger('change.select2');
      window.refreshArticleDiscounts?.();
      if (typeof refreshCreditDebt === 'function') await refreshCreditDebt();

      const when = new Date(record.updatedAt).toLocaleString('es-NI');
      status(`Borrador recuperado. Último cambio: ${when}.`, true);
    } catch (error) {
      status('No se pudo recuperar el borrador: ' + error.message, true, true);
    } finally {
      restoring = false;
      ready = true;
    }
  }

  function resetForm() {
    document.querySelector('#invoiceItemsTable tbody').replaceChildren();
    invoicePreviewItems = [];
    updateInvoicePreviewTable();
    setValue('invoiceRoute', 'SIN RUTA');
    setValue('bankSelect', 'BAC');
    setValue('bankReference', '');
    setValue('shippingAmount', '0');
    setValue('creditReason', '');
    setValue('discountReason', '');
    renderPaymentOptions();
    setValue('paymentType', 'Efectivo');
    updatePaymentUi();
    recalculateInvoice();
    window.refreshArticleDiscounts?.();
    if (typeof refreshCreditDebt === 'function') refreshCreditDebt();
  }

  function discard() {
    if (!draftStore) return;
    if (typeof recoveredDraftLocked !== 'undefined' && recoveredDraftLocked) {
      alert('Este borrador está asociado a una solicitud de crédito. Cancele primero la solicitud para poder descartarlo.');
      return;
    }
    if (!confirm('¿Descartar definitivamente el borrador de esta factura?')) return;
    restoring = true;
    try {
      draftStore.clear();
      resetForm();
      status('Borrador descartado. La próxima factura se guardará al agregar un IMEI.');
    } finally {
      restoring = false;
    }
  }

  window.addEventListener('load', async () => {
    await window.billingClientsReady;
    el('discardInvoiceDraftBtn').addEventListener('click', discard);
    el('invoiceDraftForm').addEventListener('input', scheduleSave);
    el('invoiceDraftForm').addEventListener('change', scheduleSave);
    new MutationObserver(scheduleSave).observe(el('invoicePreviewTable').querySelector('tbody'), { childList: true, subtree: true });
    new MutationObserver(scheduleSave).observe(el('invoiceItemsTable').querySelector('tbody'), { childList: true, subtree: true });
    await restore();
  });

  window.addEventListener('beforeunload', saveNow);
})();
