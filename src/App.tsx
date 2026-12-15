import { BootScreen } from './components/BootScreen';
import { afterBoot, hideBoot } from './lib/boot';
import { registerSW } from 'virtual:pwa-register';
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { useSession } from './lib/session';
import { isSetUp } from './lib/setup';
import { CLOUD } from './lib/config';
import { needsSetup, RESET_PATH } from './lib/cloudAuth';
import { thisKiosk, type KioskDevice } from './lib/kioskDevice';
import { ClockPage } from './pages/Clock';

const CLOCK_KEY = 'stockpos.clockMode';
const clockRemembered = () => { try { return localStorage.getItem(CLOCK_KEY) === '1'; } catch { return false; } };
import { homeFor, MorePage, Shell } from './components/Shell';
import { LoginPage } from './pages/Login';
import { ResetPasswordPage } from './pages/ResetPassword';
import { SetupPage } from './pages/Setup';
import { MfaPage } from './pages/Mfa';
import { PosPage } from './pages/Pos';
import { VerifyPage } from './pages/Verify';

// Cada pantalla es un archivo aparte; después de abrir se bajan todas en segundo plano para que
// cambiar de pestaña sea inmediato.
const pageLoaders: (() => Promise<unknown>)[] = [];
function page<T extends React.ComponentType<object>>(load: () => Promise<{ default: T }>) {
  pageLoaders.push(load);
  return lazy(load);
}
let prefetched = false;
function prefetchPages() {
  if (prefetched) return; prefetched = true;
  const idle = (f: () => void) => ('requestIdleCallback' in window ? requestIdleCallback(f, { timeout: 3000 }) : setTimeout(f, 300));
  // De una en una para no competir con lo que la persona está haciendo.
  const next = (i: number) => { if (i < pageLoaders.length) idle(() => { void pageLoaders[i]().catch(() => undefined).finally(() => next(i + 1)); }); };
  next(0);
}

const InventoryPage = page(() => import('./pages/Inventory'));
const ProductPage = page(() => import('./pages/Product'));
const TransferPage = page(() => import('./pages/Transfer'));
const ShiftPage = page(() => import('./pages/Shift'));
const ShiftsPage = page(() => import('./pages/Shifts'));
const PunchPage = page(() => import('./pages/Punch'));
const PunchesPage = page(() => import('./pages/Punches'));
const KioskPage = page(() => import('./pages/Kiosk'));
const MySchedulePage = page(() => import('./pages/MySchedule'));
const SchedulesPage = page(() => import('./pages/Schedules'));
const PayrollPage = page(() => import('./pages/Payroll'));
const EmployeesPage = page(() => import('./pages/Employees'));
const DocumentsPage = page(() => import('./pages/Documents'));
const CertificationsPage = page(() => import('./pages/Certifications'));
const ReportsPage = page(() => import('./pages/Reports'));
const StoresPage = page(() => import('./pages/Stores'));
const SettingsPage = page(() => import('./pages/Settings'));
const PreferencesPage = page(() => import('./pages/Preferences'));
const OutboxPage = page(() => import('./pages/Outbox'));
const NoticesPage = page(() => import('./pages/Notices'));
const CustomersPage = page(() => import('./pages/Customers'));


function AdminOnly({ children }: { children: ReactNode }) {
  const { isAdmin } = useSession();
  return isAdmin ? <>{children}</> : <Navigate to="/" replace />;
}

export function App() {
  const { ready, user, store, mfaPending, license, signOut } = useSession();
  const loc = useLocation();
  const navigate = useNavigate();
  const [setUp, setSetUp] = useState<boolean | null>(null);
  const [kiosk, setKiosk] = useState<KioskDevice | null | undefined>(CLOUD ? undefined : null);
  const [clock, setClock] = useState(clockRemembered);
  useEffect(() => { if (CLOUD) void thisKiosk().then((d) => setKiosk(d ?? null)); }, [user]);
  const openClock = (on: boolean) => {
    try { if (on) localStorage.setItem(CLOCK_KEY, '1'); else localStorage.removeItem(CLOCK_KEY); } catch { /* */ }
    setClock(on);
  };
  useEffect(() => {
    if (!CLOUD) { void isSetUp().then(setSetUp); return; }
    // Sin internet se asume que ya está configurado (la app funciona con lo guardado).
    needsSetup().then((n) => setSetUp(!n)).catch(() => setSetUp(true));
  }, [user]);

  const loading = !ready || setUp === null || kiosk === undefined;
  useEffect(() => { if (!loading) hideBoot(); }, [loading]);
  // Al abrir la app (o al entrar), ir a la pantalla de inicio de cada quien. Solo una vez: después
  // "Vender" sigue siendo Vender.
  const startedFor = useRef<string | null>(null);
  useEffect(() => {
    if (loading || !user || mfaPending || !store || startedFor.current === user.id) return;
    startedFor.current = user.id;
    const home = homeFor(user);
    if (loc.pathname === '/' && home !== '/') navigate(home, { replace: true });
  }, [loading, user, mfaPending, store]); // eslint-disable-line react-hooks/exhaustive-deps

  // El modo sin internet (service worker) baja ~3 MB: se prepara cuando la app ya se ve, no antes.
  useEffect(() => { afterBoot(() => setTimeout(() => registerSW({
    immediate: true,
    // Buscar versión nueva cada vez que se vuelve a la app (y cada 30 min), no solo al abrirla.
    onRegisteredSW(_url, reg) {
      if (!reg) return;
      const check = () => { if (navigator.onLine) void reg.update().catch(() => undefined); };
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
      setInterval(check, 30 * 60_000);
    },
  }), 1500)); }, []);
  // Con la sesión abierta, bajar las demás pantallas para que cambiar de pestaña sea inmediato.
  useEffect(() => { if (user) afterBoot(() => setTimeout(prefetchPages, 800)); }, [user]);

  // Enlace del correo para crear o cambiar la contraseña: va antes que todo lo demás.
  if (CLOUD && loc.pathname === RESET_PATH) return <ResetPasswordPage />;
  if (loc.pathname === '/verificar' && !user) return <VerifyPage standalone />;
  // Tableta autorizada en modo reloj: no necesita sesión y vuelve sola al reloj si se reinicia.
  if (kiosk && (clock || loc.pathname === '/reloj')) {
    return <ClockPage device={kiosk} backLabel={user ? 'Volver' : 'Iniciar sesión'}
      onExit={() => { openClock(false); if (loc.pathname === '/reloj') navigate('/', { replace: true }); }} />;
  }
  if (CLOUD && license && !license.ok) return <LicenseBlocked message={license.message} onSignOut={user ? signOut : undefined} />;
  if (loading) return <BootScreen />;
  if (!setUp) return <SetupPage onDone={() => setSetUp(true)} />;
  if (!user) return <LoginPage kiosk={kiosk ?? undefined} onClock={() => openClock(true)} />;
  if (mfaPending) return <MfaPage />;
  if (!store) return <div className="p-8 text-center text-ink-2">No tienes tiendas asignadas. Pide al administrador que te asigne una.</div>;

  const A = (el: ReactNode) => <AdminOnly>{el}</AdminOnly>;
  return (
    <Suspense fallback={<BootScreen />}>
      <Routes>
        <Route path="/kiosko" element={A(<KioskPage />)} />
        <Route element={<Shell />}>
          <Route index element={<PosPage />} />
          <Route path="inventario" element={<InventoryPage />} />
          <Route path="inventario/nuevo" element={<ProductPage />} />
          <Route path="inventario/exportar" element={A(<TransferPage />)} />
          <Route path="inventario/:id" element={<ProductPage />} />
          <Route path="turno" element={<ShiftPage />} />
          <Route path="turnos" element={A(<ShiftsPage />)} />
          <Route path="turnos/:id" element={A(<ShiftsPage />)} />
          <Route path="ponchar" element={<PunchPage />} />
          <Route path="ponches" element={A(<PunchesPage />)} />
          <Route path="horario" element={<MySchedulePage />} />
          <Route path="horarios" element={A(<SchedulesPage />)} />
          <Route path="nomina" element={A(<PayrollPage />)} />
          <Route path="empleados" element={A(<EmployeesPage />)} />
          <Route path="documentos" element={<DocumentsPage />} />
          <Route path="certificaciones" element={A(<CertificationsPage />)} />
          <Route path="reportes" element={A(<ReportsPage />)} />
          <Route path="clientes" element={A(<CustomersPage />)} />
          <Route path="tiendas" element={A(<StoresPage />)} />
          <Route path="configuracion" element={A(<SettingsPage />)} />
          <Route path="preferencias" element={<PreferencesPage />} />
          <Route path="mas" element={<MorePage />} />
          <Route path="salida" element={A(<OutboxPage />)} />
          <Route path="avisos" element={<NoticesPage />} />
          <Route path="verificar" element={<VerifyPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </Suspense>
  );
}

function LicenseBlocked({ message, onSignOut }: { message: string | null; onSignOut?: () => Promise<void> }) {
  return (
    <div className="grid min-h-dvh place-items-center bg-adoquin px-6 text-center text-on-adoquin">
      <div className="max-w-md">
        <p className="text-2xl font-bold">StockPOS no está disponible</p>
        <p className="mt-3 text-on-adoquin-2">{message || 'El período de prueba terminó. Comunícate con tu proveedor para activar la licencia. Tus datos están guardados.'}</p>
        {onSignOut && <button onClick={() => void onSignOut()} className="mt-8 rounded-xl bg-cal px-5 py-3 font-semibold text-ink">Cerrar sesión</button>}
      </div>
    </div>
  );
}
