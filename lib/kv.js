// Small server-only key → JSON store in D1.
export async function kvGet(db, k) {
  try { const r = await db.prepare('SELECT v FROM kv WHERE k = ?').bind(k).first(); return r ? JSON.parse(r.v) : null; }
  catch { return null; } // table not created yet
}
export const kvSet = (db, k, v) => db.prepare('INSERT INTO kv (k, v) VALUES (?1, ?2) ON CONFLICT(k) DO UPDATE SET v = ?2').bind(k, JSON.stringify(v)).run();
export const kvDel = (db, k) => db.prepare('DELETE FROM kv WHERE k = ?').bind(k).run();
