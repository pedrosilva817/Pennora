// POST /api/login {username, password, keep} -> cookie de sessão (30 dias com keep; senão até 12 h).
// DELETE /api/login (?todos=1 também termina a sessão em todos os aparelhos desta conta).
// Proteção contra adivinhar: 5 falhas seguidas no mesmo endereço bloqueiam-no 15 min (dobra a cada série);
// 30 falhas por hora no total bloqueiam o login a todos durante 1 h. A resposta a um erro é sempre a mesma.
import { checkHash, passwordOk, hashPassword, normUser, userByName, randomId, sessionCookie, clearCookie, json, verify, endAllSessions, DUMMY } from '../../lib/auth.js';
import { ipKey } from '../../lib/guard.js';

const PER_IP = 5, IP_LOCK = 15 * 60, GLOBAL = 30, GLOBAL_WIN = 3600;
const now = () => Math.floor(Date.now() / 1000);
const get = (db, k) => db.prepare('SELECT n, first, until FROM login_fail WHERE k = ?').bind(k).first();
const wait = s => { const m = Math.ceil(s / 60); return m <= 1 ? 'um minuto' : m + ' minutos'; };

// as duas primeiras contas (tu e a tua namorada) ainda têm a password nos segredos do Cloudflare:
// na primeira entrada certa, a conta é criada com a password em PBKDF2, na casa de dados "h1".
async function legacy(env, u, password) {
  for (const [name, pw, role] of [[env.APP_USER, env.APP_PASSWORD, 'all'], [env.APP_USER_CASA, env.APP_PASSWORD_CASA, 'casa']]) {
    if (!name || !pw || normUser(name) !== u || !(await passwordOk(password, pw))) continue;
    const user = { id: randomId('u'), username: u, hash: await hashPassword(password), acct: 'h1', role, gen: 0 };
    await env.DB.prepare('INSERT INTO users (id, username, hash, acct, role, gen, created) VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6)').bind(user.id, u, user.hash, 'h1', role, Date.now()).run();
    return user;
  }
  return null;
}

export async function onRequestPost({ request, env }) {
  if (!env.SESSION_SECRET) return json({ error: 'O servidor não está configurado (SESSION_SECRET).' }, 500);
  const db = env.DB, t = now(), k = await ipKey(request);
  const [ipRow, gRow] = await Promise.all([get(db, k), get(db, 'global')]);
  if (ipRow && ipRow.until > t) return json({ error: `Demasiadas tentativas. Tenta daqui a ${wait(ipRow.until - t)}.` }, 429);
  if (gRow && gRow.until > t) return json({ error: `Login bloqueado por excesso de tentativas. Tenta daqui a ${wait(gRow.until - t)}.` }, 429);

  const { password, username, keep } = await request.json().catch(() => ({}));
  const u = normUser(username);
  let user = u && typeof password === 'string' && password ? await userByName(db, u) : null;
  if (user) { if (!(await checkHash(password, user.hash))) user = null; }
  else { await checkHash(String(password || ''), DUMMY); if (u && password) user = await legacy(env, u, password); }

  if (!user) {
    const fresh = !ipRow || t - ipRow.first > 86400;
    const n = (fresh ? 0 : ipRow.n) + 1, series = Math.floor(n / PER_IP);
    const until = n % PER_IP === 0 ? t + IP_LOCK * 2 ** Math.min(series - 1, 6) : 0;
    const gFresh = !gRow || t - gRow.first > GLOBAL_WIN, gn = gFresh ? 1 : gRow.n + 1;
    await db.batch([
      db.prepare('INSERT INTO login_fail (k, n, first, until) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(k) DO UPDATE SET n = ?2, first = ?3, until = ?4').bind(k, n, fresh ? t : ipRow.first, until),
      db.prepare('INSERT INTO login_fail (k, n, first, until) VALUES (\'global\', ?1, ?2, ?3) ON CONFLICT(k) DO UPDATE SET n = ?1, first = ?2, until = ?3')
        .bind(gn, gFresh ? t : gRow.first, gn >= GLOBAL ? t + GLOBAL_WIN : 0),
    ]);
    await new Promise(r => setTimeout(r, 1000));
    const left = PER_IP - (n % PER_IP);
    return json({ error: until ? `Utilizador ou password errados. Bloqueado durante ${wait(until - t)}.` : `Utilizador ou password errados.${left <= 2 ? ` Resta${left === 1 ? ' 1 tentativa' : `m ${left} tentativas`}.` : ''}` }, 401);
  }
  await db.prepare('DELETE FROM login_fail WHERE k = ?').bind(k).run();
  return json({ ok: true, role: user.role, uid: user.id, username: user.username }, 200, { 'Set-Cookie': await sessionCookie(env, user, keep === true) });
}

export async function onRequestDelete({ request, env }) {
  if (new URL(request.url).searchParams.get('todos')) { const user = await verify(request, env); if (user) await endAllSessions(env, user.id); }
  return json({ ok: true }, 200, { 'Set-Cookie': clearCookie() });
}
