// POST /api/conta {current, password} -> changes the password (ends this user's other sessions).
// There is no way to delete the user: with no sign-up, nobody could get back in. The data can be wiped (/api/replace).
import { json, hashPassword, sessionCookie } from '../../lib/auth.js';
import { checkPassword, weakPassword } from '../../lib/guard.js';

export async function onRequestPost({ request, env, data }) {
  const { current, password, keep } = await request.json().catch(() => ({}));
  const bad = await checkPassword(request, env, data.user, current); if (bad) return bad;
  const weak = weakPassword(password, data.user.username); if (weak) return json({ error: weak }, 400);
  const gen = data.user.gen + 1;
  await env.DB.prepare('UPDATE users SET hash = ?1, gen = ?2 WHERE id = ?3').bind(await hashPassword(password), gen, data.user.id).run();
  return json({ ok: true }, 200, { 'Set-Cookie': await sessionCookie(env, { ...data.user, gen }, keep === true) });
}
