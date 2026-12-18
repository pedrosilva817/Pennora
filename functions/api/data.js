// GET /api/data -> { tx: [...], inv: [...], rec: [...], cfg: [...], debt: [...], role, uid, username }
// Only the session's data account. The "casa" role only receives the build, investments and the build config.
import { json } from '../../lib/auth.js';
import { STORES, buildRoleSees } from '../../lib/store.js';

export async function onRequestGet({ env, data }) {
  const out = Object.fromEntries(STORES.map(s => [s, []]));
  const { results } = await env.DB.prepare('SELECT store, data FROM items WHERE acct = ?').bind(data.acct).all();
  for (const r of results) {
    if (!out[r.store]) continue;
    const item = JSON.parse(r.data);
    if (data.role === 'casa' && !buildRoleSees(r.store, item)) continue;
    out[r.store].push(item);
  }
  return json({ ...out, role: data.role, uid: data.user.id, username: data.user.username });
}
