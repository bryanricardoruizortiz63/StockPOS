import { Component, type ErrorInfo, type ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import { APP_VERSION, isStaleChunk, reportError } from '../lib/errorlog';
import { hideBoot } from '../lib/boot';

const RELOAD_KEY = 'stockpos:recarga-version';

/** Si una pantalla falla, muestra un aviso con "Recargar" en vez de una pantalla en blanco, y lo anota. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() { return { failed: true }; }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // Se publicó una versión nueva y esta pantalla ya no existe: recargar una vez arregla.
    if (isStaleChunk(error.message)) {
      let tried = false;
      try { tried = sessionStorage.getItem(RELOAD_KEY) === APP_VERSION; sessionStorage.setItem(RELOAD_KEY, APP_VERSION); } catch { /* */ }
      if (!tried) { location.reload(); return; }
    }
    const where = (info.componentStack ?? '').split('\n').map((l) => l.trim()).find(Boolean)?.replace(/^at /, '');
    reportError('pantalla', error, where ? `en ${where.split(' ')[0]}` : undefined);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    hideBoot();
    return (
      <div className="grid min-h-dvh place-items-center bg-cal p-6">
        <div className="max-w-sm rounded-2xl bg-white p-6 text-center ring-1 ring-line/70">
          <h1 className="text-lg font-bold">Algo falló en esta pantalla</h1>
          <p className="mt-2 text-sm text-ink-2">Lo anotamos para arreglarlo. Tus datos están guardados en este equipo.</p>
          <div className="mt-5 flex flex-col gap-2">
            <button onClick={() => location.reload()} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-adoquin px-4 font-semibold text-on-adoquin">
              <RefreshCw className="size-4" aria-hidden />Recargar
            </button>
            <button onClick={() => { location.href = import.meta.env.BASE_URL; }} className="min-h-12 rounded-xl px-4 font-semibold text-ink-2 ring-1 ring-line">
              Ir al inicio
            </button>
          </div>
        </div>
      </div>
    );
  }
}
