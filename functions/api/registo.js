// POST /api/registo {username, password, keep} -> cria uma conta nova, com a sua própria casa de dados (vazia).
// Aberto a todos, com limites: 3 contas por dia por endereço, 100 por dia no total.
import { hashPassword, normUser, userByName, randomId, sessionCookie, json } from '../../lib/auth.js';
import { signupLimit } from '../../lib/guard.js';

const RESERVED = ['admin', 'administrador', 'root', 'carteira', 'suporte', 'support', 'sistema', 'system'];

export async function onRequestPost({ request, env }) {
  if (!env.SESSION_SECRET) return json({ error: 'O servidor não está configurado (SESSION_SECRET).' }, 500);
  const { username, password, keep } = await request.json().catch(() => ({}));
  const u = normUser(username);
  if (!/^[a-z0-9][a-z0-9._-]{2,29}$/.test(u)) return json({ error: 'O nome de utilizador deve ter 3 a 30 caracteres: letras, números, ponto, hífen ou _.' }, 400);
  if (typeof password !== 'string' || password.length < 10) return json({ error: 'A password deve ter pelo menos 10 caracteres.' }, 400);
  if (password.length > 200) return json({ error: 'A password é demasiado comprida.' }, 400);
  if (normUser(password) === u || /^(.)\1+$/.test(password) || /^(0123456789|1234567890|password|palavrapasse)/i.test(password)) return json({ error: 'Essa password é demasiado fácil de adivinhar.' }, 400);
  // os nomes das duas primeiras contas ficam reservados para elas
  const taken = RESERVED.includes(u) || [env.APP_USER, env.APP_USER_CASA].some(x => x && normUser(x) === u) || (await userByName(env.DB, u));
  if (taken) return json({ error: 'Esse nome de utilizador já existe. Escolhe outro.' }, 409);
  const lim = await signupLimit(request, env); if (lim) return lim;
  const user = { id: randomId('u'), username: u, hash: await hashPassword(password), acct: randomId('a'), role: 'all', gen: 0 };
  try {
    await env.DB.prepare('INSERT INTO users (id, username, hash, acct, role, gen, created) VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6)').bind(user.id, u, user.hash, user.acct, 'all', Date.now()).run();
  } catch { return json({ error: 'Esse nome de utilizador já existe. Escolhe outro.' }, 409); }
  return json({ ok: true, role: 'all', uid: user.id, username: u }, 200, { 'Set-Cookie': await sessionCookie(env, user, keep === true) });
}
