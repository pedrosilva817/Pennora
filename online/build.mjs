// Monta online/index.html (uma só página) a partir da PWA em public/.
// Uso: node online/build.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const pub = join(here, '..', 'public');
const read = f => readFileSync(f, 'utf8');

let html = read(join(pub, 'index.html'));
const css = read(join(pub, 'app.css')) + `
.pxrows{display:grid;gap:8px;max-height:56vh;overflow-y:auto;padding:2px}
.pxrows label{display:grid;grid-template-columns:minmax(0,1fr) 9em;align-items:center;gap:10px;color:var(--ink);font-size:15px}
#sampleBar{background:var(--soft);border-radius:14px;padding:8px 8px 8px 16px;justify-content:space-between}
`;
const js = read(join(here, 'app-online.js')).replace(/<\/script/gi, '<\\/script');
const icon = 'data:image/svg+xml;base64,' + Buffer.from(read(join(pub, 'icon.svg'))).toString('base64');

const swaps = [
  [/<link rel="manifest"[^>]*>\n/, ''],
  [/<link rel="icon"[^>]*>\n/, ''],
  [/<link rel="apple-touch-icon"[^>]*>\n/, ''],
  [/<title>Carteira<\/title>\n/, `<title>Carteira</title>
<meta name="claude:search" content="App de finanças pessoais para registar despesas e receitas por categoria, definir um orçamento mensal, lançar movimentos recorrentes e acompanhar uma carteira de investimentos (ETFs, ações, cripto). Mostra o saldo do mês, receitas contra despesas dos últimos seis meses e o ganho de cada ativo, em tons de bege e castanho. Semelhante a um gestor de orçamento ou portfolio tracker.">
`],
  [/<link rel="stylesheet" href="\/app.css">/, () => `<style>\n${css}</style>`],
  [/src="\/icon.svg"/, `src="${icon}"`],
  [/\s*<label>Procurar ativo[\s\S]*?<\/label>\n\s*<div id="sres" class="sres"><\/div>/, ''],
  [/<div class="two">\s*<label>Preço atual \(€\)(<input[^>]*>)<\/label>\s*<label class="chk">[\s\S]*?<\/label>\s*<\/div>/, '<label>Preço atual (€)$1</label>'],
  [/<div class="band" style="padding-top:0"><div class="wrap card">\s*<h2>Os teus dados<\/h2>[\s\S]*?<\/div><\/div>\n/, `<div class="band" style="padding-top:0"><div class="wrap">
    <div id="sampleBar" class="r" hidden><span class="sub">Estás a ver dados de exemplo.</span><button id="clearSample">Remover exemplo</button></div>
    <div class="r" style="margin-top:10px"><p id="st" class="sub" style="margin:0;flex:1">A carregar…</p><button id="copyData">Copiar dados</button></div>
  </div></div>
`],
  [/<p class="sub" id="pStatus"><\/p>/, '<p class="sub">Nesta versão os preços atualizam-se à mão: usa «Atualizar preços» para os mudar todos de uma vez.</p>'],
  [/<dialog id="dLogin">[\s\S]*?<\/dialog>\n\n/, ''],
  [/<dialog id="dPaste">[\s\S]*?<\/dialog>\n\n/, ''],
  [/<div id="toast"/, `<dialog id="dPx"><form id="fPx">
  <h2>Atualizar preços</h2>
  <p class="sub" style="margin:-6px 0 4px">Preço atual de cada ativo, em euros.</p>
  <div id="pxRows" class="pxrows"></div>
  <div class="acts"><button type="button" data-close>Cancelar</button><button class="pri">Guardar</button></div>
</form></dialog>

<div id="toast"`],
  [/<script type="module" src="\/app.js"><\/script>/, () => `<script>\n${js}</script>`],
];
for (const [re, to] of swaps) {
  if (!re.test(html)) throw new Error('Não encontrei no index.html: ' + re);
  html = html.replace(re, to);
}
writeFileSync(join(here, 'index.html'), html);
console.log('online/index.html:', (html.length / 1024).toFixed(1), 'KB');
