export const uid = () => crypto.randomUUID();

/** URL absoluta dentro de la app (respeta el subdirectorio de GitHub Pages). */
export const appUrl = (path = '') => `${typeof location === 'undefined' ? '' : location.origin}${import.meta.env.BASE_URL}${path.replace(/^\//, '')}`;
export const asset = (path: string) => `${import.meta.env.BASE_URL}${path.replace(/^\//, '')}`;

export const DEFAULT_TZ = 'America/Puerto_Rico';

/**
 * Zona horaria y formato de hora activos. La zona es la de la tienda activa (la fija el admin);
 * el formato 12/24 h es preferencia de cada usuario. Los fija la sesión con setTimePrefs.
 */
let TZ = DEFAULT_TZ;
let H12 = true;
export function setTimePrefs(p: { tz?: string; hour12?: boolean }) {
  if (p.tz) TZ = validTz(p.tz) ? p.tz : DEFAULT_TZ;
  if (p.hour12 != null) H12 = p.hour12;
}
export const activeTz = () => TZ;
export const uses12h = () => H12;

export function validTz(tz: string) {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; }
}

/** Fecha YYYY-MM-DD en la zona de la tienda. */
export function dayKey(ts: number | Date = Date.now(), tz = TZ): string {
  const d = typeof ts === 'number' ? new Date(ts) : ts;
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

export function fmtDate(ts: number | string, opts: Intl.DateTimeFormatOptions = { dateStyle: 'medium' }) {
  const d = typeof ts === 'string' ? new Date(ts + (ts.length === 10 ? 'T12:00:00' : '')) : new Date(ts);
  const hasTime = opts.timeStyle || opts.hour;
  return new Intl.DateTimeFormat('es-PR', { timeZone: TZ, ...(hasTime ? { hour12: H12 } : {}), ...opts }).format(d);
}
export const fmtDateTime = (ts: number) => fmtDate(ts, { dateStyle: 'medium', timeStyle: 'short' });
export const fmtTime = (ts: number) => fmtDate(ts, { timeStyle: 'short' });

/** "HH:mm" de un horario → "9:00 a. m." o "09:00" según la preferencia. */
export function fmtClock(hhmm: string, compact = false): string {
  const [h, m] = hhmm.split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return hhmm;
  if (!H12) return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  const base = `${h % 12 || 12}:${String(m).padStart(2, '0')}`;
  return compact ? `${base}${h < 12 ? 'a' : 'p'}` : `${base} ${h < 12 ? 'a. m.' : 'p. m.'}`;
}

/** Diferencia (ms) entre la hora de pared de `tz` y UTC en el instante `ts`. */
function tzOffset(ts: number, tz: string): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(new Date(ts));
  const g = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second')) - Math.floor(ts / 1000) * 1000;
}

/** Hora de pared "YYYY-MM-DDTHH:mm[:ss]" en la zona de la tienda → instante (ms). */
export function zonedToTs(local: string, tz = TZ): number {
  const [d, t = '00:00'] = local.split('T');
  const [y, mo, da] = d.split('-').map(Number);
  const [h, mi, se = '0'] = t.split(':');
  const ms = Number(se.split('.')[1]?.padEnd(3, '0') ?? 0);
  const guess = Date.UTC(y, mo - 1, da, Number(h), Number(mi), Number(se.split('.')[0]), ms);
  let ts = guess - tzOffset(guess, tz);
  ts = guess - tzOffset(ts, tz); // segunda pasada por si cae en un cambio de horario
  return ts;
}
/** Instante → "YYYY-MM-DDTHH:mm" en la zona de la tienda, para <input type="datetime-local">. */
export function tsToZonedInput(ts: number, tz = TZ): string {
  return new Date(ts + tzOffset(ts, tz)).toISOString().slice(0, 16);
}
export const dayStart = (day: string, tz = TZ) => zonedToTs(`${day}T00:00:00`, tz);
export const dayEnd = (day: string, tz = TZ) => zonedToTs(`${day}T23:59:59.999`, tz);

/** Zonas para elegir: las de América primero. */
export function timeZoneOptions(): string[] {
  const all: string[] = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? [DEFAULT_TZ, 'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles'];
  const list = all.includes(DEFAULT_TZ) ? all : [DEFAULT_TZ, ...all];
  return [...list.filter((z) => z.startsWith('America/')), ...list.filter((z) => !z.startsWith('America/'))];
}
/** "America/Puerto_Rico" → "Puerto Rico (UTC−4)". */
export function tzLabel(tz: string): string {
  const name = tz.split('/').pop()!.replace(/_/g, ' ');
  const off = Math.round(tzOffset(Date.now(), tz) / 60000);
  const sign = off < 0 ? '−' : '+';
  const a = Math.abs(off);
  return `${name} (UTC${sign}${Math.floor(a / 60)}${a % 60 ? ':' + String(a % 60).padStart(2, '0') : ''})`;
}

/** Parse YYYY-MM-DD como mediodía UTC para aritmética de días segura. */
export function parseDay(day: string): Date {
  return new Date(day + 'T12:00:00Z');
}
export function addDays(day: string, n: number): string {
  const d = parseDay(day);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export function weekdayOf(day: string): number {
  return parseDay(day).getUTCDay();
}
export function daysBetween(a: string, b: string): number {
  return Math.round((parseDay(b).getTime() - parseDay(a).getTime()) / 86400000);
}
export function startOfWeek(day: string): string {
  return addDays(day, -weekdayOf(day));
}

export function clsx(...xs: (string | false | null | undefined)[]) {
  return xs.filter(Boolean).join(' ');
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Pone el color de fachada de la tienda en la app y en la barra de la hora del teléfono. */
export function applyFacade(color: string) {
  document.documentElement.dataset.facade = color;
  const c = getComputedStyle(document.documentElement).getPropertyValue('--facade').trim();
  if (c) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', c);
}
