// Cópia local em IndexedDB: as listas da app e uma fila ('outbox') de alterações
// ainda não enviadas ao servidor, para funcionar sem rede.
export const DATA = ['tx', 'inv', 'rec', 'cfg', 'debt'];
let dbp;

function open() {
  return dbp ??= new Promise((ok, fail) => {
    const r = indexedDB.open('carteira', 4);
    r.onupgradeneeded = () => {
      const d = r.result;
      for (const s of DATA) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s, { keyPath: 'id' });
      if (!d.objectStoreNames.contains('outbox')) d.createObjectStore('outbox', { keyPath: 'k', autoIncrement: true });
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });
}

async function run(stores, mode, fn) {
  const db = await open();
  return new Promise((ok, fail) => {
    const t = db.transaction(stores, mode), req = fn(t);
    t.oncomplete = () => ok(req?.result);
    t.onerror = () => fail(t.error);
  });
}

export const all = s => run(s, 'readonly', t => t.objectStore(s).getAll());
export const put = (s, o) => run(s, 'readwrite', t => t.objectStore(s).put(o));
export const del = (s, id) => run(s, 'readwrite', t => t.objectStore(s).delete(id));

export const queue = op => run('outbox', 'readwrite', t => t.objectStore('outbox').add(op));
export const queued = () => all('outbox');
export const unqueue = keys => run('outbox', 'readwrite', t => { for (const k of keys) t.objectStore('outbox').delete(k); });
export const clearQueue = () => run('outbox', 'readwrite', t => t.objectStore('outbox').clear());

export const replaceAll = data => run(DATA, 'readwrite', t => {
  for (const s of DATA) { const st = t.objectStore(s); st.clear(); for (const o of data[s] || []) st.put(o); }
});
