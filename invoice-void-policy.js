(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.InvoiceVoidPolicy = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const PERMISSION = 'autorizacionesanulacion';

  function asDate(value) {
    if (value == null) return null;
    const date = typeof value.toDate === 'function' ? value.toDate()
      : typeof value.seconds === 'number' ? new Date(value.seconds * 1000)
      : value instanceof Date ? value : new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  function money(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) throw new Error('La factura contiene un monto inválido.');
    return Math.round((number + Number.EPSILON) * 100) / 100;
  }

  function itemSnapshot(item) {
    return {
      articleId: String(item.articleId || ''), brand: String(item.brand || ''), model: String(item.model || ''),
      imei: String(item.imei || ''), imeiDocId: String(item.imeiDocId || item.imei || ''),
      quantity: Number(item.quantity || 0), price: money(item.price || 0), discount: Number(item.discount || 0),
      total: money(item.total || 0), proveedorId: item.proveedorId || null, imeiDocData: item.imeiDocData || {}
    };
  }

  function snapshot(invoice, id, clientName) {
    return {
      id, consecutivo: String(invoice.consecutivo || id), clientId: String(invoice.clientId || ''),
      clienteNombre: clientName || String(invoice.clientId || ''), route: String(invoice.route || ''),
      paymentType: String(invoice.paymentType || ''), paymentMethod: String(invoice.paymentMethod || ''),
      total: money(invoice.total || 0), saldo: money(invoice.saldo ?? invoice.total ?? 0),
      shipping: money(invoice.shipping || 0), fecha: invoice.fecha || null,
      items: (invoice.items || []).map(itemSnapshot)
    };
  }

  function signature(invoice) {
    return JSON.stringify({
      anulada: invoice.anulada === true,
      clientId: String(invoice.clientId || ''), consecutivo: String(invoice.consecutivo || ''),
      route: String(invoice.route || ''), paymentType: String(invoice.paymentType || ''),
      total: money(invoice.total || 0), saldo: money(invoice.saldo ?? invoice.total ?? 0),
      shipping: money(invoice.shipping || 0),
      items: (invoice.items || []).map(item => {
        const row = itemSnapshot(item);
        return { articleId: row.articleId, imei: row.imei, imeiDocId: row.imeiDocId,
          quantity: row.quantity, price: row.price, discount: row.discount, total: row.total };
      })
    });
  }

  return { PERMISSION, asDate, money, snapshot, signature };
});
