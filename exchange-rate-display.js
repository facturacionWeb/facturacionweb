(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./exchange-rate-policy.js'));
  else root.ExchangeRateDisplay = factory(root.ExchangeRatePolicy);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (P) {
  'use strict';

  const COLLECTION = 'tasasCambio';
  function create(db) {
    let cached = null;

    async function all(force = false) {
      if (!cached || force) {
        const snapshot = await db.collection(COLLECTION).get({ source: 'server' });
        cached = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      }
      return cached;
    }

    async function resolveDay(dateInput, force = false) {
      return P.findForDay(await all(force), dateInput);
    }

    async function resolveInvoice(invoice) {
      if (Number(invoice?.tipoCambio) > 0) {
        return {
          id: invoice.tipoCambioId || null,
          tasa: P.rate(invoice.tipoCambio),
          totalCordobas: Number.isFinite(Number(invoice.totalCordobas))
            ? Number(invoice.totalCordobas) : P.cordobas(invoice.total, invoice.tipoCambio),
          source: 'factura'
        };
      }
      const found = await resolveDay(P.invoiceDay(invoice));
      return { ...found, totalCordobas: P.cordobas(invoice.total, found.tasa), source: 'rango' };
    }

    function clearCache() { cached = null; }
    return { resolveDay, resolveInvoice, clearCache };
  }

  return { COLLECTION, create };
});
