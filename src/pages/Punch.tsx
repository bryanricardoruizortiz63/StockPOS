import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { CheckCircle2, Coffee, LogIn, LogOut, MapPin, Nfc, QrCode, ShieldCheck, Tablet } from 'lucide-react';
import { db } from '../lib/db';
import { useActive } from '../lib/session';
import { checkGeofence, getLocation, lastPunch, NEXT_ACTIONS, PUNCH_LABEL, recordPunch, validatePresence, workStateOf } from '../lib/timeclock';
import { nfcSupported, readTag } from '../lib/nfc';
import { currentShift, punchMethodLabel } from '../lib/flows';
import { getRules } from '../lib/payroll';
import { deviceProof, thisKiosk, type KioskDevice } from '../lib/kioskDevice';
import { clsx, fmtDate, fmtDateTime, fmtTime } from '../lib/util';
import type { Punch, PunchType } from '../lib/types';
import { Badge, Banner, Button, PageHeader, Panel } from '../components/ui';
import { Scanner } from '../components/Scanner';
import { errMsg } from '../components/toast';
import { CLOUD } from '../lib/config';
import { notify } from '../lib/notify';

type Step = 'idle' | 'nfc' | 'locating' | 'saving';

const ICON: Record<PunchType, typeof LogIn> = { in: LogIn, out: LogOut, 'break-start': Coffee, 'break-end': Coffee };

export default function PunchPage() {
  const { user, store } = useActive();
  const last = useLiveQuery(async () => (await lastPunch(user.id)) ?? null, [user.id]);
  const shift = useLiveQuery(async () => (await currentShift(user.id, store.id)) ?? null, [user.id, store.id]);
  const recent = useLiveQuery(() => db.punches.where('[employeeId+at]').between([user.id, Date.now() - 14 * 864e5], [user.id, Infinity]).reverse().toArray(), [user.id]) ?? [];
  const [step, setStep] = useState<Step>('idle');
  const [action, setAction] = useState<PunchType | null>(null);
  const [qr, setQr] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<Punch | null>(null);
  const [tablet, setTablet] = useState<KioskDevice | null>(null);
  const [breakMin, setBreakMin] = useState(60);
  const [now, setNow] = useState(Date.now());
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => { if (CLOUD) void thisKiosk().then((d) => setTablet(d && (!d.storeId || d.storeId === store.id) ? d : null)); }, [store.id]);
  useEffect(() => { void getRules().then((r) => setBreakMin(r.breakMinutes)); }, []);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 15_000); return () => clearInterval(t); }, []);

  if (last === undefined) return null;
  const state = workStateOf(last);
  const actions = NEXT_ACTIONS[state];
  const onBreakMin = state === 'break' && last ? Math.floor((now - last.at) / 60000) : 0;

  async function punch(type: PunchType, how: { payload?: string; method: 'nfc' | 'qr' | 'kiosk' | 'tablet' }) {
    setError(null);
    try {
      if (type === 'out' && shift) throw new Error('Cierra tu turno de caja (cuadre) antes de ponchar la salida.');
      if (CLOUD) {
        let location;
        if (store.geofence && how.method !== 'tablet') { setStep('locating'); location = await getLocation(); }
        setStep('saving');
        const device = how.method === 'tablet' && tablet ? await deviceProof(tablet) : undefined;
        const p = await recordPunch({ storeId: store.id, employeeId: user.id, method: how.method === 'tablet' ? 'tablet' : how.method, location, payload: how.payload, device, type });
        navigator.vibrate?.([30, 40, 30]);
        await warnLongBreak(p);
        setOk(p);
        return;
      }
      const kind = await validatePresence(how.payload ?? '', store);
      let location, dist;
      if (store.geofence) { setStep('locating'); location = await getLocation(); dist = checkGeofence(store, location); }
      setStep('saving');
      const p = await recordPunch({ storeId: store.id, employeeId: user.id, method: kind === 'kiosk' ? 'kiosk' : (how.method as 'nfc' | 'qr'), location, distanceM: dist, type });
      navigator.vibrate?.([30, 40, 30]);
      await warnLongBreak(p);
      setOk(p);
    } catch (e) { setError(errMsg(e)); } finally { setStep('idle'); setAction(null); }
  }

  /** Si el regreso de break llega tarde, avisa al administrador. */
  async function warnLongBreak(p: Punch) {
    if (p.type !== 'break-end' || !last || last.type !== 'break-start') return;
    const mins = Math.round((p.at - last.at) / 60000);
    if (mins <= breakMin) return;
    await notify({ forRole: 'admin', storeId: store.id, title: 'Break excedido',
      body: `${user.name} tomó ${mins} min de break (límite ${breakMin} min) en ${store.name}.`, link: '/ponches' }).catch(() => undefined);
  }

  async function startNfc(type: PunchType) {
    setError(null); setStep('nfc'); setAction(type);
    abort.current = new AbortController();
    try { await punch(type, { payload: await readTag(abort.current.signal), method: 'nfc' }); }
    catch (e) { setError(errMsg(e)); setStep('idle'); }
  }

  if (ok) {
    return (
      <div className="mx-auto flex max-w-md flex-col items-center pt-8 text-center">
        <CheckCircle2 className="pop size-20 text-good" />
        <h1 className="mt-4 text-3xl font-bold">{PUNCH_LABEL[ok.type]} registrada</h1>
        <p className="num mt-2 text-4xl font-bold tracking-[-0.02em]">{fmtTime(ok.at)}</p>
        <p className="mt-1 text-ink-2">{fmtDate(ok.at, { dateStyle: 'full' })} · {store.name}</p>
        {ok.type === 'break-start' && <p className="mt-3 font-semibold">Tienes {breakMin} minutos de break. Vuelve a las {fmtTime(ok.at + breakMin * 60000)}.</p>}
        <p className="num mt-6 flex items-center gap-2 rounded-xl bg-white px-4 py-2.5 text-sm text-ink-2 ring-1 ring-line"><ShieldCheck className="size-4 text-good" />Firmado · {ok.hash.slice(0, 16)}</p>
        <Button className="mt-8" variant="secondary" onClick={() => setOk(null)}>Listo</Button>
      </div>
    );
  }

  const statusText = !last ? 'Sin ponches todavía'
    : state === 'in' ? `Trabajando desde ${fmtTime(last.at)}`
    : state === 'break' ? `En break desde ${fmtTime(last.at)} · ${onBreakMin} de ${breakMin} min`
    : `Fuera desde ${fmtDateTime(last.at)}`;

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title="Ponchar" description={tablet ? `Estás en la tableta de ${store.name}: puedes ponchar aquí mismo.` : `Debes estar en ${store.name}. Escanea el QR de la tableta del local o acerca el teléfono al sticker NFC.`} />
      <Panel className="overflow-hidden">
        <div className={clsx('flex items-center gap-4 px-5 py-4', state === 'in' ? 'bg-good-wash text-good' : state === 'break' ? (onBreakMin > breakMin ? 'bg-bad-wash text-bad' : 'bg-warn-wash text-warn') : 'bg-cal-2 text-ink-2')}>
          <span className={clsx('size-3 rounded-full', state === 'in' ? 'bg-good' : state === 'break' ? 'bg-warn' : 'bg-ink-3')} />
          <p className="font-semibold">{statusText}{state === 'break' && onBreakMin > breakMin ? ' · te pasaste del tiempo' : ''}</p>
        </div>
        <div className="flex flex-col gap-4 p-5">
          {actions.map((type) => {
            const Icon = ICON[type];
            const primary = type === actions[0];
            return (
              <div key={type} className={clsx('rounded-2xl p-4 ring-1', primary ? 'bg-adoquin text-on-adoquin ring-adoquin' : 'bg-white ring-line')}>
                <p className="flex items-center gap-2 text-lg font-bold"><Icon className="size-5" />{PUNCH_LABEL[type]}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {tablet && (
                    <Button variant={primary ? 'secondary' : 'primary'} busy={step === 'saving' && action === type} disabled={step !== 'idle'}
                      onClick={() => { setAction(type); void punch(type, { method: 'tablet' }); }} icon={<Tablet className="size-4" />}>Ponchar aquí</Button>
                  )}
                  <Button variant={primary && !tablet ? 'secondary' : tablet ? 'ghost' : 'primary'} disabled={step !== 'idle'}
                    className={primary && tablet ? 'text-on-adoquin hover:bg-adoquin-soft' : ''}
                    onClick={() => { setError(null); setAction(type); setQr(true); }} icon={<QrCode className="size-4" />}>Escanear QR</Button>
                  {nfcSupported() && (
                    <Button variant="ghost" disabled={step !== 'idle'} className={primary ? 'text-on-adoquin hover:bg-adoquin-soft' : ''}
                      onClick={() => void startNfc(type)} icon={<Nfc className={clsx('size-4', step === 'nfc' && action === type && 'animate-pulse')} />}>
                      {step === 'nfc' && action === type ? 'Acerca el teléfono al sticker' : 'Sticker NFC'}
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
          {state === 'in' && shift && <Banner tone="facade">Tienes un turno de caja abierto. Ciérralo y cuadra la caja antes de ponchar la salida.</Banner>}
          {step === 'locating' && <p className="flex items-center gap-2 text-ink-2"><MapPin className="size-4 animate-pulse" />Confirmando que estás en la tienda…</p>}
          {error && <p className="font-medium text-bad" role="alert">{error}</p>}
        </div>
      </Panel>

      <Panel className="mt-5" title="Mis ponches (14 días)">
        {recent.length === 0 ? <p className="px-5 py-8 text-center text-ink-2">Sin ponches recientes.</p> : (
          <ul>{recent.map((p) => (
            <li key={p.id} className="num flex items-center gap-3 border-b border-line/60 px-5 py-2.5 last:border-0">
              <Badge tone={p.type === 'in' ? 'good' : p.type.startsWith('break') ? 'warn' : 'neutral'}>{PUNCH_LABEL[p.type]}</Badge>
              <span className="flex-1">{fmtDateTime(p.at)}</span>
              <span className="text-sm text-ink-2">{punchMethodLabel(p.method)}</span>
            </li>
          ))}</ul>
        )}
      </Panel>
      <Scanner open={qr} qr onClose={() => { setQr(false); setAction(null); }} title={action ? `${PUNCH_LABEL[action]}: escanea el QR` : 'Escanear QR'} manualLabel="Código del QR"
        onResult={(code) => { setQr(false); if (action) void punch(action, { payload: code, method: 'qr' }); }} />
    </div>
  );
}
