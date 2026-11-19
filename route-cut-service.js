(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./route-cut-policy.js'));
  else root.RouteCutService = factory(root.RouteCutPolicy);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (P) {
  'use strict';

  function create(db, getCurrentUser) {
    function record(doc) {
      return { id: doc.id, path: doc.ref?.path || doc.id, data: doc.data() };
    }

    function periodQuery(reference, field, start, end) {
      let query = reference.where(field, '<', end);
      if (start) query = query.where(field, '>=', start);
      return query;
    }

    async function paymentRecords(start, end) {
      try {
        const snapshot = await periodQuery(db.collectionGroup('abonos'), 'dateTime', start, end).get({ source: 'server' });
        return snapshot.docs.map(record);
      } catch (error) {
        const missingGroupIndex = error?.code === 'failed-precondition' || /COLLECTION_GROUP|index/i.test(String(error?.message || ''));
        if (!missingGroupIndex) throw error;

        // Una consulta collection-group sin filtros no necesita un índice adicional.
        // El período, usuario y método de pago se filtran después en RouteCutPolicy.
        const snapshot = await db.collectionGroup('abonos').get({ source: 'server' });
        return snapshot.docs.map(record);
      }
    }

    async function preview(endInput = new Date()) {
      const user = getCurrentUser();
      if (!user?.username) throw new Error('Debe iniciar sesión para consultar el cuadre.');
      const end = P.asDate(endInput);
      if (!end) throw new Error('No se pudo determinar la fecha del corte.');
      const stateRef = db.collection(P.STATE_COLLECTION).doc(user.username);
      const stateSnap = await stateRef.get({ source: 'server' });
      let start;
      const savedLastCut = stateSnap.exists ? stateSnap.data().ultimoCorteAt : null;
      if (savedLastCut) {
        start = P.asDate(savedLastCut);
        if (!start) throw new Error('El último corte del usuario tiene una fecha inválida.');
      } else {
        const configSnap = await db.collection(P.CONFIG_COLLECTION).doc(P.CONFIG_DOCUMENT).get({ source: 'server' });
        start = configSnap.exists ? P.asDate(configSnap.data().activoDesde) : null;
        if (!start) throw new Error('No está configurada la fecha de activación de los cortes de ruta.');
      }
      const [invoiceSnap, payments] = await Promise.all([
        periodQuery(db.collection('facturas'), 'fecha', start, end).get({ source: 'server' }),
        paymentRecords(start, end)
      ]);
      const movements = [
        ...invoiceSnap.docs.map(record).map(row => P.invoiceMovement(row, user.username, start, end)),
        ...payments.map(row => P.paymentMovement(row, user.username, start, end))
      ].filter(Boolean).sort((a, b) => a.fecha - b.fecha);
      return {
        username: user.username,
        fullName: user.fullName || user.username,
        start,
        end,
        movements,
        summary: P.summarize(movements)
      };
    }

    return { preview };
  }

  return { create };
});
