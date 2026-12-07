/**
 * Registro de errores para el proveedor de la app (no para las tiendas).
 * Manda al servidor solo lo técnico: tipo, mensaje, pila, pantalla, versión y navegador.
 * Los datos personales se borran aquí y otra vez en el servidor (private.scrub).
 * Sin internet se guardan en cola (máximo 20) y se mandan al volver.
 */
import { CLOUD } from './config';
import { supabase } from './cloud';

export type ErrorKind = 'error' | 'promesa' | 'pantalla' | 'sync' | 'servidor';

export const APP_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev';

const QKEY = 'stockpos:errores';
let storeId: string | undefined;
const recent = new Map<string, number>();

/** La tienda activa (solo su id) para saber dónde pasó. */
export function setErrorContext(c: { storeId?: string }) { storeId = c.storeId; }

/** Quita correos, tokens, llaves, ids, parámetros de direcciones y números largos (teléfonos, montos). */
export function scrub(t: string): string {
  return t
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[correo]')
    .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[token]')
    .replace(/(sb_[a-z]+_|sk_|pk_|re_)[\w-]{8,}/g, '[llave]')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':id')
    .replace(/(https?:\/\/[^\s?#)]*)[?#][^\s)]*/g, '$1')
    .replace(/\$?\d[\d,. -]{5,}\d/g, '[número]');
}

/** Errores que no son fallas de la app: sin internet, extensiones del navegador, avisos del navegador. */
export function ignorable(msg: string, stack = ''): boolean {
  return /Failed to fetch$|Load failed|NetworkError|network error|Sin conexión|ResizeObserver loop|AbortError|The operation was aborted|^Script error\.?$/i.test(msg)
    || /(chrome|moz|safari(-web)?)-extension:\/\//.test(stack);
}

/** Una pantalla que no cargó porque se publicó una versión nueva: se arregla recargando. */
export function isStaleChunk(msg: string): boolean {
  return /dynamically imported module|Importing a module script failed|Loading chunk|ChunkLoadError/i.test(msg);
}

function browserName(): string {
  if (typeof navigator === 'undefined') return '';
  const ua = navigator.userAgent;
  const os = /iPhone|iPad|iPod/.test(ua) ? `iOS ${(/OS (\d+)_/.exec(ua) ?? [])[1] ?? ''}`
    : /Android/.test(ua) ? `Android ${(/Android (\d+)/.exec(ua) ?? [])[1] ?? ''}`
    : /Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'Otro';
  const br = /Edg\//.test(ua) ? 'Edge' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /FxiOS|Firefox\//.test(ua) ? 'Firefox'
    : /Safari\//.test(ua) ? 'Safari' : 'Otro';
  const app = typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches ? ' (app)' : '';
  return `${os.trim()} ${br}${app}`;
}

function route(): string {
  if (typeof location === 'undefined') return '';
  const base = import.meta.env.BASE_URL.replace(/\/$/, '');
  return scrub(location.pathname.slice(base.length) || '/').replace(/\/\d+(?=\/|$)/g, '/:n');
}

type Item = { kind: ErrorKind; message: string; stack?: string; route: string; version: string; browser: string; storeId?: string };

function readQueue(): Item[] {
  try { return JSON.parse(localStorage.getItem(QKEY) || '[]'); } catch { return []; }
}
function writeQueue(q: Item[]) {
  try { if (q.length) localStorage.setItem(QKEY, JSON.stringify(q.slice(-20))); else localStorage.removeItem(QKEY); } catch { /* sin almacenamiento */ }
}

let flushing = false;
/** Manda los errores en cola. */
export async function flushErrors() {
  if (!CLOUD || flushing || (typeof navigator !== 'undefined' && !navigator.onLine)) return;
  const q = readQueue();
  if (!q.length) return;
  flushing = true;
  let sent = 0;
  try {
    for (const it of q) {
      const { error } = await supabase.rpc('log_app_error', { p: it });
      if (error) break;
      sent++;
    }
  } catch { /* se intenta luego */ } finally {
    // Quitar solo lo que se mandó: mientras tanto pudieron entrar errores nuevos a la cola.
    const now = readQueue();
    writeQueue(now.slice(Math.min(sent, now.length)));
    flushing = false;
  }
  if (sent && sent === q.length && readQueue().length) void flushErrors();
}

/** Anota un error. El mismo error no se manda más de una vez cada 5 minutos desde este equipo. */
export function reportError(kind: ErrorKind, err: unknown, where?: string) {
  try {
    const e = err instanceof Error ? err : null;
    const raw = e ? `${e.name && e.name !== 'Error' ? `${e.name}: ` : ''}${e.message}`
      : typeof err === 'string' ? err
      : err && typeof err === 'object' && 'message' in err ? `${String((err as { code?: unknown }).code ?? '')} ${String((err as { message: unknown }).message)}`.trim()
      : (() => { try { return JSON.stringify(err); } catch { return String(err); } })();
    const stack = e?.stack ?? '';
    if (!raw || ignorable(e?.message ?? raw, stack)) return;
    const message = scrub(`${where ? `${where}: ` : ''}${raw}`).slice(0, 500);
    const key = `${kind}|${message}`;
    const now = Date.now();
    if ((recent.get(key) ?? 0) > now - 5 * 60_000) return;
    recent.set(key, now);
    if (import.meta.env.DEV) console.warn('[registro de errores]', kind, message);
    if (!CLOUD) return;
    writeQueue([...readQueue(), {
      kind, message, stack: scrub(stack).slice(0, 4000), route: route(), version: APP_VERSION, browser: browserName(), storeId,
    }]);
    void flushErrors();
  } catch { /* el registro nunca debe romper la app */ }
}

let installed = false;
/** Escucha los errores que nadie atrapó. */
export function installErrorLog() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener('error', (ev) => {
    if (ev.error || ev.message) reportError('error', ev.error ?? ev.message);
  });
  window.addEventListener('unhandledrejection', (ev) => reportError('promesa', ev.reason));
  window.addEventListener('online', () => { void flushErrors(); });
  void flushErrors();
}
