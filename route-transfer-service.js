(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./route-transfer-policy.js'));
  else root.RouteTransferService = factory(root.RouteTransferPolicy);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (P) {
  'use strict';
  const server = { source:'server' };

  function create(db, currentUser, clock = () => new Date()) {
    const transfers = db.collection(P.COLLECTION);
    const locks = db.collection(P.LOCK_COLLECTION);
    const identity = (username, data) => ({
      username, fullName:data.fullName || '', userLocation:P.normalizeRoute(data.userLocation || 'TODOS')
    });

    async function actor(transaction, requiredPermission = P.PERMISSION) {
      const session = currentUser();
      if (!session?.username) throw new Error('Sesión expirada. Inicie sesión nuevamente.');
      const ref = db.collection('users').doc(session.username);
      const snap = transaction ? await transaction.get(ref) : await ref.get(server);
      if (!snap.exists) throw new Error('El usuario ya no existe.');
      const data = snap.data();
      const allowed = data.allowedPages || [];
      if (!allowed.includes(P.PERMISSION)) throw new Error('No tiene permiso para gestionar transferencias de ruta.');
      if (requiredPermission !== P.PERMISSION && !allowed.includes(requiredPermission)) {
        throw new Error('No tiene permiso para generar transferencias de IMEI.');
      }
      return identity(session.username, data);
    }

    function assertDestination(destination) {
      const to = P.normalizeRoute(destination);
      if (!P.isValidRoute(to, false)) throw new Error('Seleccione una ruta de destino válida.');
      return to;
    }

    async function inspectImei(imeiInput) {
      await actor(null, P.GENERATE_PERMISSION);
      const imei = String(imeiInput || '').trim();
      if (!imei) throw new Error('Ingrese un IMEI.');

      const inventorySnapshot = await db.collection('Articulos_X_IMEI').where('imei','==',imei).get(server);
      if (inventorySnapshot.empty) throw new Error(`El IMEI ${imei} no existe en el inventario.`);
      if (inventorySnapshot.size !== 1) throw new Error(`El IMEI ${imei} está duplicado en el inventario.`);
      const inventoryDoc = inventorySnapshot.docs[0], inventory = inventoryDoc.data();
      const [routeSnapshot, lockSnap, articleSnap] = await Promise.all([
        db.collection('Articulos_X_IMEI_X_Ruta').where('IMEI','==',imei).get(server),
        locks.doc(inventoryDoc.id).get(server),
        db.collection('Articulos').doc(inventory.articleId).get(server)
      ]);
      if (routeSnapshot.size > 1) throw new Error(`El IMEI ${imei} tiene más de una ruta asociada.`);
      const routeDoc = routeSnapshot.empty ? null : routeSnapshot.docs[0];
      const currentRoute = routeDoc ? P.normalizeRoute(routeDoc.data().Ruta) : 'SIN RUTA';
      if (lockSnap.exists) throw new Error(`El IMEI ${imei} ya está incluido en otra transferencia pendiente.`);
      const article = articleSnap.exists ? articleSnap.data() : {};
      return {
        imeiDocId:inventoryDoc.id, routeDocId:routeDoc?.id || null, imei,
        articleId:inventory.articleId || '', marca:article.marca || '', modelo:article.modelo || '',
        rutaAnterior:currentRoute, estado:'pendiente', recibidoAt:null, recibidoPor:null
      };
    }

    async function createTransfer(destinationInput, itemInputs) {
      if (!Array.isArray(itemInputs) || !itemInputs.length) throw new Error('Agregue al menos un IMEI a la transferencia.');
      if (itemInputs.length > P.MAX_ITEMS) throw new Error(`Una transferencia admite un máximo de ${P.MAX_ITEMS} IMEI.`);
      const transferRef = transfers.doc();
      const now = clock();

      await db.runTransaction(async transaction => {
        const user = await actor(transaction, P.GENERATE_PERMISSION);
        const to = assertDestination(destinationInput);
        const seen = new Set(), checked = [];
        for (const raw of itemInputs) {
          const item = {
            imeiDocId:String(raw.imeiDocId || ''), routeDocId:raw.routeDocId ? String(raw.routeDocId) : null,
            imei:String(raw.imei || '').trim(), articleId:String(raw.articleId || ''),
            marca:String(raw.marca || ''), modelo:String(raw.modelo || ''),
            rutaAnterior:P.normalizeRoute(raw.rutaAnterior || raw.rutaOrigen || 'SIN RUTA'),
            estado:'pendiente', recibidoAt:null, recibidoPor:null
          };
          if (!item.imeiDocId || !item.imei || seen.has(item.imeiDocId)) throw new Error('La lista contiene un IMEI inválido o duplicado.');
          seen.add(item.imeiDocId);
          const inventoryRef = db.collection('Articulos_X_IMEI').doc(item.imeiDocId);
          const primaryRouteRef = db.collection('Articulos_X_IMEI_X_Ruta').doc(item.imeiDocId);
          const actualRouteRef = item.routeDocId ? db.collection('Articulos_X_IMEI_X_Ruta').doc(item.routeDocId) : null;
          const inventorySnap = await transaction.get(inventoryRef);
          const primaryRouteSnap = await transaction.get(primaryRouteRef);
          const actualRouteSnap = actualRouteRef && actualRouteRef.path !== primaryRouteRef.path
            ? await transaction.get(actualRouteRef) : primaryRouteSnap;
          const lockRef = locks.doc(item.imeiDocId), lockSnap = await transaction.get(lockRef);
          checked.push({ item, inventorySnap, primaryRouteSnap, actualRouteSnap, lockRef, lockSnap, primaryRouteRef, actualRouteRef });
        }

        for (const row of checked) {
          if (!row.inventorySnap.exists || String(row.inventorySnap.data().imei || '') !== row.item.imei) {
            throw new Error(`El IMEI ${row.item.imei} cambió o ya no está disponible.`);
          }
          const primaryExists = row.primaryRouteSnap.exists;
          const actualIsDifferent = row.actualRouteRef && row.actualRouteRef.path !== row.primaryRouteRef.path;
          if (actualIsDifferent && primaryExists && row.actualRouteSnap.exists) throw new Error(`El IMEI ${row.item.imei} tiene rutas duplicadas.`);
          const routeSnap = actualIsDifferent ? row.actualRouteSnap : row.primaryRouteSnap;
          const currentRoute = routeSnap?.exists ? P.normalizeRoute(routeSnap.data().Ruta) : 'SIN RUTA';
          row.item.rutaAnterior = currentRoute;
          if (row.lockSnap.exists) throw new Error(`El IMEI ${row.item.imei} ya está en otra transferencia pendiente.`);
        }

        const items = checked.map(row => row.item);
        const origins = [...new Set(items.map(item => item.rutaAnterior))];
        transaction.set(transferRef, {
          version:2, numero:P.transferNumber(transferRef.id, now), origen:origins.length === 1 ? origins[0] : 'VARIOS', destino:to,
          estado:'pendiente', creadaAt:now, actualizadaAt:now, creadaPor:user,
          totalItems:items.length, recibidosCount:0, observacion:'', items
        });
        for (const row of checked) transaction.set(row.lockRef, {
          transferenciaId:transferRef.id, imei:row.item.imei, origen:row.item.rutaAnterior, destino:to, creadaAt:now
        });
      });
      return transferRef.id;
    }

    async function listVisible() {
      const user = await actor();
      const snapshot = await transfers.get(server);
      return snapshot.docs.map(doc => ({ id:doc.id, ...doc.data() }))
        .filter(transfer => P.canSee(transfer, user))
        .sort((a,b) => (P.asDate(b.creadaAt)?.getTime() || 0) - (P.asDate(a.creadaAt)?.getTime() || 0));
    }

    async function getTransfer(id) {
      const user = await actor();
      const snap = await transfers.doc(id).get(server);
      if (!snap.exists) throw new Error('La transferencia ya no existe.');
      const data = { id:snap.id, ...snap.data() };
      if (!P.canSee(data,user)) throw new Error('No puede consultar esta transferencia.');
      return data;
    }

    async function acceptItem(transferId, imeiInput) {
      const imei = String(imeiInput || '').trim();
      if (!imei) throw new Error('Indique el IMEI que desea recibir.');
      return db.runTransaction(async transaction => {
        const user = await actor(transaction);
        const transferRef = transfers.doc(transferId), transferSnap = await transaction.get(transferRef);
        if (!transferSnap.exists) throw new Error('La transferencia ya no existe.');
        const transfer = transferSnap.data();
        if (!['pendiente','en_recepcion'].includes(transfer.estado)) throw new Error('Esta transferencia ya no admite recepciones.');
        if (user.userLocation !== 'TODOS' && user.userLocation !== P.normalizeRoute(transfer.destino)) {
          throw new Error('Esta transferencia pertenece a otra ruta.');
        }
        const index = (transfer.items || []).findIndex(item => String(item.imei) === imei);
        if (index < 0) throw new Error(`El IMEI ${imei} no pertenece a esta transferencia.`);
        if (transfer.items[index].estado === 'recibido') throw new Error(`El IMEI ${imei} ya fue recibido.`);
        const item = transfer.items[index];
        const inventoryRef = db.collection('Articulos_X_IMEI').doc(item.imeiDocId);
        const primaryRouteRef = db.collection('Articulos_X_IMEI_X_Ruta').doc(item.imeiDocId);
        const actualRouteRef = item.routeDocId ? db.collection('Articulos_X_IMEI_X_Ruta').doc(item.routeDocId) : null;
        const inventorySnap = await transaction.get(inventoryRef);
        const primaryRouteSnap = await transaction.get(primaryRouteRef);
        const actualRouteSnap = actualRouteRef && actualRouteRef.path !== primaryRouteRef.path
          ? await transaction.get(actualRouteRef) : primaryRouteSnap;
        const lockRef = locks.doc(item.imeiDocId), lockSnap = await transaction.get(lockRef);
        if (!inventorySnap.exists || String(inventorySnap.data().imei || '') !== imei) throw new Error(`El IMEI ${imei} ya no está disponible.`);
        if (!lockSnap.exists || lockSnap.data().transferenciaId !== transferId) throw new Error(`El IMEI ${imei} ya no está reservado para esta transferencia.`);
        const actualIsDifferent = actualRouteRef && actualRouteRef.path !== primaryRouteRef.path;
        if (actualIsDifferent && primaryRouteSnap.exists && actualRouteSnap.exists) throw new Error(`El IMEI ${imei} tiene rutas duplicadas.`);
        const now = clock(), items = transfer.items.map(row => ({ ...row }));
        items[index].estado = 'recibido'; items[index].recibidoAt = now; items[index].recibidoPor = user;
        const received = items.filter(row => row.estado === 'recibido').length;
        transaction.set(primaryRouteRef, { ID:item.imeiDocId, IMEI:imei, Ruta:P.normalizeRoute(transfer.destino) });
        if (actualIsDifferent && actualRouteSnap.exists) transaction.delete(actualRouteRef);
        transaction.delete(lockRef);
        transaction.update(transferRef, {
          items, recibidosCount:received, estado:P.transferStatus(items), actualizadaAt:now,
          ...(received === items.length ? { recibidaAt:now, recibidaPor:user } : {})
        });
      });
    }

    async function cancelTransfer(id) {
      return db.runTransaction(async transaction => {
        const user = await actor(transaction);
        const ref = transfers.doc(id), snap = await transaction.get(ref);
        if (!snap.exists) throw new Error('La transferencia ya no existe.');
        const data = snap.data();
        if (data.creadaPor?.username !== user.username) throw new Error('Solo quien creó la transferencia puede cancelarla.');
        if (data.estado !== 'pendiente' || Number(data.recibidosCount || 0) !== 0) throw new Error('No se puede cancelar una transferencia cuya recepción ya inició.');
        const lockRows = [];
        for (const item of data.items || []) {
          const lockRef = locks.doc(item.imeiDocId), lockSnap = await transaction.get(lockRef);
          lockRows.push({ lockRef, lockSnap });
        }
        for (const row of lockRows) if (row.lockSnap.exists && row.lockSnap.data().transferenciaId === id) transaction.delete(row.lockRef);
        transaction.update(ref, { estado:'cancelada', canceladaAt:clock(), canceladaPor:user, actualizadaAt:clock() });
      });
    }

    async function saveObservation(id, observation) {
      return db.runTransaction(async transaction => {
        const user = await actor(transaction);
        const ref = transfers.doc(id), snap = await transaction.get(ref);
        if (!snap.exists) throw new Error('La transferencia ya no existe.');
        const data = snap.data();
        if (!P.canSee(data,user)) throw new Error('No puede modificar esta transferencia.');
        transaction.update(ref, { observacion:String(observation || '').trim().slice(0,2000), actualizadaAt:clock(), observacionPor:user });
      });
    }

    return { actor, inspectImei, createTransfer, listVisible, getTransfer, acceptItem, cancelTransfer, saveObservation };
  }

  return { create };
});
