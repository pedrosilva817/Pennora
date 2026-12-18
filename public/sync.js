// Server sync. Every change goes into the local queue and is sent when online;
// then everything is read back from the server and whatever is still queued is re-applied.
import * as db from './db.js';

export class AuthError extends Error { constructor() { super('sessão terminada'); } }
// the server said the request is invalid (4xx): retrying will not help
class Rejected extends Error {}

let h = { auth() {}, change() {}, status() {}, otherAccount() {} };
// which account the data stored on this device belongs to (the server refuses requests for another)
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
          // the server rejected the batch: send one by one, so a single invalid change does not block the rest
          for (const { k, ...o } of batch) {
            try { await call('/api/ops', { method: 'POST', body: JSON.stringify([o]) }); }
            catch (e2) { if (!(e2 instanceof Rejected)) throw e2; console.warn('change rejected by the server', o, e2.message); }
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

// Reads the server and replaces the local copy, without losing anything still queued.
export async function pull() {
  if (!(await flush())) return false;
  try {
    let remote = await call('/api/data');
    if (remote.uid && !myUid()) localStorage.setItem('carteira.uid', remote.uid);
    // first time on this device: if the server is empty, upload what was already here
    if (empty(remote) && !localStorage.getItem('carteira.synced')) {
      const local = Object.fromEntries(await Promise.all(db.DATA.map(async s => [s, await db.all(s)])));
      if (!empty(local)) { await call('/api/replace', { method: 'POST', body: JSON.stringify(local) }); remote = local; }
    }
    // items this device has and the server does not: if the server had them before, they were deleted elsewhere;
    // if it never had them (or we cannot tell yet), they were never sent and go now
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

// Replaces everything (import backup, wipe). Needs a connection.
export async function replace(data, password) {
  await call('/api/replace', { method: 'POST', body: JSON.stringify(password ? { ...data, password } : data) });
  await db.clearQueue();
  await db.replaceAll(data);
  h.change(data);
  localStorage.setItem('carteira.known', JSON.stringify(db.DATA.flatMap(s => (data[s] || []).map(x => s + ':' + x.id))));
  await report();
}

// Login handles the response itself, to show the server's message (attempts left, lockout).
// Signs in (or signs up, with path '/api/registo'). If the account differs from the one this device's data belongs to,
// the local copy and queue are wiped before syncing: one account's data never leaks into another.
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
// forgets everything stored on this device (data and unsent changes)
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
