// GET /api/search?q=vanguard -> { results: [{symbol, name, type, exchange}] }
import { json } from '../../lib/auth.js';
import { search } from '../../lib/quotes.js';

export async function onRequestGet({ request }) {
  const q = (new URL(request.url).searchParams.get('q') || '').trim().slice(0, 80);
  return json({ results: q ? await search(q).catch(() => []) : [] });
}
