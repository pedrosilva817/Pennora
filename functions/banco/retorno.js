// GET /banco/retorno?code&state -> the bank redirects the user here after authorising.
// Coming from another site, the browser does not send the session cookie (SameSite=Strict), so nothing is decided here.
// The code is handed to the app, which sends it to /api/banco/concluir from within the session.
export function onRequestGet({ request }) {
  const q = new URL(request.url).searchParams, out = new URL('/', request.url);
  if (q.get('code')) { out.searchParams.set('bcode', q.get('code').slice(0, 500)); out.searchParams.set('bstate', (q.get('state') || '').slice(0, 100)); }
  else out.searchParams.set('banco', 'cancelado');
  out.hash = 'movimentos';
  return new Response(null, { status: 302, headers: { Location: out.toString(), 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' } });
}
