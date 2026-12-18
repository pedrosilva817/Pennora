// POST /api/replace {tx, inv, rec, cfg, debt, password} -> substitui todos os dados desta conta (repor cópia, apagar tudo).
// Se a conta já tiver dados, exige a password (além da sessão): apagar ou substituir tudo é irreversível.
import { json } from '../../lib/auth.js';
import { checkPassword } from '../../lib/guard.js';
import { STORES, upsert, runBatches, MAX_ITEMS, MAX_BYTES } from '../../lib/store.js';

export async function onRequestPost({ request, env, data }) {
  if (data.role !== 'all') return json({ error: 'sem permissão' }, 403);
  const d = await request.json().catch(() => null);
  if (!d || typeof d !== 'object') return json({ error: 'pedido inválido' }, 400);
  const acct = data.acct;
  const { n } = await env.DB.prepare('SELECT COUNT(*) AS n FROM items WHERE acct = ?').bind(acct).first();
  if (n > 0) { const bad = await checkPassword(request, env, data.user, d.password); if (bad) return bad; }
  let stmts, bytes = 0;
  try { stmts = STORES.flatMap(s => (Array.isArray(d[s]) ? d[s] : []).map(item => { bytes += JSON.stringify(item).length; return upsert(env.DB, acct, s, item); })); }
  catch (e) { return json({ error: e.message }, 400); }
  if (stmts.length > MAX_ITEMS || bytes > MAX_BYTES) return json({ error: 'A cópia passa o limite de dados de uma conta.' }, 413);
  await env.DB.prepare('DELETE FROM items WHERE acct = ?').bind(acct).run();
  await runBatches(env.DB, stmts);
  return json({ ok: true, n: stmts.length });
}
