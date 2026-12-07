import { useEffect, useRef, useState, type ReactNode } from 'react';
import { CheckCircle2, CircleAlert, Keyboard, ScanLine } from 'lucide-react';
import { clsx } from '../lib/util';
import { Button, Input, Segmented, Sheet } from './ui';

/** Lo que devuelve quien recibe el código: un mensaje para mostrar en el lector (modo continuo). */
export type ScanFeedback = { ok: boolean; text: string } | string | void;

const prefKey = (k: string) => `stockpos:scan-continuo:${k}`;
function readPref(k?: string) {
  if (!k) return false;
  try { return localStorage.getItem(prefKey(k)) === '1'; } catch { return false; }
}

/**
 * Lector de códigos de barras y QR con la cámara.
 * Usa BarcodeDetector nativo cuando existe (Android/Chrome) y ZXing en los demás (iPhone, PC).
 * Siempre ofrece escribir el código a mano si la cámara falla.
 * Con `continuousKey`, la persona escoge "Uno a la vez" o "Continuo"; en continuo la cámara sigue
 * abierta y cada código se manda al instante (el mismo código se ignora por 1.5 s para no repetir).
 */
export function Scanner({ open, onClose, onResult, title = 'Escanear código', qr = false, manualLabel = 'Escribir el código', extra, continuousKey, continuousHint = 'Apunta a cada código; se añade solo. Toca Terminar cuando acabes.' }: {
  open: boolean; onClose: () => void;
  onResult: (code: string, continuous: boolean) => ScanFeedback | Promise<ScanFeedback>;
  title?: string; qr?: boolean; manualLabel?: string;
  /** Contenido debajo del lector (por ejemplo, la opción de ponchar manual). */
  extra?: ReactNode;
  /** Activa el selector de escaneo continuo y recuerda la preferencia con esta clave. */
  continuousKey?: string;
  /** Qué hace cada escaneo en modo continuo (se muestra antes del primero). */
  continuousHint?: string;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [manual, setManual] = useState('');
  const [continuous, setContinuous] = useState(() => readPref(continuousKey));
  const [log, setLog] = useState<{ id: number; ok: boolean; text: string }[]>([]);
  const [flash, setFlash] = useState(false);
  const done = useRef(false);
  const contRef = useRef(continuous);
  const resultRef = useRef(onResult);
  resultRef.current = onResult;
  contRef.current = continuous;

  function setMode(v: boolean) {
    setContinuous(v);
    if (continuousKey) try { localStorage.setItem(prefKey(continuousKey), v ? '1' : '0'); } catch { /* sin almacenamiento */ }
  }

  async function deliver(code: string) {
    const cont = contRef.current;
    const fb = await resultRef.current(code, cont);
    if (!cont || !fb) return;
    const item = typeof fb === 'string' ? { ok: true, text: fb } : fb;
    setLog((l) => [{ id: Date.now() + Math.random(), ...item }, ...l].slice(0, 4));
    setFlash(true); setTimeout(() => setFlash(false), 350);
  }

  useEffect(() => {
    if (!open) return;
    done.current = false;
    setError(null);
    setManual('');
    setLog([]);
    let stop = () => {};
    let cancelled = false;
    let last = { code: '', at: 0 };
    const finish = (raw: string) => {
      const code = raw.trim();
      if (done.current || !code) return;
      if (contRef.current) {
        const now = Date.now();
        if (code === last.code && now - last.at < 1500) return;
        last = { code, at: now };
        navigator.vibrate?.(40);
        void deliver(code);
        return;
      }
      done.current = true;
      navigator.vibrate?.(40);
      void deliver(code);
    };
    (async () => {
      try {
        const v = video.current!;
        const BD = (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => { detect(s: HTMLVideoElement): Promise<{ rawValue: string }[]> } }).BarcodeDetector;
        if (BD) {
          const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
          if (cancelled) { stream.getTracks().forEach((t) => t.stop()); return; }
          v.srcObject = stream;
          await v.play();
          const det = new BD({ formats: qr ? ['qr_code'] : ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf', 'qr_code'] });
          let raf = 0;
          const tick = async () => {
            if (cancelled || done.current) return;
            try { const r = await det.detect(v); if (r[0]?.rawValue) finish(r[0].rawValue); } catch { /* cuadro sin código */ }
            raf = window.setTimeout(tick, 120);
          };
          tick();
          stop = () => { clearTimeout(raf); stream.getTracks().forEach((t) => t.stop()); };
        } else {
          const { BrowserMultiFormatReader } = await import('@zxing/browser');
          const reader = new BrowserMultiFormatReader();
          const controls = await reader.decodeFromConstraints({ video: { facingMode: 'environment' } }, v, (res) => { if (res) finish(res.getText()); });
          if (cancelled) controls.stop();
          stop = () => controls.stop();
        }
      } catch {
        setError('No se pudo abrir la cámara. Revisa el permiso o escribe el código.');
      }
    })();
    return () => { cancelled = true; stop(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, qr]);

  return (
    <Sheet open={open} onClose={onClose} title={title}>
      {continuousKey && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <Segmented label="Modo de escaneo" value={continuous ? 'c' : 'u'} onChange={(v) => setMode(v === 'c')}
            options={[{ value: 'u', label: 'Uno a la vez' }, { value: 'c', label: 'Continuo' }]} />
          {continuous && <Button size="sm" onClick={onClose}>Terminar</Button>}
        </div>
      )}
      <div className={clsx('relative overflow-hidden rounded-2xl bg-adoquin-deep transition-shadow', continuous ? 'aspect-[16/9]' : 'aspect-[4/3]', flash && 'ring-4 ring-good')}>
        <video ref={video} playsInline muted className="size-full object-cover" />
        {!error && (
          <div className="pointer-events-none absolute inset-0 grid place-items-center">
            <div className={qr ? 'size-52 rounded-3xl ring-4 ring-facade' : 'h-24 w-4/5 rounded-2xl ring-4 ring-facade'} />
            <ScanLine className="absolute size-8 text-white/80" />
          </div>
        )}
        {error && <p className="absolute inset-0 grid place-items-center p-6 text-center font-medium text-on-adoquin">{error}</p>}
      </div>
      {continuous && (
        <ul className="mt-3 flex min-h-12 flex-col gap-1.5" aria-live="polite">
          {log.length === 0 && <li className="text-sm text-ink-2">{continuousHint}</li>}
          {log.map((l, i) => (
            <li key={l.id} className={clsx('flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold', l.ok ? 'bg-good-wash text-good' : 'bg-bad-wash text-bad', i > 0 && 'opacity-60')}>
              {l.ok ? <CheckCircle2 className="size-4 shrink-0" /> : <CircleAlert className="size-4 shrink-0" />}<span className="min-w-0 truncate">{l.text}</span>
            </li>
          ))}
        </ul>
      )}
      <form className="mt-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); const c = manual.trim(); if (c) { setManual(''); void deliver(c); } }}>
        <label className="sr-only" htmlFor="manual-code">{manualLabel}</label>
        <Input id="manual-code" value={manual} onChange={(e) => setManual(e.target.value)} placeholder={manualLabel} inputMode={qr ? 'text' : 'numeric'} autoComplete="off" />
        <Button type="submit" variant="secondary" icon={<Keyboard className="size-4" />} disabled={!manual.trim()}>Usar</Button>
      </form>
      {extra}
    </Sheet>
  );
}
