// The guest: one person who shares only the house-build ledger. Owner only (the middleware refuses the guest here).
// GET -> {username} (null if there is none)
// POST {password, username, guestPassword} -> creates the guest, or sets a new password if the username is the same
// DELETE {password} -> removes the guest; their open sessions stop working at once
import { json, hashPassword, normUser, randomId, guest, setPassword, GUEST_TABLE } from '../../lib/auth.js';
import { checkPassword, weakPassword } from '../../lib/guard.js';

export async function onRequest({ request, env, data }) {
  if (data.role !== 'all' || data.acct !== 'h1') return json({ error: 'sem permissão' }, 403);
  const db = env.DB, cur = await guest(db);
  if (request.method === 'GET') return json({ username: cur?.username || null });
  if (!['POST', 'DELETE'].includes(request.method)) return json({ error: 'pedido inválido' }, 405);
  const b = await request.json().catch(() => null) || {};
  const u = normUser(b.username);
  if (request.method === 'POST') {
    if (!/^[a-z0-9][a-z0-9._-]{2,29}$/.test(u)) return json({ error: 'O utilizador deve ter entre 3 e 30 letras ou números, sem espaços nem acentos.' }, 400);
    if (await db.prepare('SELECT 1 FROM users WHERE username = ?').bind(u).first()) return json({ error: 'Esse utilizador é o teu. Escolhe outro.' }, 400);
    if (cur && cur.username !== u) return json({ error: 'Já existe um acesso partilhado. Remove-o primeiro.' }, 409);
    const weak = weakPassword(b.guestPassword, u); if (weak) return json({ error: weak }, 400);
  }
  const bad = await checkPassword(request, env, data.user, b.password); if (bad) return bad;
  if (request.method === 'DELETE') { if (cur) await db.prepare('DELETE FROM guests').run(); return json({ ok: true }); }
  const hash = await hashPassword(b.guestPassword);
  if (cur) await setPassword(db, cur.id, hash, cur.gen + 1);
  else {
    await db.prepare(GUEST_TABLE).run();
    await db.prepare('INSERT INTO guests (slot, id, username, hash, gen, created) VALUES (1, ?1, ?2, ?3, 0, ?4)').bind(randomId('g'), u, hash, Date.now()).run();
  }
  return json({ ok: true, username: u });
}
