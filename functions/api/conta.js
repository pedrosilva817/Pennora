// POST /api/conta {current, password} -> changes the password (ends this user's other sessions).
// DELETE /api/conta {password} -> deletes the account. For the main role it also deletes all of the data
// account's items and the other users sharing it; for the "casa" role it deletes only that user.
import { json, hashPassword, sessionCookie, clearCookie } from '../../lib/auth.js';
import { checkPassword } from '../../lib/guard.js';
import { kvGet, kvDel } from '../../lib/kv.js';
import { eb, ebReady } from '../../lib/eb.js';

export async function onRequestPost({ request, env, data }) {
  const { current, password, keep } = await request.json().catch(() => ({}));
  const bad = await checkPassword(request, env, data.user, current); if (bad) return bad;
  if (typeof password !== 'string' || password.length < 10) return json({ error: 'A password nova deve ter pelo menos 10 caracteres.' }, 400);
  if (password.length > 200 || password.trim().toLowerCase() === data.user.username) return json({ error: 'Escolhe outra password.' }, 400);
  const gen = data.user.gen + 1;
  await env.DB.prepare('UPDATE users SET hash = ?1, gen = ?2 WHERE id = ?3').bind(await hashPassword(password), gen, data.user.id).run();
  return json({ ok: true }, 200, { 'Set-Cookie': await sessionCookie(env, { ...data.user, gen }, keep === true) });
}

export async function onRequestDelete({ request, env, data }) {
  const { password } = await request.json().catch(() => ({}));
  const bad = await checkPassword(request, env, data.user, password); if (bad) return bad;
  const db = env.DB, acct = data.acct;
  if (data.role === 'all') {
    if (acct === 'h1') {
      const b = await kvGet(db, 'bank');
      if (b?.sid && ebReady(env)) await eb(env, '/sessions/' + encodeURIComponent(b.sid), { method: 'DELETE' }).catch(() => {});
      await kvDel(db, 'bank');
    }
    await db.batch([db.prepare('DELETE FROM items WHERE acct = ?').bind(acct), db.prepare('DELETE FROM users WHERE acct = ?').bind(acct)]);
  } else await db.prepare('DELETE FROM users WHERE id = ?').bind(data.user.id).run();
  return json({ ok: true }, 200, { 'Set-Cookie': clearCookie() });
}
