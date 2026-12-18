// Todas as rotas /api/* exigem sessão, exceto entrar e criar conta.
// ctx.data.user / acct / role vêm sempre da sessão, nunca do pedido.
// Se a app disser de que conta são os dados que tem guardados (X-Carteira-Conta) e não for esta, recusa:
// evita que dados de uma conta acabem enviados para outra no mesmo aparelho.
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
