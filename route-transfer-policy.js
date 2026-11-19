(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RouteTransferPolicy = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const COLLECTION = 'transferenciasRuta';
  const LOCK_COLLECTION = 'transferenciasRutaPendientes';
  const PERMISSION = 'cargamasivaimei';
  const GENERATE_PERMISSION = 'generartransferenciasimei';
  const MAX_ITEMS = 150;
  const ROUTES = ['SIN RUTA', ...Array.from({ length:10 }, (_, index) => String(index + 1))];
  const STATUS_LABELS = {
    pendiente:'Pendiente', en_recepcion:'En recepción', recibida:'Recibida', cancelada:'Cancelada'
  };
  const ITEM_STATUS_LABELS = { pendiente:'Pendiente', recibido:'Recibido' };

  function asDate(value) {
    if (!value) return null;
    if (typeof value.toDate === 'function') return value.toDate();
    if (typeof value.seconds === 'number') return new Date(value.seconds * 1000);
    const date = value instanceof Date ? value : new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  function normalizeRoute(value) {
    return String(value ?? '').trim().toUpperCase();
  }

  function isValidRoute(value, allowUnassigned = true) {
    const route = normalizeRoute(value);
    return ROUTES.includes(route) && (allowUnassigned || route !== 'SIN RUTA');
  }

  function transferStatus(items) {
    const rows = items || [];
    const received = rows.filter(item => item.estado === 'recibido').length;
    if (rows.length && received === rows.length) return 'recibida';
    return received ? 'en_recepcion' : 'pendiente';
  }

  function transferNumber(id, date = new Date()) {
    const day = asDate(date) || new Date();
    const stamp = [day.getFullYear(), String(day.getMonth() + 1).padStart(2,'0'), String(day.getDate()).padStart(2,'0')].join('');
    return `TR-${stamp}-${String(id || '').slice(0,6).toUpperCase()}`;
  }

  function canSee(transfer, user) {
    const route = normalizeRoute(user?.userLocation || 'TODOS');
    return route === 'TODOS' || normalizeRoute(transfer?.destino) === route || transfer?.creadaPor?.username === user?.username;
  }

  return {
    COLLECTION, LOCK_COLLECTION, PERMISSION, GENERATE_PERMISSION, MAX_ITEMS, ROUTES, STATUS_LABELS, ITEM_STATUS_LABELS,
    asDate, normalizeRoute, isValidRoute, transferStatus, transferNumber, canSee
  };
});
