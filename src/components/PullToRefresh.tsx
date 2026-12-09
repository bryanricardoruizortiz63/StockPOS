import { useEffect, useRef, useState } from 'react';
import { syncNow } from '../lib/sync';
import { clsx } from '../lib/util';

const TRIGGER = 72; // px que hay que bajar para refrescar
const MAX = 110;

/**
 * Deslizar hacia abajo desde arriba de la página para traer lo último del servidor (como en las
 * redes sociales). Solo con el dedo (teléfono / tableta) y cuando no hay una ventana abierta.
 * El indicador es el mismo código de barras con escáner de la pantalla de carga, en pequeño.
 */
export function PullToRefresh() {
  const [pull, setPull] = useState(0);
  const [loading, setLoading] = useState(false);
  const st = useRef<{ y: number; active: boolean } | null>(null);
  const busy = useRef(false);

  useEffect(() => {
    // Al actualizar, la página queda arriba del todo (iOS a veces la deja corrida tras el rebote).
    const toTop = () => requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
    const blocked = () => busy.current || window.scrollY > 0 || !!document.querySelector('dialog[open]');
    // Dentro de una lista con su propio scroll que no está arriba del todo, el dedo mueve esa lista.
    const innerScrolled = (el: EventTarget | null) => {
      for (let n = el as HTMLElement | null; n && n !== document.body; n = n.parentElement) {
        if (n.scrollTop > 0 && n.scrollHeight > n.clientHeight) return true;
      }
      return false;
    };
    const start = (e: TouchEvent) => {
      if (e.touches.length !== 1 || blocked() || innerScrolled(e.target)) { st.current = null; return; }
      st.current = { y: e.touches[0].clientY, active: false };
    };
    const move = (e: TouchEvent) => {
      const s = st.current;
      if (!s) return;
      const dy = e.touches[0].clientY - s.y;
      if (dy <= 0 || window.scrollY > 0) { if (s.active) setPull(0); st.current = s.active ? { ...s, active: false } : s; return; }
      s.active = true;
      if (e.cancelable) e.preventDefault(); // que no rebote la página mientras se tira
      setPull(Math.min(MAX, dy * 0.5)); // resistencia: se mueve la mitad que el dedo
    };
    const end = () => {
      const s = st.current;
      st.current = null;
      if (!s?.active) return;
      setPull((p) => {
        if (p >= TRIGGER && !busy.current) {
          busy.current = true; setLoading(true);
          toTop();
          const t0 = Date.now();
          void syncNow().catch(() => undefined).finally(() => {
            // Que se vea al menos una pasada del escáner aunque el servidor conteste rápido.
            setTimeout(() => { busy.current = false; setLoading(false); setPull(0); toTop(); }, Math.max(0, 900 - (Date.now() - t0)));
          });
          return TRIGGER;
        }
        if (window.scrollY !== 0) toTop();
        return 0;
      });
    };
    window.addEventListener('touchstart', start, { passive: true });
    window.addEventListener('touchmove', move, { passive: false });
    window.addEventListener('touchend', end);
    window.addEventListener('touchcancel', end);
    return () => {
      window.removeEventListener('touchstart', start);
      window.removeEventListener('touchmove', move);
      window.removeEventListener('touchend', end);
      window.removeEventListener('touchcancel', end);
    };
  }, []);

  const shown = loading ? TRIGGER : pull;
  // Toda la página baja con el dedo (como en las redes) y vuelve a su sitio al terminar.
  const touching = !!st.current?.active;
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--ptr', `${shown}px`);
    root.classList.toggle('ptr-anim', !touching);
  }, [shown, touching]);
  useEffect(() => () => { document.documentElement.style.removeProperty('--ptr'); }, []);
  if (!shown) return null;
  const ready = loading || pull >= TRIGGER;
  return (
    <div className="pointer-events-none fixed inset-x-0 z-20 flex justify-center" style={{ top: 'calc(env(safe-area-inset-top) + 3.5rem)' }} aria-live="polite">
      <div
        className={clsx('ptr grid size-11 place-items-center rounded-full bg-white shadow-[var(--shadow-lift)] ring-1 ring-line/70', loading && 'is-loading', !touching && 'ptr-settle')}
        style={{ transform: `translateY(${Math.max(0, shown / 2 - 22)}px) scale(${0.6 + 0.4 * Math.min(1, shown / TRIGGER)})`, opacity: Math.min(1, shown / 40) }}
        role={loading ? 'status' : undefined}>
        <svg className="boot-code" viewBox="96 104 320 304" aria-hidden="true" style={{ width: 22 }}>
          <g className="boot-bars" style={{ fill: ready ? '#2b3a52' : '#6b7486' }}>
            <rect x="96" y="120" width="48" height="272" rx="8" /><rect x="168" y="120" width="24" height="272" rx="6" />
            <rect x="216" y="120" width="56" height="272" rx="8" /><rect x="296" y="120" width="24" height="272" rx="6" />
            <rect x="344" y="120" width="72" height="272" rx="8" />
          </g>
          <g className="boot-beam" style={loading ? undefined : { transform: `translateY(${128 + 256 * Math.min(1, pull / TRIGGER)}px)` }}>
            <rect x="88" y="-16" width="336" height="32" className="boot-glow" />
            <rect x="88" y="-3" width="336" height="6" rx="3" className="boot-line" />
          </g>
        </svg>
        <span className="sr-only">{loading ? 'Actualizando…' : ready ? 'Suelta para actualizar' : 'Desliza para actualizar'}</span>
      </div>
    </div>
  );
}
