// Rules shared by the data routes. Every access is scoped to the session's data account ("acct"):
// there is no query on items without "WHERE acct = ...".
export const STORES = ['tx', 'inv', 'rec', 'cfg', 'debt'];
// category of the house-build movements (the "casa" role only sees and edits these, investments and the build config)
export const BUILD_CAT = 'Construção';
export const buildRoleSees = (store, item) => store === 'inv' || (store === 'tx' && item?.cat === BUILD_CAT) || (store === 'cfg' && item?.id === 'casa');
const MAX_ITEM = 20_000;            // bytes per item
export const MAX_ITEMS = 10_000;    // items per account
export const MAX_BYTES = 5_000_000; // bytes per account

export function check(store, item) {
  if (!STORES.includes(store)) throw new Error('lista inválida: ' + store);
  if (!item || typeof item.id !== 'string' || !item.id || item.id.length > 100) throw new Error('id inválido');
  const data = JSON.stringify(item);
  if (data.length > MAX_ITEM) throw new Error('item demasiado grande');
  return data;
}

export const upsert = (db, acct, store, item) =>
  db.prepare('INSERT INTO items (acct, store, id, data, updated) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT (acct, store, id) DO UPDATE SET data = excluded.data, updated = excluded.updated')
    .bind(acct, store, item.id, check(store, item), Date.now());

export const usage = (db, acct) => db.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(LENGTH(data)), 0) AS bytes FROM items WHERE acct = ?').bind(acct).first();
export const tooBig = (u, addN, addBytes) => u.n + addN > MAX_ITEMS || u.bytes + addBytes > MAX_BYTES;

// D1 accepts batches; split them into chunks to stay within limits.
export async function runBatches(db, stmts, size = 90) {
  for (let i = 0; i < stmts.length; i += size) await db.batch(stmts.slice(i, i + size));
}
