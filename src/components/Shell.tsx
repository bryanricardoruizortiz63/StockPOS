import { Suspense, useEffect, useState, type ReactNode } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Bell, Boxes, CalendarDays, ChevronRight, ChartColumnBig, ClipboardCheck, Clock, FileText, LogOut, Mail, Menu, Settings,
  Contact, LayoutGrid, Plus, X, ArrowUp, ShieldCheck, ShoppingCart, Store as StoreIcon, Users, Wallet, Fingerprint,
} from 'lucide-react';
import { db } from '../lib/db';
import { useActive } from '../lib/session';
import { asset, clsx } from '../lib/util';
import { ArchivePrompt } from './ArchivePrompt';
import { SyncBadge } from './SyncBadge';
import { PunchGate } from './PunchGate';
import { thisKiosk } from '../lib/kioskDevice';
import { CLOUD } from '../lib/config';
import { APP_VERSION } from '../lib/errorlog';
import { InstallHint } from './InstallHint';
import { PasskeyOffer } from './Passkeys';
import { BootScreen } from './BootScreen';
import { PullToRefresh } from './PullToRefresh';
import { BackLink, Button, Sheet } from './ui';
import { useToast } from './toast';

interface NavItem { to: string; label: string; icon: ReactNode; tone: string; admin?: boolean; employee?: boolean; mobile?: boolean }

const I = (C: typeof Bell) => <C className="size-5" aria-hidden />;
/** Un color por área, para reconocer cada pestaña de un vistazo (claros, se leen sobre el azul). */
const TONE = {
  venta: '#f08a72', inventario: '#5ec8bd', reportes: '#b3a6f5', turno: '#c3dc6a', clientes: '#7cc0f5', cierres: '#e9a46b',
  ponche: '#f4c15d', horario: '#8fb8ff', docs: '#d9b98c', nomina: '#7ed69a', empleados: '#f29ac4', sistema: '#c4ccda',
};
const NAV: { group: string; items: NavItem[] }[] = [
  { group: 'Tienda', items: [
    { to: '/', label: 'Vender', icon: I(ShoppingCart), tone: TONE.venta, mobile: true },
    { to: '/inventario', label: 'Inventario', icon: I(Boxes), tone: TONE.inventario, mobile: true },
    { to: '/turno', label: 'Mi turno y cuadre', icon: I(Wallet), tone: TONE.turno },
    { to: '/reportes', label: 'Reportes', icon: I(ChartColumnBig), tone: TONE.reportes, admin: true, mobile: true },
    { to: '/clientes', label: 'Clientes', icon: I(Contact), tone: TONE.clientes, admin: true },
    { to: '/turnos', label: 'Cierres de turno', icon: I(ClipboardCheck), tone: TONE.cierres, admin: true },
  ] },
  { group: 'Personal', items: [
    { to: '/ponchar', label: 'Ponchar', icon: I(Fingerprint), tone: TONE.ponche, employee: true, mobile: true },
    { to: '/horario', label: 'Mi horario', icon: I(CalendarDays), tone: TONE.horario, employee: true },
    { to: '/documentos', label: 'Mis documentos', icon: I(FileText), tone: TONE.docs, employee: true },
    { to: '/ponches', label: 'Ponches', icon: I(Clock), tone: TONE.ponche, admin: true },
    { to: '/horarios', label: 'Horarios', icon: I(CalendarDays), tone: TONE.horario, admin: true },
    { to: '/nomina', label: 'Nómina', icon: I(Wallet), tone: TONE.nomina, admin: true },
    { to: '/empleados', label: 'Empleados', icon: I(Users), tone: TONE.empleados, admin: true },
    { to: '/certificaciones', label: 'Certificaciones', icon: I(FileText), tone: TONE.docs, admin: true },
  ] },
  { group: 'Sistema', items: [
    { to: '/tiendas', label: 'Tiendas', icon: I(StoreIcon), tone: TONE.sistema, admin: true },
    { to: '/configuracion', label: 'Configuración', icon: I(Settings), tone: TONE.sistema, admin: true },
    { to: '/salida', label: 'Correos enviados', icon: I(Mail), tone: TONE.sistema, admin: true },
    { to: '/preferencias', label: 'Preferencias', icon: I(Settings), tone: TONE.sistema, employee: true },
    { to: '/verificar', label: 'Verificar documento', icon: I(ShieldCheck), tone: TONE.sistema },
  ] },
];
const toneVar = (tone: string) => ({ '--tone': tone } as React.CSSProperties);

function useNav(isAdmin: boolean) {
  return NAV.map((g) => ({ ...g, items: g.items.filter((i) => (isAdmin ? !i.employee : !i.admin)) })).filter((g) => g.items.length);
}

/** Pantallas que puede ver esta persona (para escoger la de inicio). */
export const navItemsFor = (isAdmin: boolean) => NAV.flatMap((g) => g.items).filter((i) => (isAdmin ? !i.employee : !i.admin) && i.to !== '/verificar');
/** Pantalla con la que abre la app. */
export const homeFor = (u: { role: string; prefs?: { home?: string } }) => u.prefs?.home ?? (u.role === 'admin' ? '/' : '/turno');

export const MAX_TABS = 4;
/** Las pestañas fijas de abajo en el teléfono (máximo 4 más "Más"): las que escogió la persona, o las de siempre. */
function usePrimary(isAdmin: boolean) {
  const { user } = useActive();
  const all = useNav(isAdmin).flatMap((g) => g.items);
  const chosen = (user.prefs?.tabs ?? []).map((to) => all.find((i) => i.to === to)).filter((i): i is NavItem => !!i);
  return (chosen.length ? chosen : all.filter((i) => i.mobile)).slice(0, MAX_TABS);
}

function StoreSwitcher() {
  const { store, stores, switchStore } = useActive();
  if (stores.length < 2) return <span className="truncate font-bold">{store.name}</span>;
  return (
    <label className="relative flex min-w-0 items-center">
      <span className="sr-only">Tienda</span>
      <select
        value={store.id} onChange={(e) => switchStore(e.target.value)}
        className="min-w-0 cursor-pointer appearance-none truncate rounded-lg bg-transparent py-1 pr-6 pl-0 font-bold text-ink focus:outline-none"
      >
        {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
      <svg className="pointer-events-none absolute right-0 size-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="m4 6 4 4 4-4" /></svg>
    </label>
  );
}

/** En la tableta autorizada: mostrar el QR de ponche sin cerrar la sesión de quien está trabajando. */
function ClockButton() {
  const nav = useNavigate();
  const [is, setIs] = useState(false);
  useEffect(() => { if (CLOUD) void thisKiosk().then((d) => setIs(!!d)); }, []);
  if (!is) return null;
  return (
    <button onClick={() => nav('/reloj')} className="flex h-9 items-center gap-1.5 rounded-full bg-white/55 px-3 text-sm font-semibold hover:bg-white/70" aria-label="Mostrar el reloj de ponche">
      <Clock className="size-4.5" /><span className="hidden sm:inline">Reloj</span>
    </button>
  );
}

function FacadeBand() {
  const { user, store, isAdmin } = useActive();
  const nav = useNavigate();
  const shift = useLiveQuery(() => db.shifts.where('employeeId').equals(user.id).filter((s) => !s.closedAt && s.storeId === store.id).first(), [user.id, store.id]);
  const unread = useLiveQuery(() => db.notices.filter((n) => !n.read && (isAdmin ? n.forRole === 'admin' : n.userId === user.id)).count(), [user.id, isAdmin]) ?? 0;
  return (
    <>
    {/* En el teléfono va fijo (no "sticky"): así iOS lo pinta nítido detrás de la hora y la batería
        en vez de aplicarle el difuminado que pone al contenido que pasa por debajo. */}
    <header className="facade-band pt-safe sticky top-0 z-30 text-ink max-lg:fixed max-lg:inset-x-0">
      <div className="flex h-14 items-center gap-3 px-4 lg:px-6">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <StoreIcon className="size-5 shrink-0" aria-hidden />
          <StoreSwitcher />
          <span className="hidden text-sm font-medium text-ink sm:inline">· IVU {+(store.ivuRate * 100).toFixed(3)}%</span>
        </div>
        <button onClick={() => nav('/turno')} className={clsx('flex h-9 items-center gap-2 rounded-full px-3 text-sm font-semibold', shift ? 'bg-white/55' : 'bg-ink text-cal')}>
          <span className={clsx('size-2 rounded-full', shift ? 'bg-good' : 'bg-facade')} />
          <span className="sm:hidden">{shift ? 'Turno' : 'Sin turno'}</span>
          <span className="hidden sm:inline">{shift ? 'Turno abierto' : 'Sin turno'}</span>
        </button>
        <ClockButton />
        <SyncBadge />
        <button onClick={() => nav('/avisos')} className="relative grid size-10 place-items-center rounded-full hover:bg-white/40" aria-label={`Avisos${unread ? `, ${unread} sin leer` : ''}`}>
          <Bell className="size-5" />
          {unread > 0 && <span className="num absolute top-1 right-1 grid min-w-5 place-items-center rounded-full bg-bad px-1 text-[11px] font-bold text-white">{unread > 99 ? '99+' : unread}</span>}
        </button>
      </div>
    </header>
    <div className="pt-safe box-content h-14 lg:hidden" aria-hidden />
    </>
  );
}

function RailLink({ item, onClick, compact }: { item: NavItem; onClick?: () => void; compact?: boolean }) {
  return (
    <NavLink
      to={item.to} end={item.to === '/'} onClick={onClick}
      title={item.label} style={toneVar(item.tone)}
      className={({ isActive }) => clsx(
        'flex h-10 items-center gap-3 rounded-lg px-3 text-[15px] font-medium transition-colors',
        compact && 'max-xl:justify-center max-xl:px-0',
        isActive ? 'bg-cal text-ink' : 'text-on-adoquin-2 hover:bg-adoquin-soft hover:text-on-adoquin',
      )}
    >
      {({ isActive }) => (<>
        <span className={isActive ? 'tone-ink' : 'text-(--tone)'}>{item.icon}</span>
        <span className={compact ? 'max-xl:sr-only' : ''}>{item.label}</span>
      </>)}
    </NavLink>
  );
}

function Rail() {
  const { user, isAdmin, signOut } = useActive();
  const groups = useNav(isAdmin);
  return (
    <aside className="rail sticky top-0 hidden h-dvh w-[76px] shrink-0 xl:w-60 flex-col bg-adoquin text-on-adoquin lg:flex">
      <div className="flex h-14 items-center gap-2.5 px-5 max-xl:justify-center max-xl:px-0">
        <img src={asset('icon.svg')} alt="" className="size-7 rounded-md" />
        <span className="text-lg font-bold tracking-[-0.01em] max-xl:sr-only">StockPOS</span>
      </div>
      <nav className="flex-1 overflow-y-auto px-3 pb-4" aria-label="Principal">
        {groups.map((g) => (
          <div key={g.group} className="mt-4">
            <p className="px-3 pb-1.5 text-xs font-semibold text-on-adoquin-2/80 max-xl:sr-only">{g.group}</p>
            <div className="flex flex-col gap-0.5">{g.items.map((i) => <RailLink key={i.to} item={i} compact />)}</div>
          </div>
        ))}
      </nav>
      <div className="border-t border-adoquin-line p-3">
        <div className="flex items-center gap-3 rounded-lg px-2 py-2 max-xl:flex-col max-xl:px-0">
          <div className="grid size-9 shrink-0 place-items-center rounded-full bg-facade font-bold text-ink">{user.name.slice(0, 1).toUpperCase()}</div>
          <div className="min-w-0 flex-1 max-xl:sr-only">
            <p className="truncate text-sm font-semibold">{user.name}</p>
            <p className="text-xs text-on-adoquin-2">{isAdmin ? 'Administrador' : 'Empleado'}</p>
          </div>
          <button onClick={signOut} className="grid size-9 place-items-center rounded-lg text-on-adoquin-2 hover:bg-adoquin-soft hover:text-on-adoquin" aria-label="Cerrar sesión"><LogOut className="size-4.5" /></button>
        </div>
      </div>
    </aside>
  );
}

function BottomBar() {
  const { isAdmin } = useActive();
  const loc = useLocation();
  const primary = usePrimary(isAdmin);
  // "Más" queda marcado en su página y en cualquier página que no tenga pestaña propia.
  const onPrimary = primary.some((i) => (i.to === '/' ? loc.pathname === '/' : loc.pathname.startsWith(i.to)));
  const tab = (active: boolean) => clsx('tab group flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold', active ? 'is-active text-(--tone)' : 'text-on-adoquin-2');
  const pill = <span className="tab-pill" aria-hidden />;
  return (
    <nav className="pb-safe fixed inset-x-0 bottom-0 z-30 bg-adoquin text-on-adoquin lg:hidden" aria-label="Principal">
      <div className="grid h-16" style={{ gridTemplateColumns: `repeat(${primary.length + 1}, minmax(0, 1fr))` }}>
        {primary.map((i) => (
          <NavLink key={i.to} to={i.to} end={i.to === '/'} style={toneVar(i.tone)} className={({ isActive }) => tab(isActive)}>
            <span className="tab-icon">{pill}{i.icon}</span><span className="max-w-full truncate px-1">{i.label}</span>
          </NavLink>
        ))}
        <NavLink to="/mas" style={toneVar(TONE.sistema)} className={() => tab(!onPrimary)} aria-current={!onPrimary ? 'page' : undefined}>
          <span className="tab-icon">{pill}<Menu className="size-5" aria-hidden /></span>Más
        </NavLink>
      </div>
    </nav>
  );
}

/** Página "Más" del teléfono: todo lo que no está en las pestañas de abajo, agrupado. */
export function MorePage() {
  const { user, isAdmin, signOut } = useActive();
  const primary = new Set(usePrimary(isAdmin).map((i) => i.to));
  const groups = useNav(isAdmin).map((g) => ({ ...g, items: g.items.filter((i) => !primary.has(i.to)) })).filter((g) => g.items.length);
  const [editing, setEditing] = useState(false);
  return (
    <div className="mx-auto max-w-xl">
      <BackLink />
      <div className="mb-6 flex items-center gap-3">
        <div className="grid size-12 shrink-0 place-items-center rounded-full bg-facade text-lg font-bold text-ink">{user.name.slice(0, 1).toUpperCase()}</div>
        <div className="min-w-0">
          <h1 className="truncate text-xl font-bold">{user.name}</h1>
          <p className="text-sm text-ink-2">{isAdmin ? 'Administrador' : 'Empleado'}</p>
        </div>
      </div>
      <div className="flex flex-col gap-6">
        {groups.map((g) => (
          <section key={g.group}>
            <h2 className="mb-2 px-1 text-sm font-semibold text-ink-2">{g.group}</h2>
            <ul className="divide-y divide-line/70 overflow-hidden rounded-2xl bg-white ring-1 ring-line/70">
              {g.items.map((i) => (
                <li key={i.to}>
                  <NavLink to={i.to} style={toneVar(i.tone)} className="flex min-h-14 items-center gap-3.5 px-4 text-[16px] font-medium active:bg-cal">
                    <span className="tone-chip">{i.icon}</span>
                    <span className="flex-1">{i.label}</span>
                    <ChevronRight className="size-5 text-ink-3" aria-hidden />
                  </NavLink>
                </li>
              ))}
            </ul>
          </section>
        ))}
        <button onClick={() => setEditing(true)} className="flex min-h-14 items-center justify-center gap-2 rounded-2xl bg-white font-semibold ring-1 ring-line/70 active:bg-cal lg:hidden">
          <LayoutGrid className="size-5" aria-hidden />Editar pestañas de abajo
        </button>
        <TabsEditor open={editing} onClose={() => setEditing(false)} />
        <button onClick={signOut} className="flex min-h-14 items-center justify-center gap-2 rounded-2xl bg-white font-semibold text-bad ring-1 ring-line/70 active:bg-cal">
          <LogOut className="size-5" aria-hidden />Cerrar sesión
        </button>
        <p className="text-center text-xs text-ink-3">StockPOS · versión {APP_VERSION}</p>
      </div>
    </div>
  );
}

export function Shell() {
  const loc = useLocation();
  const { isAdmin } = useActive();
  const fullBleed = loc.pathname === '/';
  return (
    <div className="flex min-h-dvh">
      <Rail />
      <div className="flex min-w-0 flex-1 flex-col">
        <FacadeBand />
        <InstallHint />
        <PasskeyOffer />
        <PullToRefresh />
        {isAdmin && <ArchivePrompt />}
        <main style={{ marginTop: 'var(--ptr, 0px)' }} className={clsx('flex-1 pb-24 lg:pb-8', fullBleed ? '' : 'mx-auto w-full max-w-6xl px-4 pt-6 sm:px-6 lg:pt-8')}>
          {/* La barra y el menú se quedan; solo el contenido entra con un fundido corto. */}
          <div key={loc.pathname} className="page-in">
            <Suspense fallback={<BootScreen />}><PunchGate><Outlet /></PunchGate></Suspense>
          </div>
        </main>
      </div>
      <BottomBar />
    </div>
  );
}

/** Escoger y ordenar las pestañas de abajo (cada quien las suyas; se guarda en su perfil). */
function TabsEditor({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { user, isAdmin } = useActive();
  const toast = useToast();
  const current = usePrimary(isAdmin);
  const all = useNav(isAdmin).flatMap((g) => g.items);
  const [sel, setSel] = useState<string[]>([]);
  useEffect(() => { if (open) setSel(current.map((i) => i.to)); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const item = (to: string) => all.find((i) => i.to === to)!;
  const move = (k: number) => setSel((s) => { const n = [...s]; [n[k - 1], n[k]] = [n[k], n[k - 1]]; return n; });
  async function save(tabs: string[] | undefined) {
    await db.users.update(user.id, { prefs: { ...user.prefs, tabs } });
    toast(tabs ? 'Pestañas guardadas' : 'Pestañas como al principio');
    onClose();
  }
  const row = 'flex min-h-14 items-center gap-3 px-4';
  return (
    <Sheet open={open} onClose={onClose} title="Pestañas de abajo"
      footer={<div className="flex flex-col gap-2 sm:flex-row-reverse">
        <Button size="lg" disabled={!sel.length} onClick={() => save(sel)}>Guardar</Button>
        <Button size="lg" variant="ghost" onClick={() => save(undefined)}>Volver a las de siempre</Button>
      </div>}>
      <div className="flex flex-col gap-5 px-5 py-4">
        <section>
          <h3 className="mb-2 text-sm font-semibold text-ink-2">En la barra ({sel.length} de {MAX_TABS}) · lo demás queda en "Más"</h3>
          <ul className="divide-y divide-line/70 overflow-hidden rounded-2xl bg-white ring-1 ring-line/70">
            {sel.map((to, k) => { const i = item(to); return (
              <li key={to} className={row} style={toneVar(i.tone)}>
                <span className="tone-chip">{i.icon}</span>
                <span className="flex-1 font-medium">{i.label}</span>
                <button onClick={() => move(k)} disabled={k === 0} className="grid size-10 place-items-center rounded-lg text-ink-2 disabled:opacity-30" aria-label={`Subir ${i.label}`}><ArrowUp className="size-5" /></button>
                <button onClick={() => setSel((s) => s.filter((x) => x !== to))} className="grid size-10 place-items-center rounded-lg text-ink-2" aria-label={`Quitar ${i.label}`}><X className="size-5" /></button>
              </li>); })}
            {!sel.length && <li className={clsx(row, 'text-ink-3')}>Añade al menos una.</li>}
          </ul>
        </section>
        <section>
          <h3 className="mb-2 text-sm font-semibold text-ink-2">Puedes añadir</h3>
          <ul className="divide-y divide-line/70 overflow-hidden rounded-2xl bg-white ring-1 ring-line/70">
            {all.filter((i) => !sel.includes(i.to)).map((i) => (
              <li key={i.to} style={toneVar(i.tone)}>
                <button onClick={() => setSel((s) => [...s, i.to])} disabled={sel.length >= MAX_TABS}
                  className={clsx(row, 'w-full text-left disabled:opacity-40')} aria-label={`Añadir ${i.label}`}>
                  <span className="tone-chip">{i.icon}</span>
                  <span className="flex-1 font-medium">{i.label}</span>
                  <Plus className="size-5 text-ink-2" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
          {sel.length >= MAX_TABS && <p className="mt-2 text-sm text-ink-2">Caben {MAX_TABS}. Quita una para añadir otra.</p>}
        </section>
      </div>
    </Sheet>
  );
}
