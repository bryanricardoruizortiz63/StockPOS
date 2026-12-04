import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { ArrowLeft, WifiOff } from 'lucide-react';
import { fetchKioskCode, forgetThisDevice, type KioskDevice } from '../lib/kioskDevice';
import { CloudError } from '../lib/cloud';
import { fmtDate, fmtTime, setTimePrefs } from '../lib/util';

/**
 * Reloj de ponche en la tableta autorizada. No necesita sesión: la tableta firma cada pedido
 * con su propia llave y el servidor le da el QR vigente (cambia cada 30 s).
 */
export function ClockPage({ device, onExit, backLabel = 'Iniciar sesión' }: { device: KioskDevice; onExit: () => void; backLabel?: string }) {
  const [img, setImg] = useState('');
  const [store, setStore] = useState<{ name: string; color: string; timezone?: string }>({ name: device.storeName, color: device.color, timezone: device.timezone });
  // La tableta es de la tienda: usa la zona de la tienda y 12 horas.
  setTimePrefs({ tz: store.timezone, hour12: true });
  const [now, setNow] = useState(Date.now());
  const [problem, setProblem] = useState<{ kind: 'offline' | 'revoked' | 'other'; text: string } | null>(null);
  const skew = useRef(0);
  const period = 30;

  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  useEffect(() => { document.documentElement.dataset.facade = store.color; }, [store.color]);

  // Pide el código al empezar cada ventana de 30 s (según la hora del servidor).
  const slot = Math.floor((now + skew.current) / 1000 / period);
  useEffect(() => {
    let alive = true;
    fetchKioskCode(device).then(async (r) => {
      if (!alive) return;
      skew.current = r.serverTime - Date.now();
      setStore(r.store);
      setImg(await QRCode.toDataURL(r.payload, { width: 640, margin: 1, color: { dark: '#1d2433', light: '#ffffff' } }));
      setProblem(null);
    }).catch((e) => {
      if (!alive) return;
      const status = e instanceof CloudError ? e.status : undefined;
      if (status === 403) setProblem({ kind: 'revoked', text: e.message });
      else if (!status) setProblem({ kind: 'offline', text: 'Sin conexión. El QR vuelve cuando regrese el internet.' });
      else setProblem({ kind: 'other', text: e.message });
      setImg('');
    });
    return () => { alive = false; };
  }, [slot, device]);

  useEffect(() => {
    let lock: { release(): Promise<void> } | undefined;
    (navigator as unknown as { wakeLock?: { request(t: string): Promise<{ release(): Promise<void> }> } }).wakeLock?.request('screen').then((l) => { lock = l; }).catch(() => {});
    return () => { void lock?.release(); };
  }, []);

  const left = period - (Math.floor((now + skew.current) / 1000) % period);

  return (
    <div className="flex min-h-dvh flex-col bg-adoquin text-on-adoquin">
      <div className="facade-band h-3" />
      <div className="flex items-center justify-between px-6 py-4">
        <button onClick={onExit} className="inline-flex items-center gap-2 text-on-adoquin-2 hover:text-on-adoquin"><ArrowLeft className="size-4" />{backLabel}</button>
        <p className="num text-on-adoquin-2">{fmtDate(now, { dateStyle: 'full' })}</p>
      </div>
      <div className="flex flex-1 flex-col items-center justify-center gap-6 px-6 pb-10 text-center">
        <h1 className="text-3xl font-bold sm:text-4xl">Ponchar en {store.name}</h1>
        <p className="num text-6xl font-bold tracking-[-0.03em] sm:text-7xl">{fmtTime(now)}</p>
        <div className="grid size-[min(78vw,420px)] place-items-center rounded-3xl bg-white p-5 text-ink shadow-[var(--shadow-lift)]">
          {img ? <img src={img} alt="Código QR para ponchar" className="size-full" />
            : problem ? (
              <div className="flex flex-col items-center gap-3 p-4">
                {problem.kind === 'offline' && <WifiOff className="size-10 text-ink-3" />}
                <p className="font-semibold">{problem.text}</p>
                {problem.kind === 'revoked' && (
                  <button onClick={async () => { await forgetThisDevice(); onExit(); }} className="mt-2 rounded-xl bg-adoquin px-4 py-2.5 text-sm font-semibold text-on-adoquin">Quitar el reloj de esta tableta</button>
                )}
              </div>
            ) : <p className="text-ink-3">Cargando código…</p>}
        </div>
        <div className="w-[min(78vw,420px)]">
          <div className="h-2 overflow-hidden rounded-full bg-adoquin-soft"><div className="h-full bg-facade transition-[width] duration-1000 ease-linear" style={{ width: `${(left / period) * 100}%` }} /></div>
          <p className="mt-2 text-sm text-on-adoquin-2">En tu teléfono: StockPOS › Ponchar › Escanear QR. El código cambia en {left} s.</p>
        </div>
      </div>
    </div>
  );
}
