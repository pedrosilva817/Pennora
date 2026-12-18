// tema claro/escuro: segue o sistema até a pessoa escolher; a escolha fica neste aparelho.
// Corre no <head>, antes de pintar, para não haver um piscar do tema errado.
(() => {
  const K = 'carteira.tema', root = document.documentElement;
  const sys = () => matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  const cur = () => localStorage.getItem(K) || sys();
  const apply = t => {
    root.style.colorScheme = t; root.dataset.tema = t;
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', t === 'dark' ? '#000000' : '#ffffff');
    const b = document.getElementById('tema');
    if (b) { const l = t === 'dark' ? 'Mudar para modo diurno' : 'Mudar para modo noturno'; b.setAttribute('aria-label', l); b.title = l; }
  };
  apply(cur());
  // sem conta guardada neste aparelho: esconde a app até se saber se há sessão (evita ver o ecrã vazio antes do login)
  try { if (!localStorage.getItem('carteira.uid')) root.dataset.boot = '1'; } catch {}
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (!localStorage.getItem(K)) apply(sys()); });
  addEventListener('DOMContentLoaded', () => {
    apply(cur());
    document.getElementById('tema').onclick = () => { const t = cur() === 'dark' ? 'light' : 'dark'; try { localStorage.setItem(K, t); } catch {} apply(t); };
  });
})();
