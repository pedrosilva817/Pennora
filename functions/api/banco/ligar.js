// POST /api/banco/ligar {password} -> {url}: the bank page where the user authorises access.
// Requires the app password (even with an open session) and only requests read access (accounts, balances, transactions).
import { json } from '../../../lib/auth.js';
import { checkPassword } from '../../../lib/guard.js';
import { kvSet } from '../../../lib/kv.js';
import { eb, ebReady, findBank } from '../../../lib/eb.js';

export async function onRequestPost({ request, env, data }) {
  if (data.role !== 'all' || data.acct !== 'h1') return json({ error: 'sem permissão' }, 403);
  if (!ebReady(env)) return json({ error: 'A ligação ao banco ainda não está configurada no servidor.' }, 400);
  const bad = await checkPassword(request, env, data.user, (await request.json().catch(() => ({}))).password); if (bad) return bad;
  try {
    const bank = await findBank(env);
    if (!bank) return json({ error: 'Não encontrei o ActivoBank na lista do Enable Banking.' }, 502);
    // requested validity: the most the bank accepts, up to 180 days
    const days = Math.min(180, Math.floor((bank.maximum_consent_validity || 180 * 86400) / 86400));
    const state = crypto.randomUUID(), origin = new URL(request.url).origin;
    await kvSet(env.DB, 'bankstate', { state, exp: Date.now() + 30 * 60e3 });
    const r = await eb(env, '/auth', { method: 'POST', request, body: {
      access: { valid_until: new Date(Date.now() + days * 86400e3).toISOString() },
      aspsp: { name: bank.name, country: bank.country || 'PT' },
      state, redirect_url: origin + '/banco/retorno', psu_type: 'personal',
    } });
    return json({ url: r.url });
  } catch (e) { return json({ error: 'O Enable Banking recusou: ' + e.message }, 502); }
}
