// POST /api/banco/movimentos {from?} -> {rows:[{date, amount, desc, ref}], lastSync}
// Lê os movimentos contabilizados desde "from" (por omissão, uns dias antes da última leitura, ou 90 dias).
// Não grava movimentos: a app mostra-os para confirmares, como na importação de extratos.
import { json } from '../../../lib/auth.js';
import { kvGet, kvSet } from '../../../lib/kv.js';
import { eb, ebReady, toRow } from '../../../lib/eb.js';

const day = d => d.toISOString().slice(0, 10);

export async function onRequestPost({ request, env, data }) {
  if (data.role !== 'all' || data.acct !== 'h1') return json({ error: 'sem permissão' }, 403);
  if (!ebReady(env)) return json({ error: 'A ligação ao banco não está configurada.' }, 400);
  const b = await kvGet(env.DB, 'bank');
  if (!b) return json({ error: 'O banco não está ligado.', linked: false }, 409);
  if (b.validUntil && Date.parse(b.validUntil) < Date.now()) return json({ error: 'A autorização do banco expirou. Volta a ligar o banco.', expired: true }, 409);
  const body = await request.json().catch(() => ({}));
  const min = day(new Date(Date.now() - 365 * 86400e3));
  let from = /^\d{4}-\d{2}-\d{2}$/.test(body.from || '') ? body.from : b.lastSync ? day(new Date(b.lastSync - 7 * 86400e3)) : day(new Date(Date.now() - 90 * 86400e3));
  if (from < min) from = min;
  const rows = [];
  try {
    for (const a of b.accounts) {
      let key = '';
      for (let page = 0; page < 30; page++) {
        const q = new URLSearchParams({ date_from: from, transaction_status: 'BOOK' });
        if (key) q.set('continuation_key', key);
        const r = await eb(env, `/accounts/${encodeURIComponent(a.uid)}/transactions?${q}`, { request });
        for (const t of r.transactions || []) { if (t.status && t.status !== 'BOOK') continue; const row = toRow(t); if (row) rows.push(row); }
        key = r.continuation_key; if (!key) break;
      }
    }
  } catch (e) {
    const expired = e.status === 401 || /EXPIRED|REVOKED|CLOSED/i.test(e.code || '');
    return json({ error: expired ? 'A autorização do banco expirou ou foi revogada. Volta a ligar o banco.' : 'O banco não respondeu: ' + e.message, expired }, expired ? 409 : 502);
  }
  const lastSync = Date.now();
  await kvSet(env.DB, 'bank', { ...b, lastSync });
  return json({ rows, from, lastSync });
}
