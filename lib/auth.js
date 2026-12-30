// Accounts and sessions.
// - Password: PBKDF2-SHA256, random salt, 100,000 iterations (the Cloudflare Workers maximum). Never stored in clear.
// - Session: HttpOnly/Secure/SameSite=Strict cookie holding "id.expiry.generation", signed with HMAC (secret SESSION_SECRET).
//   The generation lives on the user row: changing the password or "sign out everywhere" invalidates older cookies.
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
// for unknown users: do the same work, so response time does not reveal which usernames exist
export const DUMMY = 'pbkdf2$100000$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';

// compares with the APP_PASSWORD secret; only used to create the single user on a new install
export async function passwordOk(given, pw) {
  const [a, b] = await Promise.all([given, pw].map(s => crypto.subtle.digest('SHA-256', enc.encode(String(s)))));
  return crypto.subtle.timingSafeEqual(a, b);
}

export const normUser = u => String(u || '').trim().toLowerCase();

// The guest (at most one) shares only the owner's house-build ledger. It lives in its own table, with ids starting with "g":
// older deployments share the database and do not check roles, so they must not find it in "users".
export const GUEST_TABLE = 'CREATE TABLE IF NOT EXISTS guests (slot INTEGER PRIMARY KEY CHECK (slot = 1), id TEXT NOT NULL UNIQUE, username TEXT NOT NULL UNIQUE, hash TEXT NOT NULL, gen INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL)';
const asGuest = g => g && { id: g.id, username: g.username, hash: g.hash, gen: g.gen, acct: 'h1', role: 'casa' };
export async function guest(db, col, v) {
  try { return asGuest(await (col ? db.prepare(`SELECT * FROM guests WHERE ${col === 'id' ? 'id' : 'username'} = ?`).bind(v) : db.prepare('SELECT * FROM guests')).first()); }
  catch (e) { if (/no such table/i.test(e.message)) return null; throw e; } // no guest was ever created
}
const tableOf = id => id[0] === 'g' ? 'guests' : 'users';

export const userByName = async (db, u) => await db.prepare('SELECT * FROM users WHERE username = ?').bind(u).first() || guest(db, 'username', u);
const userById = (db, id) => id[0] === 'g' ? guest(db, 'id', id) : db.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
export const setPassword = (db, id, hash, gen) => db.prepare(`UPDATE ${tableOf(id)} SET hash = ?1, gen = ?2 WHERE id = ?3`).bind(hash, gen, id).run();

const key = env => crypto.subtle.importKey('raw', enc.encode('carteira-session|' + env.SESSION_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);

// keep: "stay signed in for 30 days"; otherwise the session lasts at most 12 h and ends when the browser closes
export async function sessionCookie(env, user, keep = false) {
  const life = keep ? 30 * DAY : 12 * 3600, msg = `${user.id}.${Math.floor(Date.now() / 1000) + life}.${user.gen}`;
  const sig = await crypto.subtle.sign('HMAC', await key(env), enc.encode(msg));
  return `${COOKIE}=${msg}.${b64url(sig)}; Path=/; HttpOnly; Secure; SameSite=Strict${keep ? '; Max-Age=' + life : ''}`;
}
export const clearCookie = () => `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;

// returns the session's user ({id, username, acct, role, hash, gen}) or null
export async function verify(request, env) {
  if (!env.SESSION_SECRET) return null;
  const m = (request.headers.get('Cookie') || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([ug][0-9a-f]{32})\\.(\\d+)\\.(\\d+)\\.([\\w-]+)`));
  if (!m || +m[2] < Date.now() / 1000) return null;
  try { if (!(await crypto.subtle.verify('HMAC', await key(env), unb64url(m[4]), enc.encode(`${m[1]}.${m[2]}.${m[3]}`)))) return null; }
  catch { return null; }
  const u = await userById(env.DB, m[1]);
  return u && String(u.gen) === m[3] ? u : null;
}
export const endAllSessions = (env, uid) => env.DB.prepare(`UPDATE ${tableOf(uid)} SET gen = gen + 1 WHERE id = ?`).bind(uid).run();

export const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers } });
