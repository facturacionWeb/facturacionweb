const { test } = require('node:test');
const assert = require('node:assert/strict');
const DraftStore = require('../invoice-draft-store.js');

function memoryStorage() {
  const values = new Map();
  return {
    getItem: key => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key),
    size: () => values.size
  };
}

const sale = (imei, clientId = 'cliente-1') => ({
  clientId,
  route: '1',
  paymentType: 'Efectivo',
  previewItems: [],
  items: [{ articleId: 'articulo-1', imei, precioVenta: 100 }]
});

test('guarda únicamente el último borrador del usuario', () => {
  const storage = memoryStorage();
  const user = { username: 'vendedor1' };
  const store = DraftStore.create(storage, () => user, () => new Date('2026-11-16T12:00:00Z'));
  store.save(sale('111'));
  store.save(sale('222', 'cliente-2'));

  const record = store.load();
  assert.equal(storage.size(), 1);
  assert.equal(record.username, 'vendedor1');
  assert.equal(record.draft.clientId, 'cliente-2');
  assert.equal(record.draft.items[0].imei, '222');
});

test('cada usuario recupera solamente su propio borrador', () => {
  const storage = memoryStorage();
  let current = { username: 'ana' };
  const store = DraftStore.create(storage, () => current);
  store.save(sale('ANA'));
  current = { username: 'luis' };
  assert.equal(store.load(), null);
  store.save(sale('LUIS'));
  assert.equal(store.load().draft.items[0].imei, 'LUIS');
  current = { username: 'ana' };
  assert.equal(store.load().draft.items[0].imei, 'ANA');
  assert.equal(storage.size(), 2);
});

test('elimina el borrador cuando la factura queda sin IMEI', () => {
  const storage = memoryStorage();
  const store = DraftStore.create(storage, { username: 'vendedor1' });
  store.save(sale('111'));
  const result = store.save({ items: [], previewItems: [] });
  assert.equal(result, null);
  assert.equal(store.load(), null);
  assert.equal(storage.size(), 0);
});

test('descartar no afecta el borrador de otro usuario', () => {
  const storage = memoryStorage();
  let current = { username: 'ana' };
  const store = DraftStore.create(storage, () => current);
  store.save(sale('ANA'));
  current = { username: 'luis' };
  store.save(sale('LUIS'));
  store.clear();
  assert.equal(store.load(), null);
  current = { username: 'ana' };
  assert.equal(store.load().draft.items[0].imei, 'ANA');
});
