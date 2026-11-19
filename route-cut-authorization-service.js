(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./route-cut-policy.js'));
  else root.RouteCutAuthorizationService = factory(root.RouteCutPolicy);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (P) {
  'use strict';
  const server = { source: 'server' };

  function create(db, currentUser, clock = () => new Date()) {
    const requests = db.collection(P.REQUESTS_COLLECTION);
    const identity = user => ({ username:user.username, fullName:user.fullName || '', userLocation:user.userLocation || '' });

    async function actor(permission, transaction) {
      const session = currentUser();
      if (!session?.username) throw new Error('Sesión expirada. Inicie sesión nuevamente.');
      const ref = db.collection('users').doc(session.username);
      const snap = transaction ? await transaction.get(ref) : await ref.get(server);
      if (!snap.exists) throw new Error('El usuario ya no existe.');
      if (permission && !snap.data().allowedPages?.includes(permission)) throw new Error('No tiene permiso para esta operación.');
      return identity({ ...snap.data(), username:session.username });
    }

    async function request(preview, reason) {
      if (!reason?.trim()) throw new Error('Indique el motivo del corte.');
      if (!preview?.movements?.length) throw new Error('No hay movimientos pendientes para solicitar el corte.');
      if (preview.movements.length > 400) throw new Error('El período contiene más de 400 movimientos. Contacte al administrador antes de realizar el corte.');
      const ref = requests.doc();
      const stateRef = db.collection(P.STATE_COLLECTION).doc(preview.username);
      const configRef = db.collection(P.CONFIG_COLLECTION).doc(P.CONFIG_DOCUMENT);
      const signature = P.requestSignature(preview);

      await db.runTransaction(async transaction => {
        const user = await actor(null, transaction);
        if (user.username !== preview.username) throw new Error('La sesión cambió. Actualice el cuadre.');
        const stateSnap = await transaction.get(stateRef);
        const state = stateSnap.exists ? stateSnap.data() : {};
        const configSnap = state.ultimoCorteAt ? null : await transaction.get(configRef);
        const currentStart = state.ultimoCorteAt || configSnap?.data()?.activoDesde;
        if (!P.asDate(currentStart)) throw new Error('No está configurada la fecha de activación de los cortes de ruta.');
        if (!P.sameMoment(currentStart, preview.start)) throw new Error('El período cambió. Actualice el cuadre.');
        if (state.solicitudPendienteId) throw new Error('Ya tiene una solicitud de corte pendiente.');
        const movements = preview.movements.map(item => ({ ...item, fecha:P.asDate(item.fecha) }));
        transaction.set(ref, {
          version:1, estado:'pendiente', solicitante:user,
          inicioAt:preview.start, finAt:preview.end,
          resumen:P.summarize(movements), movimientos:movements,
          motivo:reason.trim().slice(0,2000), creadaAt:clock(), cuadreFirma:signature
        });
        transaction.set(stateRef, {
          username:user.username, solicitudPendienteId:ref.id, ultimaSolicitudId:ref.id, updatedAt:clock()
        }, { merge:true });
      });
      return ref.id;
    }

    async function decide(id, approve, observation, reviewedSignature) {
      if (!observation?.trim()) throw new Error('Indique una observación para la decisión.');
      return db.runTransaction(async transaction => {
        const reviewer = await actor(P.AUTHORIZATION_PERMISSION, transaction);
        const requestRef = requests.doc(id);
        const requestSnap = await transaction.get(requestRef);
        if (!requestSnap.exists || requestSnap.data().estado !== 'pendiente') throw new Error('Esta solicitud ya fue resuelta o cancelada.');
        const data = requestSnap.data();
        if (data.solicitante.username === reviewer.username) throw new Error('No puede aprobar su propia solicitud.');
        if (reviewedSignature && reviewedSignature !== data.cuadreFirma) throw new Error('La solicitud cambió. Ábrala nuevamente.');
        const stateRef = db.collection(P.STATE_COLLECTION).doc(data.solicitante.username);
        const stateSnap = await transaction.get(stateRef);
        const state = stateSnap.exists ? stateSnap.data() : {};

        if (!approve) {
          transaction.update(requestRef, { estado:'rechazada', resueltaPor:reviewer,
            observacion:observation.trim().slice(0,2000), resueltaAt:clock() });
          transaction.set(stateRef, { solicitudPendienteId:null, ultimaSolicitudId:id, updatedAt:clock() }, { merge:true });
          return;
        }

        if (state.solicitudPendienteId !== id) throw new Error('La solicitud ya no es la solicitud activa del vendedor.');
        const configRef = db.collection(P.CONFIG_COLLECTION).doc(P.CONFIG_DOCUMENT);
        const configSnap = state.ultimoCorteAt ? null : await transaction.get(configRef);
        const currentStart = state.ultimoCorteAt || configSnap?.data()?.activoDesde;
        if (!P.sameMoment(currentStart, data.inicioAt)) throw new Error('El período del vendedor cambió. Rechace esta solicitud y genere otra.');
        if (P.requestSignature({ username:data.solicitante.username, inicioAt:data.inicioAt,
          finAt:data.finAt, movimientos:data.movimientos }) !== data.cuadreFirma) throw new Error('El contenido de la solicitud fue modificado.');

        const currentMovements = [];
        for (const movement of data.movimientos || []) {
          const ref = db.doc(movement.documento);
          const snap = await transaction.get(ref);
          if (!snap.exists) throw new Error(`El movimiento ${movement.referencia} ya no existe.`);
          const record = { id:snap.id, path:ref.path, data:snap.data() };
          const current = movement.tipo === 'venta'
            ? P.invoiceMovement(record, data.solicitante.username, data.inicioAt, data.finAt)
            : P.paymentMovement(record, data.solicitante.username, data.inicioAt, data.finAt);
          if (!current || P.movementSignature(current) !== P.movementSignature(movement)) {
            throw new Error(`El movimiento ${movement.referencia} cambió después de crear la solicitud.`);
          }
          currentMovements.push(current);
        }

        const now = clock();
        const cutRef = db.collection(P.COLLECTION).doc();
        const summary = P.summarize(currentMovements);
        transaction.set(cutRef, {
          estado:'completado', username:data.solicitante.username,
          fullName:data.solicitante.fullName || data.solicitante.username,
          userLocation:data.solicitante.userLocation || '', inicioAt:data.inicioAt, finAt:data.finAt,
          createdAt:now, resumen:summary, movimientos:currentMovements,
          solicitudAutorizacionId:id, autorizadoPor:reviewer
        });
        transaction.set(stateRef, {
          username:data.solicitante.username, ultimoCorteAt:data.finAt, ultimoCorteId:cutRef.id,
          solicitudPendienteId:null, ultimaSolicitudId:id, updatedAt:now
        }, { merge:true });
        transaction.update(requestRef, { estado:'aprobada', resueltaPor:reviewer,
          observacion:observation.trim().slice(0,2000), resueltaAt:now, ejecutadaAt:now, corteId:cutRef.id });
      });
    }

    async function cancel(id) {
      return db.runTransaction(async transaction => {
        const user = await actor(null, transaction);
        const requestRef = requests.doc(id);
        const requestSnap = await transaction.get(requestRef);
        if (!requestSnap.exists) return;
        const data = requestSnap.data();
        if (data.solicitante.username !== user.username) throw new Error('La solicitud pertenece a otro usuario.');
        if (data.estado !== 'pendiente') return;
        const stateRef = db.collection(P.STATE_COLLECTION).doc(user.username);
        transaction.update(requestRef, { estado:'cancelada', canceladaAt:clock(), canceladaPor:user });
        transaction.set(stateRef, { solicitudPendienteId:null, ultimaSolicitudId:id, updatedAt:clock() }, { merge:true });
      });
    }

    async function latestMine() {
      const user = await actor(null);
      const stateSnap = await db.collection(P.STATE_COLLECTION).doc(user.username).get(server);
      const id = stateSnap.exists ? stateSnap.data().ultimaSolicitudId : null;
      return id ? requests.doc(id).get(server) : null;
    }

    return {
      actor, request, decide, cancel, latestMine,
      get:id=>requests.doc(id).get(server),
      listAll:async()=>{ await actor(P.AUTHORIZATION_PERMISSION); return requests.get(server); }
    };
  }

  return { create };
});
