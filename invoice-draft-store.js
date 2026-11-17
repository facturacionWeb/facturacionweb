(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.InvoiceDraftStore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const VERSION = 1;
  const PREFIX = 'facturacionweb:invoice-draft:';

  function usernameOf(currentUser) {
    const user = typeof currentUser === 'function' ? currentUser() : currentUser;
    return String(user?.username || '').trim();
  }

  function keyFor(username) {
    const value = String(username || '').trim();
    if (!value) throw new Error('No hay un usuario conectado para guardar el borrador.');
    return PREFIX + encodeURIComponent(value);
  }

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function hasItems(draft) {
    return (Array.isArray(draft?.items) && draft.items.length > 0) ||
      (Array.isArray(draft?.previewItems) && draft.previewItems.length > 0);
  }

  function create(storage, currentUser, clock = () => new Date()) {
    if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function') {
      throw new Error('El almacenamiento de borradores no está disponible.');
    }

    function clear() {
      const username = usernameOf(currentUser);
      if (username) storage.removeItem(keyFor(username));
    }

    function save(draft) {
      const username = usernameOf(currentUser);
      const key = keyFor(username);
      if (!hasItems(draft)) {
        storage.removeItem(key);
        return null;
      }
      const record = {
        version: VERSION,
        username,
        updatedAt: clock().toISOString(),
        draft: clone(draft)
      };
      storage.setItem(key, JSON.stringify(record));
      return clone(record);
    }

    function load() {
      const username = usernameOf(currentUser);
      if (!username) return null;
      const key = keyFor(username);
      const raw = storage.getItem(key);
      if (!raw) return null;
      try {
        const record = JSON.parse(raw);
        if (record?.version !== VERSION || record?.username !== username || !hasItems(record?.draft)) {
          storage.removeItem(key);
          return null;
        }
        return clone(record);
      } catch (_) {
        storage.removeItem(key);
        return null;
      }
    }

    return { save, load, clear };
  }

  return { VERSION, PREFIX, keyFor, hasItems, create };
});
