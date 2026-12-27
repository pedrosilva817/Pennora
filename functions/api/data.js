// GET /api/data -> { tx: [...], inv: [...], rec: [...], cfg: [...], debt: [...], role, uid, username }
// Only the session's data account.
import { json } from '../../lib/auth.js';
import { STORES } from '../../lib/store.js';

export async function onRequestGet({ env, data }) {
  const out = Object.fromEntries(STORES.map(s => [s, []]));
  const { results } = await env.DB.prepare('SELECT store, data FROM items WHERE acct = ?').bind(data.acct).all();
  for (const r of results) {
    if (!out[r.store]) continue;
    out[r.store].push(JSON.parse(r.data));
  }
  return json({ ...out, role: data.role, uid: data.user.id, username: data.user.username });
}
