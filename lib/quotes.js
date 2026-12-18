// Cotações do endpoint público de gráficos do Yahoo Finance, convertidas para EUR.
// Não é uma API oficial: se deixar de responder, a troca de fonte faz-se só aqui.
const UA = { 'User-Agent': 'Mozilla/5.0' };
const CACHE = { cacheTtl: 300, cacheEverything: true }; // 5 minutos na cache da Cloudflare

async function meta(symbol) {
  const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=1d&interval=1d`, { headers: UA, cf: CACHE });
  const j = await r.json().catch(() => null);
  const m = j?.chart?.result?.[0]?.meta;
  if (!m || typeof m.regularMarketPrice !== 'number') throw new Error(j?.chart?.error?.description || `sem cotação (${r.status})`);
  return m;
}

const fx = new Map();
async function toEUR(cur) {
  if (cur === 'EUR') return 1;
  if (!fx.has(cur)) fx.set(cur, meta(`${cur}EUR=X`).then(m => m.regularMarketPrice).catch(e => { fx.delete(cur); throw e; }));
  return fx.get(cur);
}

export async function quote(symbol) {
  const m = await meta(symbol);
  let price = m.regularMarketPrice, cur = m.currency || 'EUR';
  if (cur === 'GBp' || cur === 'GBX') { price /= 100; cur = 'GBP'; } // Londres cota em pence
  const rate = await toEUR(cur);
  const prev = m.chartPreviousClose ?? m.previousClose;
  return {
    symbol: m.symbol, name: m.longName || m.shortName || m.symbol, type: m.instrumentType,
    currency: cur, price, eur: price * rate,
    change: typeof m.regularMarketChangePercent === 'number' ? m.regularMarketChangePercent / 100 : prev ? m.regularMarketPrice / prev - 1 : null,
    time: (m.regularMarketTime || 0) * 1000,
  };
}

export async function search(q) {
  const r = await fetch(`https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=8&newsCount=0`, { headers: UA, cf: CACHE });
  const j = await r.json().catch(() => ({}));
  return (j.quotes || []).filter(x => x.symbol).map(x => ({ symbol: x.symbol, name: x.longname || x.shortname || x.symbol, type: x.quoteType, exchange: x.exchDisp || x.exchange }));
}

// Preços de fecho diários desde `from` (segundos), em EUR: {d: ['AAAA-MM-DD'], p: [preço]}
// Para ativos noutra moeda usa a taxa de câmbio de cada dia (a última conhecida nos dias sem taxa).
const HCACHE = { cacheTtl: 21600, cacheEverything: true }; // 6 horas
async function daily(symbol, from) {
  const to = Math.floor(Date.now() / 1000);
  const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?period1=${from}&period2=${to - (to % 21600)}&interval=1d`, { headers: UA, cf: HCACHE });
  const j = await r.json().catch(() => null);
  const res = j?.chart?.result?.[0];
  if (!res?.timestamp) throw new Error(j?.chart?.error?.description || `sem histórico (${r.status})`);
  const off = res.meta?.gmtoffset || 0, close = res.indicators?.quote?.[0]?.close || [];
  const out = new Map();
  res.timestamp.forEach((t, i) => { if (typeof close[i] === 'number') out.set(new Date((t + off) * 1000).toISOString().slice(0, 10), close[i]); });
  return { cur: res.meta?.currency || 'EUR', days: out };
}

export async function history(symbol, from) {
  const h = await daily(symbol, from);
  let cur = h.cur, k = 1;
  if (cur === 'GBp' || cur === 'GBX') { cur = 'GBP'; k = 0.01; }
  const fxd = cur === 'EUR' ? null : (await daily(`${cur}EUR=X`, from - 7 * 86400)).days;
  const fxDays = fxd ? [...fxd.keys()].sort() : [];
  const d = [], p = [];
  let fi = 0, rate = fxd ? fxd.get(fxDays[0]) : 1;
  for (const day of [...h.days.keys()].sort()) {
    if (fxd) while (fi < fxDays.length && fxDays[fi] <= day) rate = fxd.get(fxDays[fi++]);
    d.push(day); p.push(+(h.days.get(day) * k * rate).toFixed(4));
  }
  return { d, p };
}

// Preços ao longo do dia (1d, de 5 em 5 min) ou da semana (5d, de 30 em 30 min), em EUR à taxa atual.
// base = fecho anterior, para a variação do dia ser contada como nas corretoras.
export async function intraday(symbol, range) {
  const iv = range === '5d' ? '30m' : '5m';
  const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=${iv}`, { headers: UA, cf: CACHE });
  const j = await r.json().catch(() => null);
  const res = j?.chart?.result?.[0];
  if (!res?.timestamp) throw new Error(j?.chart?.error?.description || `sem dados (${r.status})`);
  let cur = res.meta?.currency || 'EUR', k = 1;
  if (cur === 'GBp' || cur === 'GBX') { cur = 'GBP'; k = 0.01; }
  const rate = (await toEUR(cur)) * k, close = res.indicators?.quote?.[0]?.close || [];
  const t = [], p = [];
  res.timestamp.forEach((s, i) => { if (typeof close[i] === 'number') { t.push(s * 1000); p.push(+(close[i] * rate).toFixed(4)); } });
  const prev = range === '1d' ? (res.meta?.chartPreviousClose ?? res.meta?.previousClose) : null;
  // horário da sessão normal (para mostrar se a bolsa está aberta); a cripto negoceia sempre
  const reg = res.meta?.currentTradingPeriod?.regular;
  const mk = { c: res.meta?.instrumentType === 'CRYPTOCURRENCY', s: reg?.start ? reg.start * 1000 : null, e: reg?.end ? reg.end * 1000 : null };
  return { t, p, base: typeof prev === 'number' ? +(prev * rate).toFixed(4) : null, mk };
}
