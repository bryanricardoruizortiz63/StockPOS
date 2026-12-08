import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from './db';
import { needsDailyMfa } from './auth';
import { CLOUD } from './config';
import { setActor } from './actor';
import type { Store, User } from './types';
import { supabase, licenseStatus, type License } from './cloud';
import { cloudSignOut, currentAal, loadProfile, mfaDoneToday } from './cloudAuth';
import { startSync, syncNow } from './sync';
import { dayKey, DEFAULT_TZ, setTimePrefs } from './util';
import { setErrorContext } from './errorlog';
import { PendingSignOut } from '../components/PendingSignOut';

interface SessionValue {
  ready: boolean;
  user?: User;
  store?: Store;
  stores: Store[];
  mfaPending: boolean;
  isAdmin: boolean;
  license: License | null;
  signIn: (u: User) => void;
  signOut: () => Promise<void>;
  switchStore: (id: string) => void;
  refreshMfa: () => Promise<void>;
}

const Ctx = createContext<SessionValue | null>(null);
const KEY = 'stockpos.session';

type Sess = { userId?: string; storeId?: string; /** Día de trabajo en que entró (ver workDay). */ day?: string };

/** Día de trabajo: cambia a las 4:00 a. m. (hora de la tienda) para no sacar a nadie a medianoche. */
export const workDay = (now = Date.now()) => dayKey(now - 4 * 3600_000);

function readSession(): Sess {
  try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; }
}
function writeSession(v: Sess) {
  try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* modo privado */ }
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [sess, setSess] = useState(readSession);
  const [authReady, setAuthReady] = useState(!CLOUD);
  const [aal, setAal] = useState<'aal1' | 'aal2' | null>(null);
  const [license, setLicense] = useState<License | null>(null);
  const [mfaTick, setMfaTick] = useState(0);

  // Nube: la sesión la decide Supabase.
  useEffect(() => {
    if (!CLOUD) return;
    let alive = true;
    supabase.auth.getSession().then(async ({ data }) => {
      const uid = data.session?.user.id;
      if (uid) {
        if (!(await db.users.get(uid))) await loadProfile(uid).catch(() => undefined);
        setAal(await currentAal());
      }
      if (!alive) return;
      setSess((s) => (uid ? { ...s, userId: uid } : {}));
      setAuthReady(true);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT') { setSess({}); writeSession({}); }
      if (session) void currentAal().then(setAal);
    });
    return () => { alive = false; sub.subscription.unsubscribe(); };
  }, []);

  // Licencia del proveedor: se revisa al abrir y cada minuto.
  useEffect(() => {
    if (!CLOUD) return;
    const check = () => { void licenseStatus().then((l) => { if (l) setLicense(l); }); };
    check();
    const t = setInterval(check, 60_000);
    return () => clearInterval(t);
  }, []);

  const user = useLiveQuery(() => (sess.userId ? db.users.get(sess.userId) : undefined), [sess.userId]);
  const allStores = useLiveQuery(() => db.stores.orderBy('name').toArray(), [sess.userId], undefined);
  const ready = authReady && allStores !== undefined && (!sess.userId || user !== undefined);

  useEffect(() => { setActor(user?.id); }, [user?.id]);
  useEffect(() => { if (CLOUD && user) startSync(); }, [user]);

  const stores = useMemo(() => {
    if (!user || !allStores) return [];
    return user.role === 'admin' ? allStores : allStores.filter((s) => user.storeIds.includes(s.id));
  }, [user, allStores]);

  const store = stores.find((s) => s.id === sess.storeId) ?? stores[0];
  // Antes de pintar: la zona de la tienda activa y el formato de hora del usuario.
  setTimePrefs({ tz: store?.timezone ?? DEFAULT_TZ, hour12: user?.prefs?.hour12 ?? true });

  useEffect(() => {
    if (store) document.documentElement.dataset.facade = store.color;
    setErrorContext({ storeId: store?.id });
  }, [store]);

  // Cerrar sesión borra los datos del equipo: si queda algo sin subir, se avisa en vez de salir.
  const [blocked, setBlocked] = useState(0);
  const finishSignOut = useCallback(async (discard: boolean, quiet = false) => {
    if (CLOUD) {
      const left = await cloudSignOut(discard);
      if (left > 0) { if (!quiet) setBlocked(left); return; }
    }
    setBlocked(0);
    setSess({});
    writeSession({});
  }, []);
  const signOut = useCallback(() => finishSignOut(false), [finishSignOut]);

  // Usuario desactivado: el servidor ya no le acepta cambios, así que se sale de todos modos.
  useEffect(() => {
    if (user && user.active === false) void finishSignOut(true);
  }, [user, finishSignOut]);

  // Empleados: la sesión dura un día de trabajo. Al día siguiente hay que volver a entrar
  // (con Face ID / huella es un toque). Si hay cambios sin subir, espera a poder subirlos.
  const isEmployee = !!user && user.role !== 'admin';
  useEffect(() => {
    if (!CLOUD || !isEmployee) return;
    let busy = false;
    const check = () => {
      if (busy || readSession().day === workDay()) return;
      busy = true;
      void finishSignOut(false, true).finally(() => { busy = false; });
    };
    check();
    const t = setInterval(check, 60_000);
    const onShow = () => { if (document.visibilityState === 'visible') check(); };
    document.addEventListener('visibilitychange', onShow);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onShow); };
  }, [isEmployee, finishSignOut]);

  // Pedir al navegador que no borre los datos guardados (ventas sin internet) para liberar espacio.
  useEffect(() => {
    if (user) void navigator.storage?.persist?.().catch(() => false);
  }, [user]);

  const signIn = useCallback((u: User) => {
    const v = { userId: u.id, storeId: u.storeIds[0], day: workDay() };
    setSess(v);
    writeSession(v);
    if (CLOUD) { void currentAal().then(setAal); void syncNow(); }
  }, []);
  const switchStore = useCallback((id: string) => {
    setSess((s) => { const v = { ...s, storeId: id }; writeSession(v); return v; });
  }, []);
  const refreshMfa = useCallback(async () => { setAal(await currentAal()); setMfaTick((n) => n + 1); }, []);

  const mfaPending = !!user && user.role === 'admin' && (CLOUD
    ? aal !== 'aal2' || !mfaDoneToday(user.id) || mfaTick < 0
    : needsDailyMfa(user));

  const value: SessionValue = {
    ready, user: user ?? undefined, store, stores, mfaPending, isAdmin: user?.role === 'admin', license,
    signIn, signOut, switchStore, refreshMfa,
  };
  return (
    <Ctx.Provider value={value}>
      {children}
      {blocked > 0 && (
        <PendingSignOut count={blocked} onClose={() => setBlocked(0)}
          onRetry={() => finishSignOut(false)} onDiscard={() => finishSignOut(true)} />
      )}
    </Ctx.Provider>
  );
}

export function useSession() {
  const v = useContext(Ctx);
  if (!v) throw new Error('SessionProvider faltante');
  return v;
}

/** Igual que useSession pero garantiza usuario y tienda (dentro del shell). */
export function useActive() {
  const s = useSession();
  if (!s.user || !s.store) throw new Error('Sin sesión activa');
  return { ...s, user: s.user, store: s.store };
}
