/* Shared by billing, account statements and tests. No Firebase dependency. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CreditPolicy = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const DAY = 86400000;
  const PERMISSION = 'autorizacionescredito';
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Managua', year: 'numeric', month: '2-digit', day: '2-digit'
  });
  function money(value) {
    if (value == null || value === '') throw new Error('Falta un monto.');
    const n = Number(value);
    if (!Number.isFinite(n)) throw new Error('Hay un monto inválido.');
    return Math.round((n + Number.EPSILON) * 100) / 100;
  }
  function asDate(value) {
    if (value == null) return null;
    let date;
    if (typeof value.toDate === 'function') date = value.toDate();
    else if (typeof value.seconds === 'number') date = new Date(value.seconds * 1000);
    else date = value instanceof Date ? value : new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  function validDay(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const d = new Date(value + 'T00:00:00Z');
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value ? value : null;
  }
  function day(value = new Date()) {
    const date = asDate(value);
    if (!date) throw new Error('Fecha inválida.');
    const parts = Object.fromEntries(formatter.formatToParts(date).map(p => [p.type, p.value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
  }
  function legacyDay(value) {
    const iso = validDay(value);
    if (iso) return iso;
    const m = String(value || '').match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{2}|\d{4})(?:\s.*)?$/);
    if (!m) return null;
    return validDay(`${m[3].length === 2 ? '20' + m[3] : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`);
  }
  function addDays(dateDay, days) {
    if (!validDay(dateDay) || !Number.isInteger(days) || days < 0) throw new Error('Plazo de crédito inválido.');
    return new Date(Date.parse(dateDay + 'T00:00:00Z') + days * DAY).toISOString().slice(0, 10);
  }
  function emissionDay(invoice) {
    if (invoice.fecha != null) {
      const date = asDate(invoice.fecha);
      if (date) return day(date);
    }
    return legacyDay(invoice.fechaStr);
  }
  function dueDay(invoice) {
    if (invoice.fechaVencimiento != null) {
      const explicit = validDay(invoice.fechaVencimiento);
      if (explicit) return explicit;
      if (typeof invoice.fechaVencimiento === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(invoice.fechaVencimiento)) throw new Error('La factura tiene un vencimiento inválido.');
      const date = asDate(invoice.fechaVencimiento);
      if (date) return day(date);
      throw new Error('La factura tiene un vencimiento inválido.');
    }
    let days = invoice.diasCredito;
    if (days == null || days === '') {
      const match = String(invoice.paymentMethod || '').match(/cr[eé]dito\s+a\s+(\d+)\s*d[ií]as?/i);
      days = match ? Number(match[1]) : NaN;
    }
    const issued = emissionDay(invoice);
    if (!issued || !Number.isInteger(Number(days)) || Number(days) < 0) {
      throw new Error('Faltan fecha o días de crédito; revise la factura histórica.');
    }
    return addDays(issued, Number(days));
  }
  function remainingDays(invoice, now = new Date()) {
    return Math.round((Date.parse(dueDay(invoice) + 'T00:00:00Z') - Date.parse(day(now) + 'T00:00:00Z')) / DAY);
  }
  function balance(invoice, abonos = []) {
    // saldo is authoritative: item returns also update it, not just payments.
    const value = invoice.saldo != null ? money(invoice.saldo)
      : money(money(invoice.total) - abonos.reduce((sum, a) => sum + money(a.amount), 0));
    return Math.max(0, value);
  }
  function status(request, now = new Date()) {
    if (request.estado === 'aprobada') {
      const expiry = asDate(request.venceAt);
      if (!expiry || expiry.getTime() <= asDate(now).getTime()) return 'vencida';
    }
    return request.estado;
  }
  function sale(input) {
    if (!input.clientId || !input.route) throw new Error('Seleccione cliente y ruta.');
    if (!['Credito', 'Efectivo', 'Transferencia'].includes(input.paymentType)) throw new Error('Forma de pago inválida.');
    if (!Array.isArray(input.items) || !input.items.length) throw new Error('Agregue productos a la factura.');
    const seen = new Set();
    const items = input.items.map(item => {
      const quantity = Number(item.quantity);
      const price = money(item.price);
      const discount = Number(item.discount);
      if (quantity !== 1 || price <= 0 || !Number.isFinite(discount) || discount < 0 || discount >= 100) {
        throw new Error('Revise cantidades, precios y descuentos.');
      }
      const id = String(item.imeiDocId || '');
      if (!id || !item.imei || !item.articleId || seen.has(id) || seen.has('imei:' + item.imei)) {
        throw new Error('Hay un IMEI duplicado o sin referencia de inventario.');
      }
      seen.add(id); seen.add('imei:' + item.imei);
      return {
        articleId: String(item.articleId), brand: String(item.brand || ''), model: String(item.model || ''),
        imei: String(item.imei), imeiDocId: id, quantity, price, discount,
        total: money(quantity * price * (1 - discount / 100)),
        costo_compra: money(item.costo_compra || 0), proveedorId: item.proveedorId || null,
        imeiDocData: item.imeiDocData || {},
        ...(item.precioLista != null ? { precioLista: money(item.precioLista) } : {})
      };
    });
    const shipping = money(input.shipping);
    if (shipping < 0) throw new Error('El envío no puede ser negativo.');
    const days = input.paymentType === 'Credito' ? Number(input.diasCredito) : 0;
    if (input.paymentType === 'Credito' && (!Number.isInteger(days) || days <= 0)) throw new Error('El cliente no tiene un plazo de crédito válido.');
    return {
      clientId: String(input.clientId), route: String(input.route), currency: String(input.currency || 'N/A'),
      paymentType: input.paymentType, paymentMethod: String(input.paymentMethod || ''), diasCredito: days,
      items, shipping, total: money(items.reduce((sum, i) => sum + i.total, 0) + shipping)
    };
  }
  function signature(input) {
    const normalized = sale(input);
    // Preserve the existing signature. It already includes the agreed sale price.
    normalized.items = normalized.items.map(({ imeiDocData, precioLista, ...item }) => item);
    return JSON.stringify(normalized);
  }
  function assertApproval(request, draft, username, now = new Date()) {
    if (request.solicitante.username !== username) throw new Error('La autorización pertenece a otro vendedor.');
    if (status(request, now) !== 'aprobada') throw new Error('La autorización no está aprobada, ya se utilizó o venció.');
    if (signature(request.venta) !== signature(draft)) throw new Error('La venta cambió. Solicite una nueva autorización.');
  }
  return { PERMISSION, money, asDate, day, legacyDay, addDays, emissionDay, dueDay, remainingDays, balance, status, sale, signature, assertApproval };
});
