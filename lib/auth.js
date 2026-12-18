// Contas e sessões.
// - Password: PBKDF2-SHA256, sal aleatório, 100 000 iterações (o máximo do Cloudflare Workers). Nunca guardada em texto.
// - Sessão: cookie HttpOnly/Secure/SameSite=Strict com "id.validade.geração" assinado (HMAC, segredo SESSION_SECRET).
//   A geração vive na conta: mudar a password ou "terminar em todos os aparelhos" invalida os cookies antigos.
const enc = new TextEncoder();
export const COOKIE = 'carteira_s';
const DAY = 24 * 3600, ITER = 100000;

const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const b64url = buf => b64(buf).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = s => unb64(s.replace(/-/g, '+').replace(/_/g, '/'));
export const randomId = (p, n = 16) => p + [...crypto.getRandomValues(new Uint8Array(n))].map(b => b.toString(16).padStart(2, '0')).join('');

async function pbkdf2(password, salt, iter) {
  const k = await crypto.subtle.importKey('raw', enc.encode(String(password)), 'PBKDF2', false, ['deriveBits']);
  return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, k, 256);
}
export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${ITER}$${b64(salt)}$${b64(await pbkdf2(password, salt, ITER))}`;
}
export async function checkHash(password, stored) {
  const [alg, iter, salt, h] = String(stored).split('$');
  if (alg !== 'pbkdf2' || typeof password !== 'string') return false;
  const got = await pbkdf2(password, unb64(salt), +iter), want = unb64(h);
  return got.byteLength === want.byteLength && crypto.subtle.timingSafeEqual(got, want);
}
// para contas que não existem: faz o mesmo trabalho, para o tempo de resposta não denunciar nomes
export const DUMMY = 'pbkdf2$100000$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';

// comparação das passwords antigas (segredos APP_PASSWORD*), só para migrar as duas primeiras contas
export async function passwordOk(given, pw) {
  const [a, b] = await Promise.all([given, pw].map(s => crypto.subtle.digest('SHA-256', enc.encode(String(s)))));
  return crypto.subtle.timingSafeEqual(a, b);
}

export const normUser = u => String(u || '').trim().toLowerCase();
export const userByName = (db, u) => db.prepare('SELECT * FROM users WHERE username = ?').bind(u).first();
const userById = (db, id) => db.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();

const key = env => crypto.subtle.importKey('raw', enc.encode('carteira-session|' + env.SESSION_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);

// keep: "manter sessão iniciada 30 dias"; sem isso a sessão dura no máximo 12 h e acaba ao fechar o browser
export async function sessionCookie(env, user, keep = false) {
  const life = keep ? 30 * DAY : 12 * 3600, msg = `${user.id}.${Math.floor(Date.now() / 1000) + life}.${user.gen}`;
  const sig = await crypto.subtle.sign('HMAC', await key(env), enc.encode(msg));
  return `${COOKIE}=${msg}.${b64url(sig)}; Path=/; HttpOnly; Secure; SameSite=Strict${keep ? '; Max-Age=' + life : ''}`;
}
export const clearCookie = () => `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;

// devolve a conta da sessão ({id, username, acct, role, hash, gen}) ou null
export async function verify(request, env) {
  if (!env.SESSION_SECRET) return null;
  const m = (request.headers.get('Cookie') || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=(u[0-9a-f]{32})\\.(\\d+)\\.(\\d+)\\.([\\w-]+)`));
  if (!m || +m[2] < Date.now() / 1000) return null;
  try { if (!(await crypto.subtle.verify('HMAC', await key(env), unb64url(m[4]), enc.encode(`${m[1]}.${m[2]}.${m[3]}`)))) return null; }
  catch { return null; }
  const u = await userById(env.DB, m[1]);
  return u && String(u.gen) === m[3] ? u : null;
}
export const endAllSessions = (env, uid) => env.DB.prepare('UPDATE users SET gen = gen + 1 WHERE id = ?').bind(uid).run();

export const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers } });
