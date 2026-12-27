// Enable Banking client (PSD2, read-only account access: balances and transactions).
// The private key lives in the EB_KEY secret (it never leaves the server); the application ID in EB_APP.
// There is no payment code here: the app only requests access to account information.
const API = 'https://api.enablebanking.com';
const enc = new TextEncoder();
const b64url = b => btoa(typeof b === 'string' ? unescape(encodeURIComponent(b)) : String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export const ebReady = env => !!(env.EB_APP && env.EB_KEY);

// accepts the key as PKCS#8 ("BEGIN PRIVATE KEY") or PKCS#1 ("BEGIN RSA PRIVATE KEY")
function der(pem) {
  const raw = Uint8Array.from(atob(pem.replace(/-----[^-]+-----|\s+/g, '')), c => c.charCodeAt(0));
  if (!/BEGIN RSA PRIVATE KEY/.test(pem)) return raw;
  const len = n => n < 128 ? [n] : n < 256 ? [0x81, n] : n < 65536 ? [0x82, n >> 8, n & 255] : [0x83, n >> 16, (n >> 8) & 255, n & 255];
  const algo = [0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00];
  const oct = [0x04, ...len(raw.length)], body = [0x02, 0x01, 0x00, ...algo, ...oct];
  const out = new Uint8Array(1 + len(body.length + raw.length).length + body.length + raw.length);
  out.set([0x30, ...len(body.length + raw.length), ...body]); out.set(raw, out.length - raw.length);
  return out;
}

let keyCache = null;
async function jwt(env) {
  keyCache ??= crypto.subtle.importKey('pkcs8', der(env.EB_KEY), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const iat = Math.floor(Date.now() / 1000);
  const msg = b64url(JSON.stringify({ typ: 'JWT', alg: 'RS256', kid: env.EB_APP })) + '.' + b64url(JSON.stringify({ iss: 'enablebanking.com', aud: 'api.enablebanking.com', iat, exp: iat + 3600 }));
  return msg + '.' + b64url(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', await keyCache, enc.encode(msg)));
}

// The only calls this server can ever make. Anything else (payments above all) is refused before leaving the server,
// so not even a bug or a stolen app session can turn this link into something that moves money.
const ALLOWED = [
  ['GET', /^\/aspsps\?/],                                  // list of banks
  ['POST', /^\/auth$/],                                    // ask the user for read access
  ['POST', /^\/sessions$/],                                // complete that access
  ['DELETE', /^\/sessions\/[\w%.-]+$/],                    // revoke it
  ['GET', /^\/accounts\/[\w%.-]+\/transactions(\?|$)/],   // read transactions
];
export const allowedCall = (method, path) => ALLOWED.some(([m, re]) => m === method && re.test(path));

export async function eb(env, path, { method = 'GET', body, request } = {}) {
  if (!allowedCall(method, path)) throw new Error('operação não permitida');
  const headers = { Authorization: 'Bearer ' + (await jwt(env)), 'Content-Type': 'application/json' };
  // some banks require details of the end user (the request originates from them, in the app)
  if (request) {
    const ip = request.headers.get('CF-Connecting-IP'), ua = request.headers.get('User-Agent');
    if (ip) headers['Psu-Ip-Address'] = ip;
    if (ua) headers['Psu-User-Agent'] = ua.slice(0, 250);
  }
  const r = await fetch(API + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(j.message || j.error || 'o banco respondeu ' + r.status); e.status = r.status; e.code = j.error || j.code; throw e; }
  return j;
}

// finds the bank in the list of Portuguese banks (the exact name comes from the API itself)
export async function findBank(env, want = /activo/i) {
  const { aspsps = [] } = await eb(env, '/aspsps?country=PT&psu_type=personal&service=AIS');
  return aspsps.find(a => want.test(a.name));
}

// converts an API transaction into the statement-import row format
export function toRow(t) {
  const v = Math.abs(parseFloat(t.transaction_amount?.amount));
  if (!isFinite(v) || !v) return null;
  const amount = t.credit_debit_indicator === 'DBIT' ? -v : v;
  const who = t.credit_debit_indicator === 'DBIT' ? t.creditor?.name : t.debtor?.name;
  const info = (t.remittance_information || []).join(' ').replace(/\s+/g, ' ').trim();
  const desc = (info || who || t.bank_transaction_code?.description || t.note || 'Movimento').slice(0, 200);
  const date = t.booking_date || t.value_date || t.transaction_date;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return null;
  return { date, amount: Math.round(amount * 100) / 100, desc, ref: String(t.entry_reference || t.transaction_id || '').slice(0, 80) };
}
