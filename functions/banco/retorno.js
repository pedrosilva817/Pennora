// GET /banco/retorno?code&state -> o ActivoBank devolve-te aqui depois de autorizares.
// Como vens de outro site, o browser não envia o cookie de sessão (SameSite=Strict): aqui não se decide nada.
// Passa o código à app, que o envia para /api/banco/concluir já dentro da tua sessão.
export function onRequestGet({ request }) {
  const q = new URL(request.url).searchParams, out = new URL('/', request.url);
  if (q.get('code')) { out.searchParams.set('bcode', q.get('code').slice(0, 500)); out.searchParams.set('bstate', (q.get('state') || '').slice(0, 100)); }
  else out.searchParams.set('banco', 'cancelado');
  out.hash = 'movimentos';
  return new Response(null, { status: 302, headers: { Location: out.toString(), 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' } });
}
