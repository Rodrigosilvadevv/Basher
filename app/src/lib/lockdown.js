// Trava a tela: sem pinça, sem duplo toque para zoom, sem arrastar a página para os lados.
// O mapa continua com zoom próprio (Leaflet usa eventos de toque, não os de "gesture").
export function lockdown() {
  const stop = (e) => e.preventDefault();
  ['gesturestart', 'gesturechange', 'gestureend'].forEach((ev) =>
    document.addEventListener(ev, stop, { passive: false }),
  );

  document.addEventListener(
    'touchmove',
    (e) => {
      if (e.touches.length > 1 && !e.target.closest?.('.leaflet-container')) e.preventDefault();
    },
    { passive: false },
  );

  let lastTouch = 0;
  document.addEventListener(
    'touchend',
    (e) => {
      const now = Date.now();
      if (now - lastTouch < 300 && !e.target.closest?.('.leaflet-container, input, textarea')) e.preventDefault();
      lastTouch = now;
    },
    { passive: false },
  );

  // zoom de trackpad / ctrl+roda no desktop
  window.addEventListener('wheel', (e) => { if (e.ctrlKey) e.preventDefault(); }, { passive: false });
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && ['+', '-', '=', '0'].includes(e.key)) e.preventDefault();
  });

  // Teclado: o app encolhe para a área visível acima do teclado.
  // Antes a página era "puxada" de volta para o topo enquanto o teclado abria,
  // e o campo de mensagem ficava escondido atrás dele.
  const root = document.documentElement;
  const vv = window.visualViewport;
  const fit = () => {
    const h = vv ? vv.height : window.innerHeight;
    root.style.setProperty('--app-h', `${Math.round(h)}px`);
    const kb = window.innerHeight - h > 120 || root.dataset.kbNative === '1';
    root.classList.toggle('kb-open', kb);
    if (window.scrollX || window.scrollY) window.scrollTo(0, 0);
    if (kb) window.dispatchEvent(new Event('basher:keyboard'));
  };
  fit();
  vv?.addEventListener('resize', fit);
  vv?.addEventListener('scroll', fit);
  window.addEventListener('resize', fit);
  window.addEventListener('scroll', () => { if (window.scrollX || window.scrollY) window.scrollTo(0, 0); }, { passive: true });
  window.addEventListener('focusin', () => setTimeout(fit, 60));
  window.addEventListener('focusout', () => setTimeout(fit, 60));
}

// No app nativo (iOS/Android) o plugin Keyboard redimensiona a tela de verdade.
export async function nativeKeyboard() {
  try {
    const { Keyboard } = await import('@capacitor/keyboard');
    const root = document.documentElement;
    const on = () => { root.dataset.kbNative = '1'; root.classList.add('kb-open'); window.dispatchEvent(new Event('basher:keyboard')); };
    const off = () => { root.dataset.kbNative = '0'; root.classList.remove('kb-open'); };
    Keyboard.addListener('keyboardWillShow', on);
    Keyboard.addListener('keyboardDidShow', on);
    Keyboard.addListener('keyboardWillHide', off);
    Keyboard.setAccessoryBarVisible?.({ isVisible: false }).catch(() => {});
  } catch { /* web */ }
}
