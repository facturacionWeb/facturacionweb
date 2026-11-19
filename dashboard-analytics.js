(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.DashboardAnalytics = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const MONTHS = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
    'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

  function asDate(value) {
    if (value && typeof value.toDate === 'function') return value.toDate();
    if (value instanceof Date) return new Date(value.getTime());
    if (typeof value === 'string' && value) {
      const date = new Date(value.length === 10 ? `${value}T00:00:00` : value);
      return Number.isNaN(date.getTime()) ? null : date;
    }
    return null;
  }

  function invoiceDate(invoice) {
    return asDate(invoice?.fecha) || asDate(invoice?.fechaStr);
  }

  function invoiceClientId(invoice) {
    return String(invoice?.clientId ?? invoice?.clienteId ?? invoice?.client?.id ?? invoice?.cliente?.id ?? '');
  }

  function activeInvoicesForYear(invoices, year) {
    return (invoices || []).filter(invoice => {
      const date = invoiceDate(invoice);
      return invoice?.anulada !== true && date && date.getFullYear() === Number(year);
    });
  }

  function mondayOfWeek(date) {
    const result = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const weekday = result.getDay() || 7;
    result.setDate(result.getDate() - weekday + 1);
    return result;
  }

  function shortDate(date) {
    return new Intl.DateTimeFormat('es-NI', { day: '2-digit', month: 'short' })
      .format(date).replace('.', '');
  }

  function weeksForYear(year) {
    const numericYear = Number(year);
    const yearStart = new Date(numericYear, 0, 1);
    const yearEnd = new Date(numericYear + 1, 0, 1);
    const firstMonday = mondayOfWeek(yearStart);
    const weeks = [];
    for (let start = new Date(firstMonday); start < yearEnd; start.setDate(start.getDate() + 7)) {
      const end = new Date(start);
      end.setDate(end.getDate() + 6);
      weeks.push({
        start: new Date(start),
        end,
        label: `Sem. ${weeks.length + 1} · ${shortDate(start)}–${shortDate(end)}`,
        total: 0
      });
    }
    return weeks;
  }

  function clientBillingTotals(invoices, clientId, year) {
    const weeks = weeksForYear(year);
    const months = MONTHS.map(label => ({ label, total: 0 }));
    let annual = 0;
    for (const invoice of activeInvoicesForYear(invoices, year)) {
      if (invoiceClientId(invoice) !== String(clientId)) continue;
      const date = invoiceDate(invoice);
      const total = Number(invoice.total) || 0;
      annual += total;
      months[date.getMonth()].total += total;
      const weekIndex = Math.floor((mondayOfWeek(date) - weeks[0].start) / 604800000);
      if (weeks[weekIndex]) weeks[weekIndex].total += total;
    }
    return { weeks, months, annual };
  }

  function itemUnits(item) {
    if (String(item?.imei || '').trim()) return 1;
    const quantity = Number(item?.quantity);
    return Number.isFinite(quantity) && quantity > 0 ? quantity : 0;
  }

  function itemBrand(item) {
    return String(item?.brand ?? item?.marca ?? '').trim();
  }

  function brandPhoneTotals(invoices, year) {
    const grouped = new Map();
    for (const invoice of activeInvoicesForYear(invoices, year)) {
      for (const item of Array.isArray(invoice.items) ? invoice.items : []) {
        const brand = itemBrand(item);
        if (!brand) continue;
        const key = brand.toLocaleLowerCase('es');
        const current = grouped.get(key) || { brand, units: 0 };
        current.units += itemUnits(item);
        grouped.set(key, current);
      }
    }
    return [...grouped.values()].sort((a, b) => a.brand.localeCompare(b.brand, 'es', { sensitivity: 'base' }));
  }

  return { MONTHS, asDate, invoiceDate, invoiceClientId, activeInvoicesForYear,
    weeksForYear, clientBillingTotals, itemUnits, itemBrand, brandPhoneTotals };
});
