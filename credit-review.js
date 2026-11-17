(function startCreditReview() {
const accessUser = JSON.parse(sessionStorage.getItem('currentUser') || 'null');
if (!accessUser) {
  alert('Debes iniciar sesión para continuar.');
  window.location.href = 'index.html';
  return;
}
if (!accessUser.allowedPages?.includes(CreditPolicy.PERMISSION)) {
  alert('No tienes permiso para acceder a esta página.');
  window.location.href = 'index.html';
  return;
}
const db = firebase.firestore();
const session = () => JSON.parse(sessionStorage.getItem('currentUser') || 'null');
const service = CreditService.create(db, session);
const el = id => document.getElementById(id);
const labels = { pendiente: 'Pendiente', aprobada: 'Aprobada', rechazada: 'Rechazada', utilizada: 'Utilizada', cancelada: 'Cancelada', vencida: 'Vencida' };
const money = n => 'C$' + Number(n).toFixed(2);
const date = value => CreditPolicy.asDate(value)?.toLocaleString('es-NI', { timeZone: 'America/Managua' }) || '—';
let selected = null;
let detailVersion = 0;
let resolving = false;
let rows = [];

function renderList() {
  const target = el('requestsBody');
  target.replaceChildren();
  for (const data of rows) {
    const state = CreditPolicy.status(data);
    if (el('requestFilter').value && state !== el('requestFilter').value) continue;
    const row = document.createElement('tr');
    for (const value of [date(data.creadaAt), data.clienteNombre, data.solicitante.fullName || data.solicitante.username, money(data.venta.total), labels[state] || state]) {
      const cell = document.createElement('td'); cell.textContent = value; row.appendChild(cell);
    }
    const cell = document.createElement('td');
    const button = document.createElement('button');
    button.type = 'button'; button.textContent = 'Ver solicitud'; button.disabled = resolving;
    button.onclick = () => showDetail(data.id);
    cell.appendChild(button); row.appendChild(cell); target.appendChild(row);
  }
  el('listStatus').textContent = target.children.length ? `${target.children.length} solicitud(es).` : 'No hay solicitudes en este estado.';
}

async function refresh() {
  if (resolving) return;
  el('refreshList').disabled = true;
  el('listStatus').textContent = 'Cargando solicitudes…';
  try {
    const snapshot = await service.listAll();
    rows = snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id }))
      .sort((a,b) => CreditPolicy.asDate(b.creadaAt) - CreditPolicy.asDate(a.creadaAt));
    renderList();
    if (selected) await showDetail(selected.id);
  } catch (error) {
    rows = []; el('requestsBody').replaceChildren();
    selected = null; el('detail').hidden = true;
    el('listStatus').textContent = error.message;
  } finally { el('refreshList').disabled = false; }
}

async function showDetail(id) {
  if (resolving) return;
  const version = ++detailVersion;
  selected = null;
  el('detail').hidden = false;
  el('detailTitle').textContent = 'Cargando solicitud…';
  el('decisionForm').disabled = true;
  el('decisionError').textContent = '';
  el('decisionObservation').value = '';
  el('requestInfo').textContent = '';
  el('saleItems').replaceChildren();
  el('saleTotal').textContent = '';
  el('currentDebt').textContent = 'Consultando deuda…';
  try {
    await service.actor(CreditPolicy.PERMISSION);
    const snap = await service.get(id);
    if (!snap.exists) throw new Error('La solicitud ya no existe.');
    const data = { ...snap.data(), id };
    const debt = await service.debt(data.clientId);
    if (version !== detailVersion) return;
    selected = data;
    const state = CreditPolicy.status(data);
    el('detailTitle').textContent = data.clienteNombre;
    el('requestInfo').textContent = [
      `Solicitud: ${id} · ${labels[state] || state}`,
      `Vendedor: ${data.solicitante.fullName || data.solicitante.username} (${data.solicitante.username})`,
      `Solicitada: ${date(data.creadaAt)}`, `Motivo: ${data.motivo}`,
      data.resueltaPor ? `Resuelta por: ${data.resueltaPor.fullName || data.resueltaPor.username} · ${date(data.resueltaAt)}` : '',
      data.observacion ? `Observación: ${data.observacion}` : '',
      data.venceAt ? `Vencimiento de aprobación: ${date(data.venceAt)}` : '',
      data.facturaEmitidaId ? `Factura emitida: ${data.facturaEmitidaId}` : '',
      data.motivoCancelacion ? `Cancelación: ${data.motivoCancelacion}` : ''
    ].filter(Boolean).join('\n');
    for (const item of data.venta.items) {
      const row = document.createElement('tr');
      for (const value of [`${item.brand} ${item.model} / ${item.imei}`, item.quantity, money(item.price), `${item.discount}%`, money(item.total)]) {
        const cell = document.createElement('td'); cell.textContent = value; row.appendChild(cell);
      }
      el('saleItems').appendChild(row);
    }
    el('saleTotal').textContent = `Envío: ${money(data.venta.shipping)} · Total: ${money(data.venta.total)} · Crédito: ${data.venta.diasCredito} días · Ruta: ${data.venta.route}`;
    el('currentDebt').textContent = debt.facturas.length
      ? debt.facturas.map(row => `${row.consecutivo}: ${money(row.saldo)} · Vencimiento ${row.fechaVencimiento} · ${row.diasAtraso} días de atraso`).concat(`Total vencido: ${money(debt.total)}`).join('\n')
      : 'El cliente ya no tiene deuda vencida. El vendedor puede emitir sin utilizar una excepción.';
    const ownRequest = data.solicitante.username === session()?.username;
    el('decisionForm').disabled = state !== 'pendiente' || ownRequest;
    if (ownRequest) el('decisionError').textContent = 'No puede resolver su propia solicitud.';
  } catch (error) {
    if (version !== detailVersion) return;
    selected = null;
    el('decisionError').textContent = error.message;
    el('currentDebt').textContent = 'No se pudo verificar la deuda. Actualice antes de resolver.';
  }
}

async function decide(approve) {
  if (resolving || !selected) return;
  const observation = el('decisionObservation').value.trim();
  if (!observation) { el('decisionError').textContent = 'Indique una observación.'; return; }
  const reviewed = selected;
  resolving = true;
  el('decisionForm').disabled = true;
  el('refreshList').disabled = true;
  renderList();
  try {
    await service.decide(reviewed.id, approve, observation, CreditPolicy.signature(reviewed.venta));
    el('decisionError').textContent = approve ? 'Solicitud aprobada.' : 'Solicitud rechazada.';
  } catch (error) { alert(error.message); }
  finally {
    resolving = false;
    el('refreshList').disabled = false;
    await refresh();
  }
}
el('requestFilter').onchange = renderList;
el('refreshList').onclick = refresh;
el('approveRequest').onclick = () => decide(true);
el('rejectRequest').onclick = () => decide(false);
window.addEventListener('focus', refresh);
setInterval(() => { if (!resolving) renderList(); }, 30000);
refresh();
})();
