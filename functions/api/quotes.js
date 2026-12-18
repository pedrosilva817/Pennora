// GET /api/quotes?s=VWCE.DE,AAPL,BTC-EUR -> { quotes: {SYM: {...}}, errors: {SYM: msg} }
import { json } from '../../lib/auth.js';
import { quote } from '../../lib/quotes.js';

export async function onRequestGet({ request }) {
  const s = new URL(request.url).searchParams.get('s') || '';
  const syms = [...new Set(s.split(',').map(x => x.trim().toUpperCase()).filter(Boolean))].slice(0, 40);
  const quotes = {}, errors = {};
  await Promise.all(syms.map(async sym => {
    try { quotes[sym] = await quote(sym); } catch (e) { errors[sym] = e.message; }
  }));
  return json({ quotes, errors });
}
