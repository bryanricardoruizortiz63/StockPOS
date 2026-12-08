import { bootVisible } from '../lib/boot';

/**
 * Cargando dentro de la app: el código de barras del ícono con la línea de escáner, en pequeño.
 * Al abrir la app no se pinta nada aquí: la pantalla completa de index.html (#boot) sigue encima.
 * Los estilos están en index.html.
 */
export function BootScreen() {
  if (bootVisible()) return null;
  return (
    <div className="boot boot-inline" role="status" aria-live="polite">
      <svg className="boot-code" viewBox="96 104 320 304" aria-hidden="true">
        <g className="boot-bars">
          <rect x="96" y="120" width="48" height="272" rx="8" /><rect x="168" y="120" width="24" height="272" rx="6" />
          <rect x="216" y="120" width="56" height="272" rx="8" /><rect x="296" y="120" width="24" height="272" rx="6" />
          <rect x="344" y="120" width="72" height="272" rx="8" />
        </g>
        <g className="boot-beam">
          <rect x="88" y="-16" width="336" height="32" className="boot-glow" />
          <rect x="88" y="-3" width="336" height="6" rx="3" className="boot-line" />
        </g>
      </svg>
      <p className="boot-msg">Cargando…</p>
    </div>
  );
}
