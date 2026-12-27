import * as db from './db.js';
import * as sync from './sync.js';
import * as bank from './extrato.js';
import * as evo from './evo.js';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const eur = new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR' });
const pct = new Intl.NumberFormat('pt-PT', { style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'always' });
const qtyF = new Intl.NumberFormat('pt-PT', { maximumFractionDigits: 8 });
const sgn = v => (v > 0 ? '+' : v < 0 ? '−' : '') + eur.format(Math.abs(v));
const pad = n => String(n).padStart(2, '0');
// short amounts for narrow columns: 3312 €, 37,5 mil €
const eShort = v => v >= 10000 ? (v / 1000).toLocaleString('pt-PT', { maximumFractionDigits: v >= 100000 ? 0 : 1 }) + ' mil €' : Math.round(v).toLocaleString('pt-PT') + ' €';
const today = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
const curMonth = () => today().slice(0, 7);
const mName = (ym, long) => { const [y, m] = ym.split('-').map(Number); return new Date(y, m - 1, 1).toLocaleDateString('pt-PT', long ? { month: 'long', year: 'numeric' } : { month: 'short' }).replace('.', ''); };
const dShort = d => { const [y, m, dd] = d.split('-').map(Number); return new Date(y, m - 1, dd).toLocaleDateString('pt-PT', { day: 'numeric', month: 'short' }); };
const hhmm = t => new Date(t).toLocaleString('pt-PT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
// the house build has its own category ("Casa" is for household bills: rent, power, water…)
const BUILD_CAT = 'Construção', BUILD_TYPES = ['Projeto e licenciamento', 'Taxas e licenças (Câmara)', 'Terreno e movimentação de terras', 'Fundações e estrutura', 'Alvenarias', 'Cobertura', 'Impermeabilizações e isolamentos', 'Canalização e esgotos', 'Eletricidade e telecomunicações', 'Climatização / AVAC', 'Caixilharia e vidros', 'Carpintarias e portas', 'Pavimentos e revestimentos', 'Pinturas', 'Cozinha e eletrodomésticos', 'Casas de banho e louças', 'Exteriores, muros e jardim', 'Piscina', 'Seguros e fiscalização', 'Outros'];
const CATS = ['Casa', BUILD_CAT, 'Alimentação', 'Transportes', 'Saúde', 'Lazer', 'Subscrições', 'Educação', 'Salário', 'Extra', 'Investimentos', 'Outros'];
const isInv = x => x.type === 'inv' || (x.type === 'exp' && /invest/i.test(x.cat || ''));
const txCls = x => x.type === 'inc' ? 'pos' : 'neg';
const KCOL = { ETF: '#2f5bea', 'Ação': '#8b5cf6', Cripto: '#f59e0b', 'Obrigação': '#14b8a6', Outro: '#94a3b8' };
// gain/loss: arrow, sign and colour (green up, red down); % prominent with € underneath
const chg = (e, p, pill) => {
  const c = e > 0.004 ? 'pos' : e < -0.004 ? 'neg' : '';
  return `<span class="chg ${c}${pill ? ' pill' : ''}"><span class="v"><span class="ar">${c === 'pos' ? '▲' : c === 'neg' ? '▼' : ''}</span>${p == null ? sgn(e) : pct.format(p)}</span>${p == null ? '' : `<small>${sgn(e)}</small>`}</span>`;
};
// an asset's change today, from the day's % change
const dayOf = h => typeof h.chg === 'number' && h.auto !== false ? { e: h.qty * h.price * (1 - 1 / (1 + h.chg)), p: h.chg } : null;
const KIND = { ETF: 'ETF', MUTUALFUND: 'ETF', EQUITY: 'Ação', CRYPTOCURRENCY: 'Cripto', BOND: 'Obrigação' };
const S = { tx: [], obra: [], inv: [], rec: [], cfg: [], debt: [] };
// The house-build ledger is separate from the everyday movements: its expenses never count in Summary or Movements.
// Both are saved in the "tx" store; build expenses are the ones made on the build page (flag "obra", or a work type in older ones).
const isBuild = x => !!x.obra || (x.type === 'exp' && x.cat === BUILD_CAT && !!x.sub);
const setData = d => { for (const k of db.DATA) S[k] = d[k] || []; S.obra = S.tx.filter(isBuild); S.tx = S.tx.filter(x => !isBuild(x)); };
const allTx = () => [...S.tx, ...S.obra];
const storeOf = k => k === 'obra' ? 'tx' : k;
const nextYm = ym => { const [y, m] = ym.split('-').map(Number); const d = new Date(y, m, 1); return d.getFullYear() + '-' + pad(d.getMonth() + 1); };
const lastDay = ym => { const [y, m] = ym.split('-').map(Number); return new Date(y, m, 0).getDate(); };

/* ---------- data ---------- */
async function save(k, o) {
  const a = S[k], i = a.findIndex(x => x.id === o.id);
  i < 0 ? a.push(o) : a[i] = o;
  render();
  try { await db.put(storeOf(k), o); await sync.push({ op: 'put', store: storeOf(k), id: o.id, data: o }); } catch (e) { toast('Não guardou: ' + e.message); }
}
async function remove(k, id) {
  S[k] = S[k].filter(x => x.id !== id);
  render();
  try { await db.del(storeOf(k), id); await sync.push({ op: 'del', store: storeOf(k), id }); } catch (e) { toast('Não apagou: ' + e.message); }
}

/* ---------- quotes ---------- */
let busy = false;
const api = path => sync.call(path);
async function refreshPrices(manual) {
  const hs = S.inv.filter(h => h.symbol && h.auto !== false);
  if (!hs.length) { if (manual) toast('Nenhum ativo com ticker para atualizar.'); return; }
  if (busy) return;
  busy = true; $('#refresh').disabled = true; $('#pStatus').textContent = 'A atualizar preços…';
  try {
    const { quotes, errors } = await api('/api/quotes?s=' + encodeURIComponent([...new Set(hs.map(h => h.symbol))].join(',')));
    // use the latest version of each asset (it may have changed while waiting for quotes)
    for (const h0 of hs) {
      const q = quotes[h0.symbol], h = S.inv.find(x => x.id === h0.id);
      if (q && h) await save('inv', { ...h, price: q.eur, chg: q.change, priceAt: q.time || Date.now(), cur: q.currency });
    }
    const bad = Object.keys(errors);
    localStorage.setItem('carteira.lastRefresh', Date.now());
    $('#pStatus').textContent = 'Preços atualizados às ' + hhmm(Date.now()) + '.' + (bad.length ? ' Sem cotação para: ' + bad.join(', ') + '.' : '');
  } catch (e) {
    $('#pStatus').textContent = 'Não foi possível atualizar (' + (navigator.onLine ? e.message : 'sem ligação') + '). A mostrar os últimos preços guardados.';
  } finally { busy = false; $('#refresh').disabled = false; }
}

/* ---------- views ---------- */
const VIEWS = ['resumo', 'movimentos', 'casa', 'investimentos', 'dividas'];
function route() {
  const v = VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : VIEWS[0];
  for (const a of document.querySelectorAll('.tabs a')) a.toggleAttribute('aria-current', a.dataset.v === v);
  for (const s of document.querySelectorAll('main>section')) s.hidden = s.id !== 'v-' + v;
  document.body.dataset.view = v; paintTop();
}
// each section has its own colour at the top; the phone's status bar follows it until the page scrolls
function paintTop() {
  const down = scrollY > 12, cs = getComputedStyle(document.body);
  $('header').classList.toggle('scr', down);
  document.querySelector('meta[name=theme-color]').content = down ? cs.getPropertyValue('caret-color') : cs.outlineColor;
}
addEventListener('scroll', paintTop, { passive: true });
new MutationObserver(paintTop).observe(document.documentElement, { attributeFilter: ['data-tema'] });
addEventListener('hashchange', () => { route(); scrollTo(0, 0); }); route();
// the logo goes to the first screen (Summary)
document.getElementById('home').onclick = e => { e.preventDefault(); location.hash = VIEWS[0]; scrollTo(0, 0); };

const tOf = x => isInv(x) ? 'inv' : x.type;
const sum = (a, t) => a.filter(x => tOf(x) === t).reduce((s, x) => s + +x.amount, 0);
// an asset's realised gain: sales (proceeds − cost of what was sold) and dividends
const soldG = h => evo.sellsOf(h).reduce((s, x) => s + x.v - x.cb, 0), divG = h => evo.divsOf(h).reduce((s, x) => s + x.v, 0);
const port = () => { let v = 0, c = 0, de = 0, db = 0, rs = 0, rd = 0, cs = 0; for (const h of S.inv) { const val = h.qty * h.price, d = dayOf(h); v += val; c += h.qty * h.avg; rs += soldG(h); rd += divG(h); cs += evo.sellsOf(h).reduce((s, x) => s + x.cb, 0); if (d) { de += d.e; db += val - d.e; } } return { v, c, g: v - c, de, dp: db ? de / db : null, hasDay: db > 0, rs, rd, r: rs + rd, cs }; };
// headline amount: the cents are smaller than the euros
const setBig = (el, t) => { const i = t.lastIndexOf(','); el.textContent = i < 0 ? t : t.slice(0, i); if (i >= 0) { const s = document.createElement('small'); s.textContent = t.slice(i); el.append(s); } };
const emptyBox = (msg, btn) => `<div class="empty">${msg}${btn ? '<br><button data-sample>Carregar dados de exemplo</button>' : ''}</div>`;
const dayLabel = d => {
  if (d === today()) return 'Hoje';
  const [y, m, dd] = d.split('-').map(Number), t = new Date(y, m - 1, dd), yd = new Date(); yd.setDate(yd.getDate() - 1);
  if (t.toDateString() === yd.toDateString()) return 'Ontem';
  const s = t.toLocaleDateString('pt-PT', { weekday: 'long', day: 'numeric', month: 'long' });
  return s[0].toUpperCase() + s.slice(1);
};
// withDate: in Summary the date goes on the second line; in Movements it goes in the day header
// category icons: each has a title, the keywords that pick it automatically, and the drawing
// (so new categories get a sensible icon straight away; the user can always choose another)
const ICONS = {
  obra:     ['Obra', /constru|obra|terreno|materia/, '<path d="M3 18h18"/><path d="M5 18v-3a7 7 0 0 1 14 0v3"/><path d="M10 9V5h4v4"/>'],
  casa:     ['Casa', /casa|renda|habita|condom/, '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-5h4v5"/>'],
  luz:      ['Luz e água', /luz|agua|gas\b|eletric|energia/, '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>'],
  compras:  ['Compras', /aliment|super|mercad|comida|compras/, '<path d="M3 4h2l2.4 11h10.2L20 8H6.2"/><circle cx="9" cy="19.5" r="1.3"/><circle cx="17" cy="19.5" r="1.3"/>'],
  refeicao: ['Restaurante', /restaur|refei|jantar|almoc/, '<path d="M7 3v8M4 3v5a3 3 0 0 0 6 0V3M7 11v10"/><path d="M17 21V3c-2 1.5-3 4-3 7h3"/>'],
  cafe:     ['Café', /cafe|bar\b|pastel/, '<path d="M4 9h13v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z"/><path d="M17 10h1.5a2.5 2.5 0 0 1 0 5H17M8 3v3M12 3v3"/>'],
  carro:    ['Carro', /transport|carro|combust|gasol|gasoleo|portag|auto|oficina/, '<path d="M5 17H3v-4l2.5-5h13L21 13v4h-2"/><path d="M3 13h18M9 17h6"/><circle cx="7" cy="17" r="2"/><circle cx="17" cy="17" r="2"/>'],
  bus:      ['Transportes públicos', /passe|metro|comboio|autocarro|uber|bolt|taxi/, '<rect x="5" y="3" width="14" height="14" rx="3"/><path d="M5 11h14M8 21l1-4M16 21l-1-4"/><circle cx="9" cy="14" r=".6"/><circle cx="15" cy="14" r=".6"/>'],
  viagem:   ['Viagens', /viage|ferias|hotel|voo/, '<path d="M2 16l20-6-3-3-6 2-5-5-2 1 3 6-4 1-2-2-2 1z"/>'],
  saude:    ['Saúde', /saude|farmac|medic|hospital|dentist|seguro/, '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>'],
  desporto: ['Desporto', /ginasio|desport|gym|futebol|padel/, '<path d="M6 8v8M18 8v8M3 10v4M21 10v4M6 12h12"/>'],
  lazer:    ['Lazer', /lazer|cinema|diver|jogo|hobby|concert|espetac/, '<path d="M3 8V6h18v2a2 2 0 0 0 0 4v2H3v-2a2 2 0 0 0 0-4z" transform="translate(0 2)"/><path d="M14 8v12" stroke-dasharray="2 2"/>'],
  subscr:   ['Subscrições', /subscri|stream|netflix|spotify|disney|hbo/, '<path d="M4 12a8 8 0 0 1 14-5.3L20 9"/><path d="M20 4v5h-5"/><path d="M20 12a8 8 0 0 1-14 5.3L4 15"/><path d="M4 20v-5h5"/>'],
  telem:    ['Telemóvel e internet', /telem|telec|internet|tv\b|meo|nos\b|vodafone/, '<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/>'],
  educacao: ['Educação', /educa|escola|curso|livro|propina|formac/, '<path d="M2 9l10-5 10 5-10 5z"/><path d="M6 11v5c2 2 10 2 12 0v-5"/>'],
  roupa:    ['Roupa', /roupa|vestu|calcad|sapat/, '<path d="M8 3l4 2 4-2 5 4-3 3-2-1v12H8V9l-2 1-3-3z"/>'],
  beleza:   ['Cuidados pessoais', /cabel|cuidad|beleza|estetic|higien|cosmet/, '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M8.6 7.6L20 18M8.6 16.4L20 6"/>'],
  animais:  ['Animais', /anima|pet\b|veterin|cao|gato/, '<circle cx="6" cy="10" r="1.8"/><circle cx="10" cy="6" r="1.8"/><circle cx="14" cy="6" r="1.8"/><circle cx="18" cy="10" r="1.8"/><path d="M12 12c-3 0-5 3.5-5 5.5S9 20 12 19s5 1 5-1.5-2-5.5-5-5.5z"/>'],
  bebe:     ['Filhos', /filho|bebe|crianc|creche/, '<circle cx="12" cy="8" r="4"/><path d="M5 21a7 7 0 0 1 14 0"/><path d="M10.5 8h.01M13.5 8h.01"/>'],
  presente: ['Presentes', /extra|bonus|presente|prenda|oferta|anivers/, '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M5 12v8h14v-8M12 8v12"/><path d="M12 8S10.5 4 8 4a2 2 0 0 0 0 4M12 8s1.5-4 4-4a2 2 0 0 1 0 4"/>'],
  salario:  ['Salário', /salario|ordenado|vencim|trabalho|freela/, '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M3 13h18"/>'],
  dinheiro: ['Dinheiro', /reembols|levantam|transfer|mbway|dinheiro|venda/, '<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6 12h.01M18 12h.01"/>'],
  invest:   ['Investimentos', /invest|acoes|etf|cripto|poupan|ppr/, '<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>'],
  cartao:   ['Dívidas e banco', /divida|emprest|credito|cartao|banco|juros|comiss/, '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18M7 15h4"/>'],
  impostos: ['Impostos', /impost|irs|imi|financas|taxa|multa/, '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>'],
  outros:   ['Outros', /^outr/, '<circle cx="6" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="18" cy="12" r="1.4"/>'],
  tag:      ['Etiqueta', null, '<path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8.5" r="1.3"/>'],
};
const IC_Q = '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5v.7M12 17h.01"/>';
const fold = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const svgIc = (p, n = 18) => `<svg viewBox="0 0 24 24" width="${n}" height="${n}" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
const catIcons = () => S.cfg.find(c => c.id === 'cats')?.icons || {};
// a category's icon: the one chosen; otherwise the one its name suggests; otherwise a tag
const catIcKey = c => { const k = catIcons()[c]; if (ICONS[k]) return k; const f = fold(c); return Object.keys(ICONS).find(k => ICONS[k][1]?.test(f)) || 'tag'; };
const catIc = x => svgIc(!x.cat ? IC_Q : ICONS[isInv(x) && !catIcons()[x.cat] ? 'invest' : catIcKey(x.cat)][2]);
// a category's colour: the one chosen; otherwise a fixed one that depends only on its name,
// so it is the same in every month, on every screen and on every device
const CAT_COLORS = { obra: '#d9b03f', casa: '#2dd4bf', luz: '#fde047', compras: '#5b8cff', refeicao: '#fb923c', cafe: '#c89368', carro: '#a3e635', bus: '#7ccf5b', viagem: '#38bdf8', saude: '#fb7185', desporto: '#34d399', lazer: '#a78bfa', subscr: '#22d3ee', telem: '#f59e0b', educacao: '#facc15', roupa: '#f472b6', beleza: '#e879f9', animais: '#d6a77a', bebe: '#fda4af', presente: '#f9a8d4', salario: '#4ade80', dinheiro: '#86c5a4', invest: '#8b9cf9', cartao: '#94a3b8', impostos: '#b8c1cc', outros: '#a1a1aa' };
const SWATCH = ['#5b8cff', '#38bdf8', '#22d3ee', '#2dd4bf', '#34d399', '#4ade80', '#a3e635', '#facc15', '#f59e0b', '#fb923c', '#fb7185', '#f472b6', '#e879f9', '#a78bfa', '#d6a77a', '#a1a1aa'];
const catColors = () => S.cfg.find(c => c.id === 'cats')?.colors || {};
const catColor = c => {
  const own = catColors()[c]; if (SWATCH.includes(own)) return own;
  const f = fold(c), k = Object.keys(ICONS).find(k => ICONS[k][1]?.test(f)); if (CAT_COLORS[k]) return CAT_COLORS[k];
  let h = 0; for (const ch of f) h = (h * 31 + ch.codePointAt(0)) >>> 0; return SWATCH[h % SWATCH.length];
};
const catDot = c => c === NOCAT ? `<span class="cdot no">${svgIc(IC_Q)}</span>` : `<span class="cdot" style="--c:${catColor(c)}">${svgIc(ICONS[catIcKey(c)][2])}</span>`;
const NOCAT = 'Sem categoria';
const txItem = (x, withDate) => `<div class="it" tabindex="0" data-tx="${esc(x.id)}"><span class="ic ${x.cat ? 'col' : 'warn'}"${x.cat ? ` style="--c:${catColor(x.cat)}"` : ''}>${catIc(x)}</span><span class="t"><b>${esc(x.note || x.cat || '—')}</b><small>${x.cat ? esc(x.cat) : '<span class="warn">⚠ Categoria por preencher</span>'}${x.rec ? ' · ↻ mensal' : ''}${withDate ? ' · ' + esc(dShort(x.date)) : ''}</small></span><span class="amt ${txCls(x)}">${x.type === 'inc' ? '+' : '−'}${eur.format(x.amount)}</span></div>`;

let invMode = (() => { try { return localStorage.getItem('carteira.invMode') || 'hoje'; } catch { return 'hoje'; } })();
function invMobile(inv) {
  const hasDay = inv.some(h => dayOf(h));
  const mode = hasDay ? invMode : 'total';
  const tog = hasDay ? `<div class="seg mseg" role="group" aria-label="Variação a mostrar"><button type="button" data-mode="hoje" aria-pressed="${mode === 'hoje'}">Hoje</button><button type="button" data-mode="total" aria-pressed="${mode === 'total'}">Total</button></div>` : '';
  return `<div class="invm">${tog}<div class="itl">${inv.map(h => {
    const v = h.qty * h.price, c = h.qty * h.avg, d = dayOf(h);
    const ch = mode === 'hoje' ? (d ? chg(d.e, d.p) : '<span class="sub">sem variação</span>') : chg(v - c, c ? (v - c) / c : 0);
    return `<div class="it" tabindex="0" data-inv="${esc(h.id)}"><span class="t"><b>${esc(h.symbol || h.name)}</b><small>${esc(h.symbol ? h.name : h.kind)}</small></span><span class="r"><span class="amt">${eur.format(v)}</span>${ch}</span></div>`;
  }).join('')}</div></div>`;
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-mode]'); if (!b) return;
  invMode = b.dataset.mode; try { localStorage.setItem('carteira.invMode', invMode); } catch {}
  render();
});

const nocatBar = () => { const n = S.tx.filter(x => !x.cat).length; return n ? `<button type="button" class="nocat" data-nocat>⚠ ${n} ${n === 1 ? 'movimento com categoria' : 'movimentos com categoria'} por preencher <b>Ver</b></button>` : ''; };
document.addEventListener('click', e => {
  if (!e.target.closest('[data-nocat]')) return;
  setFilters('', '', '__none'); location.hash = 'movimentos'; render();
});

// month shown in Summary: any month from the first movement to the current one
let rMonth = curMonth();
const firstMonth = () => S.tx.reduce((a, x) => x.date.slice(0, 7) < a ? x.date.slice(0, 7) : a, curMonth());
const addMonths = (ym, n) => { const [y, m] = ym.split('-').map(Number), d = new Date(y, m - 1 + n, 1); return d.getFullYear() + '-' + pad(d.getMonth() + 1); };
$('#rPrev').onclick = () => { if (rMonth > firstMonth()) { rMonth = addMonths(rMonth, -1); render(); } };
$('#rNext').onclick = () => { if (rMonth < curMonth()) { rMonth = addMonths(rMonth, 1); render(); } };

// spending added up day by day, against the month before (dashed)
const cumBy = ym => { const n = lastDay(ym), a = Array(n).fill(0); for (const x of S.tx) if (tOf(x) === 'exp' && x.date.startsWith(ym)) a[+x.date.slice(8) - 1] += +x.amount; for (let i = 1; i < n; i++) a[i] += a[i - 1]; return a; };
function drawSpend(m) {
  const box = $('#spend'), pm = addMonths(m, -1), full = cumBy(m), upTo = m === curMonth() ? +today().slice(8) : full.length, a = full.slice(0, upTo), b = cumBy(pm);
  const now = a.at(-1), hasPrev = b.at(-1) > 0, top = Math.max(now, hasPrev ? b.at(-1) : 0), days = Math.max(full.length, b.length);
  if (!top) { box.innerHTML = emptyBox('Sem despesas para mostrar.'); return; }
  const W = 600, H = 180, X = i => i / (days - 1) * W, Y = v => H - 6 - v / top * (H - 16), nm = k => MONTHS_LONG[+k.slice(5, 7) - 1];
  const path = s => s.map((v, i) => (i ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(v).toFixed(1)).join('');
  const prevAt = i => b[Math.min(i, b.length - 1)], diff = now - prevAt(upTo - 1);
  const note = !hasPrev ? 'Sem despesas em ' + nm(pm) + ' para comparar' : Math.abs(diff) < 0.005 ? 'Igual a ' + nm(pm) : eur.format(Math.abs(diff)) + (diff < 0 ? ' a menos' : ' a mais') + ' do que em ' + nm(pm) + (m === curMonth() ? ' até ao mesmo dia' : '');
  box.innerHTML = `<b class="spv">${eur.format(now)}</b><p class="sub spn">${note}</p>
    <div class="spc" role="img" aria-label="Gasto acumulado: ${eur.format(now)}. ${note}"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><path class="fil" d="${path(a)}L${X(upTo - 1).toFixed(1)} ${H}L0 ${H}Z"/>${hasPrev ? `<path class="prv" d="${path(b)}" vector-effect="non-scaling-stroke"/>` : ''}<path class="cur" d="${path(a)}" vector-effect="non-scaling-stroke"/></svg><i class="hl" hidden></i><i class="dot"></i></div>
    <div class="spx"><span>1</span><span>${Math.round(days / 2)}</span><span>${days}</span></div>
    <div class="leg spl"><span class="cu">${nm(m)}</span>${hasPrev ? `<span class="pr">${nm(pm)}</span>` : ''}</div>`;
  const c = box.querySelector('.spc'), dot = c.querySelector('.dot'), hl = c.querySelector('.hl');
  const put = i => { dot.style.left = i / (days - 1) * 100 + '%'; dot.style.top = Y(a[i]) / H * 100 + '%'; };
  const reset = () => { put(upTo - 1); hl.hidden = true; box.querySelector('.spv').textContent = eur.format(now); box.querySelector('.spn').textContent = note; };
  const move = e => {
    const r = c.getBoundingClientRect(), i = Math.max(0, Math.min(upTo - 1, Math.round((e.clientX - r.left) / r.width * (days - 1))));
    put(i); hl.hidden = false; hl.style.left = dot.style.left;
    box.querySelector('.spv').textContent = eur.format(a[i]);
    box.querySelector('.spn').textContent = 'Até dia ' + (i + 1) + (hasPrev ? ' · em ' + nm(pm) + ': ' + eur.format(prevAt(i)) : '');
  };
  reset(); c.onpointermove = c.onpointerdown = move; c.onpointerleave = c.onpointercancel = reset;
}
$('#qAdd').onclick = () => $('#addTx').click();
$('#qFile').onclick = () => $('#bank').click();
$('#qFind').onclick = () => { location.hash = 'movimentos'; setTimeout(() => $('#fQ').focus(), 60); };

function render() {
  const m = rMonth, mt = S.tx.filter(x => x.date.startsWith(m));
  const inc = sum(mt, 'inc'), exp = sum(mt, 'exp'), ivt = sum(mt, 'inv'), p = port(), none = !S.tx.length && !S.inv.length;
  $('#hMonth').textContent = (t => t[0].toUpperCase() + t.slice(1))(mName(m, true));
  $('#rPrev').disabled = m <= firstMonth(); $('#rNext').disabled = m >= curMonth();
  setBig($('#hBal'), (inc - exp - ivt < -0.004 ? '−' : '') + eur.format(Math.abs(inc - exp - ivt)));
  $('#hNote').hidden = !ivt; $('#hNote').textContent = ivt ? 'Já desconta ' + eur.format(ivt) + ' que puseste em investimentos' : '';
  $('#hInc').textContent = eur.format(inc); $('#hExp').textContent = eur.format(exp); $('#hIvt').textContent = eur.format(ivt);

  drawSpend(m);

  // the last six months; when looking further back, the six months up to the chosen one
  const end = m < addMonths(curMonth(), -5) ? m : curMonth(), ms = [-5, -4, -3, -2, -1, 0].map(i => addMonths(end, i));
  $('#monT').textContent = end === curMonth() ? 'Últimos 6 meses' : '6 meses até ' + mName(end, true);
  const md = ms.map(k => { const a = S.tx.filter(x => x.date.startsWith(k)); return { k, i: sum(a, 'inc'), e: sum(a, 'exp'), v: sum(a, 'inv') }; });
  const mx = Math.max(1, ...md.map(x => Math.max(x.i, x.e)));
  const e0 = new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
  // columns per month: income (green) and expenses (red); underneath, the month and the balance
  $('#months').innerHTML = md.map(x => {
    const b = x.i - x.e - x.v, c = b > 0.5 ? 'pos' : b < -0.5 ? 'neg' : '', empty = !x.i && !x.e && !x.v, hgt = v => v ? Math.max(2, v / mx * 100) : 0;
    return `<div class="mcol${x.k === m ? ' cur' : ''}" title="${esc(mName(x.k, true))}: receitas ${eur.format(x.i)}, despesas ${eur.format(x.e)}${x.v ? ', investido ' + eur.format(x.v) : ''}"><div class="mbars">${empty ? '' : `${x.i ? `<i class="inc" data-tip="Receitas · ${eur.format(x.i)}" style="height:${hgt(x.i)}%"></i>` : ""}${x.e ? `<i class="exp" data-tip="Despesas · ${eur.format(x.e)}" style="height:${hgt(x.e)}%"></i>` : ""}`}</div><span class="mn">${esc(mName(x.k))}</span><span class="mb ${c}">${empty ? '—' : (b > 0.5 ? '+' : b < -0.5 ? '−' : '') + eShort(Math.abs(b))}</span></div>`;
  }).join('');

  const cm = {}; for (const x of mt) if (tOf(x) === 'exp') { const k = x.cat || NOCAT; cm[k] = (cm[k] || 0) + +x.amount; }
  const rows = Object.keys(cm).map(c => ({ c, v: cm[c] })).sort((a, b) => b.v - a.v), ctot = rows.reduce((t, r) => t + r.v, 0);
  const vmax = Math.max(1, ...rows.map(r => r.v));
  // spending by category: bars or pie (choice stored on the device)
  const cv = (() => { try { return localStorage.getItem('carteira.catV') || 'pie'; } catch (e) { return 'pie'; } })();
  for (const bt of document.querySelectorAll('#catV button')) bt.setAttribute('aria-pressed', bt.dataset.v === cv);
  const pc = v => (v / ctot * 100).toLocaleString('pt-PT', { maximumFractionDigits: 0 }) + '%';
  if (!rows.length) $('#cats').innerHTML = emptyBox(m === curMonth() ? 'Sem despesas este mês.' : 'Sem despesas neste mês.', none);
  else {
    const days = m === curMonth() ? +today().slice(8) : lastDay(m), avg = eur.format(ctot / days) + '/dia';
    $('#cats').innerHTML = (cv === 'pie' ? catRing(rows, ctot, e0.format(ctot), avg) : `<p class="sub cavg">Em média, <b>${avg}</b></p>`)
      + rows.map(({ c, v }) => `<div class="crow3" style="--c:${c === NOCAT ? 'var(--warn)' : catColor(c)}" tabindex="0" data-cat="${esc(c)}" title="Ver os movimentos de ${esc(c)}">${catDot(c)}<span class="cn">${esc(c)}${cv === 'pie' ? '' : `<span class="cbar"><i style="width:${v / vmax * 100}%"></i></span>`}</span><span class="n">${eur.format(v)}<small>${pc(v)}</small></span></div>`).join('');
  }

  const last = (m === curMonth() ? [...S.tx] : mt).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6);
  $('#last').innerHTML = nocatBar() + (last.length ? `<div class="itl">${last.map(x => txItem(x, true)).join('')}</div>` : emptyBox(m === curMonth() ? 'Ainda não há movimentos.' : 'Sem movimentos neste mês.'));

  fillFilters();
  const fm = $('#fMonth').value, ft = $('#fType').value, fc = $('#fCat').value, q = $('#fQ').value.trim().toLowerCase();
  const fl = S.tx.filter(x => (!fm || x.date.startsWith(fm)) && (!ft || tOf(x) === ft) && (!fc || (fc === '__none' ? !x.cat : x.cat === fc)) && (!q || ((x.cat || '') + ' ' + (x.note || '')).toLowerCase().includes(q))).sort((a, b) => b.date.localeCompare(a.date));
  const fi = sum(fl, 'inc'), fe = sum(fl, 'exp'), fv = sum(fl, 'inv');
  $('#recCard').hidden = !S.rec.length;
  $('#recList').innerHTML = [...S.rec].sort((a, b) => a.day - b.day).map(r => `<div class="rrow"><div>${esc(r.note || r.cat)}<div class="sub">${esc(r.cat)} · dia ${r.day}</div></div><span class="n ${r.type === 'inc' ? 'pos' : r.type === 'inv' ? '' : 'neg'}">${r.type === 'inc' ? '+' : '−'}${eur.format(r.amount)}</span><button data-stop="${esc(r.id)}">Parar</button></div>`).join('');
  let prevDay = ''; const byDay = {}; for (const x of fl) byDay[x.date] = (byDay[x.date] || 0) + (x.type === 'inc' ? 1 : -1) * x.amount;
  $('#txList').innerHTML = (fc === '__none' ? '' : nocatBar()) + (fl.length ? `<div class="tots"><span>Receitas <b class="pos">+${eur.format(fi)}</b></span><span>Despesas <b class="neg">−${eur.format(fe)}</b></span>${fv ? `<span>Investido <b>${eur.format(fv)}</b></span>` : ''}<span>Saldo <b class="${fi - fe - fv < 0 ? 'neg' : ''}">${sgn(fi - fe - fv)}</b></span></div><div class="itl">${fl.map(x => {
    const t = Math.round(byDay[x.date] * 100) / 100, h = x.date !== prevDay ? `${prevDay ? '</div>' : ''}<div class="day dayt"><span>${esc(dayLabel(x.date))}</span><b class="${t > 0.004 ? 'pos' : t < -0.004 ? 'neg' : ''}">${sgn(t)}</b></div><div class="dgrp">` : ''; prevDay = x.date; return h + txItem(x);
  }).join('')}</div></div>` : emptyBox(fc === '__none' ? 'Todos os movimentos têm categoria. 👍' : 'Nenhum movimento neste filtro.', !S.tx.length));

  setBig($('#pVal'), eur.format(p.v));
  // total gain = unrealised + already realised; % over everything ever invested
  $('#pGain').innerHTML = S.inv.length ? chg(p.g + p.r, p.c + p.cs ? (p.g + p.r) / (p.c + p.cs) : 0, true) : '—';
  const hasR = S.inv.some(h => (h.sells || []).length || (h.divs || []).length);
  $('#pRealL').hidden = $('#pReal').hidden = !hasR;
  if (hasR) $('#pReal').innerHTML = `<b class="${p.r > 0 ? 'pos' : p.r < 0 ? 'neg' : ''}">${sgn(p.r)}</b> <span class="sub">${[p.rs || S.inv.some(h => (h.sells || []).length) ? 'vendas ' + sgn(p.rs) : '', p.rd ? 'dividendos ' + eur.format(p.rd) : ''].filter(Boolean).join(' · ')}</span>`;
  $('#pToday').innerHTML = p.hasDay ? chg(p.de, p.dp, true) : '<span class="sub" title="Ainda sem cotações de hoje">—</span>';
  
  // allocation by asset (up to 5; the rest is grouped as "Outros")
  const DCOL = ['#5b8cff', '#a78bfa', '#f59e0b', '#2dd4bf', '#f472b6'];
  const byV = S.inv.filter(h => h.qty * h.price > 0).map(h => ({ id: h.id, k: h.symbol || h.name, n: h.name, v: h.qty * h.price, g: h.qty * (h.price - h.avg), c: h.qty * h.avg })).sort((a, b) => b.v - a.v);
  const top = byV.length > 5 ? [...byV.slice(0, 4), byV.slice(4).reduce((o, x) => ({ k: 'Outros', n: (byV.length - 4) + ' ativos', v: o.v + x.v, g: o.g + x.g, c: o.c + x.c }), { v: 0, g: 0, c: 0 })] : byV;
  const ae = top.map((x, i) => [x.k, x.v, x.k === 'Outros' ? '#8b8b91' : DCOL[i], x]);
  $('#pCost').textContent = S.inv.length ? eur.format(p.c) : '—';
  // pie view: a donut with slices separated by a small gap
  const dv = (() => { try { return localStorage.getItem('carteira.distV') || 'bar'; } catch (e) { return 'bar'; } })();
  $('#pal').dataset.v = dv; for (const b of document.querySelectorAll('#distV button')) b.setAttribute('aria-pressed', b.dataset.v === dv);
  if (dv === 'pie' && p.v) {
    const R = 52, C = 2 * Math.PI * R, gap = ae.length > 1 ? 3 : 0; let off = 0;
    $('#donut').innerHTML = `<svg viewBox="0 0 132 132" width="132" height="132" role="img" aria-label="Distribuição por ativo"><g transform="rotate(-90 66 66)">${ae.map(([k, v, col]) => {
      const len = v / p.v * C, seg = `<circle cx="66" cy="66" r="${R}" fill="none" stroke="${col}" stroke-width="12" stroke-dasharray="${Math.max(0.8, len - gap)} ${C}" stroke-dashoffset="${-off}"><title>${esc(k)} ${(v / p.v * 100).toLocaleString('pt-PT', { maximumFractionDigits: 1 })}%</title></circle>`;
      off += len; return seg;
    }).join('')}</g><text x="66" y="62" text-anchor="middle" class="dn1">${byV.length}</text><text x="66" y="80" text-anchor="middle" class="dn2">${byV.length === 1 ? 'ativo' : 'ativos'}</text></svg>`;
  } else $('#donut').innerHTML = '';
  let accW = 0;
  $('#alloc').innerHTML = p.v ? ae.map(([k, v, col, x]) => { const w = v / p.v * 100, mid = accW + w / 2; accW += w; return `<span class="${mid > 60 ? 'tr' : mid < 40 ? 'tl' : ''}" data-tip="${esc(x.n && x.n !== k ? x.n : k)} · ${w.toLocaleString('pt-PT', { maximumFractionDigits: 1 })}%" style="width:${w}%;background:${col}"></span>`; }).join('') : `<span style="width:100%;background:var(--line)"></span>`;
  $('#allocLeg').innerHTML = ae.map(([k, v, col, x]) => `<div style="--c:${col}"><span class="dk"><b>${esc(k)}</b><small>${esc(x.k === x.n ? '' : x.n)}</small></span><span class="dv">${eur.format(v)}</span><span class="dp">${(v / (p.v || 1) * 100).toLocaleString('pt-PT', { maximumFractionDigits: 1 })}%</span>${chg(x.g, x.c ? x.g / x.c : 0)}</div>`).join('');
  const inv = S.inv.filter(h => h.qty > 0).sort((a, b) => b.qty * b.price - a.qty * a.price);
  const gone = S.inv.filter(h => !(h.qty > 0));
  const goneBox = gone.length ? `<p class="gone"><span class="sub">Já não tens:</span> ${gone.map(h => { const r = soldG(h) + divG(h); return `<button type="button" class="link" data-inv="${esc(h.id)}">${esc(h.symbol || h.name)}</button>${(h.sells || []).length || (h.divs || []).length ? ` <span class="${r > 0 ? 'pos' : r < 0 ? 'neg' : 'sub'}">${sgn(r)}</span>` : ''}`; }).join('<span class="sub"> · </span>')}</p>` : '';
  // each holding: allocation-colour dot, name, value and weight, gain
  const colOf = k => (ae.find(x => x[0] === k) || [, , '#8b8b91'])[2];
  // allocation: thin bar or pie chart (choice stored on the device)
  const iv = (() => { try { return localStorage.getItem('carteira.invV') || 'bar'; } catch (e) { return 'bar'; } })();
  for (const bt of document.querySelectorAll('#invV button')) bt.setAttribute('aria-pressed', bt.dataset.v === iv);
  $('#invV').hidden = !p.v;
  $('#alloc').hidden = iv === 'pie'; $('#invList').hidden = iv === 'pie' && !!p.v; $('#invPie').hidden = iv !== 'pie' || !p.v;
  if (iv === 'pie' && p.v) $('#invPie').innerHTML = pieHtml(ae.map(([k, v, col, x]) => ({ c: x.n && x.n !== k && k !== 'Outros' ? x.n : k, v, o: k === 'Outros', id: x.id, s: k !== 'Outros' && k !== x.n ? String(k).replace(/[.-](DE|AS|L|PA|MI|EUR|USD)$/i, '') : '' })), p.v, new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(p.v), 'na carteira', r => r.id ? `class="crowp" tabindex="0" data-inv="${esc(r.id)}" title="Abrir ${esc(r.c)}"` : '');
  $('#posN').textContent = inv.length ? inv.length + (inv.length === 1 ? ' ativo' : ' ativos') : '';
  $('#invList').innerHTML = inv.length ? `<div class="plist">${inv.map(h => {
    const v = h.qty * h.price, c = h.qty * h.avg, g = v - c, k = h.symbol || h.name;
    const ini = (h.name || k).replace(/[^A-Za-zÀ-ÿ0-9 ]/g, ' ').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?', col = colOf(k), gc = g > 0.004 ? 'pos' : g < -0.004 ? 'neg' : '';
    return `<div class="prow" tabindex="0" data-inv="${esc(h.id)}"><span class="pav" style="--c:${col}">${esc(ini)}</span><span class="pn"><b>${esc(h.name || k)}</b><small>${esc(h.symbol || '')}${h.symbol ? ' · ' : ''}${qtyF.format(h.qty)} un. · ${(v / (p.v || 1) * 100).toLocaleString('pt-PT', { maximumFractionDigits: 1 })}%${h.auto === false ? ' · preço manual' : ''}</small></span><span class="pv"><b>${eur.format(v)}</b><small class="${gc}"><span class="gE">${sgn(g)} (</span>${c ? pct.format(g / c) : '—'}<span class="gE">)</span></small></span></div>`;
  }).join('')}</div>${goneBox}` : gone.length ? goneBox : emptyBox('Ainda não tens ativos. Adiciona um ETF, ação ou cripto.', none);

  drawEvo(); drawBuild(); drawDebts();

  // on phones, .stack tables show each cell with its column name
  for (const t of document.querySelectorAll('table.stack')) {
    const heads = [...t.rows[0].cells].map(c => c.textContent);
    for (const r of [...t.tBodies[0].rows]) [...r.cells].forEach((c, i) => c.dataset.l = heads[i] || '');
  }
}

/* ---------- forms ---------- */
// categories to choose from: the most used for this type first, then the defaults
const DEF = { exp: CATS.filter(c => !['Salário', 'Extra', 'Investimentos'].includes(c)), inc: ['Salário', 'Extra'], inv: ['Investimentos'] };
const myCats = () => S.cfg.find(c => c.id === 'cats')?.map || {};
function catCount(type) { const n = {}; for (const x of S.tx) if (tOf(x) === type && x.cat) n[x.cat] = (n[x.cat] || 0) + 1; return n; }
const extraCats = { exp: [], inc: [], inv: [] };
function catsFor(type) {
  const n = catCount(type), mine = myCats()[type], extra = extraCats[type] || [];
  if (mine) return [...new Set([...mine, ...Object.keys(n).sort((a, b) => n[b] - n[a]), ...extra])];
  return [...new Set([...Object.keys(n).sort((a, b) => n[b] - n[a]), ...(DEF[type] || []), ...extra])];
}

/* ---------- manage categories ---------- */
let catType = 'exp';
async function saveMany(k, items) {
  for (const o of items) { const a = S[k], i = a.findIndex(x => x.id === o.id); i < 0 ? a.push(o) : a[i] = o; await db.put(k, o); await db.queue({ op: 'put', store: k, id: o.id, data: o }); }
  render(); await sync.flush(); sync.flush();
}
const catsDoc = () => S.cfg.find(c => c.id === 'cats') || { id: 'cats' };
const setMyCats = (type, list, icons) => save('cfg', { ...catsDoc(), id: 'cats', map: { ...myCats(), [type]: list }, ...(icons ? { icons } : {}) });
const setCatIcon = (c, k) => save('cfg', { ...catsDoc(), id: 'cats', icons: { ...catIcons(), [c]: k } });
// icon picker: a grid that opens below the category (or the new category)
let newIc = null, pickFor = null;
const setCatColor = (c, k) => save('cfg', { ...catsDoc(), id: 'cats', colors: { ...catColors(), [c]: k } });
const coPicker = cur => '<div class="copick" role="listbox" aria-label="Cor">' + SWATCH.map((k, i) => '<button type="button" role="option" data-co="' + k + '" style="--c:' + k + '" aria-label="Cor ' + (i + 1) + '" aria-selected="' + (k === cur) + '"></button>').join('') + '</div>';
const icPicker = cur => '<div class="icpick" role="listbox" aria-label="Ícone">' + Object.entries(ICONS).map(([k, [t, , p]]) => '<button type="button" role="option" data-ic="' + k + '" title="' + t + '" aria-label="' + t + '" aria-selected="' + (k === cur) + '">' + svgIc(p, 20) + '</button>').join('') + '</div>';
function drawNewIc() { const k = newIc || catIcKey($('#catNewName').value.trim()); $('#catNewIc').innerHTML = svgIc(ICONS[k][2]); $('#catNewPick').innerHTML = pickFor === '' ? icPicker(k) : ''; }
function drawCats() {
  const n = catCount(catType), list = catsFor(catType);
  for (const r of $('#fCats').querySelectorAll('input[name=ctype]')) r.checked = r.value === catType;
  $('#catRows').innerHTML = list.map((c, i) => `<div class="catr" data-c="${esc(c)}"><button type="button" class="cic col" style="--c:${catColor(c)}" data-pick aria-label="Escolher cor e ícone de ${esc(c)}" title="Escolher cor e ícone" aria-expanded="${pickFor === c}">${svgIc(ICONS[catIcKey(c)][2])}</button><input value="${esc(c)}" aria-label="Nome da categoria" maxlength="40"><span class="sub">${n[c] ? n[c] + (n[c] === 1 ? ' mov.' : ' mov.') : 'sem uso'}</span><button type="button" data-up ${i ? '' : 'disabled'} aria-label="Subir">↑</button><button type="button" data-delc class="danger" aria-label="Apagar">✕</button>${pickFor === c ? coPicker(catColor(c)) + icPicker(catIcKey(c)) : ''}</div>`).join('');
  drawNewIc();
}
async function renameCat(from, to) {
  to = to.trim(); if (!to || to === from) return drawCats();
  const tx = S.tx.filter(x => tOf(x) === catType && x.cat === from).map(x => ({ ...x, cat: to }));
  const rec = S.rec.filter(x => (x.type === catType) && x.cat === from).map(x => ({ ...x, cat: to }));
  const ics = { ...catIcons() }; if (ics[from]) { ics[to] = ics[from]; delete ics[from]; }
  const cos = catColors(); if (cos[from]) { const { [from]: co, ...rest } = cos; catsDoc().colors = { ...rest, [to]: co }; }
  setMyCats(catType, [...new Set(catsFor(catType).map(c => c === from ? to : c))], ics);
  await saveMany('tx', tx); await saveMany('rec', rec);
  toast(tx.length ? `Renomeada em ${tx.length} movimentos.` : 'Categoria renomeada.'); drawCats(); fillTxCats($('#fTx').elements.cat.value === from ? to : undefined);
}
$('#catMng').onclick = () => { pickFor = null; newIc = null; catType = $('#fTx').elements.type.value || 'exp'; drawCats(); $('#dCats').showModal(); };
$('#fCats').addEventListener('change', e => {
  if (e.target.name === 'ctype') { catType = e.target.value; drawCats(); return; }
  const row = e.target.closest('.catr'); if (row) renameCat(row.dataset.c, e.target.value);
});
$('#catRows').addEventListener('click', async e => {
  const row = e.target.closest('.catr'); if (!row) return; const c = row.dataset.c, list = catsFor(catType);
  if (e.target.closest('[data-pick]')) { pickFor = pickFor === c ? null : c; drawCats(); return; }
  const co = e.target.closest('[data-co]'); if (co) { await setCatColor(c, co.dataset.co); drawCats(); return; }
  const ic = e.target.closest('[data-ic]'); if (ic) { await setCatIcon(c, ic.dataset.ic); pickFor = null; drawCats(); return; }
  if (e.target.matches('[data-up]')) { const i = list.indexOf(c); [list[i - 1], list[i]] = [list[i], list[i - 1]]; setMyCats(catType, list); drawCats(); }
  if (e.target.matches('[data-delc]')) {
    const used = S.tx.filter(x => tOf(x) === catType && x.cat === c), dest = catType === 'exp' ? 'Outros' : catType === 'inc' ? 'Extra' : 'Investimentos';
    if (c === dest) { toast(`"${dest}" é a categoria de recurso e não pode ser apagada.`); return; }
    if (used.length && !confirm(`Apagar "${c}"? Os ${used.length} movimentos passam para "${dest}".`)) return;
    setMyCats(catType, [...new Set([...list.filter(x => x !== c), dest])]);
    await saveMany('tx', used.map(x => ({ ...x, cat: dest })));
    drawCats(); fillTxCats();
  }
});
$('#catAdd').onclick = () => {
  const v = $('#catNewName').value.trim(); if (!v) return;
  setMyCats(catType, [...new Set([...catsFor(catType), v])], newIc ? { ...catIcons(), [v]: newIc } : undefined); $('#catNewName').value = ''; newIc = null; pickFor = null; drawCats(); fillTxCats(v);
};
$('#catNewIc').onclick = () => { pickFor = pickFor === '' ? null : ''; drawNewIc(); };
$('#catNewPick').onclick = e => { const b = e.target.closest('[data-ic]'); if (b) { newIc = b.dataset.ic; pickFor = null; drawNewIc(); } };
$('#catNewName').addEventListener('input', () => { if (!newIc) drawNewIc(); });
$('#catNewName').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('#catAdd').click(); } });
$('#dCats').addEventListener('close', () => { if ($('#dTx').open) fillTxCats($('#fTx').elements.cat.value); });
const catOptions = (type, cur) => {
  const list = catsFor(type); if (cur && !list.includes(cur)) list.unshift(cur);
  return (cur === '' ? '<option value="" selected>⚠ Por preencher</option>' : '') + list.map(c => `<option${c === cur ? ' selected' : ''}>${esc(c)}</option>`).join('') + '<option value="__new">＋ Nova categoria…</option>';
};
function fillTxCats(cur) {
  const f = $('#fTx').elements, sel = f.cat;
  sel.innerHTML = catOptions(f.type.value, cur); f.catNew.hidden = true; f.catNew.required = false;
  if (cur && sel.value !== cur) sel.value = sel.options[0].value;
}
$('#fTx').elements.cat.addEventListener('change', e => {
  const f = $('#fTx').elements, nw = e.target.value === '__new';
  f.catNew.hidden = !nw; f.catNew.required = nw; if (nw) f.catNew.focus();
});
for (const r of $('#fTx').querySelectorAll('input[name=type]')) r.addEventListener('change', () => fillTxCats());
let edTx = null, edInv = null, workBuys = [], workSells = [], workDivs = [];
function openTx(x) {
  edTx = x; $('#fTx').reset(); const f = $('#fTx').elements;
  $('#dTxT').textContent = x ? (x.note || x.cat || 'Movimento') : 'Novo movimento'; $('#delTx').hidden = !x;
  f.type.value = x?.type || 'exp'; f.amount.value = x?.amount ?? ''; f.date.value = x?.date || today(); f.note.value = x?.note || ''; f.rep.checked = !!(x?.rec && S.rec.some(r => r.id === x.rec));
  fillTxCats(x?.cat);
  $('#dTx').showModal();
}
function openInv(h) {
  edInv = h; $('#fInv').reset(); const f = $('#fInv').elements;
  $('#dInvT').innerHTML = h ? esc(h.name || h.symbol) + (h.symbol ? '<small class="dsym">' + (h.name ? esc(h.symbol) : '') + '<span id="mkt"></span></small>' : '') : 'Novo ativo'; $('#delInv').hidden = !h;
  $('#sq').closest('label').hidden = !!h; // search only applies to a new asset
  $('#sres').innerHTML = ''; $('#sq').value = ''; $('#qInfo').textContent = '';
  $('#buyBox').hidden = !h; $('#buyBox').open = false; $('#bQty').value = ''; $('#bPx').value = ''; $('#bDate').value = today(); workBuys = [...(h?.buys || [])]; workSells = [...(h?.sells || [])]; workDivs = [...(h?.divs || [])]; $('#fInv').elements.bk.value = 'b'; bKind(); drawLots();
  if (h) { f.symbol.value = h.symbol || ''; f.kind.value = h.kind; f.title.value = h.name; f.qty.value = h.qty; f.avg.value = h.avg; f.price.value = h.price; f.auto.checked = h.auto !== false; }
  // for an existing asset the numbers are read-only; manual correction stays hidden
  $('#invFields').hidden = !!h; $('#invFix').hidden = !h; $('#invSum').hidden = !h; invSumDraw();
  $('#dInv').showModal();
  assetChart(h);
  if (h) { $('#dInv').scrollTop = 0; $('#dInv .dx').focus(); } else $('#sq').focus();
}
$('#fTx').addEventListener('submit', e => {
  e.preventDefault(); const f = e.target.elements;
  const tx = { id: edTx?.id || uid(), type: f.type.value, amount: +f.amount.value, date: f.date.value, cat: (f.cat.value === '__new' ? f.catNew.value : f.cat.value).trim(), note: f.note.value.trim(), at: edTx?.at || Date.now() };
  const old = edTx?.rec && S.rec.find(r => r.id === edTx.rec);
  if (f.rep.checked) {
    // the rule stores the last month already posted, to avoid duplicates
    const r = { id: old?.id || uid(), type: tx.type, amount: tx.amount, cat: tx.cat, note: tx.note, day: +tx.date.slice(8), last: old ? old.last : tx.date.slice(0, 7) };
    if (r.last < tx.date.slice(0, 7)) r.last = tx.date.slice(0, 7);
    save('rec', r); tx.rec = r.id;
  } else if (old) remove('rec', old.id);
  save('tx', tx);
  $('#dTx').close();
});
$('#fInv').addEventListener('submit', e => {
  e.preventDefault(); const f = e.target.elements;
  const symbol = f.symbol.value.trim().toUpperCase();
  const keep = edInv && edInv.symbol === symbol && +f.price.value === edInv.price;
  save('inv', { ...(keep ? edInv : {}), buys: workBuys, sells: workSells, divs: workDivs, id: edInv?.id || uid(), symbol, kind: f.kind.value, name: f.title.value.trim(), qty: +f.qty.value, avg: +f.avg.value, price: +f.price.value, auto: !!symbol && f.auto.checked, priceAt: keep ? edInv.priceAt : Date.now(), at: edInv?.at || Date.now() });
  $('#dInv').close();
});

async function search() {
  const q = $('#sq').value.trim(); if (!q) return;
  $('#sres').innerHTML = '<p class="sub">A procurar…</p>';
  try {
    const { results } = await api('/api/search?q=' + encodeURIComponent(q));
    $('#sres').innerHTML = results.length ? results.map((r, i) => `<button type="button" data-pick="${i}"><span><b>${esc(r.symbol)}</b> ${esc(r.name)}</span><span class="sub">${esc(r.exchange || '')}</span></button>`).join('') : '<p class="sub">Sem resultados. Podes escrever o ticker à mão.</p>';
    $('#sres').onclick = e => { const b = e.target.closest('[data-pick]'); if (b) pickQuote(results[b.dataset.pick]); };
  } catch (e) { $('#sres').innerHTML = `<p class="sub">Procura indisponível (${esc(e.message)}).</p>`; }
}
async function pickQuote(r) {
  const f = $('#fInv').elements;
  f.symbol.value = r.symbol; f.title.value = r.name; f.kind.value = KIND[r.type] || 'Outro'; f.auto.checked = true;
  $('#sres').innerHTML = ''; $('#qInfo').textContent = 'A obter cotação…';
  try {
    const { quotes, errors } = await api('/api/quotes?s=' + encodeURIComponent(r.symbol));
    const q = quotes[r.symbol.toUpperCase()];
    if (q) { f.price.value = +q.eur.toFixed(4); $('#qInfo').textContent = `Cotação: ${q.price.toLocaleString('pt-PT')} ${q.currency}${q.currency !== 'EUR' ? ' ≈ ' + eur.format(q.eur) : ''} · ${hhmm(q.time)}`; }
    else $('#qInfo').textContent = 'Sem cotação: ' + (errors[r.symbol.toUpperCase()] || 'desconhecido');
  } catch (e) { $('#qInfo').textContent = 'Sem cotação (' + e.message + ').'; }
  f.qty.focus();
}
$('#sgo').onclick = search;
$('#sq').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); search(); } });

let undo = null, tt;
function toast(msg, u) { undo = u || null; $('#tMsg').textContent = msg; $('#tUndo').hidden = !u; $('#toast').style.display = 'flex'; clearTimeout(tt); tt = setTimeout(() => $('#toast').style.display = 'none', 6000); }
$('#tUndo').onclick = () => { undo?.(); $('#toast').style.display = 'none'; };
$('#delTx').onclick = () => { const x = edTx; if (x.src === 'banco') skipBank([x.id]); remove('tx', x.id); $('#dTx').close(); toast('Movimento apagado.', () => save('tx', x)); };
$('#delInv').onclick = () => { const h = edInv; if (!h) return; const n = (h.buys || []).length + (h.sells || []).length + (h.divs || []).length; if (!confirm('Apagar ' + (h.name || h.symbol) + (h.symbol && h.name ? ' (' + h.symbol + ')' : '') + '?' + (n ? ' As ' + n + ' transações registadas também são apagadas.' : ''))) return; remove('inv', h.id); $('#dInv').close(); toast((h.symbol || h.name) + ' apagado.', () => save('inv', h)); };
for (const b of document.querySelectorAll('[data-close]')) b.onclick = () => b.closest('dialog').close();
$('#addTx').onclick = () => openTx(null); $('#addInv').onclick = () => openInv(null);
// before saving prices, pull the latest changes (from the other device) so they are not overwritten
$('#refresh').onclick = async () => { await sync.pull(); refreshPrices(true); };
/* movement filters: month (with arrows), type, category and search */
const cap = t => t[0].toUpperCase() + t.slice(1);
let fMonthV = curMonth();
function setFilters(m, t, c) { fMonthV = m; $('#fType').value = t; $('#fCat').value = c; $('#fQ').value = ''; }
function monthList() { return [...new Set([curMonth(), fMonthV, ...S.tx.map(x => x.date.slice(0, 7))].filter(Boolean))].sort().reverse(); }
function fillFilters() {
  const ms = monthList();
  $('#fMonth').innerHTML = '<option value="">Todos os meses</option>' + ms.map(m => '<option value="' + m + '">' + esc(cap(mName(m, true))) + '</option>').join('');
  $('#fMonth').value = fMonthV;
  const i = ms.indexOf(fMonthV);
  $('#fPrev').disabled = !!fMonthV && i >= ms.length - 1; $('#fNext').disabled = !fMonthV || i <= 0;
  // type
  const ft = $('#fType').value, fc = $('#fCat').value;
  $('#fTS').value = ft;
  $('#fTIc').innerHTML = svgIc(ft ? ICONS[{ exp: 'compras', inc: 'salario', inv: 'invest' }[ft]][2] : '<rect x="4" y="4" width="6" height="6" rx="1.5"/><rect x="14" y="4" width="6" height="6" rx="1.5"/><rect x="4" y="14" width="6" height="6" rx="1.5"/><rect x="14" y="14" width="6" height="6" rx="1.5"/>');
  $('#fTL').classList.toggle('on', !!ft);
  // categories used in this type, in picker order
  const used = new Set(S.tx.filter(x => x.cat && (!ft || tOf(x) === ft)).map(x => x.cat));
  const cats = [...new Set([...(ft ? catsFor(ft) : ['exp', 'inc', 'inv'].flatMap(catsFor)).filter(c => used.has(c)), ...used])];
  if (fc && fc !== '__none' && !cats.includes(fc)) cats.unshift(fc);
  const none = S.tx.some(x => !x.cat && (!ft || tOf(x) === ft)) || fc === '__none';
  $('#fCS').innerHTML = '<option value="" data-menu="Todas as categorias">Categorias</option>' + cats.map(c => '<option value="' + esc(c) + '">' + esc(c) + '</option>').join('') + (none ? '<option value="__none">Sem categoria</option>' : '');
  $('#fCS').value = fc;
  $('#fCatIc').innerHTML = svgIc(fc ? (fc === '__none' ? IC_Q : ICONS[catIcKey(fc)][2]) : ICONS.tag[2]);
  $('#fCL').classList.toggle('on', !!fc);
}
$('#fMonth').addEventListener('change', () => { fMonthV = $('#fMonth').value; render(); });
$('#fPrev').onclick = () => { const ms = monthList(), i = ms.indexOf(fMonthV); fMonthV = fMonthV ? ms[i + 1] || fMonthV : curMonth(); render(); };
$('#fNext').onclick = () => { const ms = monthList(), i = ms.indexOf(fMonthV); if (i > 0) fMonthV = ms[i - 1]; render(); };
$('#fTS').addEventListener('change', () => {
  const t = $('#fTS').value, c = $('#fCat').value; $('#fType').value = t;
  // the chosen category is kept only if it exists in this type
  if (t && c && !S.tx.some(x => tOf(x) === t && (c === '__none' ? !x.cat : x.cat === c))) $('#fCat').value = '';
  render();
});
$('#fCS').addEventListener('change', () => { $('#fCat').value = $('#fCS').value; render(); });
$('#fQ').addEventListener('input', render);

function pick(e) {
  if (e.target.closest('[data-sample]')) return sample();
  const r = e.target.closest('[data-tx],[data-inv]'); if (!r) return;
  if (r.dataset.tx) openTx(S.tx.find(x => x.id === r.dataset.tx));
  else openInv(S.inv.find(x => x.id === r.dataset.inv));
}
document.addEventListener('click', pick);
document.addEventListener('click', e => {
  const b = e.target.closest('[data-stop]'); if (!b) return;
  const r = S.rec.find(x => x.id === b.dataset.stop); if (!r) return;
  remove('rec', r.id); toast('Recorrente parado. Os movimentos já lançados ficam.', () => save('rec', r));
});

/* ---------- recurring: post the missing months up to today ---------- */
async function runRecurring() {
  let n = 0;
  for (const r0 of [...S.rec]) {
    const r = { ...r0 };
    for (let m = nextYm(r.last); m <= curMonth(); m = nextYm(m)) {
      const date = m + '-' + pad(Math.min(r.day, lastDay(m)));
      if (date > today()) break;
      // fixed id per rule and month: two devices posting at once do not create duplicates
      await save('tx', { id: r.id + '-' + m, type: r.type, amount: r.amount, date, cat: r.cat, note: r.note, rec: r.id, at: Date.now() });
      r.last = m; n++;
    }
    if (r.last !== r0.last) await save('rec', r);
  }
  if (n) toast(n === 1 ? '1 movimento recorrente lançado.' : n + ' movimentos recorrentes lançados.');
}


/* ---------- asset transactions: buys, sells and dividends ---------- */
const dPT = d => new Date(d + 'T12:00').toLocaleDateString('pt-PT');
function invSumDraw() {
  if (!edInv) return;
  const f = $('#fInv').elements, q = +f.qty.value || 0, a = +f.avg.value || 0, p = +f.price.value || 0, v = q * p, g = v - q * a;
  $('#invSum').innerHTML = q > 0
    ? `<div><span class="lbl">Quantidade</span><b>${qtyF.format(q)}</b></div><div><span class="lbl">Preço médio</span><b>${eur.format(a)}</b></div><div><span class="lbl">Preço atual</span><b>${eur.format(p)}</b></div><div><span class="lbl">Valor</span><b>${eur.format(v)}</b></div><div><span class="lbl">Ganho</span><b class="${g > 0.004 ? 'pos' : g < -0.004 ? 'neg' : ''}">${sgn(g)}</b><small class="igp ${g > 0.004 ? 'pos' : g < -0.004 ? 'neg' : ''}">${q * a ? pct.format(g / (q * a)) : '—'}</small></div>`
    : '<p class="sub" style="margin:0">Já não tens este ativo.</p>';
}
$('#invFix').onclick = () => { $('#invFields').hidden = false; $('#invFix').hidden = true; $('#fInv').elements.qty.focus(); };
function drawLots() {
  invSumDraw();
  const f = $('#fInv').elements, px = +f.price.value || edInv?.price || 0;
  const L = [
    ...workBuys.map((b, i) => ({ t: 'b', i, d: b.d, q: b.q, tot: b.c, g: px ? b.q * px - b.c : null, base: b.c })),
    ...workSells.map((x, i) => ({ t: 's', i, d: x.d, q: x.q, tot: x.v, g: x.v - x.cb, base: x.cb })),
    ...workDivs.map((x, i) => ({ t: 'd', i, d: x.d, tot: x.v, g: x.v, base: 0 })),
  ].sort((a, z) => z.d.localeCompare(a.d) || z.i - a.i);
  $('#lotBox').hidden = !L.length;
  if (!L.length) return;
  const q = workBuys.reduce((s, b) => s + b.q, 0) - workSells.reduce((s, b) => s + b.q, 0), c = workBuys.reduce((s, b) => s + b.c, 0), miss = (+f.qty.value || 0) - q;
  const ns = workSells.length, nd = workDivs.length, dv = workDivs.reduce((s, x) => s + x.v, 0);
  $('#lotSum').textContent = [workBuys.length ? `${workBuys.length} ${workBuys.length === 1 ? 'compra' : 'compras'} (${eur.format(c)})` : '', ns ? `${ns} ${ns === 1 ? 'venda' : 'vendas'}` : '', nd ? `${nd} ${nd === 1 ? 'dividendo' : 'dividendos'} (${eur.format(dv)})` : '', miss > 1e-6 ? `faltam ${qtyF.format(+miss.toFixed(4))} unid. sem data` : ''].filter(Boolean).join(' · ');
  const TAG = { s: '<span class="ltag s">Venda</span>', d: '<span class="ltag d">Dividendo</span>', b: '' };
  const NAME = { b: 'esta compra', s: 'esta venda', d: 'este dividendo' };
  $('#lotRows').innerHTML = L.map(b => `<tr class="lt-${b.t}"><td>${dPT(b.d)}${TAG[b.t]}</td><td class="n">${b.t === 'd' ? '—' : (b.t === 's' ? '−' : '') + qtyF.format(b.q)}</td><td class="n">${b.t === 'd' ? '—' : eur.format(b.tot / b.q)}</td><td class="n">${eur.format(b.tot)}</td><td class="n">${b.g == null ? '—' : chg(b.g, b.base ? b.g / b.base : 0)}</td><td class="n"><button type="button" class="x" data-lot="${b.t}:${b.i}" title="Apagar ${NAME[b.t]}" aria-label="Apagar ${NAME[b.t]}">×</button></td></tr>`).join('');
}
$('#lotRows').onclick = e => {
  const b = e.target.closest('[data-lot]'); if (!b) return;
  const [t, k] = b.dataset.lot.split(':'), i = +k, f = $('#fInv').elements, q0 = +f.qty.value || 0, a0 = +f.avg.value || 0;
  const note = ' Só fica gravado quando carregares em Guardar.';
  if (t === 'b') {
    const x = workBuys[i];
    if (!confirm(`Apagar a compra de ${qtyF.format(x.q)} a ${dPT(x.d)}? A quantidade e o preço médio são ajustados.` + note)) return;
    const q1 = q0 - x.q;
    f.qty.value = +Math.max(0, q1).toFixed(8); f.avg.value = q1 > 1e-9 ? +((q0 * a0 - x.c) / q1).toFixed(4) : 0;
    workBuys.splice(i, 1);
  } else if (t === 's') {
    // undoing a sale: the units come back at their original cost
    const x = workSells[i];
    if (!confirm(`Apagar a venda de ${qtyF.format(x.q)} a ${dPT(x.d)}? As unidades voltam à posição.` + note)) return;
    const q1 = q0 + x.q;
    f.qty.value = +q1.toFixed(8); f.avg.value = +((q0 * a0 + x.cb) / q1).toFixed(4);
    workSells.splice(i, 1);
  } else {
    const x = workDivs[i];
    if (!confirm(`Apagar o dividendo de ${eur.format(x.v)} a ${dPT(x.d)}?` + note)) return;
    workDivs.splice(i, 1);
  }
  drawLots();
};

/* ---------- record a buy (recalculates the average price), sell or dividend ---------- */
function bKind() {
  const k = $('#fInv').elements.bk.value;
  $('#bQtyL').hidden = k === 'd';
  $('#bQtyL span').textContent = k === 's' ? 'Quantidade vendida' : 'Quantidade comprada';
  $('#bPxT').textContent = k === 'b' ? 'Total pago (€, com comissões)' : k === 's' ? 'Total recebido (€, já sem comissões)' : 'Valor recebido (€, já sem impostos)';
  $('#bAdd').textContent = k === 'b' ? 'Somar à posição' : k === 's' ? 'Tirar da posição' : 'Registar dividendo';
}
$('#bKind').onchange = bKind;
$('#bAdd').onclick = () => {
  const f = $('#fInv').elements, k = f.bk.value, q0 = +f.qty.value || 0, a0 = +f.avg.value || 0, q = +$('#bQty').value, p = +$('#bPx').value, d = $('#bDate').value || today();
  if (k === 'd') {
    if (!(p > 0)) { $('#qInfo').textContent = 'Indica o valor recebido.'; return; }
    workDivs.push({ d, v: p });
    $('#qInfo').textContent = `Dividendo de ${eur.format(p)} registado. Carrega em Guardar.`;
  } else if (k === 's') {
    if (!(q > 0 && p >= 0 && $('#bPx').value !== '')) { $('#qInfo').textContent = 'Indica a quantidade vendida e o total recebido.'; return; }
    if (q > q0 + 1e-9) { $('#qInfo').textContent = `Só tens ${qtyF.format(q0)} unidades.`; return; }
    // average cost: sold units leave at the average price, which does not change
    const cb = q * a0, g = p - cb;
    workSells.push({ d, q, v: p, cb });
    f.qty.value = +Math.max(0, q0 - q).toFixed(8);
    $('#qInfo').innerHTML = `Ficas com ${qtyF.format(Math.max(0, q0 - q))} unidades. Ganho nesta venda: <b class="${g > 0 ? 'pos' : g < 0 ? 'neg' : ''}">${sgn(g)}</b>. Carrega em Guardar.`;
  } else {
    if (!(q > 0 && p > 0)) { $('#qInfo').textContent = 'Indica a quantidade e o total pago.'; return; }
    workBuys.push({ d, q, c: p });
    f.qty.value = +(q0 + q).toFixed(8); f.avg.value = +((q0 * a0 + p) / (q0 + q)).toFixed(4);
    $('#qInfo').textContent = `Nova posição: ${qtyF.format(q0 + q)} a ${eur.format((q0 * a0 + p) / (q0 + q))} de preço médio. Carrega em Guardar.`;
  }
  drawLots();
  $('#bQty').value = ''; $('#bPx').value = ''; $('#buyBox').open = false;
};

$('#catV').onclick = e => { const b = e.target.closest('[data-v]'); if (!b) return; try { localStorage.setItem('carteira.catV', b.dataset.v); } catch (x) {} render(); };
$('#invV').onclick = e => { const b = e.target.closest('[data-v]'); if (!b) return; try { localStorage.setItem('carteira.invV', b.dataset.v); } catch (x) {} render(); };
$('#distV').onclick = e => { const b = e.target.closest('[data-v]'); if (!b) return; try { localStorage.setItem('carteira.distV', b.dataset.v); } catch (x) {} render(); };

/* ---------- debts ---------- */
const MONTHS_LONG = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const monthText = d => MONTHS_LONG[+d.slice(5, 7) - 1] + ' ' + d.slice(0, 4);
const paysOf = x => (x.pays || []).filter(p => p && p.d && p.v > 0).sort((a, b) => a.d.localeCompare(b.d));
const debtSt = x => { const ps = paysOf(x), paid = ps.reduce((s, p) => s + +p.v, 0); return { ps, paid, left: Math.max(0, x.total - paid), p: x.total ? Math.min(1, paid / x.total) : 0 }; };
// when `left` is paid off at `m` €/month (first payment next month)
const payoff = (left, m) => { if (!(m > 0)) return null; const n = Math.ceil(left / m - 1e-9), d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + n); return { n, txt: MONTHS_LONG[d.getMonth()] + ' de ' + d.getFullYear() }; };
const monthsText = n => { const y = Math.floor(n / 12), m = n % 12; return [y ? y + (y === 1 ? ' ano' : ' anos') : '', m ? m + (m === 1 ? ' mês' : ' meses') : ''].filter(Boolean).join(' e '); };
const simKey = id => 'carteira.sim.' + id;
const simVal = (id, left) => +localStorage.getItem(simKey(id)) || Math.max(100, Math.ceil(left / 60 / 50) * 50);
function simOut(x, left, m) {
  const p = payoff(left, m);
  return p ? `Acabas em <b>${p.txt}</b> <span class="sub">(daqui a ${monthsText(p.n)})</span>` : '<span class="sub">Escreve quanto podes pagar por mês.</span>';
}
// chart of the outstanding balance over time: steps up to today (what was paid) and, dashed,
// the path to zero when paying `m` €/month from next month
function debtChart(x, st, m) {
  const t0 = Date.parse(x.start + '-01'), now = Date.now(), W = 600, H = 150, T = 8, B = 8;
  if (!(now > t0)) return '';
  const p = st.left > 0 ? payoff(st.left, m) : null;
  const tEnd = p ? (() => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + p.n); return +d; })() : now;
  const t1 = Math.max(now, tEnd), X = t => ((t - t0) / (t1 - t0)) * W, Y = v => T + (1 - v / x.total) * (H - T - B);
  let v = x.total, d = `M0 ${Y(v).toFixed(1)}`;
  for (const q of st.ps) { d += `H${X(Math.max(t0, Date.parse(q.d))).toFixed(1)}`; v -= q.v; d += `V${Y(Math.max(0, v)).toFixed(1)}`; }
  const xNow = X(now); d += `H${xNow.toFixed(1)}`;
  const fut = p ? `<path d="M${xNow.toFixed(1)} ${Y(st.left).toFixed(1)}L${W} ${Y(0).toFixed(1)}" class="f" vector-effect="non-scaling-stroke"/>` : '';
  const pct = v => (v / W * 100).toFixed(2) + '%';
  return `<div class="dchw"><div class="dleg"><span class="lp">O que falta pagar</span>${p ? `<span class="lf">Se pagares ${eur0.format(m)}/mês</span>` : ''}</div>
    <div class="dcb"><svg class="dch" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
      <line x1="0" x2="${W}" y1="${Y(0)}" y2="${Y(0)}" class="z" vector-effect="non-scaling-stroke"/>
      <path d="${d}V${Y(0)}H0Z" class="a"/><path d="${d}" class="l" vector-effect="non-scaling-stroke"/>${fut}
      <line x1="${xNow}" x2="${xNow}" y1="${T}" y2="${H - B}" class="nw" vector-effect="non-scaling-stroke"/></svg>
      <span class="dyl" style="top:${(Y(x.total) / H * 100).toFixed(1)}%">${eur0.format(x.total)}</span>
      ${st.left > 0 ? `<span class="dyl now" style="top:${(Y(st.left) / H * 100).toFixed(1)}%;left:${pct(Math.min(xNow, W - 90))}">falta ${eur0.format(st.left)}</span>` : ''}</div>
    <div class="dax"><span style="left:0">${monthText(x.start + '-01')}</span>${p ? `<span style="left:${pct(xNow)}" class="c">hoje</span><span style="right:0" class="e">${p.txt}</span>` : '<span style="right:0">hoje</span>'}</div></div>`;
}
function drawDebts() {
  const L = [...S.debt].sort((a, b) => debtSt(b).left - debtSt(a).left);
  const tot = L.reduce((s, x) => s + debtSt(x).left, 0), all = L.reduce((s, x) => s + +x.total, 0), paid = all - tot;
  $('#dHero').innerHTML = L.length ? `<div><div class="lbl">Total em dívida</div><div class="big" style="font-size:clamp(34px,5vw,52px)">${eur.format(tot)}</div><div class="sub">${L.length} ${L.length === 1 ? 'dívida' : 'dívidas'} · já pagaste ${eur.format(paid)} de ${eur.format(all)}</div></div><div><div class="cbar"><i style="width:${all ? paid / all * 100 : 0}%" class="ok"></i></div><div class="cbt"><b>${Math.round(all ? paid / all * 100 : 0)}%</b> pago</div></div>`
    : '<div class="empty" style="grid-column:1/-1">Ainda não registaste dívidas. Carrega em <b>+ Dívida</b>.</div>';
  const yAgo = new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10);
  $('#dList').innerHTML = L.map(x => {
    const st = debtSt(x), last = st.ps.at(-1), y12 = st.ps.filter(p => p.d >= yAgo).reduce((s, p) => s + +p.v, 0), rate = y12 / 12;
    const eta = st.left <= 0 ? '<b class="pos">Paga ✓</b>' : rate > 0 ? (() => { const n = Math.ceil(st.left / rate), d = new Date(); d.setMonth(d.getMonth() + n); return `Ao ritmo do último ano (${eur0.format(rate)}/mês), acabas em <b>${MONTHS_LONG[d.getMonth()]} de ${d.getFullYear()}</b>.`; })() : 'Sem pagamentos no último ano.';
    return `<div class="card debt">
      <div class="dh"><div><h3>${esc(x.name)}</h3><span class="sub">${x.to ? esc(x.to) + ' · ' : ''}desde ${monthText(x.start + '-01')}</span></div><div class="r"><button type="button" class="link" data-debt-ed="${esc(x.id)}">Editar</button><button type="button" class="pri sm" data-pay-add="${esc(x.id)}">+ Pagamento</button></div></div>
      <div class="dnums"><div><span class="lbl">Falta pagar</span><b class="dleft">${eur.format(st.left)}</b></div><div><span class="lbl">Pago</span><b>${eur.format(st.paid)}</b></div><div><span class="lbl">Total</span><b>${eur.format(x.total)}</b></div></div>
      <div class="cbar"><i style="width:${st.p * 100}%" class="ok"></i></div>
      <p class="sub deta">${Math.round(st.p * 100)}% pago${last ? ` · último pagamento: ${eur.format(last.v)} em ${monthText(last.d)}` : ''}. ${eta}</p>
      ${st.left > 0 ? (() => {
        const mine = Math.round(rate), cur = simVal(x.id, st.left);
        const opts = [...new Set([mine, 250, 500, 1000, 2000].filter(v => v > 0 && v < st.left))].sort((a, b) => a - b);
        return `<div class="dsim"><div class="dsq"><label>Se pagares por mês<span class="money"><input type="number" min="1" step="50" inputmode="decimal" value="${cur}" data-sim="${esc(x.id)}" data-left="${st.left}"><i>€</i></span></label><p class="dsr" id="sim-${esc(x.id)}">${simOut(x, st.left, cur)}</p></div>
          <table class="dst"><thead><tr><th>Por mês</th><th>Acabas em</th><th class="n">Tempo</th></tr></thead><tbody>${opts.map(v => { const p = payoff(st.left, v); return `<tr class="${v === mine ? 'me' : ''}" data-simset="${esc(x.id)}|${v}"><td>${eur0.format(v)}${v === mine ? ' <span class="sub">· o teu ritmo</span>' : ''}</td><td>${p.txt}</td><td class="n">${monthsText(p.n)}</td></tr>`; }).join('')}</tbody></table></div>`;
      })() : ''}
      <div id="dch-${esc(x.id)}">${debtChart(x, st, simVal(x.id, st.left))}</div>
      <details class="dpays"><summary>${st.ps.length} ${st.ps.length === 1 ? 'pagamento' : 'pagamentos'}</summary><div class="itl">${st.ps.slice().reverse().map(p => `<div class="it" tabindex="0" data-pay="${esc(x.id)}|${esc(p.id)}"><span class="t"><b>${monthText(p.d)}</b><small>${new Date(p.d + 'T12:00').toLocaleDateString('pt-PT')}</small></span><span></span><span class="amt">${eur.format(p.v)}</span></div>`).join('')}</div></details>
    </div>`;
  }).join('');
}
let edDebt = null, edPay = null;
function openDebt(x) {
  edDebt = x; const f = $('#fDebt'); f.reset(); const e = f.elements;
  e.name.value = x?.name || ''; e.to.value = x?.to || ''; e.total.value = x?.total ?? ''; e.start.value = x?.start || today().slice(0, 7);
  $('#dDebtT').textContent = x ? x.name : 'Nova dívida'; $('#delDebt').hidden = !x; $('#dDebt').showModal();
}
function openPay(debt, p) {
  edDebt = debt; edPay = p; const f = $('#fPay'); f.reset();
  f.elements.v.value = p?.v ?? ''; f.elements.d.value = p?.d || today();
  $('#dPayT').textContent = 'Pagamento · ' + debt.name; $('#delPay').hidden = !p; $('#dPay').showModal(); f.elements.v.focus();
}
$('#addDebt').onclick = () => openDebt(null);
$('#fDebt').addEventListener('submit', e => {
  e.preventDefault(); const f = e.target.elements;
  save('debt', { pays: [], ...(edDebt || {}), id: edDebt?.id || uid(), name: f.name.value.trim(), to: f.to.value.trim(), total: +f.total.value, start: f.start.value, at: edDebt?.at || Date.now() });
  $('#dDebt').close();
});
$('#delDebt').onclick = () => { if (!edDebt || !confirm(`Apagar a dívida "${edDebt.name}" e todos os pagamentos?`)) return; remove('debt', edDebt.id); $('#dDebt').close(); };
$('#fPay').addEventListener('submit', e => {
  e.preventDefault(); const f = e.target.elements, pays = [...(edDebt.pays || [])], p = { id: edPay?.id || uid(), d: f.d.value, v: +f.v.value };
  const i = pays.findIndex(x => x.id === p.id); i < 0 ? pays.push(p) : pays[i] = p;
  save('debt', { ...edDebt, pays }); $('#dPay').close();
});
$('#delPay').onclick = () => { if (!edPay || !confirm('Apagar este pagamento?')) return; save('debt', { ...edDebt, pays: (edDebt.pays || []).filter(x => x.id !== edPay.id) }); $('#dPay').close(); };
document.addEventListener('click', e => {
  const a = e.target.closest('[data-pay-add],[data-debt-ed],[data-pay]'); if (!a) return;
  if (a.dataset.payAdd) return openPay(S.debt.find(x => x.id === a.dataset.payAdd), null);
  if (a.dataset.debtEd) return openDebt(S.debt.find(x => x.id === a.dataset.debtEd));
  const [di, pi] = a.dataset.pay.split('|'), d = S.debt.find(x => x.id === di); openPay(d, (d.pays || []).find(p => p.id === pi));
});
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('[data-pay]')) e.target.click(); });
// simulator: only updates the sentence, so the input keeps focus
document.addEventListener('input', e => {
  const i = e.target.closest('[data-sim]'); if (!i) return;
  try { localStorage.setItem(simKey(i.dataset.sim), +i.value || ''); } catch {}
  document.getElementById('sim-' + i.dataset.sim).innerHTML = simOut(null, +i.dataset.left, +i.value);
  const x = S.debt.find(d => d.id === i.dataset.sim), g = document.getElementById('dch-' + i.dataset.sim);
  if (x && g) g.innerHTML = debtChart(x, debtSt(x), +i.value);
});
document.addEventListener('click', e => {
  const r = e.target.closest('[data-simset]'); if (!r) return;
  const [id, v] = r.dataset.simset.split('|'), i = document.querySelector(`[data-sim="${CSS.escape(id)}"]`);
  i.value = v; i.dispatchEvent(new Event('input', { bubbles: true }));
});

/* category colours, shared by bars and pie: by value order; beyond 6, the 6th onwards is grey ("Outras") */
const CATCOL = ['#5b8cff', '#a78bfa', '#f59e0b', '#2dd4bf', '#f472b6', '#a3e635'];
const catCol = (i, n) => n > 6 && i >= 5 ? '#8b8b91' : CATCOL[i];

/* shared category pie chart (up to 6 slices; the rest is grouped as "Outras") */
// ring of the month's spending: every category in its own colour, total and daily average in the middle
function catRing(rows, tot, top, bot) {
  const R = 52, C = 2 * Math.PI * R, gap = rows.length > 1 ? 2.5 : 0; let off = 0;
  return `<div class="cring"><svg viewBox="0 0 132 132" width="176" height="176" role="img" aria-label="Despesas por categoria"><g transform="rotate(-90 66 66)">${rows.map(r => { const len = r.v / (tot || 1) * C, s = `<circle cx="66" cy="66" r="${R}" fill="none" style="stroke:${r.c === NOCAT ? 'var(--warn)' : catColor(r.c)}" stroke-width="17" stroke-dasharray="${Math.max(0.8, len - gap)} ${C}" stroke-dashoffset="${-off}"><title>${esc(r.c)} · ${Math.round(r.v / (tot || 1) * 100)}%</title></circle>`; off += len; return s; }).join('')}</g><text x="66" y="66" text-anchor="middle" class="dn1 cpt">${top}</text><text x="66" y="80" text-anchor="middle" class="dn2">${bot}</text></svg></div>`;
}
function pieHtml(rows, tot, top, bot, attr) {
  const COL = ['#5b8cff', '#a78bfa', '#f59e0b', '#2dd4bf', '#f472b6'];
  const cr = rows.length > 6 ? [...rows.slice(0, 5), { c: 'Outras', v: rows.slice(5).reduce((t, r) => t + r.v, 0), o: true }] : rows;
  const R = 52, C = 2 * Math.PI * R, gap = cr.length > 1 ? 3 : 0, col = (r, i) => r.o ? '#8b8b91' : CATCOL[i], pc = v => Math.round(v / (tot || 1) * 100) + '%'; let off = 0;
  return `<div class="cpie"><svg viewBox="0 0 132 132" width="150" height="150" role="img" aria-label="Distribuição por categoria"><g transform="rotate(-90 66 66)">${cr.map((r, i) => { const len = r.v / (tot || 1) * C, seg = `<circle cx="66" cy="66" r="${R}" fill="none" stroke="${col(r, i)}" stroke-width="12" stroke-dasharray="${Math.max(0.8, len - gap)} ${C}" stroke-dashoffset="${-off}"><title>${esc(r.c)} · ${pc(r.v)}</title></circle>`; off += len; return seg; }).join('')}</g><text x="66" y="65" text-anchor="middle" class="dn1 cpt">${top}</text><text x="66" y="80" text-anchor="middle" class="dn2">${bot}</text></svg><div class="cleg">${cr.map((r, i) => `<div ${r.o ? '' : attr(r)} style="--c:${col(r, i)}"><span class="ck">${r.s ? `<span class="lfull">${esc(r.c)}</span><span class="lsym">${esc(r.s)}</span>` : esc(r.c)}</span><span class="n">${eur.format(r.v)}<small>${pc(r.v)}</small></span></div>`).join('')}</div></div>`;
}

/* ---------- house build ---------- */
let cFilt = '';
function drawBuild() {
  const all = [...S.obra].sort((a, b) => b.date.localeCompare(a.date) || b.at - a.at);
  const tot = all.reduce((s, x) => s + +x.amount, 0), ym = today().slice(0, 7);
  const monthRows = all.filter(x => x.date.startsWith(ym)), monthSpent = monthRows.reduce((s, x) => s + +x.amount, 0);
  const first = all.at(-1)?.date.slice(0, 7);
  // months from the first expense to today
  const months = []; if (first) for (let m = first; m <= ym; m = nextYm(m)) months.push(m);
  const byM = {}; for (const x of all) { const k = x.date.slice(0, 7); byM[k] = (byM[k] || 0) + +x.amount; }
  const big = all.reduce((m, x) => (!m || +x.amount > +m.amount ? x : m), null);
  setBig($('#cTot'), eur.format(tot)); $('#cMes').textContent = eur.format(monthSpent); $('#cN').textContent = all.length;
  $('#cAvg').textContent = months.length ? eur.format(tot / months.length) : '—';
  $('#cSub').textContent = all.length ? 'Desde ' + monthText(first + '-01') + (big ? ' · maior despesa: ' + (big.desc || big.sub || '') + ' (' + eur.format(+big.amount) + ')' : '') : 'Ainda sem despesas registadas.';
  // columns: spending in each of the last 6 months
  const m6 = []; { const d = new Date(); for (let i = 5; i >= 0; i--) { const x = new Date(d.getFullYear(), d.getMonth() - i, 1); m6.push(x.getFullYear() + '-' + pad(x.getMonth() + 1)); } }
  const cmx = Math.max(1, ...m6.map(k => byM[k] || 0)), e0c = new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
  $('#cMonths').innerHTML = m6.map(k => { const v = byM[k] || 0; return `<div class="mcol${k === ym ? ' cur' : ''}" title="${esc(mName(k, true))}: ${eur.format(v)}"><div class="mbars">${v ? `<i class="exp" data-tip="${eur.format(v)}" style="height:${Math.max(2, v / cmx * 100)}%"></i>` : ''}</div><span class="mn">${esc(mName(k))}</span><span class="mb">${v ? eShort(v) : '—'}</span></div>`; }).join('');
  // budget (optional), stored in the build config
  const bud = +(S.cfg.find(c => c.id === 'casa')?.budget) || 0;
  if (bud) {
    const p = tot / bud, left = bud - tot;
    $('#cBud').innerHTML = `<div class="cbh"><span class="lbl">Orçamento da obra</span><button type="button" class="link" id="cBudE">alterar</button></div><div class="cbar"><i style="width:${Math.min(100, p * 100)}%" class="${p > 1 ? 'over' : p > 0.85 ? 'near' : ''}"></i></div><div class="cbt"><b>${Math.round(p * 100)}%</b> de ${eur0.format(bud)} · ${left >= 0 ? 'faltam ' + eur0.format(left) : '<span class="neg">passou ' + eur0.format(-left) + '</span>'}</div>`;
  } else $('#cBud').innerHTML = `<button type="button" class="link" id="cBudE">+ Definir um orçamento para a obra</button>`;
  // by category and by supplier
  const group = key => { const g = {}; for (const x of all) { const k = key(x); g[k] = (g[k] || { v: 0, n: 0 }); g[k].v += +x.amount; g[k].n++; } return Object.entries(g).map(([c, o]) => ({ c, ...o })).sort((a, b) => b.v - a.v); };
  const bars = (rows, filt) => { const vmax = Math.max(1, ...rows.map(r => r.v)); return rows.length ? rows.map(({ c, v, n }) => `<div class="brw${filt ? ' cpick' : ''}${filt && cFilt === c ? ' on' : ''}" ${filt ? `data-cfilt="${esc(c)}" tabindex="0" title="Ver só ${esc(c)}"` : ''}><span class="bn">${esc(c)}<small class="sub cnt">${n} ${n === 1 ? 'despesa' : 'despesas'}</small></span><span class="n">${eur.format(v)} <span class="sub">${Math.round(v / (tot || 1) * 100)}%</span></span><span class="trk"><i style="width:${v / vmax * 100}%"></i></span></div>`).join('') : '<div class="empty">Sem dados.</div>'; };
  const tv = (() => { try { return localStorage.getItem('carteira.cTypV') || 'bar'; } catch (e) { return 'bar'; } })();
  for (const bt of document.querySelectorAll('#cTypV button')) bt.setAttribute('aria-pressed', bt.dataset.v === tv);
  const trows = group(x => x.sub || 'Outros'), tmax = Math.max(1, ...trows.map(r => r.v)), tp = v => Math.round(v / (tot || 1) * 100) + '%';
  const tattr = c => `data-cfilt="${esc(c)}" tabindex="0" title="Ver só ${esc(c)}"`;
  if (!trows.length) $('#cTypes').innerHTML = '<div class="empty">Sem dados.</div>';
  else if (tv === 'pie') $('#cTypes').innerHTML = pieHtml(trows.map(r => ({ c: r.c, v: r.v })), tot, e0c.format(tot), 'no total', r => `class="crowp${cFilt === r.c ? ' on' : ''}" ${tattr(r.c)}`);
  else $('#cTypes').innerHTML = trows.map(({ c, v, n }, i) => `<div style="--c:${catCol(i, trows.length)}" class="crow2${cFilt === c ? ' on' : ''}" ${tattr(c)}><div class="ct"><span>${esc(c)}<small class="sub cnt">${n} ${n === 1 ? 'despesa' : 'despesas'}</small></span><span class="n">${eur.format(v)}<small>${tp(v)}</small></span></div><span class="cbar"><i style="width:${v / tmax * 100}%"></i></span></div>`).join('');
  // list grouped by month, with a category filter
  const cats = [...new Set(all.map(x => x.sub || 'Outros'))].sort();
  if (cFilt && !cats.includes(cFilt)) cFilt = '';
  $('#cFilt').innerHTML = '<option value="">Todas as categorias</option>' + cats.map(c => `<option${c === cFilt ? ' selected' : ''}>${esc(c)}</option>`).join('');
  $('#cFL').hidden = cats.length < 2; $('#cFL').classList.toggle('on', !!cFilt);
  $('#cFIc').innerHTML = svgIc(cFilt ? ICONS[catIcKey(cFilt)][2] : ICONS.tag[2]);
  const list = cFilt ? all.filter(x => (x.sub || 'Outros') === cFilt) : all;
  const gm = []; for (const x of list) { const k = x.date.slice(0, 7); if (gm.at(-1)?.k !== k) gm.push({ k, xs: [] }); gm.at(-1).xs.push(x); }
  $('#cList').innerHTML = list.length ? gm.map(g => `<div class="cgm"><div class="cgh"><span>${monthText(g.k + '-01')}</span><b>${eur.format(g.xs.reduce((s, x) => s + +x.amount, 0))}</b></div><div class="itl">${g.xs.map(x => `<div class="it" tabindex="0" data-casa="${esc(x.id)}"><span class="ic col" style="--c:${catColor(x.sub || 'Outros')}">${svgIc(ICONS[catIcKey(x.sub || 'Outros')][2])}</span><span class="t"><b>${esc(x.note || x.sub || 'Despesa')}</b><small>${[x.forn, x.sub || 'Outros', new Date(x.date + 'T12:00').toLocaleDateString('pt-PT', { day: 'numeric', month: 'short' }), x.doc].filter(Boolean).map(esc).join(' · ')}</small></span><span class="amt neg">−${eur.format(x.amount)}</span></div>`).join('')}</div></div>`).join('')
    : '<div class="empty">Ainda não há despesas da obra. Carrega em <b>+ Despesa</b>.</div>';
}
$('#cTypV').onclick = e => { const b = e.target.closest('[data-v]'); if (!b) return; try { localStorage.setItem('carteira.cTypV', b.dataset.v); } catch (x) {} drawBuild(); };
$('#cFilt').onchange = e => { cFilt = e.target.value; drawBuild(); };
document.addEventListener('click', e => { const r = e.target.closest('[data-cfilt]'); if (!r) return; cFilt = cFilt === r.dataset.cfilt ? '' : r.dataset.cfilt; drawBuild(); $('#cList').scrollIntoView({ behavior: 'smooth', block: 'nearest' }); });
let edBuild = null;
function openBuild(x) {
  edBuild = x; const f = $('#fCasa'); f.reset(); const e = f.elements;
  e.sub.innerHTML = BUILD_TYPES.map(t => `<option${t === (x?.sub || 'Outros') ? ' selected' : ''}>${esc(t)}</option>`).join('');
  if (x?.sub && !BUILD_TYPES.includes(x.sub)) e.sub.insertAdjacentHTML('afterbegin', `<option selected>${esc(x.sub)}</option>`);
  e.amount.value = x?.amount ?? ''; e.date.value = x?.date || today(); e.note.value = x?.note || ''; e.forn.value = x?.forn || '';
  $('#dCasaT').textContent = x ? (x.note || 'Despesa da obra') : 'Nova despesa da obra'; $('#delCasa').hidden = !x;
  $('#dCasa').showModal(); e.amount.focus();
}
$('#addCasa').onclick = () => openBuild(null);
$('#fCasa').addEventListener('submit', e => {
  e.preventDefault(); const f = e.target.elements;
  save('obra', { ...(edBuild || {}), id: edBuild?.id || uid(), obra: true, type: 'exp', cat: BUILD_CAT, sub: f.sub.value, amount: +f.amount.value, date: f.date.value, note: f.note.value.trim(), forn: f.forn.value.trim(), at: edBuild?.at || Date.now() });
  $('#dCasa').close();
});
$('#delCasa').onclick = () => { if (!edBuild || !confirm('Apagar esta despesa da obra?')) return; remove('obra', edBuild.id); $('#dCasa').close(); };
document.addEventListener('click', e => {
  const r = e.target.closest('[data-casa]'); if (r) return openBuild(S.obra.find(x => x.id === r.dataset.casa));
  if (e.target.id === 'cBudE') {
    const cur = +(S.cfg.find(c => c.id === 'casa')?.budget) || '';
    const v = prompt('Orçamento total da obra (€). Deixa vazio para tirar.', cur);
    if (v === null) return;
    const n = Math.max(0, +String(v).replace(/\s/g, '').replace(',', '.') || 0);
    save('cfg', { ...(S.cfg.find(c => c.id === 'casa') || {}), id: 'casa', budget: n });
  }
});
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('[data-casa]')) e.target.click(); });

/* ---------- asset chart (in the asset dialog) ---------- */
// 5-year history per symbol, cached on the device for 6 hours
const AR = [['1D', 'Dia', 0], ['1S', 'Semana', 0], ['1M', 'Mês', 31], ['6M', '6 meses', 183], ['1A', '1 ano', 366], ['5A', '5 anos', 1827], ['T', 'Máx', 0]];
const INTRA = { '1D': '1d', '1S': '5d' };
let aIntra = {}; const aIntraP = {};
async function loadIntra(h, r) {
  const k = h.symbol + '|' + r;
  if (aIntra[k] && Date.now() - aIntra[k].at < 5 * 60e3) return aIntra[k];
  // one request at a time per symbol and period
  const x = await (aIntraP[k] ||= api('/api/intraday?s=' + encodeURIComponent(h.symbol) + '&r=' + INTRA[r]).finally(() => delete aIntraP[k]));
  if (!x.t?.length) throw new Error('sem dados');
  return (aIntra[k] = { at: Date.now(), base: x.base, mk: x.mk, pts: x.t.map((t, i) => ({ d: new Date(t).toISOString(), v: x.p[i] })) });
}
let aZoom = null;
let aRange = (() => { try { return localStorage.getItem('carteira.aR') || '1A'; } catch { return '1A'; } })(), aCur = null, aSeries = null;
async function assetHist(sym) {
  const k = 'carteira.ah2.' + sym; try { localStorage.removeItem('carteira.ah.' + sym); } catch {}
  try { const c = JSON.parse(localStorage.getItem(k) || 'null'); if (c && Date.now() - c.at < 6 * 3600e3) return c.h; } catch {}
  const from = '2000-01-01';
  const r = await api('/api/history?s=' + encodeURIComponent(sym) + '&from=' + from);
  const x = r.hist?.[sym]; if (!x) throw new Error(r.errors?.[sym] || 'sem dados');
  try { localStorage.setItem(k, JSON.stringify({ at: Date.now(), h: x })); } catch {}
  return x;
}
async function assetChart(h) {
  aCur = h; aSeries = null; aZoom = null;
  const box = $('#aBox'); box.hidden = !(h && h.symbol);
  if (box.hidden) return;
  $('#aSum').innerHTML = `<span class="evv">${eur.format(h.price || 0)}</span>`; $('#aR').innerHTML = ''; $('#aLeg').textContent = '';
  $('#aEvo').innerHTML = '<p class="sub" style="padding:60px 0;text-align:center">A carregar o gráfico…</p>';
  loadIntra(h, '1D').then(() => { if (aCur === h) { setMarket(h); setIntraPct(h, '1D'); } }).catch(() => {});
  try {
    const x = await assetHist(h.symbol);
    if (aCur !== h) return;
    aSeries = x.d.map((d, k) => ({ d, v: x.p[k] }));
    // today's price, if newer than the last close
    if (h.price && aSeries.length && aSeries.at(-1).d < today()) aSeries.push({ d: today(), v: +h.price });
    drawAsset();
  } catch (e) { if (aCur === h) $('#aEvo').innerHTML = `<p class="sub" style="padding:40px 0;text-align:center">Gráfico indisponível (${esc(e.message)}).</p>`; }
}
async function drawAsset() {
  const h = aCur, all = aSeries; if (!h || !all?.length) return;
  const since = r => { const q = AR.find(a => a[0] === r); return q && q[2] ? new Date(Date.now() - q[2] * 864e5).toISOString().slice(0, 10) : ''; };
  const sl = r => { const s = since(r), k = s ? all.findIndex(p => p.d >= s) : 0; return k < 0 ? all.slice(-1) : all.slice(Math.max(0, k - 1)); };
  const ch = a => a.length > 1 && a[0].v ? a.at(-1).v / a[0].v - 1 : null;
  const avail = AR.filter(([r]) => INTRA[r] || r === 'T' || all[0].d < since(r));
  if (!avail.some(a => a[0] === aRange)) aRange = 'T';
  $('#aR').innerHTML = avail.map(([r, lab]) => { const v = INTRA[r] ? intraCh(h, r) : ch(sl(r)); return `<button type="button" data-r="${r}" aria-pressed="${!aZoom && r === aRange}"><span class="lf">${lab}</span><span class="ls">${r === 'T' ? 'Máx' : r}</span><small class="${v > 0.00005 ? 'pos' : v < -0.00005 ? 'neg' : ''}">${v == null ? '—' : pct.format(v)}</small></button>`; }).join('');
  // the day and week changes load in the background, so they show without a click
  for (const r of Object.keys(INTRA)) if (!aIntra[h.symbol + '|' + r]) loadIntra(h, r).then(() => { if (aCur === h) setIntraPct(h, r); }).catch(() => {});
  setMarket(h);
  if (INTRA[aRange]) return drawIntra(h);
  const avg = +h.avg || 0, pts = (aZoom ? all.filter(p => p.d >= aZoom[0] && p.d <= aZoom[1]) : sl(aRange)).map(p => ({ ...p, i: avg || p.v, r: 0 })), a = pts[0], z = pts.at(-1);
  const sum = p => { const e = p.v - a.v; return `<span class="evv">${eur.format(p.v)}</span>${chg(e, a.v ? e / a.v : 0, true)}<span class="sub">${p === z ? (aZoom ? dLong(a.d) + ' – ' + dLong(z.d) : AR.find(q => q[0] === aRange)[1] === 'Máx' ? 'desde ' + dLong(a.d) : 'em ' + AR.find(q => q[0] === aRange)[1].toLowerCase()) : dLong(p.d)}</span>`; };
  $('#aSum').innerHTML = sum(z);
  $('#aEvo').classList.toggle('dn', z.v < a.v);
  evo.drawChart($('#aEvo'), pts, { refLabel: avg ? 'Preço médio' : '', money: v => eur.format(v), moneyShort: v => Math.abs(v - Math.round(v)) < 1e-6 ? eur0.format(v) : eur.format(v), dateLong: dLong,
    dateShort: d => { const M = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'][+d.slice(5, 7) - 1]; return aRange === '1M' ? +d.slice(8) + ' ' + M : M + ' ' + d.slice(2, 4); },
    onHover: p => { $('#aSum').innerHTML = sum(p || z); },
    onRange: (p, q) => { $('#aSum').innerHTML = p ? aRangeSum(p, q, dLong(p.d) + ' – ' + dLong(q.d)) : sum(z); },
    onZoom: (d0, d1) => { aZoom = [d0, d1]; drawAsset(); } });
  $('#aLeg').innerHTML = avg && h.qty > 0 ? `${all.at(-1).v >= avg ? 'Estás a ganhar' : 'Estás a perder'} ${pct.format(Math.abs(all.at(-1).v / avg - 1))} por unidade face ao teu preço médio.` : '';
}
// already known change for an intraday period (only once loaded)
function intraCh(h, r) { const x = aIntra[h.symbol + '|' + r]; if (!x) return null; const b = x.base || x.pts[0].v; return b ? x.pts.at(-1).v / b - 1 : null; }
const tHM = d => new Date(d).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' });
const tDH = d => new Date(d).toLocaleString('pt-PT', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
// market open or closed, from today's session hours
function setMarket(h) {
  const el = document.getElementById('mkt'), m = aIntra[h.symbol + '|1D']?.mk; if (!el || !m) return;
  const now = Date.now(), open = m.c || (m.s && m.e && now >= m.s && now < m.e);
  el.className = 'mkt' + (open ? ' on' : '');
  el.textContent = m.c ? 'Mercado aberto 24 h' : open ? 'Bolsa aberta · fecha às ' + tHM(m.e) : m.s && now < m.s ? 'Bolsa fechada · abre às ' + tHM(m.s) : 'Bolsa fechada';
}
function setIntraPct(h, r) {
  if (r === '1D') setMarket(h);
  const small = document.querySelector(`#aR [data-r="${r}"] small`), v = intraCh(h, r);
  if (small && v != null) { small.textContent = pct.format(v); small.className = v > 0.00005 ? 'pos' : v < -0.00005 ? 'neg' : ''; }
}
async function drawIntra(h) {
  const r = aRange;
  $('#aEvo').innerHTML = '<p class="sub" style="padding:60px 0;text-align:center">A carregar…</p>';
  // the buttons stay visible while loading
  for (const b of document.querySelectorAll('#aR button')) b.setAttribute('aria-pressed', !aZoom && b.dataset.r === r);
  let x; try { x = await loadIntra(h, r); } catch (e) { if (aCur === h && aRange === r) $('#aEvo').innerHTML = `<p class="sub" style="padding:40px 0;text-align:center">Sem dados ${r === '1D' ? 'de hoje' : 'desta semana'} (${esc(e.message)}).</p>`; return; }
  if (aCur !== h || aRange !== r) return;
  setIntraPct(h, r);
  const base0 = x.base || x.pts[0].v, src = aZoom ? x.pts.filter(p => p.d >= aZoom[0] && p.d <= aZoom[1]) : x.pts, base = aZoom ? src[0].v : base0, pts = src.map(p => ({ ...p, i: base0, r: 0 })), z = pts.at(-1);
  const day = new Date(z.d).toLocaleDateString('pt-PT', { day: 'numeric', month: 'long' });
  const sum = p => { const e = p.v - base; return `<span class="evv">${eur.format(p.v)}</span>${chg(e, base ? e / base : 0, true)}<span class="sub">${p === z ? (aZoom ? (r === '1D' ? tHM(pts[0].d) + ' – ' + tHM(z.d) : tDH(pts[0].d) + ' – ' + tDH(z.d)) : r === '1D' ? 'hoje · ' + day : 'nos últimos 5 dias') : (r === '1D' ? tHM(p.d) : tDH(p.d))}</span>`; };
  $('#aSum').innerHTML = sum(z);
  $('#aEvo').classList.toggle('dn', z.v < base);
  evo.drawChart($('#aEvo'), pts, { refLabel: r === '1D' ? 'Fecho de ontem' : 'Início da semana', money: v => eur.format(v), moneyShort: v => Math.abs(v - Math.round(v)) < 1e-6 ? eur0.format(v) : eur.format(v), dateLong: r === '1D' ? tHM : tDH,
    dateShort: d => r === '1D' ? tHM(d) : new Date(d).toLocaleDateString('pt-PT', { weekday: 'short' }), onHover: p => { $('#aSum').innerHTML = sum(p || z); },
    onRange: (p, q) => { const f = r === '1D' ? tHM : tDH; $('#aSum').innerHTML = p ? aRangeSum(p, q, f(p.d) + ' – ' + f(q.d)) : sum(z); },
    onZoom: (d0, d1) => { aZoom = [d0, d1]; drawAsset(); } });
  $('#aLeg').innerHTML = '';
}
// change between two points picked on the chart
const aRangeSum = (a, z, lab) => { const e = z.v - a.v; return `<span class="evv">${eur.format(z.v)}</span>${chg(e, a.v ? e / a.v : 0, true)}<span class="sub">${lab}</span>`; };
// double-click on the chart leaves zoom (as does picking a period)
$('#aEvo').addEventListener('dblclick', () => { if (aZoom) { aZoom = null; drawAsset(); } });
$('#aR').onclick = e => { const b = e.target.closest('[data-r]'); if (!b) return; aZoom = null; aRange = b.dataset.r; try { localStorage.setItem('carteira.aR', aRange); } catch {} drawAsset(); };

/* ---------- portfolio evolution ---------- */
let hist = null, histKey = '', histBusy = false, evZoom = null;
let evRange = (() => { try { return localStorage.getItem('carteira.evR') || '1A'; } catch (e) { return '1A'; } })();
const eur0 = new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
const mShort = v => eur0.format(v);
const dLong = d => new Date(d + 'T12:00').toLocaleDateString('pt-PT', { day: 'numeric', month: 'long', year: 'numeric' });
// which symbols and start date the history must cover; it changes when an asset is added
const histNeed = () => {
  const syms = [...new Set(S.inv.filter(h => h.symbol && evo.everHeld(h)).map(h => h.symbol))].sort();
  const from = S.inv.flatMap(h => (h.buys || []).map(b => b.d)).sort()[0] || new Date(Date.now() - 400 * 864e5).toISOString().slice(0, 10);
  return { syms, from, key: syms.join(',') + '|' + from };
};
async function loadHist(force) {
  const { syms, from, key } = histNeed();
  if (!syms.length || histBusy) return;
  // cached on the device for 6 hours
  try { const c = JSON.parse(localStorage.getItem('carteira.hist') || 'null'); if (!force && c && c.key === key && Date.now() - c.at < 6 * 3600e3) { hist = c.h; histKey = key; drawEvo(); return; } } catch (e) {}
  histBusy = true; histKey = key; // set before fetching, so a failure is not retried on every redraw
  try {
    const r = await api('/api/history?s=' + encodeURIComponent(syms.join(',')) + '&from=' + from);
    hist = r.hist; histKey = key;
    try { localStorage.setItem('carteira.hist', JSON.stringify({ key, at: Date.now(), h: hist })); } catch (e) {}
  } catch (e) { if (!hist) $('#evo').innerHTML = `<p class="sub" style="padding:40px 0;text-align:center">Histórico indisponível (${esc(e.message)}).</p>`; }
  finally { histBusy = false; }
  drawEvo();
}
// legend; hovering the chart shows that day's values
const pNow = () => S.inv.reduce((s, h) => s + h.qty * h.price, 0);
function legend(p) {
  const gn = p ? p.v - p.i + p.r : 0;
  $('#evLeg').innerHTML = p
    ? `<span class="lv">Valor <b>${eur.format(p.v)}</b></span><span class="li">Investido <b>${eur.format(p.i)}</b></span><span>Ganho <b class="${gn > 0.004 ? 'pos' : gn < -0.004 ? 'neg' : ''}">${sgn(gn)}</b></span>`
    : '';
}
function drawEvo() {
  const card = $('.evo'); if (!card) return;
  card.hidden = !S.inv.some(evo.everHeld);
  if (!card.hidden && histNeed().key !== histKey) loadHist();
  if (card.hidden || !hist) return;
  const all = evo.buildSeries(S.inv, hist);
  const zoomed = !!evZoom;
  // periods: only those that fit the history are shown (Max is always there)
  const PER = [['1D', 'Dia', 0, 'hoje'], ['1S', 'Semana', 7, 'na última semana'], ['1M', 'Mês', 31, 'no último mês'], ['3M', '3 meses', 92, 'nos últimos 3 meses'], ['6M', '6 meses', 183, 'nos últimos 6 meses'], ['YTD', 'Este ano', 0, 'desde o início do ano'], ['1A', '1 ano', 366, 'no último ano'], ['3A', '3 anos', 1096, 'nos últimos 3 anos'], ['5A', '5 anos', 1827, 'nos últimos 5 anos'], ['T', 'Máx.', 0, 'desde o início']];
  const sinceOf = r => { const q = PER.find(x => x[0] === r); return r === 'YTD' ? new Date().getFullYear() + '-01-01' : q && q[2] ? new Date(Date.now() - q[2] * 864e5).toISOString().slice(0, 10) : ''; };
  const slice = r => { const s = sinceOf(r), k = s ? all.findIndex(p => p.d >= s) : 0; return k < 0 ? all.slice(-1) : all.slice(Math.max(0, k - 1)); };
  const perf = a => { if (a.length < 2) return null; const x = a[0], z = a.at(-1), e = (z.v - x.v) - (z.i - x.i) + (z.r - x.r), b = x.v + (z.i - x.i); return b ? e / b : 0; };
  const avail = PER.filter(q => q[0] === 'T' || q[0] === '1D' || !sinceOf(q[0]) || (all[0] && all[0].d < sinceOf(q[0])));
  if (!avail.some(q => q[0] === evRange)) evRange = 'T';
  const pd = port();
  $('#evR').innerHTML = avail.map(([r, lab]) => { const v = r === '1D' ? (pd.hasDay ? pd.dp : null) : perf(slice(r)); return `<button type="button" data-r="${r}" title="${lab}"><span class="lf">${lab}</span><span class="ls">${r === 'T' ? 'Máx' : r}</span><small class="${v > 0.00005 ? 'pos' : v < -0.00005 ? 'neg' : ''}">${v == null ? '—' : pct.format(v)}</small></button>`; }).join('');
  const cut = (PER.find(q => q[0] === evRange) || [])[2] || (evRange === 'YTD' ? 366 : 0);
  const since = sinceOf(evRange);
  // starts at the last close before the period (for YTD, the 31 December close)
  const k0 = since ? all.findIndex(p => p.d >= since) : 0;
  const pts = zoomed ? all.filter(p => p.d >= evZoom[0] && p.d <= evZoom[1]) : k0 < 0 ? all.slice(-1) : all.slice(Math.max(0, k0 - 1));
  for (const b of document.querySelectorAll('#evR button')) b.setAttribute('aria-pressed', !zoomed && b.dataset.r === evRange);
  if (evRange === '1D' && !zoomed) return drawEvoDay();
  // gain over the period: change in value minus money added meanwhile
  const sum = p0 => {
    const a = pts[0], z = p0 || pts.at(-1); if (!a || !z) return '';
    const e = (z.v - a.v) - (z.i - a.i) + (z.r - a.r), base = a.v + (z.i - a.i);
    return `<span class="evv">${eur.format(z.v)}</span>${chg(e, base ? e / base : 0, true)}<span class="sub">${p0 ? dLong(p0.d) : zoomed ? dLong(evZoom[0]) + ' – ' + dLong(evZoom[1]) : (PER.find(q => q[0] === evRange) || [])[3]}</span>`;
  };
  $('#evSum').innerHTML = sum();
  const rangeEvo = (a, z) => { if (!a) { $('#evSum').innerHTML = sum(); return; } const e = (z.v - a.v) - (z.i - a.i) + (z.r - a.r), b = a.v + (z.i - a.i); $('#evSum').innerHTML = `<span class="evv">${eur.format(z.v)}</span>${chg(e, b ? e / b : 0, true)}<span class="sub">${dLong(a.d)} – ${dLong(z.d)}</span>`; };
  { const a = pts[0], z = pts.at(-1), e = a && z ? (z.v - a.v) - (z.i - a.i) + (z.r - a.r) : 0; $('#evo').classList.add('day'); $('#evo').classList.toggle('dn', e < 0); }
  evo.drawChart($('#evo'), pts, { refLabel: 'Investido', onRange: rangeEvo, money: v => eur.format(v), moneyShort: mShort, dateLong: dLong, dateShort: d => { const M = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'][+d.slice(5, 7) - 1]; return (cut && cut < 200 && evRange !== 'YTD') || (evRange === 'YTD' && new Date().getMonth() < 6) || (zoomed && Date.parse(evZoom[1]) - Date.parse(evZoom[0]) < 200 * 864e5) || evRange === 'YTD' ? +d.slice(8) + ' ' + M : M + ' ' + d.slice(2, 4); }, onHover: p => { $('#evSum').innerHTML = sum(p); legend(p); setBig($('#pVal'), eur.format(p ? p.v : pNow())); }, onZoom: (a, b) => { evZoom = [a, b]; drawEvo(); } });
  legend(null);
  const miss = evo.missingInfo(S.inv), errs = S.inv.filter(h => h.qty > 0 && h.symbol && !hist[h.symbol]);
  $('#evNote').textContent = [
    miss.length ? 'Estimativa: faltam as datas de compra de ' + miss.map(m => `${qtyF.format(+m.est.q.toFixed(4))} ${m.h.symbol || m.h.name}`).join(', ') + ' (contadas como compradas no início do gráfico).' : '',
    errs.length ? 'Sem histórico de preços para ' + errs.map(h => h.symbol).join(', ') + '.' : '',
  ].filter(Boolean).join(' ');
}
// portfolio through the day: sum of quantity × price per asset, every 5 minutes
// (each asset uses its last known price; before the day's first quote, yesterday's close)
async function drawEvoDay() {
  const held = S.inv.filter(h => h.qty > 0 && h.symbol && h.auto !== false), fixed = S.inv.filter(h => h.qty > 0 && !(h.symbol && h.auto !== false));
  $('#evo').innerHTML = '<p class="sub" style="padding:60px 0;text-align:center">A carregar o dia…</p>'; $('#evSum').innerHTML = ''; legend(null);
  const got = await Promise.all(held.map(h => loadIntra(h, '1D').then(x => ({ h, x })).catch(() => ({ h, x: null }))));
  if (evRange !== '1D') return;
  const ok = got.filter(g => g.x?.pts.length);
  if (!ok.length) { $('#evo').innerHTML = '<p class="sub" style="padding:40px 0;text-align:center">Ainda não há cotações de hoje.</p>'; return; }
  const extra = fixed.reduce((s, h) => s + h.qty * h.price, 0) + got.filter(g => !g.x?.pts.length).reduce((s, g) => s + g.h.qty * g.h.price, 0);
  const ser = ok.map(({ h, x }) => ({ q: h.qty, base: x.base || x.pts[0].v, t: x.pts.map(p => Date.parse(p.d)), v: x.pts.map(p => p.v) }));
  const t0 = Math.min(...ser.map(a => a.t[0])), t1 = Math.max(...ser.map(a => a.t.at(-1))), step = 5 * 60e3;
  const base = extra + ser.reduce((s, a) => s + a.q * a.base, 0), pts = [], k = ser.map(() => -1);
  for (let t = t0 - (t0 % step); t <= t1; t += step) {
    let v = extra;
    ser.forEach((a, j) => { while (k[j] + 1 < a.t.length && a.t[k[j] + 1] <= t + step - 1) k[j]++; v += a.q * (k[j] < 0 ? a.base : a.v[k[j]]); });
    pts.push({ d: new Date(t).toISOString(), v: +v.toFixed(2), i: base, r: 0 });
  }
  const z = pts.at(-1);
  const sum = p => { const e = p.v - base; return `<span class="evv">${eur.format(p.v)}</span>${chg(e, base ? e / base : 0, true)}<span class="sub">${p === z ? 'hoje' : 'às ' + tHM(p.d)}</span>`; };
  $('#evSum').innerHTML = sum(z);
  $('#evo').classList.toggle('dn', z.v < base); $('#evo').classList.add('day');
  evo.drawChart($('#evo'), pts, { refLabel: 'Fecho de ontem', money: v => eur.format(v), moneyShort: mShort, dateLong: tHM, dateShort: tHM,
    onRange: (a, q) => { $('#evSum').innerHTML = a ? aRangeSum(a, q, tHM(a.d) + ' – ' + tHM(q.d)) : sum(z); },
    onHover: p => { $('#evSum').innerHTML = sum(p || z); setBig($('#pVal'), eur.format(p ? p.v : pNow())); $('#evLeg').innerHTML = ''; } });
  $('#evNote').textContent = ok.length < held.length ? 'Sem cotações de hoje para ' + got.filter(g => !g.x?.pts.length).map(g => g.h.symbol).join(', ') + ' (contado ao último preço).' : '';
}
$('#evo').addEventListener('dblclick', () => { if (evZoom) { evZoom = null; drawEvo(); } });
$('#evR').onclick = e => { const b = e.target.closest('[data-r]'); if (!b) return; evZoom = null; evRange = b.dataset.r; try { localStorage.setItem('carteira.evR', evRange); } catch (x) {} drawEvo(); };
// charts are drawn at the card's width: redraw when it changes (opening the tab, rotating the screen)
let evT; const lastW = new WeakMap();
const ro = new ResizeObserver(es => { if (es.some(e => e.contentRect.width > 0 && Math.abs((lastW.get(e.target) || 0) - e.contentRect.width) > 2)) { for (const e of es) lastW.set(e.target, e.contentRect.width); clearTimeout(evT); evT = setTimeout(() => { drawEvo(); }, 60); } });
ro.observe($('#evo'));

/* ---------- privacy mode ---------- */
function setPriv(on) {
  document.body.classList.toggle('priv', on); $('#priv').setAttribute('aria-pressed', on);
  $('#priv').title = $('#priv').ariaLabel = on ? 'Mostrar valores' : 'Esconder valores';
  try { localStorage.setItem('carteira.priv', on ? '1' : ''); } catch (e) {}
}
$('#priv').onclick = () => setPriv(!document.body.classList.contains('priv'));
try { setPriv(!!localStorage.getItem('carteira.priv')); } catch (e) {}
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('[data-tx],[data-inv]')) pick(e); });

/* ---------- backup ---------- */
$('#exp').onclick = () => {
  const blob = new Blob([JSON.stringify({ app: 'carteira', v: 1, at: new Date().toISOString(), tx: allTx(), inv: S.inv, rec: S.rec, cfg: S.cfg, debt: S.debt }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `pennora-${today()}.json`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
function withPassword(title, text, label, action) {
  $('#dPwT').textContent = title; $('#dPwX').textContent = text; $('#pwGo').textContent = label;
  $('#pwUser').value = $('#who').textContent; $('#pw2').value = ''; $('#pwErr').textContent = ''; $('#dPw').showModal(); $('#pw2').focus();
  $('#fPw').onsubmit = async e => {
    e.preventDefault(); const b = $('#pwGo'); b.disabled = true; $('#pwErr').textContent = '';
    try { await action($('#pw2').value); $('#dPw').close(); }
    catch (err) { $('#pwErr').textContent = err.message; $('#pw2').select(); }
    finally { b.disabled = false; }
  };
}
async function importData(d) {
  if (!Array.isArray(d?.tx) || !Array.isArray(d?.inv)) throw new Error('não é uma cópia da Pennora');
  withPassword('Repor cópia', `Os dados atuais são substituídos por ${d.tx.filter(x => !isBuild(x)).length} movimentos, ${d.tx.filter(isBuild).length} despesas da obra e ${d.inv.length} ativos, em todos os dispositivos.`, 'Repor', async pw => {
    await sync.replace({ tx: d.tx, inv: d.inv, rec: d.rec || [], cfg: d.cfg || [], debt: d.debt || [] }, pw);
    toast('Cópia reposta.');
  });
  return true;
}
$('#imp').onchange = async e => {
  const file = e.target.files[0]; e.target.value = ''; if (!file) return;
  try { await importData(JSON.parse(await file.text())); } catch (err) { toast('Não importou: ' + err.message); }
};
/* ---------- bank statement ---------- */
let bankList = [];
const typeOpts = t => [['exp', 'Despesa'], ['inc', 'Receita'], ['inv', 'Investimento']].map(([v, l]) => `<option value="${v}"${v === t ? ' selected' : ''}>${l}</option>`).join('');
$('#bank').onchange = async e => {
  const file = e.target.files[0]; e.target.value = ''; if (!file) return;
  try { reviewBank(await bank.readStatement(file)); } catch (err) { toast('Não consegui ler o extrato: ' + err.message); }
};
// bank movements the user deleted or left out: the bank keeps returning them, so they must not come back
const bankSkip = () => S.cfg.find(c => c.id === 'bankskip')?.ids || [];
const skipBank = ids => ids.length ? save('cfg', { id: 'bankskip', ids: [...new Set([...bankSkip(), ...ids])].slice(-1000) }) : null;
const txRules = () => S.cfg.find(c => c.id === 'rules')?.list || [];
// shows the review dialog (statement or bank link); returns the new movements. quiet: only returns them
function reviewBank(rows, { quiet = false, fromBank = false, title = 'Importar extrato' } = {}) {
  {
    // learn from what is already categorised (including earlier imports)
    const learned = new Map();
    // (movements covered by one of the user's rules teach nothing: the rule only holds for that amount or date)
    const rules = txRules(), ruled = x => bank.ruleFor({ desc: x.bank, date: x.date, amount: tOf(x) === 'inc' ? x.amount : -x.amount }, rules);
    for (const x of [...S.tx].sort((a, b) => a.at - b.at)) if (x.bank && x.cat && !ruled(x)) learned.set(bank.learnKey(x.bank), { type: tOf(x), cat: x.cat });
    const have = new Set(S.tx.map(x => x.id)), skip = new Set(bankSkip()), seen = {};
    for (const t in extraCats) extraCats[t] = [];
    bankList = rows.map(r => {
      const k = r.date + '|' + r.amount + '|' + r.desc; seen[k] = (seen[k] || 0) + 1;
      const id = r.ref ? 'eb-' + r.date.replace(/-/g, '') + '-' + bank.bankId({ date: r.date, amount: 0, desc: r.ref }, 0).split('-').pop() : bank.bankId(r, seen[k]);
      // from the bank: if a movement with the same date and amount already exists, assume it is the same one
      const same = fromBank && S.tx.some(x => x.date === r.date && Math.abs(x.amount - Math.abs(r.amount)) < 0.005 && (r.amount > 0) === (x.type === 'inc'));
      return { ...r, id, fromBank, dup: have.has(id) || same || (fromBank && skip.has(id)), ...bank.categorize(r, learned, rules) };
    }).sort((a, b) => b.date.localeCompare(a.date));
    const fresh = bankList.filter(r => !r.dup);
    const dups = bankList.length - fresh.length, unk = fresh.filter(r => !r.cat).length;
    if (!fresh.length) { if (!quiet) toast(bankList.length ? `Nada de novo: os ${bankList.length} movimentos já estão na app.` : 'Sem movimentos novos.'); return fresh; }
    if (quiet) return fresh;
    $('#dBank h2').textContent = title;
    $('#bankInfo').textContent = `${fresh.length} movimentos novos${dups ? `, ${dups} já existiam e ficam de fora` : ''}.${unk ? ` ⚠ ${unk} com categoria por preencher: escolhe agora ou mais tarde.` : ''} Confirma o tipo e a categoria; a app lembra-se das tuas correções.`;
    $('#bankRows').innerHTML = fresh.map(r => `<div class="brow${r.cat ? '' : ' nocat'}" data-id="${esc(r.id)}"><input type="checkbox" checked aria-label="Importar"><span class="bd">${esc(dShort(r.date))}</span><span class="bt" title="${esc(r.desc)}">${esc(bank.niceDesc(r.desc))}</span><span class="ba ${r.amount > 0 ? 'pos' : r.type === 'inv' ? 'inv' : ''}">${r.amount > 0 ? '+' : '−'}${eur.format(Math.abs(r.amount))}</span><select class="bty" aria-label="Tipo">${typeOpts(r.type)}</select><select class="bca" aria-label="Categoria" data-icons="cat">${catOptions(r.type, r.cat)}</select></div>`).join('');
    $('#bankAll').checked = true; bankGoTxt();
    $('#dBank').showModal();
    return fresh;
  }
}
const bankGoTxt = () => { const n = document.querySelectorAll('#bankRows .brow > input[type=checkbox]:checked').length; $('#bankGo').textContent = n ? `Importar ${n}` : 'Importar'; $('#bankGo').disabled = !n; };
$('#bankRows').addEventListener('change', e => {
  const row = e.target.closest('.brow');
  if (row && e.target.matches('.bty')) { row.querySelector('.bca').innerHTML = catOptions(e.target.value); row.querySelector('.ba').classList.toggle('inv', e.target.value === 'inv'); }
  if (row && e.target.matches('.bca') && e.target.value === '__new') {
    const name = (prompt('Nome da nova categoria') || '').trim(), sel = e.target, type = row.querySelector('.bty').value;
    if (name) {
      if (!catsFor(type).includes(name)) extraCats[type].push(name);
      // rebuild the list for every row of this type, keeping each row's current choice
      for (const r of document.querySelectorAll('#bankRows .brow')) {
        if (r.querySelector('.bty').value !== type) continue;
        const s2 = r.querySelector('.bca'), cur = r === row ? name : s2.value;
        s2.innerHTML = catOptions(type, cur === '__new' ? '' : cur);
      }
    } else sel.selectedIndex = 0;
  }
  // choosing a category on one row fills the other blank rows with the same description
  if (row && e.target.matches('.bca') && e.target.value && e.target.value !== '__new') {
    const by = new Map(bankList.map(r => [r.id, r])), key = bank.learnKey(by.get(row.dataset.id)?.desc || ''), type = row.querySelector('.bty').value;
    for (const r of document.querySelectorAll('#bankRows .brow.nocat')) {
      if (r === row || r.querySelector('.bty').value !== type || bank.learnKey(by.get(r.dataset.id)?.desc || '') !== key) continue;
      r.querySelector('.bca').innerHTML = catOptions(type, e.target.value); r.classList.remove('nocat');
    }
  }
  if (row) row.classList.toggle('nocat', !row.querySelector('.bca').value || row.querySelector('.bca').value === '__new');
  bankGoTxt();
});
$('#bankAll').onchange = e => { for (const c of document.querySelectorAll('#bankRows .brow > input[type=checkbox]')) c.checked = e.target.checked; bankGoTxt(); };
async function importTx(out) {
  for (const t of out) { S.tx.push(t); await db.put('tx', t); await db.queue({ op: 'put', store: 'tx', id: t.id, data: t }); }
  render();
  const n = out.length, bankOut = out.filter(t => t.src === 'banco').map(t => t.id);
  toast((n === 1 ? '1 movimento importado.' : n + ' movimentos importados.') + (out.some(t => !t.cat) ? ' Os que estão por categorizar ficam assinalados.' : ''), async () => { await skipBank(bankOut); for (const t of out) await remove('tx', t.id); });
  await sync.flush(); sync.flush();
}
$('#fBank').addEventListener('submit', async e => {
  e.preventDefault();
  const by = new Map(bankList.map(r => [r.id, r])), out = [], left = [];
  for (const row of document.querySelectorAll('#bankRows .brow')) {
    const r = by.get(row.dataset.id);
    if (!row.querySelector('input[type=checkbox]').checked) { if (r.fromBank) left.push(r.id); continue; }
    out.push({ id: r.id, type: row.querySelector('.bty').value, amount: Math.abs(r.amount), date: r.date, cat: row.querySelector('.bca').value === '__new' ? '' : row.querySelector('.bca').value, note: bank.niceDesc(r.desc), bank: r.desc, ...(r.fromBank ? { src: 'banco' } : {}), at: Date.now() });
  }
  $('#dBank').close();
  if (out.some(t => t.src === 'banco')) { bkRows = null; bkPaint(); }
  try {
    for (const t in extraCats) if (extraCats[t].some(c => out.some(x => x.cat === c))) setMyCats(t, catsFor(t));
    for (const t in extraCats) extraCats[t] = [];
    await skipBank(left);
    await importTx(out);
  } catch (err) { toast('Não importou: ' + err.message); }
});

/* ---------- bank link (Enable Banking, read-only) ---------- */
let bk = null, bkRows = null;
const bkDays = d => Math.ceil((Date.parse(d) - Date.now()) / 864e5);
function bkPaint() {
  const box = $('#bkBox'); box.hidden = !bk?.ready; if (box.hidden) return;
  const left = bk.validUntil ? bkDays(bk.validUntil) : null, exp = left !== null && left <= 0;
  $('#bkSt').innerHTML = !bk.linked ? 'Liga o ActivoBank para trazer os movimentos sem descarregar extratos. Só leitura: a app não consegue mexer no dinheiro.'
    : `<b>${esc(bk.bank)}</b> · ${bk.accounts.map(a => esc(a.iban || a.name)).join(', ')}${bk.lastSync ? ' · lido ' + esc(new Date(bk.lastSync).toLocaleString('pt-PT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })) : ''}`
      + (exp ? ' · <span class="neg">autorização expirada</span>' : left !== null && left <= 14 ? ` · <span class="neg">a autorização expira em ${left} dia${left === 1 ? '' : 's'}</span>` : '');
  $('#bkLink').textContent = !bk.linked ? 'Ligar banco' : 'Renovar autorização';
  $('#bkLink').hidden = bk.linked && !exp && left !== null && left > 14;
  $('#bkSync').hidden = $('#bkOff').hidden = !bk.linked;
  $('#bkSync').disabled = exp;
  $('#bkSync').textContent = bkRows ? `Rever ${bkRows} novo${bkRows === 1 ? '' : 's'} do banco` : 'Sincronizar banco';
  $('#bkSync').classList.toggle('pri', !!bkRows);
}
async function bkLoad() { try { bk = await sync.call('/api/banco'); } catch { bk = null; } bkPaint(); }
async function bkFetch(quiet) {
  const b = $('#bkSync'); b.disabled = true; if (!quiet) b.textContent = 'A ler o banco…';
  try {
    const r = await sync.call('/api/banco/movimentos', { method: 'POST', body: '{}' });
    if (bk) bk.lastSync = r.lastSync; const fresh = reviewBank(r.rows, { quiet, fromBank: true, title: 'Movimentos do banco' });
    // the first import is always reviewed by the user; from then on new movements come in on their own
    if (quiet && fresh.length && S.tx.some(x => x.src === 'banco')) {
      bkRows = null;
      await importTx(fresh.map(r => ({ id: r.id, type: r.type, amount: Math.abs(r.amount), date: r.date, cat: r.cat || '', note: bank.niceDesc(r.desc), bank: r.desc, src: 'banco', at: Date.now() })));
    } else bkRows = fresh.length || null;
  } catch (err) { if (!quiet) toast('Banco: ' + err.message); await bkLoad(); }
  finally { bkPaint(); }
}
$('#bkSync').onclick = () => { bkRows = null; bkFetch(false); };
// Summary shortcut: read the bank when it is linked; otherwise open the account menu, where it gets linked
$('#qBank').onclick = async () => {
  if (!bk?.linked || $('#bkSync').disabled) { $('#me').click(); return; }
  const b = $('#qBank'); b.disabled = true; b.classList.add('busy'); bkRows = null;
  try { await bkFetch(false); } finally { b.disabled = false; b.classList.remove('busy'); }
};
$('#bkLink').onclick = () => withPassword('Ligar o banco', 'Vais para a página do ActivoBank para autorizar o acesso aos movimentos (só leitura). Confirma a password da app.', 'Continuar', async pw => {
  const r = await sync.call('/api/banco/ligar', { method: 'POST', body: JSON.stringify({ password: pw }) });
  location.href = r.url;
});
$('#bkOff').onclick = () => withPassword('Desligar o banco', 'A autorização é revogada e a app deixa de conseguir ler o banco. Os movimentos já importados ficam.', 'Desligar', async pw => {
  await sync.call('/api/banco', { method: 'DELETE', body: JSON.stringify({ password: pw }) });
  toast('Banco desligado.'); bkRows = null; await bkLoad();
});
// return from the bank: complete the link from within the session
async function bkReturn() {
  const q = new URLSearchParams(location.search), code = q.get('bcode'), st = q.get('bstate'), msg = q.get('banco');
  if (!code && !msg) return;
  history.replaceState(null, '', location.pathname + location.hash);
  if (msg === 'cancelado') { toast('Ligação ao banco cancelada.'); return; }
  try { await sync.call('/api/banco/concluir', { method: 'POST', body: JSON.stringify({ code, state: st }) }); toast('Banco ligado. A ler os movimentos…'); await bkLoad(); await bkFetch(false); }
  catch (err) { toast('Não liguei o banco: ' + err.message); }
}
// on app open: if more than 6 h have passed, check for new movements (without opening anything)
async function bkAuto() {
  await bkLoad();
  if (bk?.linked && (!bk.validUntil || bkDays(bk.validUntil) > 0) && (!bk.lastSync || Date.now() - bk.lastSync > 6 * 3600e3)) bkFetch(true);
}

/* spending by category → opens that category's movements */
document.addEventListener('click', e => {
  const c = e.target.closest('[data-cat]'); if (!c || !c.matches('.crow, .crow2, .crow3, .crowp')) return;
  const none = c.dataset.cat === NOCAT;
  setFilters(rMonth, none ? '' : 'exp', none ? '__none' : c.dataset.cat);
  location.hash = 'movimentos'; render();
});

$('#wipe').onclick = () => {
  const prev = { tx: allTx(), inv: S.inv, rec: S.rec, cfg: S.cfg, debt: S.debt };
  withPassword('Apagar todos os dados', `Apaga ${S.tx.length} movimentos, ${S.inv.length} ativos, as categorias, a obra e as dívidas, em todos os aparelhos. A conta continua, vazia. Escreve a tua password para confirmar.`, 'Apagar dados', async pw => {
    await sync.replace({}, pw);
    toast('Tudo apagado.', () => sync.replace(prev).catch(e => toast('Não repôs: ' + e.message)));
  });
};

/* ---------- sample data ---------- */
async function sample() {
  const d = new Date(), ym = i => { const x = new Date(d.getFullYear(), d.getMonth() - i, 1); return x.getFullYear() + '-' + pad(x.getMonth() + 1); };
  const rows = [];
  for (let i = 0; i < 4; i++) {
    const m = ym(i);
    rows.push(['inc', 1650, m + '-01', 'Salário', 'Ordenado'], ['exp', 650, m + '-02', 'Casa', 'Renda'], ['exp', 180 + i * 17, m + '-06', 'Alimentação', 'Supermercado'], ['exp', 45, m + '-08', 'Transportes', 'Passe'], ['exp', 13.99, m + '-10', 'Subscrições', 'Streaming'], ['exp', 60 - i * 8, m + '-05', 'Lazer', 'Jantar fora'], ['inv', 300, m + '-03', 'Investimentos', 'Transferência para investimentos']);
    if (i === 1) rows.push(['inc', 220, m + '-04', 'Extra', 'Trabalho freelance']);
  }
  for (const [type, amount, date, cat, note] of rows) if (date <= today()) await save('tx', { id: uid(), type, amount, date, cat, note, at: Date.now() });
  for (const [symbol, kind, name, qty, avg] of [['VWCE.DE', 'ETF', 'Vanguard FTSE All-World UCITS ETF', 18, 120], ['IWDA.AS', 'ETF', 'iShares Core MSCI World UCITS ETF', 10, 85], ['AAPL', 'Ação', 'Apple Inc.', 4, 160], ['BTC-EUR', 'Cripto', 'Bitcoin', 0.015, 52000]])
    await save('inv', { id: uid(), symbol, kind, name, qty, avg, price: avg, auto: true, at: Date.now() });
  toast('Dados de exemplo carregados. Apaga-os no menu da conta (canto superior direito) quando quiseres.');
  refreshPrices(false);
}

/* ---------- session and sync ---------- */
const syncTxt = s => {
  const n = s.pending, alt = n === 1 ? '1 alteração' : n + ' alterações';
  if (s.ok) return n ? `A enviar ${alt}…` : 'Sincronizado às ' + new Date(s.at).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' }) + '.';
  if (s.error instanceof sync.AuthError) return 'Sessão terminada: entra outra vez para sincronizar.';
  if (s.error?.message === 'sem ligação') return 'Sem ligação. ' + (n ? `${alt} ${n === 1 ? 'fica' : 'ficam'} neste dispositivo e ${n === 1 ? 'é enviada' : 'são enviadas'} quando voltar a rede.` : 'A mostrar a cópia guardada neste dispositivo.');
  return 'Erro a sincronizar: ' + s.error?.message;
};
sync.on({
  auth: () => { if (!$('#dLogin').open) { $('#loginErr').textContent = ''; try { $('#lu').value ||= localStorage.getItem('carteira.user') || ''; } catch {} $('#dLogin').showModal(); } booted(); },
  change: d => { if (d.username) { $('#who').textContent = d.username; $('#meAv').textContent = $('#meI').textContent = d.username[0].toUpperCase(); $('#me').classList.add('has'); } setData(d); render(); },
  // the device holds another account's data: forget it and ask to sign in
  otherAccount: async () => { await sync.forget(); location.reload(); },
  status: s => { $('#syncSt').textContent = syncTxt(s); $('#me').classList.toggle('err', !!s.error); },
});
$('#dLogin').addEventListener('cancel', e => e.preventDefault());
// sign in
$('#fLogin').addEventListener('submit', async e => {
  e.preventDefault(); const b = e.target.querySelector('button.pri'); $('#loginErr').textContent = '';
  b.disabled = true;
  try { await sync.login($('#pw').value, $('#lu').value, $('#lkeep').checked); try { localStorage.setItem('carteira.user', $('#lu').value.trim()); } catch {} $('#pw').value = ''; $('#dLogin').close(); await refreshAll(); }
  catch (err) { $('#loginErr').textContent = err instanceof sync.AuthError ? 'Utilizador ou password errados.' : err.message; }
  finally { b.disabled = false; }
});
const themeText = () => { $('#tema2T').textContent = document.documentElement.dataset.tema === 'dark' ? 'Modo diurno' : 'Modo noturno'; };
$('#me').onclick = () => { themeText(); $('#dMe').showModal(); };
$('#tema2').onclick = e => { e.stopPropagation(); $('#tema').click(); themeText(); };
// picking a menu option closes the menu (confirmation dialogs open on top)
for (const el of document.querySelectorAll('#dMe .mrow:not(#tema2)')) el.addEventListener('click', () => setTimeout(() => $('#dMe').close(), 0));
/* ---------- account: change password ---------- */
$('#chpw').onclick = () => { for (const i of ['#ac0', '#ac1', '#ac2']) $(i).value = ''; $('#acErr').textContent = ''; $('#dAcc').showModal(); $('#ac0').focus(); };
$('#fAcc').addEventListener('submit', async e => {
  e.preventDefault(); $('#acErr').textContent = '';
  if ($('#ac1').value !== $('#ac2').value) { $('#acErr').textContent = 'As passwords novas não são iguais.'; return; }
  const b = e.target.querySelector('button.pri'); b.disabled = true;
  try { await sync.call('/api/conta', { method: 'POST', body: JSON.stringify({ current: $('#ac0').value, password: $('#ac1').value, keep: true }) }); $('#dAcc').close(); toast('Password mudada. As outras sessões terminaram.'); }
  catch (err) { $('#acErr').textContent = err.message; }
  finally { b.disabled = false; for (const i of ['#ac0', '#ac1', '#ac2']) $(i).value = ''; }
});
$('#logout').onclick = async () => {
  if (!confirm('Terminar a sessão? A cópia local deste dispositivo é apagada; os dados continuam no servidor.')) return;
  const all = confirm('Terminar também a sessão em todos os outros aparelhos onde entraste com esta password?\n\nOK = todos os aparelhos · Cancelar = só este');
  await sync.logout(all); location.reload();
};

let recDone = false;
let bkDone = false;
async function refreshAll() {
  await sync.pull(); booted();
  if ($('#dLogin').open) return; // no session yet: everything below runs right after signing in
  loadHist();
  if (!recDone) { recDone = true; await runRecurring(); }
  if (!bkDone) { bkDone = true; bkReturn().then(() => bkAuto()); }
  refreshPrices(false);
}

/* ---------- startup ---------- */
function booted() { delete document.documentElement.dataset.boot; }
setTimeout(booted, 3000); // offline: show the local copy anyway
(async () => {
  try { const rows = await Promise.all(db.DATA.map(db.all)); setData(Object.fromEntries(db.DATA.map((k, i) => [k, rows[i]]))); }
  catch (e) { toast('Não consegui abrir os dados locais: ' + e.message); }
  render();
  await refreshAll();
  setInterval(() => { if (document.visibilityState === 'visible') refreshAll(); }, 5 * 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') sync.pull(); });
  addEventListener('online', () => sync.pull());
})();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});


/* ---------- app-styled dropdowns ----------
   Every <select> stays a <select> (values, forms and events work as usual);
   only the opened list is ours. With mouse/keyboard this menu opens; on touch screens the system picker stays. */
{
  const fine = matchMedia('(pointer:fine)');
  const CHECK = '<svg class="ddck" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
  let menu = null, owner = null;
  const optIc = (sel, o) => {
    if (o.dataset.ic && ICONS[o.dataset.ic]) return svgIc(ICONS[o.dataset.ic][2]);
    if (sel.dataset.icons !== 'cat') return '';
    if (o.value === '__none' || (o.value === '' && /preencher/i.test(o.text))) return svgIc(IC_Q);
    if (o.value === '__new') return svgIc('<path d="M12 5v14M5 12h14"/>');
    if (o.value === '') return svgIc('<rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/>');
    return svgIc(ICONS[catIcKey(o.value)][2]);
  };
  function close(focus) {
    if (!menu) return; menu.remove(); menu = null;
    const s = owner; owner = null; if (focus && s) s.focus();
  }
  function open(sel) {
    if (owner === sel) return close(true);
    close();
    const m = document.createElement('div'); m.className = 'ddmenu'; m.setAttribute('role', 'listbox');
    let html = ''; const useIc = !!(sel.dataset.icons || sel.querySelector('option[data-ic]'));
    for (const el of sel.children) {
      if (el.tagName === 'OPTGROUP') { html += `<div class="ddg">${esc(el.label)}</div>`; for (const o of el.children) html += item(o); }
      else html += item(el);
    }
    function item(o) {
      if (o.hidden) return '';
      const on = o.selected;
      return `<button type="button" role="option" class="ddo${on ? ' on' : ''}" data-i="${o.index}" aria-selected="${on}"${o.disabled ? ' disabled' : ''}>${useIc ? '<span class="ddi">' + optIc(sel, o) + '</span>' : ''}<span>${esc(o.dataset.menu || o.text)}</span>${on ? CHECK : ''}</button>`;
    }
    m.innerHTML = html;
    // top layer (popover): above everything, dialogs included, never clipped; placed inside the dialog so it stays clickable
    m.popover = 'manual';
    (sel.closest('dialog[open]') || document.body).append(m);
    m.showPopover?.();
    const r = (sel.closest('.fcat, .mstep') || sel).getBoundingClientRect();
    m.style.minWidth = Math.max(r.width, 180) + 'px';
    const w = m.offsetWidth;
    m.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px';
    const below = innerHeight - r.bottom - 12, above = r.top - 12;
    if (below < Math.min(m.scrollHeight, 260) && above > below) { m.style.bottom = (innerHeight - r.top + 6) + 'px'; m.style.maxHeight = above + 'px'; }
    else { m.style.top = (r.bottom + 6) + 'px'; m.style.maxHeight = below + 'px'; }
    menu = m; owner = sel;
    const cur = m.querySelector('.ddo.on') || m.querySelector('.ddo:not([disabled])');
    if (cur) { cur.focus({ preventScroll: true }); cur.scrollIntoView({ block: 'nearest' }); }
    m.addEventListener('click', e => {
      const b = e.target.closest('.ddo'); if (!b || b.disabled) return;
      const s = owner, i = +b.dataset.i; close(true);
      if (s.selectedIndex !== i) { s.selectedIndex = i; s.dispatchEvent(new Event('input', { bubbles: true })); s.dispatchEvent(new Event('change', { bubbles: true })); }
    });
  }
  document.addEventListener('mousedown', e => {
    const s = e.target.closest?.('select');
    if (s && fine.matches && !s.multiple && !s.disabled && e.button === 0) { e.preventDefault(); s.focus(); open(s); return; }
    if (menu && !menu.contains(e.target)) close();
  }, true);
  document.addEventListener('keydown', e => {
    if (menu) {
      const os = [...menu.querySelectorAll('.ddo:not([disabled])')], i = os.indexOf(document.activeElement);
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); os[(i + (e.key === 'ArrowDown' ? 1 : -1) + os.length) % os.length]?.focus(); }
      else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); os[e.key === 'Home' ? 0 : os.length - 1]?.focus(); }
      else if (e.key === 'Tab') close();
      else if (e.key.length === 1 && /\S/.test(e.key)) { const k = e.key.toLowerCase(), n = os.length; for (let j = 1; j <= n; j++) { const o = os[(i + j) % n]; if (o.textContent.trim().toLowerCase().startsWith(k)) { o.focus(); break; } } }
      return;
    }
    const s = e.target;
    if (s.tagName === 'SELECT' && fine.matches && !s.multiple && (e.key === ' ' || e.key === 'Enter' || e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'F4')) { e.preventDefault(); open(s); }
  }, true);
  addEventListener('scroll', e => { if (menu && !menu.contains(e.target)) close(); }, true);
  addEventListener('resize', () => close());
  addEventListener('hashchange', () => close());
  document.addEventListener('close', () => close(), true);
}

for (const d of document.querySelectorAll('dialog:not(#dLogin)')) {
  const b = document.createElement('button'); b.type = 'button'; b.className = 'dx'; b.setAttribute('aria-label', 'Fechar'); b.title = 'Fechar';
  b.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
  b.onclick = () => d.close(); d.prepend(b);
}

/* phone: the navigation bar moves out of the header and sticks to the bottom of the screen;
   the page end gets exactly the bar's height of space, so nothing hides beneath it */
{
  const nav = document.querySelector('.tabs'), head = document.querySelector('header'), mq = matchMedia('(max-width:600px)');
  const home = nav.nextElementSibling;
  const place = () => {
    if (mq.matches) { if (nav.parentElement !== document.body) document.body.append(nav); }
    else if (nav.parentElement !== head) head.insertBefore(nav, home);
    document.body.style.setProperty('--navh', mq.matches ? nav.offsetHeight + 'px' : '0px');
  };
  place(); mq.addEventListener('change', place);
  new ResizeObserver(place).observe(nav);
}
