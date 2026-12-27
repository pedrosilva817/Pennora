// POST /api/login {username, password, keep} -> session cookie (30 days with keep; otherwise up to 12 h).
// DELETE /api/login (?todos=1 also ends the session on every device of this user).
// Brute-force protection: 5 consecutive failures from one address lock it for 15 min (doubling each series);
// 30 failures per hour overall lock login for everyone for 1 h. The error response is always the same.
import { checkHash, passwordOk, hashPassword, normUser, userByName, randomId, sessionCookie, clearCookie, json, verify, endAllSessions, DUMMY } from '../../lib/auth.js';
import { ipKey, attempt, clearAttempts } from '../../lib/guard.js';

const PER_IP = 5;
const wait = s => { const m = Math.ceil(s / 60); return m <= 1 ? 'um minuto' : m + ' minutos'; };

// The app has a single user. On a new install it is created on the first correct login, from the APP_USER and
// APP_PASSWORD secrets; after that the database refuses any other user (migration 0005) and the secrets are not used.
async function firstUser(env, u, password) {
  if (!env.APP_USER || !env.APP_PASSWORD || normUser(env.APP_USER) !== u || !(await passwordOk(password, env.APP_PASSWORD))) return null;
  if (await env.DB.prepare('SELECT 1 FROM users LIMIT 1').first()) return null;
  const user = { id: randomId('u'), username: u, hash: await hashPassword(password), acct: 'h1', role: 'all', gen: 0 };
  await env.DB.prepare('INSERT INTO users (id, username, hash, acct, role, gen, created) VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6)').bind(user.id, u, user.hash, user.acct, user.role, Date.now()).run();
  return user;
}

export async function onRequestPost({ request, env }) {
  if (!env.SESSION_SECRET) return json({ error: 'O servidor não está configurado (SESSION_SECRET).' }, 500);
  const db = env.DB, k = await ipKey(request);
  const a = await attempt(db, k, { every: PER_IP });
  if (a.locked) return json({ error: `Demasiadas tentativas. Tenta daqui a ${wait(a.locked)}.` }, 429);
  const g = await attempt(db, 'global', { every: 30, lock: 3600, win: 3600 });
  if (g.locked) return json({ error: `Login bloqueado por excesso de tentativas. Tenta daqui a ${wait(g.locked)}.` }, 429);

  const { password, username, keep } = await request.json().catch(() => ({}));
  const u = normUser(username);
  let user = u && typeof password === 'string' && password ? await userByName(db, u) : null;
  if (user) { if (!(await checkHash(password, user.hash))) user = null; }
  else { await checkHash(String(password || ''), DUMMY); if (u && password) user = await firstUser(env, u, password); }

  if (!user) {
    await new Promise(r => setTimeout(r, 1000));
    const left = PER_IP - (a.n % PER_IP);
    return json({ error: a.until ? `Utilizador ou password errados. Bloqueado durante ${wait(a.until - Math.floor(Date.now() / 1000))}.` : `Utilizador ou password errados.${left <= 2 ? ` Resta${left === 1 ? ' 1 tentativa' : `m ${left} tentativas`}.` : ''}` }, 401);
  }
  await clearAttempts(db, k);
  await db.prepare("UPDATE login_fail SET n = max(n - 1, 0), until = 0 WHERE k = 'global'").run(); // only failures count overall
  return json({ ok: true, role: user.role, uid: user.id, username: user.username }, 200, { 'Set-Cookie': await sessionCookie(env, user, keep === true) });
}

export async function onRequestDelete({ request, env }) {
  if (new URL(request.url).searchParams.get('todos')) { const user = await verify(request, env); if (user) await endAllSessions(env, user.id); }
  return json({ ok: true }, 200, { 'Set-Cookie': clearCookie() });
}
