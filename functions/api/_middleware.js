// Every /api/* route requires a session, except login and sign-up.
// ctx.data.user / acct / role always come from the session, never from the request.
// If the client states which account its local data belongs to (X-Carteira-Conta) and it is not this one, refuse:
// this stops one account's data from being sent to another account on the same device.
import { verify, json } from '../../lib/auth.js';

export async function onRequest(ctx) {
  const path = new URL(ctx.request.url).pathname;
  if (path === '/api/login' || path === '/api/registo') return ctx.next();
  if (!ctx.env.SESSION_SECRET) return json({ error: 'O servidor não está configurado (SESSION_SECRET).' }, 500);
  const user = await verify(ctx.request, ctx.env);
  if (!user) return json({ error: 'auth' }, 401);
  const claimed = ctx.request.headers.get('X-Carteira-Conta');
  if (claimed && claimed !== user.id) return json({ error: 'conta', msg: 'Estes dados são de outra conta.' }, 409);
  ctx.data.user = user; ctx.data.acct = user.acct; ctx.data.role = user.role;
  return ctx.next();
}
