import type { Table } from 'dexie';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { db, deleteFromServer, FROM_SERVER, setWriteListener } from './db';
import { supabase } from './cloud';
import { reportError } from './errorlog';
import { CLOUD, PROJECT_REF } from './config';

/**
 * Sincronización local ↔ Supabase.
 * - Cada escritura local queda marcada `_dirty` (middleware en db.ts) y se sube en segundo plano.
 * - Se bajan los cambios del servidor por `updated_at`, sin pisar lo que aún no se subió.
 * - Supabase Realtime avisa en cuanto cambia algo que este usuario puede ver, y se baja esa tabla al momento.
 *   Una revisión completa cada 5 minutos cubre cualquier aviso perdido.
 * - La app sigue funcionando sin internet; al volver la conexión se pone al día.
 */

type Row = Record<string, unknown>;
interface Spec {
  local: keyof typeof db & string;
  remote: string;
  key: string;
  cols: (r: Row) => { store_id?: unknown; user_id?: unknown; kind?: unknown };
  push: boolean;
  strip?: string[];
  only?: (r: Row) => boolean;
}

const s = (v: unknown) => (v == null ? null : String(v));
const SYNC_SETTINGS = new Set(['payrollRules', 'punchArchivedYears', 'publicKey']);

// El orden importa: un producto se sube antes que sus movimientos y ventas.
export const SPECS: Spec[] = [
  { local: 'stores', remote: 'stores', key: 'id', cols: (r) => ({ store_id: s(r.id) }), push: true },
  { local: 'storeSecrets', remote: 'store_secrets', key: 'id', cols: (r) => ({ store_id: s(r.id) }), push: true },
  { local: 'users', remote: 'profiles', key: 'id', cols: (r) => ({ kind: s(r.role) }), push: true,
    strip: ['salt', 'passwordHash', 'pinHash', 'totpSecret', 'passkeys', 'mfaVerifiedOn'] },
  { local: 'deductions', remote: 'deductions', key: 'id', cols: () => ({}), push: true },
  { local: 'settings', remote: 'settings', key: 'key', cols: () => ({}), push: true, only: (r) => SYNC_SETTINGS.has(String(r.key)) },
  { local: 'products', remote: 'products', key: 'id', cols: (r) => ({ store_id: s(r.storeId) }), push: true },
  { local: 'stockMoves', remote: 'stock_moves', key: 'id', cols: (r) => ({ store_id: s(r.storeId), user_id: s(r.userId) }), push: true },
  { local: 'shifts', remote: 'shifts', key: 'id', cols: (r) => ({ store_id: s(r.storeId), user_id: s(r.employeeId) }), push: true },
  { local: 'payments', remote: 'payments', key: 'idempotencyKey', cols: (r) => ({ store_id: s(r.storeId) }), push: true },
  { local: 'sales', remote: 'sales', key: 'id', cols: (r) => ({ store_id: s(r.storeId), user_id: s(r.employeeId) }), push: true },
  { local: 'punches', remote: 'punches', key: 'id', cols: (r) => ({ store_id: s(r.storeId), user_id: s(r.employeeId) }), push: false },
  { local: 'schedules', remote: 'schedules', key: 'id', cols: (r) => ({ store_id: s(r.storeId), user_id: s(r.employeeId) }), push: true },
  { local: 'bonuses', remote: 'bonuses', key: 'id', cols: (r) => ({ user_id: s(r.employeeId) }), push: true },
  { local: 'payStubs', remote: 'pay_stubs', key: 'id', cols: (r) => ({ store_id: s(r.storeId), user_id: s(r.employeeId) }), push: true },
  { local: 'certRequests', remote: 'cert_requests', key: 'id', cols: (r) => ({ store_id: s(r.storeId), user_id: s(r.employeeId) }), push: true },
  { local: 'docs', remote: 'docs', key: 'id', cols: (r) => ({ store_id: s(r.storeId), user_id: s(r.employeeId), kind: s(r.kind) }), push: false },
  { local: 'outbox', remote: 'outbox', key: 'id', cols: () => ({}), push: true, strip: ['attachment'] },
  { local: 'kioskDevices', remote: 'kiosk_devices', key: 'id', cols: (r) => ({ store_id: s(r.storeId), user_id: s(r.createdBy), kind: 'kiosk' }), push: true },
  { local: 'punchCorrections', remote: 'punch_corrections', key: 'id', cols: (r) => ({ store_id: s(r.storeId), user_id: s(r.employeeId), kind: s(r.status) }), push: true },
  { local: 'timeOff', remote: 'time_off', key: 'id', cols: (r) => ({ store_id: s(r.storeId), user_id: s(r.employeeId), kind: s(r.status) }), push: true },
  { local: 'closures', remote: 'closures', key: 'id', cols: (r) => ({ store_id: s(r.storeId), user_id: s(r.createdBy), kind: s(r.kind) }), push: true },
  { local: 'customers', remote: 'customers', key: 'id', cols: (r) => ({ store_id: s(r.storeId), user_id: s(r.createdBy) }), push: true },
  { local: 'signatures', remote: 'signatures', key: 'id', cols: (r) => ({ user_id: s(r.id) }), push: true },
  { local: 'docPins', remote: 'doc_pins', key: 'id', cols: (r) => ({ user_id: s(r.id) }), push: true },
  { local: 'notices', remote: 'notices', key: 'id', cols: (r) => ({ store_id: s(r.storeId), user_id: s(r.userId), kind: s(r.forRole) }), push: true },
];

// ---------- Estado visible para la interfaz ----------
export interface SyncState { online: boolean; pending: number; lastSync?: number; error?: string; running: boolean }
let state: SyncState = { online: typeof navigator === 'undefined' ? true : navigator.onLine, pending: 0, running: false };
const listeners = new Set<(s: SyncState) => void>();
function set(p: Partial<SyncState>) { state = { ...state, ...p }; listeners.forEach((l) => l(state)); }
export const getSyncState = () => state;
export function onSyncState(fn: (s: SyncState) => void) { listeners.add(fn); return () => { listeners.delete(fn); }; }

// ---------- Marcas de tiempo y borrados pendientes ----------
const markKey = (t: string) => `stockpos.${PROJECT_REF}.pulled.${t}`;
const TOMB_KEY = `stockpos.${PROJECT_REF}.tombstones`;
const ls = {
  get(k: string) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* modo privado */ } },
  del(k: string) { try { localStorage.removeItem(k); } catch { /* */ } },
};
function tombstones(): { table: string; key: string }[] {
  try { return JSON.parse(ls.get(TOMB_KEY) || '[]'); } catch { return []; }
}
export function clearSyncMarks() {
  for (const sp of SPECS) ls.del(markKey(sp.remote));
  ls.del(TOMB_KEY);
}

function tableOf(name: string) { return (db as unknown as Record<string, Table<Row, string>>)[name]; }

function toRemote(sp: Spec, r: Row) {
  const { _dirty: _d, _ts: _t, ...rest } = r;
  void _d; void _t;
  for (const k of sp.strip ?? []) delete rest[k];
  return { id: String(r[sp.key]), ...sp.cols(r), data: rest, deleted: false };
}

/** Una tabla que aún no existe en el servidor (migración pendiente) no detiene la sincronización. */
function missingTable(e: { code?: string; message?: string }) {
  return e.code === 'PGRST205' || e.code === '42P01' || /does not exist|could not find the table/i.test(e.message ?? '');
}

// ---------- Subir ----------
async function pushTable(sp: Spec) {
  const t = tableOf(sp.local);
  const rows = (await t.where('_dirty').equals(1).limit(200).toArray()).filter((r) => !sp.only || sp.only(r));
  if (!rows.length) return 0;
  const remote = rows.map((r) => toRemote(sp, r));
  const ids = remote.map((r) => r.id);
  // Qué filas ya existen (y el usuario puede ver): esas se actualizan; las demás se insertan.
  const { data: existing, error: selErr } = await supabase.from(sp.remote).select('id').in('id', ids);
  if (selErr) { if (missingTable(selErr)) return 0; throw selErr; }
  const have = new Set((existing ?? []).map((e) => e.id as string));
  const inserts = remote.filter((r) => !have.has(r.id));
  const failed = new Set<string>();
  if (inserts.length) {
    // Insert normal (no upsert): un upsert exige poder leer la fila, y el empleado no puede leer
    // algunas que sí puede crear (por ejemplo, avisos para el administrador).
    const { error } = await supabase.from(sp.remote).insert(inserts);
    if (error) {
      // Una a una; "ya existe" (23505) cuenta como subida.
      for (const r of inserts) {
        const { error: e1 } = await supabase.from(sp.remote).insert(r);
        if (e1 && e1.code !== '23505') failed.add(r.id), console.warn(`sync ${sp.remote} insert`, e1.message), reportError('sync', `${sp.remote} no se pudo subir (${e1.code ?? ''}): ${e1.message}`);
      }
    }
  }
  for (const r of remote.filter((x) => have.has(x.id))) {
    const { error } = await supabase.from(sp.remote).update({ data: r.data, store_id: r.store_id, user_id: r.user_id, kind: r.kind }).eq('id', r.id);
    if (error) failed.add(r.id), console.warn(`sync ${sp.remote} update`, error.message), reportError('sync', `${sp.remote} no se pudo actualizar (${error.code ?? ''}): ${error.message}`);
  }
  // Marcar limpio solo lo que no cambió mientras subía.
  for (const r of rows) {
    const id = String(r[sp.key]);
    if (failed.has(id)) continue;
    await db.transaction('rw', t, async () => {
      const cur = await t.get(id);
      if (cur && cur._ts === r._ts) await t.put({ ...cur, [FROM_SERVER]: true });
    });
  }
  return failed.size;
}

async function pushTombstones() {
  const list = tombstones();
  if (!list.length) return;
  const left: typeof list = [];
  for (const tb of list) {
    const sp = SPECS.find((x) => x.local === tb.table);
    if (!sp || !sp.push) continue;
    const { error } = await supabase.from(sp.remote).update({ deleted: true }).eq('id', tb.key);
    if (error) left.push(tb);
  }
  ls.set(TOMB_KEY, JSON.stringify(left));
}

// ---------- Bajar ----------
async function pullTable(sp: Spec) {
  const t = tableOf(sp.local);
  let since = ls.get(markKey(sp.remote)) ?? '1970-01-01T00:00:00Z';
  for (let page = 0; page < 50; page++) {
    // Se repasan 30 s hacia atrás para no perder filas confirmadas con un reloj apenas anterior.
    const from = new Date(Date.parse(since) - 30_000).toISOString();
    const { data, error } = await supabase.from(sp.remote).select('id, data, updated_at, deleted')
      .gt('updated_at', from).order('updated_at').limit(500);
    if (error) { if (missingTable(error)) return; throw error; }
    if (!data?.length) break;
    const puts: Row[] = [];
    const dels: string[] = [];
    for (const row of data) {
      const local = await t.get(row.id as string);
      if (local?._dirty) continue; // lo local gana hasta que se suba
      if (row.deleted) { if (local) dels.push(row.id as string); continue; }
      const doc = row.data as Row;
      puts.push({ ...doc, [sp.key]: doc[sp.key] ?? row.id, [FROM_SERVER]: true });
    }
    if (puts.length) await t.bulkPut(puts);
    if (dels.length) await deleteFromServer(t, dels);
    since = data[data.length - 1].updated_at as string;
    ls.set(markKey(sp.remote), since);
    if (data.length < 500) break;
  }
}

// ---------- Ciclo ----------
let timer: ReturnType<typeof setInterval> | undefined;
let pushSoon: ReturnType<typeof setTimeout> | undefined;
let running: Promise<void> | null = null;
/** Algo se escribió mientras ya corría una vuelta: hay que dar otra al terminar. */
let again = false;
let retry: ReturnType<typeof setTimeout> | undefined;
let windowHooked = false;
let channel: RealtimeChannel | undefined;
const wanted = new Set<string>();
let pullTimer: ReturnType<typeof setTimeout> | undefined;

/** Baja solo las tablas que Realtime dijo que cambiaron (se agrupan los avisos de 300 ms). */
function requestPull(remote: string) {
  wanted.add(remote);
  clearTimeout(pullTimer);
  pullTimer = setTimeout(() => { void pullSome(); }, 300);
}
async function pullSome() {
  while (running) await running.catch(() => {});
  const list = SPECS.filter((sp) => wanted.has(sp.remote));
  wanted.clear();
  if (!list.length || !timer) return;
  running = (async () => {
    set({ running: true });
    try {
      for (const sp of list) await pullTable(sp);
      set({ lastSync: Date.now(), online: true });
    } catch (e) {
      set({ error: errText(e) });
    } finally {
      set({ running: false });
      running = null;
      if (again) { again = false; void syncNow(); }
    }
  })();
  await running;
}

function subscribeRealtime() {
  if (channel) return;
  let ch = supabase.channel('stockpos-sync');
  for (const sp of SPECS) {
    ch = ch.on('postgres_changes', { event: '*', schema: 'public', table: sp.remote }, () => requestPull(sp.remote));
  }
  // Al conectarse (o reconectarse) se hace una vuelta completa por si se perdió algo mientras tanto.
  channel = ch.subscribe((status) => { if (status === 'SUBSCRIBED' && timer) void syncNow(); });
}

/** Texto de un error: los de Supabase son objetos con `message`, no instancias de Error. */
const errText = (e: unknown) => (e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : String(e));

/** Cuántos cambios de este equipo faltan por subir. */
export function pendingChanges() { return countPending(); }

async function countPending() {
  let n = tombstones().length;
  for (const sp of SPECS) {
    if (!sp.push) continue;
    const rows = tableOf(sp.local).where('_dirty').equals(1);
    n += sp.only ? (await rows.toArray()).filter(sp.only).length : await rows.count();
  }
  return n;
}

/** Para cerrar sesión: espera la vuelta en curso (pudo empezar sin internet) y solo sube lo pendiente. */
export async function pushPending(): Promise<void> {
  while (running) await running.catch(() => {});
  const { data } = await supabase.auth.getSession();
  if (!data.session) return;
  for (const sp of SPECS) if (sp.push) await pushTable(sp);
  await pushTombstones();
}

export function syncNow(): Promise<void> {
  if (!CLOUD) return Promise.resolve();
  if (running) { again = true; return running; }
  running = (async () => {
    set({ running: true });
    try {
      const { data } = await supabase.auth.getSession();
      if (!data.session) return;
      let failures = 0;
      for (const sp of SPECS) if (sp.push) failures += await pushTable(sp);
      await pushTombstones();
      for (const sp of SPECS) await pullTable(sp);
      set({ lastSync: Date.now(), error: failures ? `${failures} cambios no se pudieron subir` : undefined, online: true });
    } catch (e) {
      if (typeof navigator === 'undefined' || navigator.onLine) reportError('sync', e, 'sincronizar');
      set({ error: errText(e), online: typeof navigator === 'undefined' || navigator.onLine });
    } finally {
      set({ running: false, pending: await countPending().catch(() => state.pending) });
      running = null;
      if (again) { again = false; void syncNow(); }
      // Si algo falló, reintentar pronto en vez de esperar la revisión de 5 minutos.
      else if (state.error || state.pending) { clearTimeout(retry); retry = setTimeout(() => { if (timer) void syncNow(); }, 15_000); }
    }
  })();
  return running;
}

export function startSync() {
  if (!CLOUD || timer) return;
  setWriteListener((table, deleted) => {
    if (deleted?.length) {
      const list = tombstones();
      for (const k of deleted) list.push({ table, key: String(k) });
      ls.set(TOMB_KEY, JSON.stringify(list));
    }
    set({ pending: state.pending + 1 });
    clearTimeout(pushSoon);
    pushSoon = setTimeout(() => { void syncNow(); }, 800);
  });
  if (!windowHooked) {
    windowHooked = true;
    window.addEventListener('online', () => { set({ online: true }); if (timer) void syncNow(); });
    window.addEventListener('offline', () => set({ online: false }));
    document.addEventListener('visibilitychange', () => {
      if (!timer || document.visibilityState !== 'visible') return;
      // iOS corta la conexión en vivo cuando la app está en segundo plano: se vuelve a abrir.
      if (channel && channel.state !== 'joined') { void supabase.removeChannel(channel); channel = undefined; subscribeRealtime(); }
      void syncNow();
    });
  }
  timer = setInterval(() => { void syncNow(); }, 5 * 60_000);
  void syncNow();
  subscribeRealtime();
}

export function stopSync() {
  clearInterval(timer);
  clearTimeout(pushSoon);
  clearTimeout(pullTimer);
  clearTimeout(retry);
  timer = undefined;
  if (channel) { void supabase.removeChannel(channel); channel = undefined; }
  setWriteListener(() => {});
}
