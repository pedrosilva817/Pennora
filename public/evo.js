// Evolução da carteira: reconstrói o valor diário a partir das compras de cada ativo
// (data, quantidade, custo em €) e dos preços de fecho históricos, e desenha o gráfico.

const iso = d => d.toISOString().slice(0, 10);

// Compras de um ativo, por data. Se as compras registadas não chegam à quantidade atual,
// a diferença entra como uma compra "sem data" no início (custo = o que falta para o preço médio).
export function lotsOf(h) {
  const b = (Array.isArray(h.buys) ? h.buys : []).filter(x => x && x.d && x.q > 0).map(x => ({ d: x.d, q: +x.q, c: +x.c || 0 })).sort((a, z) => a.d.localeCompare(z.d));
  const q = b.reduce((s, x) => s + x.q, 0), c = b.reduce((s, x) => s + x.c, 0);
  const sold = sellsOf(h), sq = sold.reduce((s, x) => s + x.q, 0), scb = sold.reduce((s, x) => s + x.cb, 0);
  const missQ = h.qty + sq - q; // o que foi vendido também teve de ser comprado
  if (missQ > 1e-6) b.unshift({ d: b[0]?.d || null, q: missQ, c: Math.max(0, h.qty * h.avg + scb - c), est: true });
  return b;
}

// vendas {d, q, v (recebido), cb (custo do que se vendeu)} e dividendos {d, v}
export const sellsOf = h => (Array.isArray(h.sells) ? h.sells : []).filter(x => x && x.d && x.q > 0).map(x => ({ d: x.d, q: +x.q, v: +x.v || 0, cb: +x.cb || 0 }));
export const divsOf = h => (Array.isArray(h.divs) ? h.divs : []).filter(x => x && x.d && x.v > 0).map(x => ({ d: x.d, v: +x.v }));
// ativo que conta para o histórico: ainda tem unidades ou já teve
export const everHeld = h => h.qty > 0 || (h.buys || []).length > 0 || (h.sells || []).length > 0;

// pontos [{d, v (valor do que se tem), i (custo do que se tem), r (ganho já realizado: vendas e dividendos)}] desde a primeira compra até hoje
export function buildSeries(inv, hist) {
  const assets = inv.filter(everHeld).map(h => ({ h, lots: [...lotsOf(h), ...sellsOf(h).map(s => ({ d: s.d, q: -s.q, c: -s.cb, r: s.v - s.cb })), ...divsOf(h).map(x => ({ d: x.d, q: 0, c: 0, r: x.v }))], H: h.symbol && hist[h.symbol] }));
  const known = assets.flatMap(a => a.lots.map(l => l.d)).filter(Boolean).sort();
  const start = known[0] || iso(new Date(Date.now() - 365 * 864e5));
  const today = iso(new Date());
  const days = new Set();
  for (const a of assets) if (a.H) for (const d of a.H.d) if (d >= start && d < today) days.add(d);
  const list = [...days].sort(); list.push(today);
  for (const a of assets) { a.k = 0; a.li = 0; a.qty = 0; a.cost = 0; a.r = 0; a.px = null; for (const l of a.lots) if (!l.d) { l.d = start; } a.lots.sort((x, y) => x.d.localeCompare(y.d)); }
  const pts = [];
  for (const d of list) {
    let v = 0, i = 0, r = 0;
    for (const a of assets) {
      while (a.li < a.lots.length && a.lots[a.li].d <= d) { a.qty += a.lots[a.li].q; a.cost += a.lots[a.li].c; a.r += a.lots[a.li].r || 0; a.li++; }
      if (a.H) while (a.k < a.H.d.length && a.H.d[a.k] <= d) a.px = a.H.p[a.k++];
      const px = d === today ? a.h.price : a.px ?? a.h.avg;
      v += Math.max(0, a.qty) * px; i += a.cost; r += a.r;
    }
    pts.push({ d, v, i, r });
  }
  // o primeiro dia com dinheiro investido é o início do gráfico
  const f = pts.findIndex(p => p.i > 0);
  return f > 0 ? pts.slice(f) : pts;
}

export const missingInfo = inv => inv.filter(h => h.qty > 0).map(h => ({ h, est: lotsOf(h).find(l => l.est) })).filter(x => x.est);

// gráfico SVG de duas linhas no mesmo eixo (€): valor (cheia, com área) e investido/referência (tracejada, em degraus)
const MES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'], DSEM = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
// marcas do eixo das datas em pontos "redondos" (horas certas, dias, meses, anos), conforme o intervalo
function xTicks(pts, plotW) {
  const intra = String(pts[0].d).includes('T');
  const t = pts.map(p => intra ? Date.parse(p.d) : Date.parse(p.d + 'T12:00')), D = k => new Date(t[k]);
  const span = (t.at(-1) - t[0]) / 864e5, maxN = Math.max(3, Math.floor(plotW / 45));
  let key, lab, first = false;
  if (intra && span <= 1.5) {
    // minutos entre marcas: 5, 10, 15, 30 min, 1 h, 2 h…
    const ms = [5, 10, 15, 30, 60, 120, 180, 240, 360, 720].find(s => span * 1440 / s <= maxN) || 720, mn = k => D(k).getHours() * 60 + D(k).getMinutes();
    key = k => D(k).getDate() + '|' + Math.floor(mn(k) / ms);
    lab = k => { const m = Math.floor(mn(k) / ms) * ms; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
    first = mn(0) % ms === 0;
  } else if (intra) {
    key = k => D(k).toDateString(); first = true;
    lab = k => DSEM[D(k).getDay()] + ' ' + D(k).getDate();
  } else if (span <= 75) {
    const n = [1, 2, 7, 14].find(s => span / s <= maxN) || 14, day = k => Math.floor(t[k] / 864e5);
    key = k => n === 7 || n === 14 ? Math.floor((day(k) + 3) / n) : Math.floor(day(k) / n); first = n === 1;
    lab = k => D(k).getDate() + ' ' + MES[D(k).getMonth()];
  } else if (span <= 1100) {
    const m = [1, 2, 3, 4, 6].find(s => span / 30.4 / s <= maxN) || 6, mi = k => D(k).getFullYear() * 12 + D(k).getMonth();
    key = k => Math.floor(mi(k) / m);
    lab = k => D(k).getMonth() === 0 ? String(D(k).getFullYear()) : MES[D(k).getMonth()];
  } else {
    const y = [1, 2, 5, 10].find(s => span / 365.25 / s <= maxN) || 10;
    key = k => Math.floor(D(k).getFullYear() / y);
    lab = k => String(D(k).getFullYear());
  }
  const out = first ? [{ k: 0, s: lab(0) }] : [];
  for (let k = 1; k < pts.length; k++) if (key(k) !== key(k - 1)) out.push({ k, s: lab(k) });
  return out;
}

export function drawChart(el, pts, { money, moneyShort, dateLong, dateShort, onHover, onZoom, onRange, refLabel }) {
  if (!el.clientWidth) return; // separador escondido: desenha quando ficar visível
  const W = Math.max(280, el.clientWidth), H = W < 520 ? 200 : 240, L = 2, T = 22, B = 24;
  if (pts.length < 2) { el.innerHTML = '<p class="sub" style="padding:40px 0;text-align:center">Ainda não há dados suficientes para o gráfico.</p>'; return; }
  // a escala vai do mínimo ao máximo do valor no período; o investido, se ficar abaixo, é cortado
  let lo = Math.min(...pts.map(p => p.v)), hi = Math.max(...pts.map(p => p.v));
  const pad = (hi - lo) * 0.1 || hi * 0.02 || 1; lo = Math.max(0, lo - pad); hi += pad;
  // linhas da grelha em valores "redondos"; os valores ficam numa margem à direita, sem tapar a linha
  const raw = (hi - lo) / 4, mag = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw);
  const ticks = []; for (let t = Math.ceil(lo / step) * step; t <= hi; t += step) ticks.push(t);
  const tl = ticks.map(t => moneyShort(t)), R = Math.ceil(Math.max(...tl.map(s => s.length), 4) * 6) + 14;
  const x = k => L + (k / (pts.length - 1)) * (W - L - R), y = v => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const vPath = pts.map((p, k) => (k ? 'L' : 'M') + x(k).toFixed(1) + ' ' + y(p.v).toFixed(1)).join('');
  const iPath = pts.map((p, k) => (k ? 'H' + x(k).toFixed(1) + 'V' : 'M' + x(k).toFixed(1) + ' ') + y(p.i).toFixed(1)).join('');
  const area = vPath + `L${x(pts.length - 1).toFixed(1)} ${H - B}L${x(0).toFixed(1)} ${H - B}Z`;
  // datas: só as que não se atropelam nem saem das margens; a primeira encosta à esquerda e a última à direita
  let lastR = -1e9; const xl = [], nP = pts.length - 1;
  for (const { k, s } of xTicks(pts, W - L - R)) {
    const cx = x(k), w = s.length * 6.6, an = k === 0 ? 'start' : k === nP ? 'end' : 'middle';
    const l = an === 'start' ? cx : an === 'end' ? cx - w : cx - w / 2, r = l + w;
    if (l < L - 1 || r > W - R + 1 || l < lastR + 10) continue;
    lastR = r; xl.push(`<line class="xt" x1="${cx}" x2="${cx}" y1="${H - B}" y2="${H - B + 4}"/><text x="${cx}" y="${H - 6}" text-anchor="${an}">${s}</text>`);
  }
  // etiquetas: o nome e o valor do tracejado, e o máximo e o mínimo do período junto ao ponto
  let marks = '', refY = null, refW = 0;
  const ri = pts.at(-1).i;
  if (refLabel && ri >= lo && ri <= hi) { const s = refLabel + ' · ' + money(ri); refW = s.length * 6.2; refY = y(ri) - 6 < T ? y(ri) + 14 : y(ri) - 6; marks += `<text class="ref" x="${W - R}" y="${refY}" text-anchor="end">${s}</text>`; }
  let kMax = 0, kMin = 0; pts.forEach((p, k) => { if (p.v > pts[kMax].v) kMax = k; if (p.v < pts[kMin].v) kMin = k; });
  const mark = (k, cy) => { const cx = x(k), s = money(pts[k].v), w = s.length * 6.4, an = cx - w / 2 < L ? 'start' : cx + w / 2 > W - R ? 'end' : 'middle';
    if (refY != null && Math.abs(cy - refY) < 14 && cx + (an === 'start' ? w : an === 'middle' ? w / 2 : 0) > W - R - refW - 8) return '';
    return `<circle class="mmd" cx="${cx}" cy="${y(pts[k].v)}" r="2.5"/><text class="mm" x="${cx}" y="${cy}" text-anchor="${an}">${s}</text>`; };
  marks += mark(kMax, y(pts[kMax].v) - 8); if (kMin !== kMax) marks += mark(kMin, y(pts[kMin].v) + 16);
  const uid = el.id || 'c';
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Evolução do valor">
    <defs><linearGradient id="evg-${uid}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="var(--acc)" stop-opacity=".22"/><stop offset="1" stop-color="var(--acc)" stop-opacity="0"/></linearGradient></defs>
    <g class="grid">${ticks.map((t, j) => `<line x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}"/><text class="yl" x="${W}" y="${y(t) + 4}" text-anchor="end">${tl[j]}</text>`).join('')}<line class="base" x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}"/></g>
    <path d="${area}" fill="url(#evg-${uid})"/>
    <clipPath id="evclip-${uid}"><rect x="0" y="${T - 6}" width="${W - R}" height="${H - B - T + 7}"/></clipPath>
    <path d="${iPath}" class="ln-i" clip-path="url(#evclip-${uid})"/>
    <path d="${vPath}" class="ln-v"/>
    <g class="marks">${marks}</g>
    <g class="ax">${xl.join('')}</g>
    <rect class="sel" y="${T}" height="${H - B - T}" width="0" visibility="hidden"/>
    <g class="hov" visibility="hidden"><line class="cx" y1="${T}" y2="${H - B}"/><circle class="di" r="4"/><circle class="dv" r="5"/></g>
    <g class="hov0" visibility="hidden"><line class="cx" y1="${T}" y2="${H - B}"/><circle class="dv" r="5"/></g>
    <rect class="hit" x="0" y="0" width="${W}" height="${H}" fill="transparent"/>
  </svg>`;
  const svg = el.querySelector('svg'), g = svg.querySelector('.hov'), g0 = svg.querySelector('.hov0'), sel = svg.querySelector('.sel');
  const put = (gg, k) => { const cx = x(k); gg.setAttribute('visibility', 'visible'); gg.querySelector('.cx').setAttribute('x1', cx); gg.querySelector('.cx').setAttribute('x2', cx); gg.querySelector('.dv').setAttribute('cx', cx); gg.querySelector('.dv').setAttribute('cy', y(pts[k].v)); };
  const show = k => {
    const p = pts[k]; put(g, k);
    g.querySelector('.di').setAttribute('cx', x(k)); g.querySelector('.di').setAttribute('cy', y(p.i)); g.querySelector('.di').setAttribute('visibility', p.i >= lo && p.i <= hi ? 'inherit' : 'hidden');
    onHover?.(p);
  };
  const hide = () => { g.setAttribute('visibility', 'hidden'); g0.setAttribute('visibility', 'hidden'); sel.setAttribute('visibility', 'hidden'); onHover?.(null); };
  const at = e => { const r = svg.getBoundingClientRect(), sx = r.width / W; return Math.round(Math.min(1, Math.max(0, (e.clientX - r.left - L * sx) / ((W - L - R) * sx))) * (pts.length - 1)); };
  // intervalo entre dois pontos: faixa, dois marcadores e a variação entre eles
  const range = (ka, kb) => {
    const a = Math.min(ka, kb), b = Math.max(ka, kb);
    sel.setAttribute('x', x(a)); sel.setAttribute('width', Math.max(0, x(b) - x(a))); sel.setAttribute('visibility', b > a ? 'visible' : 'hidden');
    show(b); if (b > a) { put(g0, a); onRange?.(pts[a], pts[b]); } else g0.setAttribute('visibility', 'hidden');
  };
  // rato: arrastar escolhe um intervalo (e ao largar faz zoom); toque: um dedo mostra os valores, dois dedos o intervalo
  let k0 = null; const touch = new Map();
  svg.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse') { if (e.button !== 0) return; k0 = at(e); show(k0); svg.setPointerCapture(e.pointerId); e.preventDefault(); return; }
    touch.set(e.pointerId, at(e));
    if (touch.size === 2) { const [p, q] = touch.values(); range(p, q); } else show(at(e));
  });
  svg.addEventListener('pointermove', e => {
    const k = at(e);
    if (e.pointerType !== 'mouse') { if (!touch.has(e.pointerId)) return; touch.set(e.pointerId, k); if (touch.size === 2) { const [p, q] = touch.values(); range(p, q); } else show(k); return; }
    if (k0 != null) range(k0, k); else show(k);
  });
  svg.addEventListener('pointerup', e => {
    if (e.pointerType !== 'mouse') { touch.delete(e.pointerId); if (!touch.size) hide(); return; }
    if (k0 == null) return;
    const k = at(e), a = Math.min(k0, k), b = Math.max(k0, k); k0 = null;
    sel.setAttribute('visibility', 'hidden'); g0.setAttribute('visibility', 'hidden');
    if (b - a >= 2 && onZoom) onZoom(pts[a].d, pts[b].d); else { show(k); onRange?.(null); }
  });
  svg.addEventListener('pointercancel', e => { touch.delete(e.pointerId); k0 = null; hide(); });
  svg.addEventListener('pointerleave', e => { if (k0 == null && e.pointerType === 'mouse') { hide(); onRange?.(null); } });
  svg.style.cursor = onZoom || onRange ? 'crosshair' : '';
}
