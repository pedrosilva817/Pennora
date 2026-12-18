// GET /api/intraday?s=VWCE.DE&r=1d|5d -> { t: [ms], p: [EUR], base: previous close in EUR }
import { json } from '../../lib/auth.js';
import { intraday } from '../../lib/quotes.js';

export async function onRequestGet({ request }) {
  const u = new URL(request.url).searchParams;
  const s = (u.get('s') || '').trim().toUpperCase().slice(0, 20), r = u.get('r') === '5d' ? '5d' : '1d';
  if (!s) return json({ error: 'falta o símbolo' }, 400);
  try { return json(await intraday(s, r)); } catch (e) { return json({ error: e.message }, 502); }
}
