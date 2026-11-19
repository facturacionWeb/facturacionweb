(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RouteCutPolicy = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const COLLECTION = 'cortesRuta';
  const STATE_COLLECTION = 'estadoCortesRuta';
  const CONFIG_COLLECTION = 'configuracion';
  const CONFIG_DOCUMENT = 'cortesRuta';
  const HISTORY_PERMISSION = 'reportecortesruta';
  const AUTHORIZATION_PERMISSION = 'autorizacionescortesruta';
  const REQUESTS_COLLECTION = 'solicitudesCorteRuta';
  const CATEGORY_ORDER = ['ventasEfectivo', 'ventasTransferencia', 'abonosEfectivo', 'abonosTransferencia'];
  const CATEGORY_LABELS = {
    ventasEfectivo: 'Ventas de contado en efectivo',
    ventasTransferencia: 'Ventas de contado por transferencia',
    abonosEfectivo: 'Abonos recibidos en efectivo',
    abonosTransferencia: 'Abonos recibidos por transferencia'
  };

  function asDate(value) {
    if (!value) return null;
    if (typeof value.toDate === 'function') return value.toDate();
    if (typeof value.seconds === 'number') return new Date(value.seconds * 1000);
    const date = value instanceof Date ? value : new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  function sameMoment(left, right) {
    const a = asDate(left), b = asDate(right);
    return a === null || b === null ? a === b : a.getTime() === b.getTime();
  }

  function inPeriod(value, start, end) {
    const date = asDate(value);
    const from = asDate(start);
    const to = asDate(end);
    if (!date || !to) return false;
    return (!from || date >= from) && date < to;
  }

  function userName(data) {
    return String(data?.usuario?.username || '').trim();
  }

  function invoiceMovement(record, username, start, end) {
    const data = record.data || {};
    if (data.anulada === true || userName(data) !== username || !inPeriod(data.fecha, start, end)) return null;
    if (!['Efectivo', 'Transferencia'].includes(data.paymentType)) return null;
    const amount = Number(data.total);
    if (!Number.isFinite(amount)) return null;
    return {
      tipo: 'venta',
      categoria: data.paymentType === 'Efectivo' ? 'ventasEfectivo' : 'ventasTransferencia',
      referencia: data.consecutivo || record.id,
      documento: record.path || `facturas/${record.id}`,
      fecha: asDate(data.fecha),
      metodoPago: data.paymentType,
      monto: amount
    };
  }

  function paymentMovement(record, username, start, end) {
    const data = record.data || {};
    if (userName(data) !== username || !inPeriod(data.dateTime, start, end)) return null;
    if (!['Efectivo', 'Transferencia'].includes(data.metodoPago)) return null;
    const amount = Number(data.amount);
    if (!Number.isFinite(amount)) return null;
    return {
      tipo: 'abono',
      categoria: data.metodoPago === 'Efectivo' ? 'abonosEfectivo' : 'abonosTransferencia',
      referencia: data.consecutivoAbono || data.reference || record.id,
      documento: record.path || record.id,
      fecha: asDate(data.dateTime),
      metodoPago: data.metodoPago,
      monto: amount
    };
  }

  function summarize(movements) {
    const result = Object.fromEntries(CATEGORY_ORDER.map(key => [key, { cantidad: 0, monto: 0 }]));
    for (const movement of movements || []) {
      if (!result[movement.categoria]) continue;
      result[movement.categoria].cantidad += 1;
      result[movement.categoria].monto += Number(movement.monto || 0);
    }
    for (const value of Object.values(result)) value.monto = Math.round((value.monto + Number.EPSILON) * 100) / 100;
    result.totalVentas = {
      cantidad: result.ventasEfectivo.cantidad + result.ventasTransferencia.cantidad,
      monto: Math.round((result.ventasEfectivo.monto + result.ventasTransferencia.monto + Number.EPSILON) * 100) / 100
    };
    result.totalAbonos = {
      cantidad: result.abonosEfectivo.cantidad + result.abonosTransferencia.cantidad,
      monto: Math.round((result.abonosEfectivo.monto + result.abonosTransferencia.monto + Number.EPSILON) * 100) / 100
    };
    result.totalGeneral = Math.round((result.totalVentas.monto + result.totalAbonos.monto + Number.EPSILON) * 100) / 100;
    return result;
  }

  function movementSignature(movement) {
    return JSON.stringify({
      tipo: movement?.tipo || '', categoria: movement?.categoria || '',
      referencia: movement?.referencia || '', documento: movement?.documento || '',
      fecha: asDate(movement?.fecha)?.toISOString() || '', metodoPago: movement?.metodoPago || '',
      monto: Number(movement?.monto || 0)
    });
  }

  function requestSignature(data) {
    return JSON.stringify({
      username: data?.username || '', inicioAt: asDate(data?.start || data?.inicioAt)?.toISOString() || '',
      finAt: asDate(data?.end || data?.finAt)?.toISOString() || '',
      movimientos: (data?.movements || data?.movimientos || []).map(movementSignature)
    });
  }

  return {
    COLLECTION, STATE_COLLECTION, CONFIG_COLLECTION, CONFIG_DOCUMENT, HISTORY_PERMISSION,
    AUTHORIZATION_PERMISSION, REQUESTS_COLLECTION, CATEGORY_ORDER, CATEGORY_LABELS,
    asDate, sameMoment, inPeriod, invoiceMovement, paymentMovement, summarize, movementSignature, requestSignature
  };
});
