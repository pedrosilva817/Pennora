// POST /api/ops [{op:'put', store, data} | {op:'del', store, id}, ...]
// Changes made on a device (including ones queued while offline). Always applied to the session's data account.
import { json } from '../../lib/auth.js';
import { STORES, upsert, guestOp, runBatches, usage, tooBig } from '../../lib/store.js';

export async function onRequestPost({ request, env, data }) {
  const ops = await request.json().catch(() => null);
  if (!Array.isArray(ops) || ops.length > 500) return json({ error: 'pedido inválido' }, 400);
  const acct = data.acct;
  let stmts, addN = 0, addBytes = 0;
  try {
    stmts = ops.map(o => {
      if (o?.op === 'put') { addN++; addBytes += JSON.stringify(o.data || {}).length; }
      if (data.role !== 'all') return guestOp(env.DB, acct, o);
      if (o.op === 'put') return upsert(env.DB, acct, o.store, o.data);
      if (o.op === 'del' && STORES.includes(o.store) && typeof o.id === 'string')
        return env.DB.prepare('DELETE FROM items WHERE acct = ?1 AND store = ?2 AND id = ?3').bind(acct, o.store, o.id);
      throw new Error('operação inválida');
    });
  } catch (e) { return json({ error: e.message }, 400); }
  if (addN && tooBig(await usage(env.DB, acct), addN, addBytes)) return json({ error: 'Esta conta chegou ao limite de dados.' }, 413);
  await runBatches(env.DB, stmts);
  return json({ ok: true, n: ops.length });
}
