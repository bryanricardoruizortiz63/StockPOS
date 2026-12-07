import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { CheckCircle2, Coffee, Hand, LogIn, LogOut, MapPin, Nfc, QrCode, ShieldCheck, Tablet } from 'lucide-react';
import { useActive } from '../lib/session';
import { checkGeofence, getLocation, lastPunch, NEXT_ACTIONS, PUNCH_LABEL, recordPunch, validatePresence, workStateOf } from '../lib/timeclock';
import { nfcSupported, readTag } from '../lib/nfc';
import { currentShift } from '../lib/flows';
import { getRules } from '../lib/payroll';
import { deviceProof, thisKiosk, type KioskDevice } from '../lib/kioskDevice';
import { clsx, fmtDate, fmtDateTime, fmtTime } from '../lib/util';
import type { Punch, PunchType } from '../lib/types';
import { Banner, Button, Field, PageHeader, Panel, Sheet, Textarea } from '../components/ui';
import { Scanner } from '../components/Scanner';
import { PunchHistory } from '../components/PunchHistory';
import { errMsg } from '../components/toast';
import { CLOUD } from '../lib/config';
import { notify } from '../lib/notify';

type Step = 'idle' | 'nfc' | 'locating' | 'saving';

const ICON: Record<PunchType, typeof LogIn> = { in: LogIn, out: LogOut, 'break-start': Coffee, 'break-end': Coffee };

export default function PunchPage() {
  const { user, store } = useActive();
  const last = useLiveQuery(async () => (await lastPunch(user.id)) ?? null, [user.id]);
  const shift = useLiveQuery(async () => (await currentShift(user.id, store.id)) ?? null, [user.id, store.id]);
  const [step, setStep] = useState<Step>('idle');
  const [action, setAction] = useState<PunchType | null>(null);
  const [qr, setQr] = useState(false);
  // Ponche manual cuando el QR o el sticker no funcionan: se guarda con la razón y el admin lo ve.
  const [manualFor, setManualFor] = useState<PunchType | null>(null);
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

  async function punch(type: PunchType, how: { payload?: string; method: 'nfc' | 'qr' | 'kiosk' | 'tablet' | 'self-manual'; reason?: string }) {
    setError(null);
    try {
      if (type === 'out' && shift) throw new Error('Cierra tu turno de caja (cuadre) antes de ponchar la salida.');
      if (CLOUD) {
        let location;
        if (store.geofence && how.method !== 'tablet') { setStep('locating'); location = await getLocation(); }
        setStep('saving');
        const device = how.method === 'tablet' && tablet ? await deviceProof(tablet) : undefined;
        const p = await recordPunch({ storeId: store.id, employeeId: user.id, method: how.method === 'tablet' ? 'tablet' : how.method, location, payload: how.payload, device, type, note: how.reason });
        navigator.vibrate?.([30, 40, 30]);
        await warnLongBreak(p);
        if (how.method === 'self-manual') await warnManual(p, how.reason ?? '');
        setOk(p);
        return;
      }
      const kind = how.method === 'self-manual' ? null : await validatePresence(how.payload ?? '', store);
      let location, dist;
      if (store.geofence) { setStep('locating'); location = await getLocation(); dist = checkGeofence(store, location); }
      setStep('saving');
      const method = how.method === 'self-manual' ? 'self-manual' : kind === 'kiosk' ? 'kiosk' : (how.method as 'nfc' | 'qr');
      const p = await recordPunch({ storeId: store.id, employeeId: user.id, method, location, distanceM: dist, type, note: how.method === 'self-manual' ? `Ponche manual: ${how.reason}` : undefined });
      navigator.vibrate?.([30, 40, 30]);
      await warnLongBreak(p);
      if (how.method === 'self-manual') await warnManual(p, how.reason ?? '');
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

  /** Avisa al administrador de cada ponche manual, con la razón. */
  async function warnManual(p: Punch, reason: string) {
    await notify({ forRole: 'admin', storeId: store.id, title: 'Ponche manual',
      body: `${user.name} ponchó ${PUNCH_LABEL[p.type].toLowerCase()} manual a las ${fmtTime(p.at)} en ${store.name}. Razón: ${reason}`, link: '/ponches' }).catch(() => undefined);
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
          <button type="button" disabled={step !== 'idle'} onClick={() => { setError(null); setManualFor(actions[0]); }}
            className="self-start text-sm font-semibold text-facade-deep underline disabled:opacity-50">
            ¿El QR o el sticker no funcionan? Ponchar manual
          </button>
          {state === 'in' && shift && <Banner tone="facade">Tienes un turno de caja abierto. Ciérralo y cuadra la caja antes de ponchar la salida.</Banner>}
          {step === 'locating' && <p className="flex items-center gap-2 text-ink-2"><MapPin className="size-4 animate-pulse" />Confirmando que estás en la tienda…</p>}
          {error && <p className="font-medium text-bad" role="alert">{error}</p>}
        </div>
      </Panel>

      <PunchHistory userId={user.id} />
      <Scanner open={qr} qr onClose={() => { setQr(false); setAction(null); }} title={action ? `${PUNCH_LABEL[action]}: escanea el QR` : 'Escanear QR'} manualLabel="Código del QR"
        onResult={(code) => { setQr(false); if (action) void punch(action, { payload: code, method: 'qr' }); }}
        extra={
          <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl bg-cal px-4 py-3">
            <p className="min-w-0 flex-1 text-sm text-ink-2">¿No sale el QR o la cámara no escanea?</p>
            <Button size="sm" variant="secondary" icon={<Hand className="size-4" />} onClick={() => { const a = action; setQr(false); setManualFor(a ?? actions[0]); }}>Ponchar manual</Button>
          </div>
        } />
      <ManualPunchSheet type={manualFor} actions={actions} busy={step !== 'idle'} onClose={() => setManualFor(null)}
        onSubmit={(type, reason) => { setManualFor(null); setAction(type); void punch(type, { method: 'self-manual', reason }); }} />
    </div>
  );
}

const MANUAL_REASONS = [
  'El QR no sale en la tableta',
  'La cámara no escanea el QR',
  'El sticker NFC no funciona',
  'La tableta está apagada o sin internet',
];

/** El empleado poncha sin QR ni sticker y explica por qué. Queda con la hora del servidor y marcado como manual. */
function ManualPunchSheet({ type, actions, busy, onClose, onSubmit }: {
  type: PunchType | null; actions: PunchType[]; busy: boolean; onClose: () => void; onSubmit: (type: PunchType, reason: string) => void;
}) {
  const [which, setWhich] = useState<PunchType>(actions[0]);
  const [reason, setReason] = useState('');
  const [other, setOther] = useState('');
  useEffect(() => { if (type) { setWhich(type); setReason(''); setOther(''); } }, [type]);
  const text = [reason, other.trim()].filter(Boolean).join(' · ');
  return (
    <Sheet open={type != null} onClose={onClose} title="Ponchar manual"
      footer={<Button size="lg" className="w-full" busy={busy} disabled={!text} onClick={() => onSubmit(which, text)}>Ponchar {PUNCH_LABEL[which].toLowerCase()} ahora</Button>}>
      <div className="flex flex-col gap-5">
        {actions.length > 1 && (
          <fieldset>
            <legend className="mb-2 text-sm font-semibold">Qué vas a ponchar</legend>
            <div className="grid grid-cols-2 gap-2">
              {actions.map((a) => (
                <button key={a} type="button" aria-pressed={which === a} onClick={() => setWhich(a)}
                  className={clsx('h-12 rounded-xl px-3 font-semibold ring-1', which === a ? 'bg-adoquin text-on-adoquin ring-adoquin' : 'bg-white ring-line')}>{PUNCH_LABEL[a]}</button>
              ))}
            </div>
          </fieldset>
        )}
        <fieldset>
          <legend className="mb-2 text-sm font-semibold">¿Por qué ponchas manual?</legend>
          <div className="flex flex-col gap-2">
            {MANUAL_REASONS.map((r) => (
              <button key={r} type="button" aria-pressed={reason === r} onClick={() => setReason(reason === r ? '' : r)}
                className={clsx('min-h-12 rounded-xl px-4 py-2.5 text-left text-[15px] font-semibold ring-1', reason === r ? 'bg-facade-wash ring-[3px] ring-facade' : 'bg-white ring-line')}>{r}</button>
            ))}
          </div>
        </fieldset>
        <Field label={reason ? 'Detalle' : 'Otra razón'} htmlFor="mpr" optional={!!reason}>
          <Textarea id="mpr" maxLength={200} value={other} onChange={(e) => setOther(e.target.value)} placeholder="Ej.: la pantalla de la tableta está rota" />
        </Field>
        <p className="text-sm text-ink-2">Se guarda con la hora de este momento y el administrador recibe un aviso con tu razón. Si la tienda pide ubicación, también se confirma que estás en el local.</p>
      </div>
    </Sheet>
  );
}
