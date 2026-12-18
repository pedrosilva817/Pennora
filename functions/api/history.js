// GET /api/history?s=VWCE.DE,GOOGL&from=AAAA-MM-DD -> { hist: {SYM: {d:[...], p:[...]}}, errors: {SYM: msg} }
import { json } from '../../lib/auth.js';
import { history } from '../../lib/quotes.js';

export async function onRequestGet({ request }) {
  const u = new URL(request.url).searchParams;
  const syms = [...new Set((u.get('s') || '').split(',').map(x => x.trim().toUpperCase()).filter(Boolean))].slice(0, 40);
  const f = Date.parse(u.get('from') || '') || Date.now() - 365 * 86400000;
  const from = Math.floor(Math.max(f, Date.parse('2000-01-01')) / 1000) - 10 * 86400;
  const hist = {}, errors = {};
  await Promise.all(syms.map(async s => { try { hist[s] = await history(s, from); } catch (e) { errors[s] = e.message; } }));
  return json({ hist, errors });
}
