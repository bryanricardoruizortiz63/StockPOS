/**
 * La pantalla de carga de index.html (#boot) se queda encima hasta que la app está lista, y al
 * menos una pasada completa del escáner para que se vea, y luego se desvanece.
 */
const MIN_MS = 1800; // una pasada del escáner (la animación dura 1.8 s)
let hidden = false;
const listeners: (() => void)[] = [];

export const bootVisible = () => !hidden && !!document.getElementById('boot');

export function hideBoot() {
  if (hidden) return;
  hidden = true;
  const el = document.getElementById('boot');
  const wait = Math.max(0, MIN_MS - performance.now());
  setTimeout(() => {
    listeners.splice(0).forEach((f) => f());
    if (!el) return;
    el.classList.add('boot-out');
    setTimeout(() => el.remove(), 400);
  }, wait);
}

/** Corre `f` cuando la pantalla de carga ya se fue (o enseguida si ya no está). */
export function afterBoot(f: () => void) {
  if (!document.getElementById('boot')) f(); else listeners.push(f);
}
