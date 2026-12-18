// Leitura de extratos bancários (ActivoBank e outros) no próprio dispositivo.
// Aceita CSV/TXT, Excel .xlsx e o "Excel" em HTML que muitos bancos exportam.

/* ---------- ficheiro → linhas (array de arrays) ---------- */
export async function readRows(file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  if (buf[0] === 0x50 && buf[1] === 0x4b) return readXlsx(buf);
  if (buf[0] === 0xd0 && buf[1] === 0xcf) throw new Error('este Excel é do formato antigo (.xls). No ActivoBank escolhe exportar em CSV, ou abre o ficheiro no Excel e guarda como .xlsx.');
  let txt = new TextDecoder('utf-8').decode(buf);
  if (txt.includes('�')) txt = new TextDecoder('windows-1252').decode(buf);
  if (/<table/i.test(txt)) return readHtml(txt);
  return readCsv(txt);
}

function readHtml(txt) {
  const doc = new DOMParser().parseFromString(txt, 'text/html');
  return [...doc.querySelectorAll('tr')].map(tr => [...tr.querySelectorAll('td,th')].map(td => td.textContent.replace(/\s+/g, ' ').trim()));
}

function readCsv(txt) {
  txt = txt.replace(/^﻿/, '');
  const lines = txt.split(/\r?\n/).filter(l => l.trim());
  const sample = lines.slice(0, 30).join('\n');
  const sep = [';', '\t', ','].map(s => [s, sample.split(s).length]).sort((a, b) => b[1] - a[1])[0][0];
  return lines.map(l => {
    const out = []; let cur = '', q = false;
    for (let i = 0; i < l.length; i++) {
      const ch = l[i];
      if (q) { if (ch === '"') { if (l[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
      else if (ch === '"') q = true;
      else if (ch === sep) { out.push(cur.trim()); cur = ''; }
      else cur += ch;
    }
    out.push(cur.trim());
    return out;
  });
}

async function unzip(buf, wanted) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66000); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('ficheiro Excel inválido');
  let p = dv.getUint32(eocd + 16, true); const n = dv.getUint16(eocd + 10, true), out = {};
  const dec = new TextDecoder();
  for (let k = 0; k < n; k++) {
    const method = dv.getUint16(p + 10, true), size = dv.getUint32(p + 20, true);
    const nl = dv.getUint16(p + 28, true), el = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
    const name = dec.decode(buf.subarray(p + 46, p + 46 + nl));
    p += 46 + nl + el + cl;
    if (!wanted(name)) continue;
    const start = off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true);
    const raw = buf.subarray(start, start + size);
    out[name] = method === 0 ? dec.decode(raw) : await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
  }
  return out;
}

async function readXlsx(buf) {
  const files = await unzip(buf, n => n === 'xl/sharedStrings.xml' || /^xl\/worksheets\/sheet\d+\.xml$/.test(n));
  const xml = s => new DOMParser().parseFromString(s, 'application/xml');
  const shared = files['xl/sharedStrings.xml'] ? [...xml(files['xl/sharedStrings.xml']).getElementsByTagName('si')].map(si => [...si.getElementsByTagName('t')].map(t => t.textContent).join('')) : [];
  const sheet = Object.keys(files).filter(n => n.includes('worksheets')).sort()[0];
  if (!sheet) throw new Error('o Excel não tem folhas');
  const col = r => { let c = 0; for (const ch of r.replace(/\d+/g, '')) c = c * 26 + ch.charCodeAt(0) - 64; return c - 1; };
  return [...xml(files[sheet]).getElementsByTagName('row')].map(row => {
    const out = [];
    for (const c of row.getElementsByTagName('c')) {
      const t = c.getAttribute('t'), v = c.getElementsByTagName('v')[0]?.textContent ?? '';
      const val = t === 's' ? shared[+v] : t === 'inlineStr' ? [...c.getElementsByTagName('t')].map(x => x.textContent).join('') : t === 'str' || t === 'b' ? v : v === '' ? '' : +v;
      out[col(c.getAttribute('r') || 'A')] = val;
    }
    return Array.from(out, x => x ?? '');
  });
}

/* ---------- linhas → movimentos ---------- */
const norm = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

function parseDate(v) {
  if (typeof v === 'number' && v > 20000 && v < 80000) { const d = new Date(Date.UTC(1899, 11, 30) + v * 864e5); return d.toISOString().slice(0, 10); }
  const s = String(v ?? '').trim();
  let m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
  if (m) { const y = m[3].length === 2 ? '20' + m[3] : m[3]; return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; }
  m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  return null;
}

function parseNum(v) {
  if (typeof v === 'number') return v;
  let s = String(v ?? '').replace(/[€\s ]|EUR/gi, '');
  if (!s) return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  if (/-$/.test(s)) { neg = true; s = s.slice(0, -1); }
  if (/^[DC]$/i.test(s)) return null;
  if (s.includes(',') && s.lastIndexOf(',') > s.lastIndexOf('.')) s = s.replace(/\./g, '').replace(',', '.');
  else s = s.replace(/,/g, '');
  const n = parseFloat(s);
  return Number.isFinite(n) ? (neg ? -Math.abs(n) : n) : null;
}

// Encontra a linha de cabeçalho e as colunas de data, descrição e montante.
export function parseStatement(rows) {
  let h = -1, cols;
  for (let i = 0; i < Math.min(rows.length, 60); i++) {
    const r = rows[i].map(norm);
    const date = r.findIndex(c => /^data( (de )?(lanc|mov|oper|transac)|$)/.test(c)) >= 0 ? r.findIndex(c => /^data( (de )?(lanc|mov|oper|transac)|$)/.test(c)) : r.findIndex(c => /^data/.test(c) && !/valor/.test(c));
    const desc = r.findIndex(c => /descri|historico|movimento|detalhe|designa|referencia/.test(c));
    const amt = r.findIndex(c => /^(montante|valor|importancia|quantia)/.test(c) && !/data/.test(c));
    const deb = r.findIndex(c => /^debito/.test(c)), cred = r.findIndex(c => /^credito/.test(c));
    if (date >= 0 && desc >= 0 && (amt >= 0 || deb >= 0 || cred >= 0)) { h = i; cols = { date, desc, amt, deb, cred }; break; }
  }
  // sem cabeçalho reconhecível: adivinha pelas colunas com datas e números
  if (h < 0) {
    const dataRows = rows.filter(r => r.some(c => parseDate(c)));
    if (!dataRows.length) throw new Error('não encontrei movimentos neste ficheiro');
    const r0 = dataRows[0];
    const date = r0.findIndex(c => parseDate(c));
    const desc = r0.findIndex((c, i) => i !== date && typeof c === 'string' && /[a-z]{3}/i.test(c) && !parseDate(c));
    const amt = r0.findIndex((c, i) => i > desc && parseNum(c) !== null && !parseDate(c));
    if (desc < 0 || amt < 0) throw new Error('não reconheci as colunas do extrato');
    cols = { date, desc, amt, deb: -1, cred: -1 }; h = rows.indexOf(r0) - 1;
  }
  const out = [];
  for (const r of rows.slice(h + 1)) {
    const date = parseDate(r[cols.date]); if (!date) continue;
    const desc = String(r[cols.desc] ?? '').replace(/\s+/g, ' ').trim();
    let v = null;
    if (cols.amt >= 0) v = parseNum(r[cols.amt]);
    if (v === null && (cols.deb >= 0 || cols.cred >= 0)) {
      const d = parseNum(r[cols.deb]), c = parseNum(r[cols.cred]);
      if (d) v = -Math.abs(d); else if (c) v = Math.abs(c);
    }
    if (!v || !desc) continue;
    out.push({ date, desc, amount: Math.round(v * 100) / 100 });
  }
  if (!out.length) throw new Error('não encontrei movimentos neste ficheiro');
  return out;
}

/* ---------- categorias automáticas ---------- */
const RULES = [
  ['inv', 'Investimentos', /trade ?republic|degiro|\bxtb\b|interactive brokers|\bibkr\b|lightyear|freedom ?24|bison|binance|coinbase|kraken|bitpanda|etoro|scalable|\bppr\b|aforro|\bigcp\b|tesouro|fundo|corretora|invest/],
  ['inc', 'Salário', /vencimento|salario|ordenado|remuneracao|processamento sal/],
  ['exp', 'Transportes', /est servico|energy|combust|galp|\bbp\b|repsol|prio|cepsa|\bmoove|via ?verde|bxval|oebb|comboio|ryanair|easyjet|brisa|\buber\b|\bbolt\b|cp comboios|\bcp\b|metro|carris|navegante|\bstcp\b|parque|estaciona|emel|fertagus|portagem|uber/],
  ['exp', 'Alimentação', /continente|pingo doce|lidl|aldi|auchan|intermarche|mercadona|minipreco|el corte ingles super|supermerc|superm|mercearia|talho|padaria|pastelaria|glovo|uber ?eats|bolt food|restaura|billa|spar\b|mcdonald|burger king|\bkfc\b|telepizza|cafe|starbucks|h3\b|vitaminas/],
  ['exp', 'Casa', /renda|condominio|\bedp\b|endesa|goldenergy|iberdrola|galp energia|epal|aguas|smas|meo\b|\bnos\b|vodafone|digi\b|nowo|ikea|leroy|aki\b|worten|seguro|fidelidade|real vida|prestacao|credito habit/],
  ['exp', 'Subscrições', /netflix|spotify|disney|hbo|\bmax\b|prime video|amazon prime|apple\.com|icloud|google|youtube|chatgpt|openai|anthropic|claude|microsoft|xbox|playstation|steam|ginasio|fitness|solinca|holmes place|basic.?fit/],
  ['exp', 'Saúde', /farmacia|cuf\b|luz saude|lusiadas|hospital|clinica|dentista|wells|optica|multiopticas|medico/],
  ['exp', 'Educação', /escola|colegio|universidade|faculdade|propina|livraria|bertrand|fnac|wook/],
  ['exp', 'Levantamentos', /^lev (atm|num)\b|levantamento/],
  ['exp', 'Lazer', /cinema|nos cinemas|ticketline|bol\.pt|booking|airbnb|\btap\b|hotel|viagem|zara|primark|h&m|decathlon|sport zone|amazon|aliexpress|shein/],
];

// learned: mapa descrição normalizada → {type, cat} vindo dos movimentos já existentes
export function categorize(row, learned) {
  const d = norm(row.desc).replace(/\d{2,}/g, '').replace(/\s+/g, ' ').trim();
  if (learned.has(d)) return learned.get(d);
  for (const [type, cat, re] of RULES) {
    if (!re.test(d)) continue;
    if (type === 'inv' && row.amount > 0) continue; // dinheiro a entrar de uma corretora não é "investir"
    if (type === 'inc' && row.amount < 0) continue;
    if (type === 'exp' && row.amount > 0) return { type: 'inc', cat: '' };
    return { type, cat };
  }
  return { type: row.amount > 0 ? 'inc' : 'exp', cat: '' }; // não percebido: categoria por preencher
}
export const learnKey = desc => norm(desc).replace(/\d{2,}/g, '').replace(/\s+/g, ' ').trim();

// id estável: importar o mesmo extrato duas vezes não duplica
export function bankId(row, n) {
  const s = `${row.date}|${row.amount}|${norm(row.desc)}|${n}`;
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return 'bk-' + row.date.replace(/-/g, '') + '-' + (h >>> 0).toString(36);
}

// "COMPRA 1234 CONTINENTE LISBOA" → "Continente Lisboa"
export function niceDesc(d) {
  let s = d.replace(/^(compra|pagamento|pag bxval-?|pag\.?|pgt\.?)\s+/i, '').replace(/^\d{4}\s+/, '').replace(/\b(po )?contactless\b/i, '').replace(/^lev (atm|num)\s+(\d{4}|mtm\d+)\s+/i, 'Levantamento ').replace(/^trf\.? p\/o\s+/i, 'Transf. de ').replace(/^trf p\/\s+/i, 'Transf. para ').replace(/^trf mb way p\/\s+/i, 'MB WAY para ').replace(/^trf mb way de\s+/i, 'MB WAY de ').replace(/\s+/g, ' ').trim();
  const head = s.match(/^(Transf\. (de|para)|MB WAY (de|para)|Levantamento) /)?.[0] || '';
  let tail = s.slice(head.length);
  if (tail === tail.toUpperCase()) tail = tail.toLowerCase().replace(/(^|[\s/.-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());
  s = head + tail;
  return s || d;
}

/* ---------- PDF (ActivoBank e outros com colunas Débito / Crédito) ---------- */
let pdfjs;
async function pdfPages(buf) {
  pdfjs ??= await import('/vendor/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = '/vendor/pdf.worker.min.mjs';
  const doc = await pdfjs.getDocument({ data: buf, isEvalSupported: false }).promise, pages = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const tc = await (await doc.getPage(n)).getTextContent();
    pages.push(tc.items.filter(i => i.str.trim()).map(i => ({ s: i.str.trim(), x: i.transform[4], y: i.transform[5], w: i.width })));
  }
  return pages;
}

const AMT = /^-?\d{1,3}(?:[ .\u00a0]\d{3})*[.,]\d{2}-?$/;
const pdfNum = s => { const neg = /-/.test(s); s = s.replace(/[- \u00a0]/g, ''); s = /,\d{2}$/.test(s) ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, ''); const n = parseFloat(s); return neg ? -n : n; };

// pages: [[{s, x, y, w}]] — função pura, para se poder testar fora do browser
export function parsePdfPages(pages) {
  const all = pages.flat().map(i => i.s).join(' ');
  const per = all.match(/(\d{4})[/.-](\d{2})[/.-]\d{2}\s+A\s+(\d{4})[/.-](\d{2})[/.-]\d{2}/i);
  const endY = per ? +per[3] : new Date().getFullYear(), endM = per ? +per[4] : 12;
  const out = [];
  for (const items of pages) {
    // linhas: agrupa por altura (tolerância de 2 pt)
    const rows = [];
    for (const it of [...items].sort((a, b) => b.y - a.y || a.x - b.x)) {
      const r = rows.find(r => Math.abs(r.y - it.y) <= 2);
      r ? r.items.push(it) : rows.push({ y: it.y, items: [it] });
    }
    for (const r of rows) r.items.sort((a, b) => a.x - b.x);
    // colunas pelo cabeçalho
    const hdr = rows.find(r => r.items.some(i => /^d[eé]bito$/i.test(i.s)) && r.items.some(i => /^cr[eé]dito$/i.test(i.s)));
    if (!hdr) continue;
    const col = re => { const i = hdr.items.find(i => re.test(i.s)); return i ? i.x + i.w : null; };
    const cols = [['deb', col(/^d[eé]bito$/i)], ['cred', col(/^cr[eé]dito$/i)], ['saldo', col(/^saldo$/i)]].filter(c => c[1] != null);
    const descX = (hdr.items.find(i => /^descri/i.test(i.s)) || hdr.items[0]).x - 8;
    const amtStart = Math.min(...cols.map(c => c[1])) - 90;
    for (const r of rows) {
      if (r.y >= hdr.y) continue;
      const first = r.items[0];
      const dm = first && first.s.match(/^(\d{2})[./-](\d{2})(?:[./-](\d{2,4}))?/);
      if (!dm || first.x > descX) continue;
      // junta números partidos ("2" + "800.00")
      const toks = [];
      for (const it of r.items.slice(1)) {
        const last = toks[toks.length - 1];
        if (last && it.x - (last.x + last.w) < 8 && /^-?\d{1,3}$|\d{3}$/.test(last.s) && /^\d{3}([.,]\d{2})?-?$/.test(it.s) && last.x > amtStart) { last.s += ' ' + it.s; last.w = it.x + it.w - last.x; }
        else toks.push({ ...it });
      }
      let deb = 0, cred = 0; const desc = [];
      for (const t of toks) {
        if (t.x >= amtStart && AMT.test(t.s)) {
          const right = t.x + t.w, c = cols.reduce((a, b) => Math.abs(b[1] - right) < Math.abs(a[1] - right) ? b : a);
          if (c[0] === 'deb') deb = pdfNum(t.s); else if (c[0] === 'cred') cred = pdfNum(t.s);
        } else if (t.x >= descX && t.x < amtStart + 60) desc.push(t.s);
      }
      // a descrição às vezes vem numa linha ligeiramente acima (sem data)
      if (!desc.length) {
        const up = rows.find(o => o !== r && o.y > r.y && o.y - r.y <= 3 && o.items[0].x >= descX);
        if (up) desc.push(...up.items.filter(i => i.x < amtStart).map(i => i.s));
      }
      const amount = cred ? Math.abs(cred) : deb ? -Math.abs(deb) : 0;
      if (!amount || !desc.length) continue;
      out.push({ a: +dm[1], b: +dm[2], y: dm[3], desc: desc.join(' ').replace(/\s+/g, ' ').trim(), amount: Math.round(amount * 100) / 100 });
    }
  }
  if (!out.length) throw new Error('não encontrei movimentos neste PDF');
  // ActivoBank escreve MM.DD, outros bancos DD.MM: decide para o extrato inteiro
  const startM = per ? +per[2] : null;
  const md = out.some(r => r.b > 12) || (!out.some(r => r.a > 12) && startM != null && out.every(r => r.a === startM || r.a === endM));
  return out.map(({ a, b, y, desc, amount }) => {
    const mm = md ? a : b, dd = md ? b : a;
    const yy = y ? (y.length === 2 ? 2000 + +y : +y) : (mm > endM ? endY - 1 : endY);
    return { date: `${yy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`, desc, amount };
  });
}

export async function readStatement(file) {
  const head = new Uint8Array(await file.slice(0, 5).arrayBuffer());
  if (head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46) return parsePdfPages(await pdfPages(new Uint8Array(await file.arrayBuffer())));
  return parseStatement(await readRows(file));
}
