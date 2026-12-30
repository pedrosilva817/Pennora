// Light/dark theme: follows the system until the user picks one; the choice is stored on this device.
// Runs in <head>, before first paint, so the wrong theme never flashes.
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
  // no account stored on this device: hide the app until we know whether there is a session (avoids an empty screen before login)
  try { if (!localStorage.getItem('carteira.uid')) root.dataset.boot = '1'; root.dataset.role = localStorage.getItem('carteira.role') || 'all'; } catch {}
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (!localStorage.getItem(K)) apply(sys()); });
  addEventListener('DOMContentLoaded', () => {
    apply(cur());
    document.getElementById('tema').onclick = () => { const t = cur() === 'dark' ? 'light' : 'dark'; try { localStorage.setItem(K, t); } catch {} apply(t); };
  });
})();
