// Attempt limits for login and for re-entering the password inside the app (linking the bank, restoring a backup,
// wiping the data...). Every attempt is counted BEFORE the password is checked, in one atomic statement:
// sending many guesses at the same time cannot slip past the limit.
import { checkHash, json } from './auth.js';

const DAY = 86400;
export const now = () => Math.floor(Date.now() / 1000);
// the address is stored only as a hash
export async function ipKey(request) {
  const ip = request.headers.get('CF-Connecting-IP') || 'local';
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('carteira|' + ip));
  return 'ip:' + [...new Uint8Array(h)].slice(0, 12).map(b => b.toString(16).padStart(2, '0')).join('');
}

// Counts one attempt for key k. Every `every` attempts it locks the key for `lock` seconds, doubling each time (up to 64x).
// Returns {n, until} if this attempt may go ahead (until is set when it was the last one), or {locked: seconds left}.
export async function attempt(db, k, { every = 5, lock = 15 * 60, win = DAY } = {}) {
  const t = now();
  const r = await db.prepare(`INSERT INTO login_fail (k, n, first, until) VALUES (?1, 1, ?2, 0)
    ON CONFLICT(k) DO UPDATE SET
      n = CASE WHEN ?2 - first > ?3 THEN 1 ELSE n + 1 END,
      first = CASE WHEN ?2 - first > ?3 THEN ?2 ELSE first END,
      until = CASE WHEN ?2 - first <= ?3 AND (n + 1) % ?4 = 0 THEN ?2 + ?5 * (1 << min((n + 1) / ?4 - 1, 6)) ELSE 0 END
    WHERE until <= ?2 RETURNING n, until`).bind(k, t, win, every, lock).first();
  if (r) return r;
  const cur = await db.prepare('SELECT until FROM login_fail WHERE k = ?').bind(k).first();
  return { locked: Math.max(1, (cur?.until || t) - t) };
}
export const clearAttempts = (db, k) => db.prepare('DELETE FROM login_fail WHERE k = ?').bind(k).run();

// returns null if the session user's password is correct; otherwise the error response to send.
// Counted per user, not per address: changing address does not give a stolen session more guesses.
export async function checkPassword(request, env, user, password) {
  const k = 'pw:' + user.id, a = await attempt(env.DB, k);
  if (a.locked) return json({ error: 'Demasiadas tentativas. Tenta mais tarde.', needPassword: true }, 429);
  if (await checkHash(password, user.hash)) { await clearAttempts(env.DB, k); return null; }
  await new Promise(res => setTimeout(res, 1000));
  return json({ error: 'Password errada.', needPassword: true }, 403);
}

// returns why a new password is not acceptable, or null
export function weakPassword(password, username) {
  if (typeof password !== 'string' || password.length < 12) return 'A password nova deve ter pelo menos 12 caracteres.';
  if (password.length > 200) return 'A password é demasiado comprida.';
  const p = password.toLowerCase();
  if (/^[\d\s./-]+$/.test(p)) return 'Uma password só com números ou uma data é fácil de adivinhar. Junta palavras.';
  if (p.includes(username) || new Set(p).size < 6 || /(password|palavra-?passe|123456|qwerty|pennora|carteira)/.test(p)) return 'Essa password é demasiado fácil de adivinhar. Usa várias palavras sem relação entre si.';
  return null;
}
