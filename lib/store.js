// Rules shared by the data routes. Every access is scoped to the session's data account ("acct"):
// there is no query on items without "WHERE acct = ...".
export const STORES = ['tx', 'inv', 'rec', 'cfg', 'debt'];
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

// ---------- house-build ledger: the only data the guest (role "casa") can read or change ----------
const BUILD_CAT = 'Construção';
// same rule as isBuild in public/app.js, in JS and in SQL
const isBuild = x => !!x.obra || (x.type === 'exp' && x.cat === BUILD_CAT && !!x.sub);
const IS_BUILD = `(json_extract(items.data, '$.obra') = 1 OR (json_extract(items.data, '$.type') = 'exp' AND json_extract(items.data, '$.cat') = '${BUILD_CAT}' AND COALESCE(json_extract(items.data, '$.sub'), '') <> ''))`;
export const guestSees = (store, item) => store === 'tx' ? isBuild(item) : store === 'cfg' && item.id === 'casa';

// Turns one change from the guest into a statement, or throws. The item is rebuilt from known fields,
// and the SQL refuses to touch an existing row that is not a build expense, whatever id is sent.
export function guestOp(db, acct, o) {
  if (o?.op === 'del' && o.store === 'tx' && typeof o.id === 'string')
    return db.prepare(`DELETE FROM items WHERE acct = ?1 AND store = 'tx' AND id = ?2 AND ${IS_BUILD}`).bind(acct, o.id);
  const d = o?.data;
  if (o?.op !== 'put' || !d || typeof d !== 'object') throw new Error('operação inválida');
  const num = v => { if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) throw new Error('valor inválido'); return v; };
  if (o.store === 'cfg' && d.id === 'casa') return upsert(db, acct, 'cfg', { id: 'casa', budget: num(d.budget) });
  if (o.store !== 'tx' || !isBuild(d)) throw new Error('sem permissão');
  if (!/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(d.date)) throw new Error('data inválida');
  const item = { id: d.id, obra: true, type: 'exp', cat: BUILD_CAT, amount: num(d.amount), date: d.date, at: Number.isFinite(d.at) ? d.at : Date.now() };
  for (const k of ['sub', 'note', 'forn', 'doc', 'desc']) if (typeof d[k] === 'string') item[k] = d[k].slice(0, 200);
  return db.prepare(`INSERT INTO items (acct, store, id, data, updated) VALUES (?1, 'tx', ?2, ?3, ?4)
    ON CONFLICT (acct, store, id) DO UPDATE SET data = excluded.data, updated = excluded.updated WHERE ${IS_BUILD}`).bind(acct, item.id, check('tx', item), Date.now());
}
