(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./invoice-void-policy.js'));
  else root.InvoiceVoidService = factory(root.InvoiceVoidPolicy);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (P) {
  'use strict';
  const COLLECTION = 'solicitudesAnulacionFactura';
  const server = { source: 'server' };

  function create(db, currentUser, clock = () => new Date()) {
    const requests = db.collection(COLLECTION);
    const invoices = db.collection('facturas');
    const identity = user => ({ username: user.username, fullName: user.fullName || '' });

    async function actor(permission, tx) {
      const session = currentUser();
      if (!session?.username) throw new Error('Sesión expirada. Inicie sesión nuevamente.');
      const ref = db.collection('users').doc(session.username);
      const snap = tx ? await tx.get(ref) : await ref.get(server);
      if (!snap.exists || !snap.data().allowedPages?.includes(permission)) throw new Error('No tiene permiso para esta operación.');
      return identity({ ...snap.data(), username: session.username });
    }

    async function request(invoiceId, reason) {
      const user = await actor('facturas');
      if (!reason?.trim()) throw new Error('Indique el motivo de la anulación.');
      const invoiceRef = invoices.doc(invoiceId);
      const invoiceSnap = await invoiceRef.get(server);
      if (!invoiceSnap.exists) throw new Error('La factura no existe.');
      const invoice = invoiceSnap.data();
      if (invoice.anulada === true) throw new Error('La factura ya está anulada.');

      const existing = await requests.where('invoiceId', '==', invoiceId).get(server);
      if (existing.docs.some(doc => doc.data().estado === 'pendiente')) {
        throw new Error('Esta factura ya tiene una solicitud de anulación pendiente.');
      }

      let clientName = invoice.clientId || '';
      if (invoice.clientId) {
        const clientSnap = await db.collection('clientes').doc(invoice.clientId).get(server);
        if (clientSnap.exists) {
          const client = clientSnap.data();
          clientName = `${client.nombreCliente || ''} - ${client.nombreTienda || ''}`.replace(/\s+-\s*$/, '').trim() || invoice.clientId;
        }
      }

      const ref = requests.doc();
      await ref.set({
        version: 1, estado: 'pendiente', invoiceId, solicitante: user,
        motivo: reason.trim().slice(0, 2000), creadaAt: clock(),
        factura: P.snapshot(invoice, invoiceId, clientName), facturaFirma: P.signature(invoice)
      });
      return ref.id;
    }

    async function decide(id, approve, observation, reviewedSignature) {
      if (!observation?.trim()) throw new Error('Indique una observación para la decisión.');
      return db.runTransaction(async tx => {
        const reviewer = await actor(P.PERMISSION, tx);
        const requestRef = requests.doc(id);
        const requestSnap = await tx.get(requestRef);
        if (!requestSnap.exists || requestSnap.data().estado !== 'pendiente') {
          throw new Error('Esta solicitud ya fue resuelta o cancelada.');
        }
        const data = requestSnap.data();
        if (data.solicitante.username === reviewer.username) throw new Error('No puede aprobar su propia solicitud.');
        if (reviewedSignature && data.facturaFirma !== reviewedSignature) throw new Error('La solicitud cambió. Ábrala nuevamente.');
        const now = clock();

        if (!approve) {
          tx.update(requestRef, { estado: 'rechazada', resueltaPor: reviewer,
            observacion: observation.trim().slice(0, 2000), resueltaAt: now });
          return;
        }

        const invoiceRef = invoices.doc(data.invoiceId);
        const invoiceSnap = await tx.get(invoiceRef);
        if (!invoiceSnap.exists) throw new Error('La factura ya no existe.');
        const invoice = invoiceSnap.data();
        if (invoice.anulada === true) throw new Error('La factura ya está anulada.');
        if (P.signature(invoice) !== data.facturaFirma) {
          throw new Error('La factura cambió desde que se solicitó la anulación. Cancele esta solicitud y cree otra.');
        }

        const inventory = new Map();
        for (const item of invoice.items || []) {
          if (!item.imei || !item.articleId) throw new Error('La factura contiene un item sin IMEI o artículo asociado.');
          const docId = String(item.imeiDocId || item.imei);
          if (inventory.has(docId) && inventory.get(docId).item.imei !== item.imei) {
            throw new Error(`La factura contiene referencias de inventario duplicadas: ${docId}.`);
          }
          const ref = db.collection('Articulos_X_IMEI').doc(docId);
          const snap = await tx.get(ref);
          inventory.set(docId, { ref, snap, item });
        }

        for (const [docId, entry] of inventory) {
          const { ref, snap, item } = entry;
          if (snap.exists && String(snap.data().imei || '') !== String(item.imei)) {
            throw new Error(`El documento de inventario ${docId} ya pertenece a otro IMEI.`);
          }
          if (!snap.exists) {
            tx.set(ref, { ...(item.imeiDocData || {}), imei: item.imei, articleId: item.articleId,
              proveedorId: item.proveedorId || item.imeiDocData?.proveedorId || null });
          }
        }

        tx.update(invoiceRef, { anulada: true, anuladaAt: now, anuladaPor: reviewer,
          solicitudAnulacionId: id, motivoAnulacion: data.motivo });
        tx.update(requestRef, { estado: 'aprobada', resueltaPor: reviewer,
          observacion: observation.trim().slice(0, 2000), resueltaAt: now, ejecutadaAt: now });
      });
    }

    async function cancel(id) {
      return db.runTransaction(async tx => {
        const user = await actor('facturas', tx);
        const ref = requests.doc(id);
        const snap = await tx.get(ref);
        if (!snap.exists) return;
        const data = snap.data();
        if (data.solicitante.username !== user.username) throw new Error('La solicitud pertenece a otro usuario.');
        if (data.estado !== 'pendiente') return;
        tx.update(ref, { estado: 'cancelada', canceladaAt: clock(), canceladaPor: user });
      });
    }

    return {
      actor, request, decide, cancel,
      get: id => requests.doc(id).get(server),
      getInvoice: id => invoices.doc(id).get(server),
      listMine: async () => {
        const user = await actor('facturas');
        return requests.where('solicitante.username', '==', user.username).get(server);
      },
      listAll: async () => { await actor(P.PERMISSION); return requests.get(server); }
    };
  }

  return { create, COLLECTION };
});
