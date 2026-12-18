{
// Versão online (página publicada no Claude). Diferenças para a PWA:
// - dados guardados na conta (capability `db`), sincronizados entre dispositivos;
// - sem servidor, por isso os preços dos ativos atualizam-se à mão.
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const eur = new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR' });
const pct = new Intl.NumberFormat('pt-PT', { style: 'percent', maximumFractionDigits: 1, signDisplay: 'always' });
const qtyF = new Intl.NumberFormat('pt-PT', { maximumFractionDigits: 8 });
const sgn = v => (v > 0 ? '+' : v < 0 ? '−' : '') + eur.format(Math.abs(v));
const pad = n => String(n).padStart(2, '0');
const today = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
const curMonth = () => today().slice(0, 7);
const mName = (ym, long) => { const [y, m] = ym.split('-').map(Number); return new Date(y, m - 1, 1).toLocaleDateString('pt-PT', long ? { month: 'long', year: 'numeric' } : { month: 'short' }).replace('.', ''); };
const dShort = d => { const [y, m, dd] = d.split('-').map(Number); return new Date(y, m - 1, dd).toLocaleDateString('pt-PT', { day: 'numeric', month: 'short' }); };
const dayF = t => new Date(t).toLocaleDateString('pt-PT', { day: 'numeric', month: 'short' });
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const CATS = ['Casa', 'Alimentação', 'Transportes', 'Saúde', 'Lazer', 'Subscrições', 'Educação', 'Salário', 'Extra', 'Outros'];
const KCOL = { ETF: '#8b5a34', 'Ação': '#c2643f', Cripto: '#d9a55b', 'Obrigação': '#7f9468', Outro: '#a8998a' };
const KEYS = ['tx', 'inv', 'rec', 'cfg'];
const S = { tx: [], inv: [], rec: [], cfg: [] };
const budgets = () => S.cfg.find(c => c.id === 'budgets')?.map || {};
const nextYm = ym => { const [y, m] = ym.split('-').map(Number); const d = new Date(y, m, 1); return d.getFullYear() + '-' + pad(d.getMonth() + 1); };
const lastDay = ym => { const [y, m] = ym.split('-').map(Number); return new Date(y, m, 0).getDate(); };
// o protótipo guardava os ativos com `ticker`; a app usa `symbol`
const norm = (k, o) => k === 'inv' ? { kind: 'Outro', ...o, symbol: o.symbol ?? o.ticker ?? '', qty: +o.qty || 0, avg: +o.avg || 0, price: +o.price || 0 } : o;

/* ---------- armazenamento: conta Claude, ou só este browser ---------- */
let store = null;
function localStore() {
  const K = 'carteira.online';
  const flush = () => { try { localStorage.setItem(K, JSON.stringify(S)); } catch (e) {} };
  return {
    note: 'Sem ligação à tua conta: os dados ficam só neste browser.',
    start() { try { const d = JSON.parse(localStorage.getItem(K) || '{}'); for (const k of KEYS) S[k] = (d[k] || []).map(o => norm(k, o)); } catch (e) {} render(); runRecurring(); },
    put: flush, del: flush,
  };
}
function remoteStore(db, me) {
  const col = k => db.collection('data/users/' + me + '/lists/' + k);
  return {
    note: 'Guardado na tua conta: vês os mesmos dados no PC e no telemóvel.',
    start() {
      const fresh = new Set(); let ran = false;
      for (const k of KEYS) col(k).onSnapshot(s => {
        S[k] = s.docs.map(d => norm(k, { ...d.data(), id: d.id }));
        if (!s.metadata?.fromCache) fresh.add(k);
        render();
        // só lança recorrentes depois de ler tudo do servidor, para não duplicar
        if (!ran && fresh.size === KEYS.length) { ran = true; runRecurring(); }
      }, e => { $('#st').textContent = 'Erro a ler os dados: ' + e.message; });
    },
    put: (k, o) => { const { id, ...r } = o; return col(k).doc(id).set(JSON.parse(JSON.stringify(r))); },
    del: (k, id) => col(k).doc(id).delete(),
  };
}

async function save(k, o) {
  const a = S[k], i = a.findIndex(x => x.id === o.id);
  i < 0 ? a.push(o) : a[i] = o;
  render();
  try { await store?.put(k, o); } catch (e) { toast('Não guardou: ' + e.message); }
}
async function remove(k, id) {
  S[k] = S[k].filter(x => x.id !== id);
  render();
  try { await store?.del(k, id); } catch (e) { toast('Não apagou: ' + e.message); }
}

/* ---------- vistas ---------- */
function route() {
  const v = ['resumo', 'movimentos', 'investimentos'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'resumo';
  for (const a of document.querySelectorAll('.tabs a')) a.toggleAttribute('aria-current', a.dataset.v === v);
  for (const s of document.querySelectorAll('main>section')) s.hidden = s.id !== 'v-' + v;
}
addEventListener('hashchange', route); route();

const sum = (a, t) => a.filter(x => x.type === t).reduce((s, x) => s + +x.amount, 0);
const port = () => { let v = 0, c = 0; for (const h of S.inv) { v += h.qty * h.price; c += h.qty * h.avg; } return { v, c, g: v - c }; };
const emptyBox = (msg, btn) => `<div class="empty">${msg}${btn ? '<br><button data-sample>Carregar dados de exemplo</button>' : ''}</div>`;
const txRow = x => `<tr tabindex="0" data-tx="${esc(x.id)}"><td>${esc(dShort(x.date))}</td><td>${esc(x.note || x.cat)}<div class="sub">${esc(x.note ? x.cat : '')}</div></td><td class="n ${x.type === 'inc' ? 'pos' : 'neg'}">${x.type === 'inc' ? '+' : '−'}${eur.format(x.amount)}</td></tr>`;

function render() {
  const m = curMonth(), mt = S.tx.filter(x => x.date?.startsWith(m));
  const inc = sum(mt, 'inc'), exp = sum(mt, 'exp'), p = port(), none = !S.tx.length && !S.inv.length;
  $('#hMonth').textContent = 'Saldo de ' + mName(m, true);
  $('#hBal').textContent = sgn(inc - exp);
  $('#hInc').textContent = eur.format(inc); $('#hExp').textContent = eur.format(exp);
  $('#hInv').textContent = S.inv.length ? eur.format(p.v) + ' (' + pct.format(p.c ? p.g / p.c : 0) + ')' : '—';
  const bud = budgets(), bTot = Object.values(bud).reduce((a, b) => a + b, 0);
  $('#hBudW').hidden = !bTot;
  const bLeft = bTot - mt.filter(x => x.type === 'exp' && bud[x.cat]).reduce((t, x) => t + +x.amount, 0); // só as categorias com limite
  $('#hBud').textContent = bLeft >= 0 ? 'restam ' + eur.format(bLeft) : 'excedido em ' + eur.format(-bLeft);

  const ms = [], d = new Date();
  for (let i = 5; i >= 0; i--) { const x = new Date(d.getFullYear(), d.getMonth() - i, 1); ms.push(x.getFullYear() + '-' + pad(x.getMonth() + 1)); }
  const md = ms.map(k => { const a = S.tx.filter(x => x.date?.startsWith(k)); return { k, i: sum(a, 'inc'), e: sum(a, 'exp') }; });
  const mx = Math.max(1, ...md.map(x => Math.max(x.i, x.e)));
  $('#months').innerHTML = md.map(x => `<div class="mrow" title="${esc(mName(x.k, true))}: receitas ${eur.format(x.i)}, despesas ${eur.format(x.e)}"><span>${esc(mName(x.k))}</span><div><i class="inc" style="width:${x.i / mx * 100}%"></i><i class="exp" style="width:${x.e / mx * 100}%"></i></div></div>`).join('');

  const cm = {}; for (const x of mt) if (x.type === 'exp') cm[x.cat] = (cm[x.cat] || 0) + +x.amount;
  const rows = [...new Set([...Object.keys(bud), ...Object.keys(cm)])].map(c => ({ c, v: cm[c] || 0, l: bud[c] || 0 })).sort((a, b) => b.v - a.v || b.l - a.l);
  const vmax = Math.max(1, ...rows.map(r => r.v));
  $('#cats').innerHTML = rows.length ? rows.map(({ c, v, l }) => {
    const w = l ? Math.min(100, v / l * 100) : v / vmax * 100, cls = !l ? 'free' : v > l ? 'over' : '';
    return `<div class="crow"><span>${esc(c)}</span><span class="trk"><i class="${cls}" style="width:${w}%"></i></span><span class="n ${l && v > l ? 'neg' : ''}">${eur.format(v)}${l ? ` <span class="sub">/ ${eur.format(l)}</span>` : ''}</span></div>`;
  }).join('') : emptyBox('Sem despesas este mês.', none && store);

  const last = [...S.tx].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6);
  $('#last').innerHTML = last.length ? `<table><tbody>${last.map(txRow).join('')}</tbody></table>` : emptyBox(store ? 'Ainda não há movimentos.' : 'A carregar…');

  const fm = $('#fMonth').value, ft = $('#fType').value, q = $('#fQ').value.trim().toLowerCase();
  const fl = S.tx.filter(x => (!fm || x.date?.startsWith(fm)) && (!ft || x.type === ft) && (!q || (x.cat + ' ' + (x.note || '')).toLowerCase().includes(q))).sort((a, b) => b.date.localeCompare(a.date));
  const fi = sum(fl, 'inc'), fe = sum(fl, 'exp');
  $('#recCard').hidden = !S.rec.length;
  $('#recList').innerHTML = [...S.rec].sort((a, b) => a.day - b.day).map(r => `<div class="rrow"><div>${esc(r.note || r.cat)}<div class="sub">${esc(r.cat)} · dia ${esc(r.day)}</div></div><span class="n ${r.type === 'inc' ? 'pos' : 'neg'}">${r.type === 'inc' ? '+' : '−'}${eur.format(r.amount)}</span><button data-stop="${esc(r.id)}">Parar</button></div>`).join('');
  $('#txList').innerHTML = fl.length ? `<table class="stack"><thead><tr><th>Data</th><th>Descrição</th><th class="n">Valor</th></tr></thead><tbody>${fl.map(txRow).join('')}</tbody></table><p class="sub" style="text-align:right">${fl.length} movimentos · receitas ${eur.format(fi)} · despesas ${eur.format(fe)} · saldo ${sgn(fi - fe)}</p>` : emptyBox('Nenhum movimento neste filtro.', !S.tx.length && store);

  $('#pVal').textContent = eur.format(p.v);
  $('#pGain').className = p.g >= 0 ? 'pos' : 'neg';
  $('#pGain').textContent = S.inv.length ? sgn(p.g) + ' (' + pct.format(p.c ? p.g / p.c : 0) + ')' : '';
  $('#pCost').textContent = S.inv.length ? 'Investido: ' + eur.format(p.c) : '';
  $('#refresh').hidden = !S.inv.length;
  const ak = {}; for (const h of S.inv) ak[h.kind] = (ak[h.kind] || 0) + h.qty * h.price;
  const ae = Object.entries(ak).sort((a, b) => b[1] - a[1]);
  $('#alloc').innerHTML = p.v ? ae.map(([k, v]) => `<span title="${esc(k)}" style="width:${v / p.v * 100}%;background:${KCOL[k] || '#a8998a'}"></span>`).join('') : `<span style="width:100%;background:var(--line)"></span>`;
  $('#allocLeg').innerHTML = ae.map(([k, v]) => `<span style="--c:${KCOL[k] || '#a8998a'}">${esc(k)} ${Math.round(v / (p.v || 1) * 100)}%</span>`).join('');
  const inv = [...S.inv].sort((a, b) => b.qty * b.price - a.qty * a.price);
  $('#invList').innerHTML = inv.length ? `<table class="stack"><thead><tr><th>Ativo</th><th>Tipo</th><th class="n">Qtd</th><th class="n">Preço médio</th><th class="n">Preço atual</th><th class="n">Valor</th><th class="n">Ganho</th></tr></thead><tbody>${inv.map(h => {
    const v = h.qty * h.price, c = h.qty * h.avg, g = v - c;
    return `<tr tabindex="0" data-inv="${esc(h.id)}"><td><b>${esc(h.symbol || '—')}</b><div class="sub">${esc(h.name)}</div></td><td>${esc(h.kind)}</td><td class="n">${qtyF.format(h.qty)}</td><td class="n">${eur.format(h.avg)}</td><td class="n">${eur.format(h.price)}<div class="sub">${h.priceAt ? esc(dayF(h.priceAt)) : ''}</div></td><td class="n">${eur.format(v)}</td><td class="n ${g >= 0 ? 'pos' : 'neg'}">${sgn(g)}<div class="sub">${pct.format(c ? g / c : 0)}</div></td></tr>`;
  }).join('')}</tbody></table>` : emptyBox('Ainda não tens ativos. Adiciona um ETF, ação ou cripto.', none && store);

  $('#sampleBar').hidden = ![...S.tx, ...S.inv].some(x => x.sample);

  // no telemóvel as tabelas .stack mostram cada célula com o nome da coluna
  for (const t of document.querySelectorAll('table.stack')) {
    const heads = [...t.rows[0].cells].map(c => c.textContent);
    for (const r of [...t.tBodies[0].rows]) [...r.cells].forEach((c, i) => c.dataset.l = heads[i] || '');
  }
}

/* ---------- formulários ---------- */
$('#catList').innerHTML = CATS.map(c => `<option value="${c}">`).join('');
let edTx = null, edInv = null;
function openTx(x) {
  edTx = x; $('#fTx').reset(); const f = $('#fTx').elements;
  $('#dTxT').textContent = x ? 'Editar movimento' : 'Novo movimento'; $('#delTx').hidden = !x;
  f.type.value = x?.type || 'exp'; f.amount.value = x?.amount ?? ''; f.date.value = x?.date || today(); f.cat.value = x?.cat || ''; f.note.value = x?.note || ''; f.rep.checked = !!(x?.rec && S.rec.some(r => r.id === x.rec));
  $('#dTx').showModal();
}
function openInv(h) {
  edInv = h; $('#fInv').reset(); const f = $('#fInv').elements;
  $('#dInvT').textContent = h ? 'Editar ' + (h.symbol || h.name) : 'Novo ativo'; $('#delInv').hidden = !h;
  $('#qInfo').textContent = '';
  $('#buyBox').hidden = !h; $('#buyBox').open = false; $('#bQty').value = ''; $('#bPx').value = '';
  if (h) { f.symbol.value = h.symbol || ''; f.kind.value = h.kind; f.title.value = h.name; f.qty.value = h.qty; f.avg.value = h.avg; f.price.value = h.price; }
  $('#dInv').showModal();
  (h ? f.qty : f.symbol).focus();
}
$('#fTx').addEventListener('submit', e => {
  e.preventDefault(); const f = e.target.elements;
  const tx = { ...(edTx || {}), id: edTx?.id || uid(), type: f.type.value, amount: +f.amount.value, date: f.date.value, cat: f.cat.value.trim(), note: f.note.value.trim(), at: edTx?.at || Date.now() };
  delete tx.sample;
  const old = edTx?.rec && S.rec.find(r => r.id === edTx.rec);
  if (f.rep.checked) {
    // a regra guarda o último mês já lançado, para não duplicar
    const r = { id: old?.id || uid(), type: tx.type, amount: tx.amount, cat: tx.cat, note: tx.note, day: +tx.date.slice(8), last: old ? old.last : tx.date.slice(0, 7) };
    if (r.last < tx.date.slice(0, 7)) r.last = tx.date.slice(0, 7);
    save('rec', r); tx.rec = r.id;
  } else { if (old) remove('rec', old.id); delete tx.rec; }
  save('tx', tx);
  $('#dTx').close();
});
$('#fInv').addEventListener('submit', e => {
  e.preventDefault(); const f = e.target.elements;
  const priceChanged = !edInv || +f.price.value !== edInv.price;
  const h = { ...(edInv || {}), id: edInv?.id || uid(), symbol: f.symbol.value.trim().toUpperCase(), kind: f.kind.value, name: f.title.value.trim(), qty: +f.qty.value, avg: +f.avg.value, price: +f.price.value, priceAt: priceChanged ? Date.now() : edInv.priceAt || Date.now(), at: edInv?.at || Date.now() };
  delete h.ticker; delete h.sample;
  save('inv', h);
  $('#dInv').close();
});

/* ---------- atualizar preços à mão, todos de uma vez ---------- */
$('#refresh').onclick = () => {
  const inv = [...S.inv].sort((a, b) => b.qty * b.price - a.qty * a.price);
  $('#pxRows').innerHTML = inv.map(h => `<label><span><b>${esc(h.symbol || h.name)}</b><span class="sub"> ${esc(h.symbol ? h.name : '')}</span></span><input type="number" step="any" min="0" inputmode="decimal" data-id="${esc(h.id)}" value="${esc(h.price)}"></label>`).join('');
  $('#dPx').showModal();
};
$('#fPx').addEventListener('submit', e => {
  e.preventDefault(); let n = 0;
  for (const i of document.querySelectorAll('#pxRows input')) {
    const h = S.inv.find(x => x.id === i.dataset.id), v = +i.value;
    if (h && i.value !== '' && v !== h.price) { save('inv', { ...h, price: v, priceAt: Date.now() }); n++; }
  }
  $('#dPx').close();
  toast(n ? (n === 1 ? '1 preço atualizado.' : n + ' preços atualizados.') : 'Nenhum preço mudou.');
});

let undo = null, tt;
function toast(msg, u) { undo = u || null; $('#tMsg').textContent = msg; $('#tUndo').hidden = !u; $('#toast').style.display = 'flex'; clearTimeout(tt); tt = setTimeout(() => $('#toast').style.display = 'none', 6000); }
$('#tUndo').onclick = () => { undo?.(); $('#toast').style.display = 'none'; };
$('#delTx').onclick = () => { const x = edTx; remove('tx', x.id); $('#dTx').close(); toast('Movimento apagado.', () => save('tx', x)); };
$('#delInv').onclick = () => { const h = edInv; remove('inv', h.id); $('#dInv').close(); toast((h.symbol || h.name) + ' apagado.', () => save('inv', h)); };
for (const b of document.querySelectorAll('[data-close]')) b.onclick = () => b.closest('dialog').close();
$('#addTx').onclick = () => openTx(null); $('#addInv').onclick = () => openInv(null);
$('#fMonth').value = curMonth();
for (const id of ['#fMonth', '#fType', '#fQ']) $(id).addEventListener('input', render);

function pick(e) {
  if (e.target.closest('[data-sample]')) return sample();
  const r = e.target.closest('tr[data-tx],tr[data-inv]'); if (!r) return;
  if (r.dataset.tx) openTx(S.tx.find(x => x.id === r.dataset.tx));
  else openInv(S.inv.find(x => x.id === r.dataset.inv));
}
document.addEventListener('click', pick);
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('tr[tabindex]')) pick(e); });
document.addEventListener('click', e => {
  const b = e.target.closest('[data-stop]'); if (!b) return;
  const r = S.rec.find(x => x.id === b.dataset.stop); if (!r) return;
  remove('rec', r.id); toast('Recorrente parado. Os movimentos já lançados ficam.', () => save('rec', r));
});

/* ---------- recorrentes: lança os meses em falta até hoje ---------- */
async function runRecurring() {
  let n = 0;
  for (const r0 of [...S.rec]) {
    const r = { ...r0 };
    for (let m = nextYm(r.last); m <= curMonth(); m = nextYm(m)) {
      const date = m + '-' + pad(Math.min(r.day, lastDay(m)));
      if (date > today()) break;
      // id fixo por regra e mês: se dois dispositivos lançarem ao mesmo tempo, não duplica
      await save('tx', { id: r.id + '-' + m, type: r.type, amount: r.amount, date, cat: r.cat, note: r.note, rec: r.id, at: Date.now() });
      r.last = m; n++;
    }
    if (r.last !== r0.last) await save('rec', r);
  }
  if (n) toast(n === 1 ? '1 movimento recorrente lançado.' : n + ' movimentos recorrentes lançados.');
}

/* ---------- orçamento ---------- */
$('#editBud').onclick = () => {
  const bud = budgets();
  const cats = [...new Set([...CATS.filter(c => !['Salário', 'Extra'].includes(c)), ...S.tx.filter(x => x.type === 'exp').map(x => x.cat), ...Object.keys(bud)])];
  $('#budRows').innerHTML = cats.map(c => `<label>${esc(c)}<input type="number" min="0" step="1" inputmode="decimal" data-cat="${esc(c)}" value="${esc(bud[c] ?? '')}" placeholder="—"></label>`).join('');
  $('#dBud').showModal();
};
$('#fBud').addEventListener('submit', e => {
  e.preventDefault();
  const map = {};
  for (const i of document.querySelectorAll('#budRows input')) if (+i.value > 0) map[i.dataset.cat] = +i.value;
  save('cfg', { id: 'budgets', map });
  $('#dBud').close();
});

/* ---------- registar nova compra (recalcula o preço médio) ---------- */
$('#bAdd').onclick = () => {
  const f = $('#fInv').elements, q0 = +f.qty.value || 0, a0 = +f.avg.value || 0, q = +$('#bQty').value, p = +$('#bPx').value;
  if (!(q > 0 && p > 0)) { $('#qInfo').textContent = 'Indica a quantidade e o preço da compra.'; return; }
  f.qty.value = +(q0 + q).toFixed(8); f.avg.value = +((q0 * a0 + q * p) / (q0 + q)).toFixed(4);
  $('#bQty').value = ''; $('#bPx').value = ''; $('#buyBox').open = false;
  $('#qInfo').textContent = `Nova posição: ${qtyF.format(q0 + q)} a ${eur.format((q0 * a0 + q * p) / (q0 + q))} de preço médio. Carrega em Guardar.`;
};

/* ---------- modo privado ---------- */
function setPriv(on) {
  document.body.classList.toggle('priv', on); $('#priv').setAttribute('aria-pressed', on);
  $('#priv').title = on ? 'Mostrar valores' : 'Esconder valores'; $('#priv').setAttribute('aria-label', $('#priv').title);
  try { localStorage.setItem('carteira.priv', on ? '1' : ''); } catch (e) {}
}
$('#priv').onclick = () => setPriv(!document.body.classList.contains('priv'));
try { setPriv(!!localStorage.getItem('carteira.priv')); } catch (e) {}

/* ---------- exemplo ---------- */
async function sample() {
  if (!store) return;
  const d = new Date(), ym = i => { const x = new Date(d.getFullYear(), d.getMonth() - i, 1); return x.getFullYear() + '-' + pad(x.getMonth() + 1); };
  const rows = [];
  for (let i = 0; i < 4; i++) {
    const m = ym(i);
    rows.push(['inc', 1650, m + '-01', 'Salário', 'Ordenado'], ['exp', 650, m + '-02', 'Casa', 'Renda'], ['exp', 180 + i * 17, m + '-06', 'Alimentação', 'Supermercado'], ['exp', 45, m + '-08', 'Transportes', 'Passe'], ['exp', 13.99, m + '-10', 'Subscrições', 'Streaming'], ['exp', 60 - i * 8, m + '-05', 'Lazer', 'Jantar fora'], ['exp', 300, m + '-03', 'Outros', 'Transferência para investimentos']);
    if (i === 1) rows.push(['inc', 220, m + '-04', 'Extra', 'Trabalho freelance']);
  }
  for (const [type, amount, date, cat, note] of rows) if (date <= today()) await save('tx', { id: uid(), type, amount, date, cat, note, sample: true, at: Date.now() });
  for (const [symbol, kind, name, qty, avg, price] of [['VWCE.DE', 'ETF', 'Vanguard FTSE All-World UCITS ETF', 18, 120, 165], ['IWDA.AS', 'ETF', 'iShares Core MSCI World UCITS ETF', 10, 85, 127], ['AAPL', 'Ação', 'Apple Inc.', 4, 160, 318], ['BTC-EUR', 'Cripto', 'Bitcoin', 0.015, 52000, 44000]])
    await save('inv', { id: uid(), symbol, kind, name, qty, avg, price, priceAt: Date.now(), sample: true, at: Date.now() });
  toast('Dados de exemplo carregados.');
}
$('#clearSample').onclick = async () => {
  const gone = { tx: S.tx.filter(x => x.sample), inv: S.inv.filter(x => x.sample) };
  for (const k of ['tx', 'inv']) for (const o of gone[k]) await remove(k, o.id);
  toast('Dados de exemplo removidos.', async () => { for (const k of ['tx', 'inv']) for (const o of gone[k]) await save(k, o); });
};

/* ---------- copiar dados para a app na Cloudflare ---------- */
$('#copyData').onclick = async () => {
  try {
    await navigator.clipboard.writeText(JSON.stringify({ app: 'carteira', v: 1, at: new Date().toISOString(), tx: S.tx, inv: S.inv, rec: S.rec, cfg: S.cfg }));
    toast('Dados copiados. Na nova app, cola-os em «Colar cópia».');
  } catch (e) { toast('Não consegui copiar: ' + e.message); }
};

/* ---------- arranque (no fim, quando tudo já está definido) ---------- */
render();
function boot(s) { if (store) return; store = s; $('#st').textContent = s.note; s.start(); }
(async () => {
  if (!window.claude?.use) return boot(localStore());
  const t = setTimeout(() => boot(localStore()), 10000);
  try {
    const [db, user] = await Promise.all([claude.use('db'), claude.use('user')]);
    const me = db && user ? await user.id() : null;
    clearTimeout(t); boot(me ? remoteStore(db, me) : localStore());
  } catch (e) { clearTimeout(t); boot(localStore()); }
})();
}
