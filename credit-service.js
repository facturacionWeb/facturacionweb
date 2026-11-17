(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./credit-policy.js'), require('./exchange-rate-policy.js'));
  else root.CreditService = factory(root.CreditPolicy, root.ExchangeRatePolicy);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (P, X) {
  'use strict';
  const COLLECTION = 'autorizacionesFacturacion';
  const server = { source: 'server' }; // Never authorize credit with an offline/cache-only debt check.
  function create(db, currentUser, clock = () => new Date()) {
    const requests = db.collection(COLLECTION);
    function identity(user) { return { username: user.username, fullName: user.fullName || '' }; }
    async function actor(permission, tx) {
      const session = currentUser();
      if (!session?.username) throw new Error('Sesión expirada. Inicie sesión nuevamente.');
      const ref = db.collection('users').doc(session.username);
      const snap = tx ? await tx.get(ref) : await ref.get(server);
      if (!snap.exists || !snap.data().allowedPages?.includes(permission)) throw new Error('No tiene permiso para esta operación.');
      return identity({ ...snap.data(), username: session.username });
    }
    async function debt(clientId) {
      const snapshot = await db.collection('facturas').where('clientId', '==', clientId).get(server);
      const rows = await Promise.all(snapshot.docs.map(async doc => {
        const invoice = doc.data();
        if (invoice.paymentType !== 'Credito' || invoice.anulada === true) return null;
        const abonos = invoice.saldo != null ? [] : (await doc.ref.collection('abonos').get(server)).docs.map(d => d.data());
        const saldo = P.balance(invoice, abonos);
        if (saldo <= 0) return null;
        let vencimiento;
        try { vencimiento = P.dueDay(invoice); }
        catch (error) { throw new Error(`Factura ${invoice.consecutivo || doc.id}: ${error.message}`); }
        return { id: doc.id, consecutivo: invoice.consecutivo || doc.id, saldo,
          fechaVencimiento: vencimiento, diasAtraso: -P.remainingDays(invoice, clock()) };
      }));
      const overdue = rows.filter(row => row && row.diasAtraso > 0).sort((a,b) => a.fechaVencimiento.localeCompare(b.fechaVencimiento));
      return { facturas: overdue, total: P.money(overdue.reduce((sum, row) => sum + row.saldo, 0)), consultadaAt: clock() };
    }
    async function validateClient(draft) {
      const snap = await db.collection('clientes').doc(draft.clientId).get(server);
      if (!snap.exists) throw new Error('El cliente ya no existe.');
      const client = snap.data();
      if (draft.paymentType === 'Credito') {
        const enabled = client.clienteCredito ?? client.esClienteCredito ?? client.credito ?? client.cliente_credito;
        const isCredit = [true, 1, '1', 'true', 'si', 'sí'].includes(typeof enabled === 'string' ? enabled.toLowerCase() : enabled);
        const days = Number(client.diasCredito ?? client.dias_credito ?? client.termsCredito ?? 0);
        if (!isCredit || days !== draft.diasCredito) throw new Error('La configuración de crédito del cliente cambió. Recargue el cliente y prepare una nueva solicitud.');
      }
      return client;
    }
    async function request(draftInput, reason) {
      const user = await actor('facturas');
      const draft = P.sale(draftInput);
      if (draft.paymentType !== 'Credito') throw new Error('El contado no necesita autorización por mora.');
      if (!reason?.trim()) throw new Error('Indique el motivo de la solicitud.');
      const mine = await requests.where('solicitante.username', '==', user.username).get(server);
      const pending = mine.docs.find(doc => {
        const data = doc.data();
        return data.clientId === draft.clientId && data.estado === 'pendiente';
      });
      if (pending) throw new Error('Ya tiene una solicitud pendiente para este cliente. Recupérela o cancélela antes de crear otra.');
      const client = await validateClient(draft);
      const mora = await debt(draft.clientId);
      if (!mora.facturas.length) throw new Error('El cliente está al día; puede emitir sin autorización.');
      const ref = requests.doc();
      await ref.set({ version: 1, estado: 'pendiente', solicitante: user, clientId: draft.clientId,
        clienteNombre: `${client.nombreCliente || ''} - ${client.nombreTienda || ''}`,
        venta: draft, motivo: reason.trim().slice(0, 2000), deudaAlSolicitar: mora,
        creadaAt: clock(), invoiceId: db.collection('facturas').doc().id });
      return ref.id;
    }
    async function decide(id, approve, observation, reviewedSignature) {
      if (!observation?.trim()) throw new Error('Indique una observación para la decisión.');
      const original = await requests.doc(id).get(server);
      if (!original.exists) throw new Error('La solicitud no existe.');
      if (reviewedSignature && P.signature(original.data().venta) !== reviewedSignature) throw new Error('La venta cambió desde que la revisó. Abra la solicitud nuevamente.');
      const latestDebt = await debt(original.data().clientId);
      return db.runTransaction(async tx => {
        const user = await actor(P.PERMISSION, tx);
        const ref = requests.doc(id);
        const snap = await tx.get(ref);
        if (!snap.exists || snap.data().estado !== 'pendiente') throw new Error('Esta solicitud ya fue resuelta o cancelada.');
        const data = snap.data();
        if (data.solicitante.username === user.username) throw new Error('No puede autorizar su propia solicitud.');
        if (P.signature(data.venta) !== P.signature(original.data().venta)) throw new Error('La solicitud cambió; vuelva a revisarla.');
        const now = clock();
        tx.update(ref, { estado: approve ? 'aprobada' : 'rechazada', resueltaPor: user,
          observacion: observation.trim().slice(0, 2000), resueltaAt: now,
          venceAt: approve ? new Date(now.getTime() + 24 * 60 * 60 * 1000) : null,
          deudaAlResolver: latestDebt });
      });
    }
    async function cancel(id, reason = 'El vendedor canceló o modificó la venta.') {
      return db.runTransaction(async tx => {
        const user = await actor('facturas', tx);
        const ref = requests.doc(id);
        const snap = await tx.get(ref);
        if (!snap.exists) return;
        const data = snap.data();
        if (data.solicitante.username !== user.username) throw new Error('La solicitud pertenece a otro vendedor.');
        if (!['pendiente', 'aprobada'].includes(data.estado)) return;
        tx.update(ref, { estado: 'cancelada', canceladaAt: clock(), motivoCancelacion: reason });
      });
    }
    async function issue(draftInput, { requestId = null, invoiceId, consecutivo } = {}) {
      const user = await actor('facturas');
      const draft = P.sale(draftInput);
      if (!invoiceId || !consecutivo) throw new Error('Falta la referencia de la operación.');
      // Recover an acknowledged or uncertain previous commit without consuming stock again.
      const invoiceRef = db.collection('facturas').doc(invoiceId);
      const existing = await invoiceRef.get(server);
      if (existing.exists) {
        const saved = existing.data();
        if (saved.usuario?.username !== user.username || P.signature(saved) !== P.signature(draft)) throw new Error('La referencia ya corresponde a otra factura.');
        return { id: invoiceId, invoice: saved, recovered: true };
      }
      await validateClient(draft);
      const issueDay = P.day(clock());
      const rateSnapshot = await db.collection('tasasCambio').get(server);
      const selectedRate = X.findForDay(rateSnapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })), issueDay);
      const rateRef = db.collection('tasasCambio').doc(selectedRate.id);
      const mora = draft.paymentType === 'Credito' ? await debt(draft.clientId) : null;
      if (mora?.facturas.length && !requestId) throw new Error('El cliente tiene facturas vencidas. Solicite autorización.');
      return db.runTransaction(async tx => {
        const freshUser = await actor('facturas', tx);
        const previous = await tx.get(invoiceRef);
        if (previous.exists) {
          const saved = previous.data();
          if (saved.usuario?.username !== freshUser.username || P.signature(saved) !== P.signature(draft)) throw new Error('La referencia corresponde a otra factura.');
          return { id: invoiceId, invoice: saved, recovered: true };
        }
        let approvalRef, approval;
        if (requestId) {
          approvalRef = requests.doc(requestId);
          const snap = await tx.get(approvalRef);
          if (!snap.exists) throw new Error('La solicitud ya no existe.');
          approval = snap.data();
          if (approval.solicitante.username !== freshUser.username || approval.clientId !== draft.clientId) throw new Error('La solicitud pertenece a otro cliente o vendedor.');
          if (mora?.facturas.length) {
            P.assertApproval(approval, draft, freshUser.username, clock());
            if (approval.invoiceId !== invoiceId) throw new Error('La autorización corresponde a otra operación.');
          } else if (approval.estado === 'utilizada') throw new Error('La autorización ya fue utilizada.');
        }
        const rateDoc = await tx.get(rateRef);
        if (!rateDoc.exists) throw new Error(`La tasa de cambio para ${issueDay} ya no está disponible.`);
        const transactionRate = X.range({ id: rateDoc.id, ...rateDoc.data() }, rateDoc.id);
        if (transactionRate.fechaInicio > issueDay || transactionRate.fechaFin < issueDay) {
          throw new Error(`La tasa de cambio para ${issueDay} cambió. Intente emitir nuevamente.`);
        }
        // All transaction reads precede writes. Stock is consumed only on successful issuance.
        const inventory = [];
        for (const item of draft.items) {
          const ref = db.collection('Articulos_X_IMEI').doc(item.imeiDocId);
          const snap = await tx.get(ref);
          if (!snap.exists || String(snap.data().imei) !== item.imei || String(snap.data().articleId) !== item.articleId) {
            throw new Error(`El IMEI ${item.imei} ya no está disponible. Revise la venta.`);
          }
          inventory.push(ref);
        }
        const now = clock();
        const invoice = { ...draft, fecha: now, fechaStr: P.day(now), anulada: false, consecutivo,
          saldo: draft.total, usuario: freshUser, monedaBase: 'USD', tipoCambio: transactionRate.tasa,
          tipoCambioId: rateDoc.id, totalCordobas: X.cordobas(draft.total, transactionRate.tasa) };
        if (draft.paymentType === 'Credito') invoice.fechaVencimiento = P.addDays(P.day(now), draft.diasCredito);
        if (mora?.facturas.length) invoice.autorizacionId = requestId;
        tx.set(invoiceRef, invoice);
        inventory.forEach(ref => tx.delete(ref));
        if (approvalRef && ['pendiente', 'aprobada'].includes(approval.estado)) {
          tx.update(approvalRef, mora?.facturas.length
            ? { estado: 'utilizada', utilizadaAt: now, facturaEmitidaId: invoiceId }
            : { estado: 'cancelada', canceladaAt: now, motivoCancelacion: 'El cliente está al día o la venta es de contado.' });
        }
        return { id: invoiceId, invoice };
      });
    }
    return { actor, debt, request, decide, cancel, issue, validateClient,
      get: id => requests.doc(id).get(server),
      listMine: async () => {
        const user = await actor('facturas');
        return requests.where('solicitante.username', '==', user.username).get(server);
      },
      listAll: async () => { await actor(P.PERMISSION); return requests.get(server); }
    };
  }
  return { create, COLLECTION };
});
