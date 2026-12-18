// POST /api/banco/concluir {code, state} -> termina a ligação depois de autorizares no ActivoBank.
// Exige a sessão principal e o "state" criado em /api/banco/ligar (válido 30 min, uso único).
import { json } from '../../../lib/auth.js';
import { kvGet, kvSet, kvDel } from '../../../lib/kv.js';
import { eb, ebReady } from '../../../lib/eb.js';

export async function onRequestPost({ request, env, data }) {
  if (data.role !== 'all' || data.acct !== 'h1') return json({ error: 'sem permissão' }, 403);
  if (!ebReady(env)) return json({ error: 'A ligação ao banco não está configurada.' }, 400);
  const { code, state } = await request.json().catch(() => ({}));
  const st = await kvGet(env.DB, 'bankstate');
  await kvDel(env.DB, 'bankstate');
  if (!st || typeof state !== 'string' || st.state !== state || st.exp < Date.now()) return json({ error: 'Pedido de ligação inválido ou expirado. Tenta ligar outra vez.' }, 400);
  if (typeof code !== 'string' || !code) return json({ error: 'Autorização cancelada.' }, 400);
  try {
    const s = await eb(env, '/sessions', { method: 'POST', request, body: { code } });
    const accounts = (s.accounts || []).map(a => ({ uid: a.uid, iban: a.account_id?.iban || '', name: a.name || a.product || 'Conta' }));
    if (!accounts.length) return json({ error: 'O banco não devolveu nenhuma conta. Confirma que ligaste a conta no painel do Enable Banking.' }, 400);
    const old = await kvGet(env.DB, 'bank');
    await kvSet(env.DB, 'bank', { sid: s.session_id, bank: s.aspsp?.name || 'ActivoBank', accounts, validUntil: s.access?.valid_until || null, lastSync: old?.lastSync || null });
    if (old?.sid && old.sid !== s.session_id) await eb(env, '/sessions/' + encodeURIComponent(old.sid), { method: 'DELETE' }).catch(() => {});
    return json({ ok: true, n: accounts.length });
  } catch (e) { return json({ error: 'O Enable Banking recusou: ' + e.message }, 502); }
}
