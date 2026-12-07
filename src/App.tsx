import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { useSession } from './lib/session';
import { isSetUp } from './lib/setup';
import { CLOUD } from './lib/config';
import { needsSetup } from './lib/cloudAuth';
import { thisKiosk, type KioskDevice } from './lib/kioskDevice';
import { ClockPage } from './pages/Clock';

const CLOCK_KEY = 'stockpos.clockMode';
const clockRemembered = () => { try { return localStorage.getItem(CLOCK_KEY) === '1'; } catch { return false; } };
import { MorePage, Shell } from './components/Shell';
import { LoginPage } from './pages/Login';
import { SetupPage } from './pages/Setup';
import { MfaPage } from './pages/Mfa';
import { PosPage } from './pages/Pos';
import { VerifyPage } from './pages/Verify';

const InventoryPage = lazy(() => import('./pages/Inventory'));
const ProductPage = lazy(() => import('./pages/Product'));
const TransferPage = lazy(() => import('./pages/Transfer'));
const ShiftPage = lazy(() => import('./pages/Shift'));
const ShiftsPage = lazy(() => import('./pages/Shifts'));
const PunchPage = lazy(() => import('./pages/Punch'));
const PunchesPage = lazy(() => import('./pages/Punches'));
const KioskPage = lazy(() => import('./pages/Kiosk'));
const MySchedulePage = lazy(() => import('./pages/MySchedule'));
const SchedulesPage = lazy(() => import('./pages/Schedules'));
const PayrollPage = lazy(() => import('./pages/Payroll'));
const EmployeesPage = lazy(() => import('./pages/Employees'));
const DocumentsPage = lazy(() => import('./pages/Documents'));
const CertificationsPage = lazy(() => import('./pages/Certifications'));
const ReportsPage = lazy(() => import('./pages/Reports'));
const StoresPage = lazy(() => import('./pages/Stores'));
const SettingsPage = lazy(() => import('./pages/Settings'));
const PreferencesPage = lazy(() => import('./pages/Preferences'));
const OutboxPage = lazy(() => import('./pages/Outbox'));
const NoticesPage = lazy(() => import('./pages/Notices'));
const CustomersPage = lazy(() => import('./pages/Customers'));

const Spinner = () => <div className="grid min-h-[50dvh] place-items-center text-ink-3"><Loader2 className="size-6 animate-spin" aria-label="Cargando" /></div>;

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

  if (loc.pathname === '/verificar' && !user) return <VerifyPage standalone />;
  // Tableta autorizada en modo reloj: no necesita sesión y vuelve sola al reloj si se reinicia.
  if (kiosk && (clock || loc.pathname === '/reloj')) {
    return <ClockPage device={kiosk} backLabel={user ? 'Volver' : 'Iniciar sesión'}
      onExit={() => { openClock(false); if (loc.pathname === '/reloj') navigate('/', { replace: true }); }} />;
  }
  if (CLOUD && license && !license.ok) return <LicenseBlocked message={license.message} onSignOut={user ? signOut : undefined} />;
  if (!ready || setUp === null || kiosk === undefined) return <Spinner />;
  if (!setUp) return <SetupPage onDone={() => setSetUp(true)} />;
  if (!user) return <LoginPage kiosk={kiosk ?? undefined} onClock={() => openClock(true)} />;
  if (mfaPending) return <MfaPage />;
  if (!store) return <div className="p-8 text-center text-ink-2">No tienes tiendas asignadas. Pide al administrador que te asigne una.</div>;

  const A = (el: ReactNode) => <AdminOnly>{el}</AdminOnly>;
  return (
    <Suspense fallback={<Spinner />}>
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
