(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ExchangeRatePolicy = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const PERMISSION = 'tasascambio';
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Managua', year: 'numeric', month: '2-digit', day: '2-digit'
  });

  function validDay(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const date = new Date(value + 'T00:00:00Z');
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : null;
  }

  function asDate(value) {
    if (value == null) return null;
    if (typeof value.toDate === 'function') return value.toDate();
    if (typeof value.seconds === 'number') return new Date(value.seconds * 1000);
    const date = value instanceof Date ? value : new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  function day(value = new Date()) {
    if (validDay(value)) return value;
    const date = asDate(value);
    if (!date) throw new Error('Fecha inválida.');
    const parts = Object.fromEntries(formatter.formatToParts(date).map(part => [part.type, part.value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
  }

  function rate(value) {
    const number = Number(value);
    if (!Number.isFinite(number) || number <= 0) throw new Error('La tasa de cambio debe ser mayor que cero.');
    return Math.round(number * 1000000) / 1000000;
  }

  function range(input, id = input?.id) {
    const fechaInicio = validDay(input?.fechaInicio);
    const fechaFin = validDay(input?.fechaFin);
    if (!fechaInicio || !fechaFin) throw new Error('Indique fechas de inicio y fin válidas.');
    if (fechaInicio > fechaFin) throw new Error('La fecha inicial no puede ser posterior a la fecha final.');
    return { id: id || null, fechaInicio, fechaFin, tasa: rate(input?.tasa), historica: input?.historica === true };
  }

  function overlaps(leftInput, rightInput) {
    const left = range(leftInput);
    const right = range(rightInput);
    return left.fechaInicio <= right.fechaFin && right.fechaInicio <= left.fechaFin;
  }

  function findForDay(ranges, dateInput) {
    const dateDay = day(dateInput);
    const matches = ranges.map(item => range(item, item.id))
      .filter(item => item.fechaInicio <= dateDay && dateDay <= item.fechaFin);
    if (matches.length > 1) throw new Error(`Hay más de una tasa configurada para ${dateDay}. Corrija los rangos.`);
    if (!matches.length) throw new Error(`No existe una tasa de cambio configurada para ${dateDay}.`);
    return matches[0];
  }

  function invoiceDay(invoice) {
    if (validDay(invoice?.fechaStr)) return invoice.fechaStr;
    const date = asDate(invoice?.fecha);
    if (date) return day(date);
    throw new Error('La factura no tiene una fecha válida para determinar la tasa de cambio.');
  }

  function cordobas(total, rateValue) {
    const amount = Number(total);
    if (!Number.isFinite(amount)) throw new Error('La factura contiene un total inválido.');
    return Math.round((amount * rate(rateValue) + Number.EPSILON) * 100) / 100;
  }

  return { PERMISSION, validDay, asDate, day, rate, range, overlaps, findForDay, invoiceDay, cordobas };
});
