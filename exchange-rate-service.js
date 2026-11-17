(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./exchange-rate-policy.js'));
  else root.ExchangeRateService = factory(root.ExchangeRatePolicy);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (P) {
  'use strict';

  const COLLECTION = 'tasasCambio';
  const server = { source: 'server' };

  function create(db, currentUser, clock = () => new Date()) {
    const rates = db.collection(COLLECTION);
    const identity = user => ({ username: user.username, fullName: user.fullName || '' });

    async function actor() {
      const session = currentUser();
      if (!session?.username) throw new Error('Sesión expirada. Inicie sesión nuevamente.');
      const snap = await db.collection('users').doc(session.username).get(server);
      if (!snap.exists || !snap.data().allowedPages?.includes(P.PERMISSION)) {
        throw new Error('No tiene permiso para administrar tasas de cambio.');
      }
      return identity({ ...snap.data(), username: session.username });
    }

    async function list() {
      await actor();
      const snapshot = await rates.get(server);
      return snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }))
        .sort((a, b) => String(b.fechaInicio).localeCompare(String(a.fechaInicio)));
    }

    async function save(input, id = null) {
      const user = await actor();
      const normalized = P.range(input, id);
      const snapshot = await rates.get(server);
      const conflict = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }))
        .filter(item => item.id !== id)
        .find(item => P.overlaps(item, normalized));
      if (conflict) {
        throw new Error(`El rango se cruza con ${conflict.fechaInicio} - ${conflict.fechaFin}.`);
      }
      const ref = id ? rates.doc(id) : rates.doc();
      const existing = id ? await ref.get(server) : null;
      const now = clock();
      await ref.set({
        fechaInicio: normalized.fechaInicio,
        fechaFin: normalized.fechaFin,
        tasa: normalized.tasa,
        historica: normalized.historica,
        actualizadaAt: now,
        actualizadaPor: user,
        ...(existing?.exists ? {} : { creadaAt: now, creadaPor: user })
      }, { merge: true });
      return ref.id;
    }

    async function remove(id) {
      await actor();
      const ref = rates.doc(id);
      const snap = await ref.get(server);
      if (!snap.exists) return;
      if (snap.data().historica === true) throw new Error('La tasa histórica inicial no se puede eliminar; puede editarse si es necesario.');
      await ref.delete();
    }

    return { list, save, remove };
  }

  return { COLLECTION, create };
});
