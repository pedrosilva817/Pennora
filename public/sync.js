// Sincronização com o servidor. Cada alteração vai para a fila local e é enviada
// quando há rede; depois lê-se tudo do servidor e reaplica-se o que ainda está na fila.
import * as db from './db.js';

export class AuthError extends Error { constructor() { super('sessão terminada'); } }
// o servidor respondeu que o pedido é inválido (4xx): repetir não adianta
class Rejected extends Error {}

let h = { auth() {}, change() {}, status() {}, otherAccount() {} };
// de que conta são os dados guardados neste aparelho (o servidor recusa pedidos de outra)
const myUid = () => { try { return localStorage.getItem('carteira.uid') || ''; } catch { return ''; } };
export const on = handlers => { h = { ...h, ...handlers }; };

export async function call(path, opt = {}) {
  let r;
  try { r = await fetch(path, { credentials: 'same-origin', ...opt, headers: { 'Content-Type': 'application/json', ...(myUid() ? { 'X-Carteira-Conta': myUid() } : {}), ...opt.headers } }); }
  catch { throw new Error('sem ligação'); }
  if (r.status === 401) { h.auth(); throw new AuthError(); }
  const j = await r.json().catch(() => ({}));
  if (r.status === 409 && j.error === 'conta') { h.otherAccount(); throw new AuthError(); }
  if (!r.ok) { const E = r.status >= 400 && r.status < 500 && r.status !== 429 ? Rejected : Error; throw new E(j.error || 'o servidor respondeu ' + r.status); }
  return j;
}

async function report(err) {
  const pending = (await db.queued()).length;
  h.status(err ? { error: err, pending } : { ok: true, pending, at: Date.now() });
}

let flushing = null;
export function flush() {
  return flushing ??= (async () => {
    try {
      for (;;) {
        const ops = await db.queued();
        if (!ops.length) break;
        const batch = ops.slice(0, 200);
        try {
          await call('/api/ops', { method: 'POST', body: JSON.stringify(batch.map(({ k, ...o }) => o)) });
          await db.unqueue(batch.map(o => o.k));
        } catch (e) {
          if (!(e instanceof Rejected)) throw e;
          // o servidor recusou o lote: envia uma a uma, para que uma alteração inválida não bloqueie as outras
          for (const { k, ...o } of batch) {
            try { await call('/api/ops', { method: 'POST', body: JSON.stringify([o]) }); }
            catch (e2) { if (!(e2 instanceof Rejected)) throw e2; console.warn('alteração recusada pelo servidor', o, e2.message); }
            await db.unqueue([k]);
          }
        }
      }
      return true;
    } catch (e) { await report(e); return false; }
    finally { flushing = null; }
  })();
}

export async function push(op) { await db.queue(op); flush(); }

const empty = d => db.DATA.every(s => !(d[s] || []).length);

// Lê o servidor e substitui a cópia local, sem perder o que ainda está na fila.
export async function pull() {
  if (!(await flush())) return false;
  try {
    let remote = await call('/api/data');
    if (remote.uid && !myUid()) localStorage.setItem('carteira.uid', remote.uid);
    // primeira vez neste dispositivo: se o servidor está vazio, envia o que já havia cá
    if (empty(remote) && !localStorage.getItem('carteira.synced')) {
      const local = Object.fromEntries(await Promise.all(db.DATA.map(async s => [s, await db.all(s)])));
      if (!empty(local)) { await call('/api/replace', { method: 'POST', body: JSON.stringify(local) }); remote = local; }
    }
    // o que este dispositivo tem e o servidor não: se o servidor já o teve, foi apagado noutro lado;
    // se nunca o teve (ou ainda não sabemos), ficou por enviar e vai agora
    const known = (() => { try { return new Set(JSON.parse(localStorage.getItem('carteira.known') || 'null')); } catch { return null; } })();
    const hadKnown = !!localStorage.getItem('carteira.known');
    const inQ = new Set((await db.queued()).map(o => o.store + ':' + (o.id ?? o.data?.id)));
    const rescue = [];
    for (const s of db.DATA) {
      const ids = new Set((remote[s] || []).map(x => x.id));
      for (const x of await db.all(s)) {
        const key = s + ':' + x.id;
        if (ids.has(x.id) || inQ.has(key) || (hadKnown && known.has(key))) continue;
        rescue.push({ op: 'put', store: s, id: x.id, data: x });
      }
    }
    for (const o of rescue) await db.queue(o);
    for (const o of await db.queued()) {
      const a = remote[o.store] ||= [], i = a.findIndex(x => x.id === (o.id ?? o.data?.id));
      if (o.op === 'put') i < 0 ? a.push(o.data) : a[i] = o.data;
      else if (i >= 0) a.splice(i, 1);
    }
    await db.replaceAll(remote);
    localStorage.setItem('carteira.synced', '1');
    localStorage.setItem('carteira.known', JSON.stringify(db.DATA.flatMap(s => (remote[s] || []).map(x => s + ':' + x.id))));
    if (rescue.length) flush();
    h.change(remote);
    await report();
    return true;
  } catch (e) { await report(e); return false; }
}

// Substitui tudo (importar cópia, apagar tudo). Precisa de rede.
export async function replace(data, password) {
  await call('/api/replace', { method: 'POST', body: JSON.stringify(password ? { ...data, password } : data) });
  await db.clearQueue();
  await db.replaceAll(data);
  h.change(data);
  localStorage.setItem('carteira.known', JSON.stringify(db.DATA.flatMap(s => (data[s] || []).map(x => s + ':' + x.id))));
  await report();
}

// o login trata a resposta à parte, para mostrar a mensagem do servidor (tentativas, bloqueio)
// entrar (ou criar conta, com path '/api/registo'). Se a conta for outra que não a dos dados deste aparelho,
// apaga a cópia local e a fila antes de sincronizar: os dados de uma conta nunca passam para outra.
export async function login(password, username = '', keep = false, path = '/api/login') {
  let r;
  try { r = await fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password, username, keep }) }); }
  catch { throw new Error('sem ligação'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'o servidor respondeu ' + r.status);
  const prev = myUid();
  if ((prev && prev !== j.uid) || (!prev && path === '/api/registo')) await forget();
  localStorage.setItem('carteira.uid', j.uid);
  return j;
}
// esquece tudo o que este aparelho tem guardado (dados e alterações por enviar)
export async function forget() {
  await db.clearQueue();
  await db.replaceAll({});
  for (const k of ['carteira.synced', 'carteira.known', 'carteira.uid', 'carteira.hist', 'carteira.role']) localStorage.removeItem(k);
  h.change(Object.fromEntries(db.DATA.map(s => [s, []])));
}

export async function logout(all = false) {
  await call('/api/login' + (all ? '?todos=1' : ''), { method: 'DELETE' }).catch(() => {});
  await db.clearQueue();
  await db.replaceAll({});
  localStorage.removeItem('carteira.synced');
  localStorage.removeItem('carteira.known');
  localStorage.removeItem('carteira.uid');
}
