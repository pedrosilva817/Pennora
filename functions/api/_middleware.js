// Every /api/* route requires a session, except login. There is no sign-up: the app has one owner, who can
// give one guest access to the house-build ledger only (role "casa").
// ctx.data.user / acct / role always come from the session, never from the request.
// If the client states which account its local data belongs to (X-Carteira-Conta) and it is not this one, refuse:
// this stops one account's data from being sent to another account on the same device.
import { verify, json } from '../../lib/auth.js';

// everything the guest may call; any other route, including ones added later, is refused
const GUEST = ['GET /api/data', 'POST /api/ops', 'POST /api/conta'];

export async function onRequest(ctx) {
  // changes are only accepted from the app's own pages (on top of the SameSite=Strict cookie)
  if (ctx.request.method !== 'GET') {
    const from = ctx.request.headers.get('Origin');
    if ((from && from !== new URL(ctx.request.url).origin) || ctx.request.headers.get('Sec-Fetch-Site') === 'cross-site') return json({ error: 'pedido recusado' }, 403);
  }
  const path = new URL(ctx.request.url).pathname;
  if (path === '/api/login') return ctx.next();
  if (!ctx.env.SESSION_SECRET) return json({ error: 'O servidor não está configurado (SESSION_SECRET).' }, 500);
  const user = await verify(ctx.request, ctx.env);
  if (!user) return json({ error: 'auth' }, 401);
  if (user.role !== 'all' && !GUEST.includes(ctx.request.method + ' ' + path)) return json({ error: 'sem permissão' }, 403);
  const claimed = ctx.request.headers.get('X-Carteira-Conta');
  if (claimed && claimed !== user.id) return json({ error: 'conta', msg: 'Estes dados são de outra conta.' }, 409);
  ctx.data.user = user; ctx.data.acct = user.acct; ctx.data.role = user.role;
  return ctx.next();
}
