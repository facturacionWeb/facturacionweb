/* Offline Firestore double: atomic writes, optimistic retries, listeners and query failure injection. */
(function(root) {
  function memoryFirestore(seed = {}) {
    const data = new Map(Object.entries(seed).map(([path, value]) => [path, structuredClone(value)]));
    const versions = new Map();
    const listeners = new Map();
    let nextId = 0;
    const copy = value => value === undefined ? value : structuredClone(value);
    const snapshot = path => ({ id: path.split('/').at(-1), exists: data.has(path), data: () => copy(data.get(path)), ref: doc(path) });
    function apply(writes) {
      for (const [kind, path, value] of writes) {
        if (kind === 'delete') data.delete(path);
        else data.set(path, kind === 'update' ? {...data.get(path), ...copy(value)} : copy(value));
        versions.set(path, (versions.get(path) || 0) + 1);
      }
      for (const [, path] of writes) for (const callback of listeners.get(path) || []) queueMicrotask(() => callback(snapshot(path)));
    }
    function doc(path) {
      return { path, id: path.split('/').at(-1), get: async () => snapshot(path),
        set: async value => apply([['set', path, value]]), update: async value => apply([['update', path, value]]),
        delete: async () => apply([['delete', path]]), collection: name => collection(path + '/' + name),
        onSnapshot(callback) {
          const callbacks = listeners.get(path) || new Set(); listeners.set(path, callbacks); callbacks.add(callback);
          queueMicrotask(() => callback(snapshot(path)));
          return () => callbacks.delete(callback);
        }
      };
    }
    function collection(path, filters = []) {
      return { doc: id => doc(path + '/' + (id || 'auto-' + (++nextId))),
        add: async value => { const ref = doc(path + '/auto-' + (++nextId)); await ref.set(value); return ref; },
        where: (field, op, value) => {
          if (op !== '==') throw Error('Unsupported mock operator');
          return collection(path, [...filters, [field,value]]);
        },
        async get() {
          if (db.failDebt && path === 'facturas') throw Error('Sin conexión');
          const docs = [...data.keys()].filter(key => key.startsWith(path + '/') && key.split('/').length === path.split('/').length + 1)
            .filter(key => filters.every(([field, value]) => field.split('.').reduce((obj,k) => obj?.[k], data.get(key)) === value)).map(snapshot);
          return { docs, empty: !docs.length, size: docs.length, forEach: callback => docs.forEach(callback) };
        }
      };
    }
    const db = { collection, doc, failDebt: false, dump: () => Object.fromEntries([...data].map(([k,v]) => [k,copy(v)])),
      async runTransaction(callback) {
        for (let attempt=0; attempt<10; attempt++) {
          const reads = new Map(), writes = [];
          const tx = { get: async ref => {
            if (writes.length) throw Error('Read after write');
            reads.set(ref.path, versions.get(ref.path) || 0); return snapshot(ref.path);
          }, set: (ref,value) => writes.push(['set',ref.path,value]), update: (ref,value) => writes.push(['update',ref.path,value]), delete: ref => writes.push(['delete',ref.path]) };
          const result = await callback(tx);
          if ([...reads].some(([path,version]) => (versions.get(path) || 0) !== version)) continue;
          apply(writes); return result;
        }
        throw Error('Demasiados conflictos');
      }
    };
    return db;
  }
  if (typeof module === 'object' && module.exports) module.exports = memoryFirestore;
  else root.memoryFirestore = memoryFirestore;
})(typeof globalThis !== 'undefined' ? globalThis : this);
