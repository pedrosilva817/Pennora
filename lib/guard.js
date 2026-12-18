// Limites de tentativas, guardados só como hash do endereço.
// - confirmar a password dentro da app (ligar o banco, repor cópia, apagar conta...) conta para o mesmo
//   limite do login: 5 falhas seguidas no mesmo endereço bloqueiam-no 15 min.
// - criar contas: no máximo 3 por dia por endereço e 100 por dia no total.
import { checkHash, json } from './auth.js';

const now = () => Math.floor(Date.now() / 1000);
export async function ipKey(request, p = 'ip:') {
  const ip = request.headers.get('CF-Connecting-IP') || 'local';
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('carteira|' + ip));
  return p + [...new Uint8Array(h)].slice(0, 12).map(b => b.toString(16).padStart(2, '0')).join('');
}
const row = (db, k) => db.prepare('SELECT n, first, until FROM login_fail WHERE k = ?').bind(k).first();
const put = (db, k, n, first, until) => db.prepare('INSERT INTO login_fail (k, n, first, until) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(k) DO UPDATE SET n = ?2, first = ?3, until = ?4').bind(k, n, first, until);

// devolve null se a password da conta da sessão estiver certa; senão, a resposta de erro a enviar
export async function checkPassword(request, env, user, password) {
  const db = env.DB, t = now(), k = await ipKey(request), r = await row(db, k);
  if (r && r.until > t) return json({ error: 'Demasiadas tentativas. Tenta mais tarde.', needPassword: true }, 429);
  if (user && (await checkHash(password, user.hash))) return null;
  const fresh = !r || t - r.first > 86400, n = (fresh ? 0 : r.n) + 1;
  await put(db, k, n, fresh ? t : r.first, n % 5 === 0 ? t + 15 * 60 : 0).run();
  await new Promise(res => setTimeout(res, 1000));
  return json({ error: 'Password errada.', needPassword: true }, 403);
}

// conta um registo; devolve a resposta de erro se o limite foi passado
export async function signupLimit(request, env) {
  const db = env.DB, t = now(), k = await ipKey(request, 'su:');
  const [r, g] = await Promise.all([row(db, k), row(db, 'su:all')]);
  const fresh = !r || t - r.first > 86400, gFresh = !g || t - g.first > 86400;
  const n = (fresh ? 0 : r.n) + 1, gn = (gFresh ? 0 : g.n) + 1;
  if (n > 3 || gn > 100) return json({ error: 'Foram criadas demasiadas contas. Tenta amanhã.' }, 429);
  await db.batch([put(db, k, n, fresh ? t : r.first, 0), put(db, 'su:all', gn, gFresh ? t : g.first, 0)]);
  return null;
}
