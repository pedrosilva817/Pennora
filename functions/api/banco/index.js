// GET /api/banco -> bank link status (without internal identifiers)
// DELETE /api/banco {password} -> unlinks: revokes the authorisation at Enable Banking and deletes it here.
// Main role only; the "casa" role never sees anything bank-related.
import { json } from '../../../lib/auth.js';
import { checkPassword } from '../../../lib/guard.js';
import { kvGet, kvDel } from '../../../lib/kv.js';
import { eb, ebReady } from '../../../lib/eb.js';

const mask = iban => iban ? '•••• ' + String(iban).slice(-4) : '';

export async function onRequestGet({ env, data }) {
  if (data.role !== 'all' || data.acct !== 'h1') return json({ ready: false });
  if (!ebReady(env)) return json({ ready: false });
  const b = await kvGet(env.DB, 'bank');
  if (!b) return json({ ready: true, linked: false });
  return json({ ready: true, linked: true, bank: b.bank, accounts: b.accounts.map(a => ({ name: a.name, iban: mask(a.iban) })), validUntil: b.validUntil, lastSync: b.lastSync || null });
}

export async function onRequestDelete({ request, env, data }) {
  if (data.role !== 'all' || data.acct !== 'h1') return json({ error: 'sem permissão' }, 403);
  const bad = await checkPassword(request, env, data.user, (await request.json().catch(() => ({}))).password); if (bad) return bad;
  const b = await kvGet(env.DB, 'bank');
  if (b?.sid && ebReady(env)) await eb(env, '/sessions/' + encodeURIComponent(b.sid), { method: 'DELETE' }).catch(() => {});
  await kvDel(env.DB, 'bank');
  return json({ ok: true });
}
