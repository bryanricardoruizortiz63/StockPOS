import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Check, FileImage, X } from 'lucide-react';
import { db } from '../lib/db';
import { useActive } from '../lib/session';
import { cancelTimeOff, decideTimeOff, describeTimeOff, REASON_LABEL, requestTimeOff, suggestedPaidHours } from '../lib/timeoff';
import { dayKey, fmtDateTime } from '../lib/util';
import type { TimeOff, TimeOffReason } from '../lib/types';
import { Badge, Button, Checkbox, Field, Input, Panel, Segmented, Sheet, Textarea, TimeInput } from './ui';
import { PhotoInput } from './PhotoInput';
import { errMsg, useToast } from './toast';

const STATUS: Record<TimeOff['status'], { label: string; tone: 'warn' | 'good' | 'bad' | 'neutral' }> = {
  pending: { label: 'Pendiente', tone: 'warn' },
  approved: { label: 'Aprobado', tone: 'good' },
  rejected: { label: 'No aprobado', tone: 'bad' },
  cancelled: { label: 'Cancelado', tone: 'neutral' },
};

/** Formulario del empleado: día completo o unas horas, motivo, explicación y excusa opcionales. */
export function TimeOffRequestSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { store } = useActive();
  const toast = useToast();
  const today = dayKey();
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [allDay, setAllDay] = useState(true);
  const [startTime, setStart] = useState('');
  const [endTime, setEnd] = useState('');
  const [reason, setReason] = useState<TimeOffReason>('appointment');
  const [note, setNote] = useState('');
  const [photo, setPhoto] = useState<string>();
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (to < from) setTo(from); }, [from, to]);

  async function send() {
    setBusy(true);
    try {
      await requestTimeOff({ storeId: store.id, from, to, allDay, startTime, endTime, reason, note, photo });
      toast('Solicitud enviada al administrador');
      onClose(); setNote(''); setPhoto(undefined);
    } catch (e) { toast(errMsg(e), 'bad'); } finally { setBusy(false); }
  }

  return (
    <Sheet open={open} onClose={onClose} title="Pedir tiempo libre"
      footer={<Button size="lg" className="w-full" busy={busy} onClick={send}>Enviar solicitud</Button>}>
      <div className="flex flex-col gap-5">
        <fieldset>
          <legend className="mb-2 text-sm font-semibold">Motivo</legend>
          <div className="grid grid-cols-2 gap-2">
            {(Object.keys(REASON_LABEL) as TimeOffReason[]).map((r) => (
              <button key={r} type="button" onClick={() => setReason(r)} aria-pressed={reason === r}
                className={`h-12 rounded-xl px-3 text-[15px] font-semibold ring-1 ${reason === r ? 'bg-adoquin text-on-adoquin ring-adoquin' : 'bg-white text-ink ring-line'}`}>
                {REASON_LABEL[r]}
              </button>
            ))}
          </div>
        </fieldset>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Desde" htmlFor="tf"><Input id="tf" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="Hasta" htmlFor="tt"><Input id="tt" type="date" min={from} value={to} onChange={(e) => setTo(e.target.value)} /></Field>
        </div>
        <div>
          <Segmented label="Duración" value={allDay ? 'day' : 'hours'} onChange={(v) => setAllDay(v === 'day')}
            options={[{ value: 'day', label: 'Día completo' }, { value: 'hours', label: 'Unas horas' }]} />
          {!allDay && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <TimeInput label="Desde la hora" value={startTime} onChange={setStart} />
              <span className="text-ink-3">a</span>
              <TimeInput label="Hasta la hora" value={endTime} onChange={setEnd} />
            </div>
          )}
        </div>
        <Field label="Explicación breve" htmlFor="tn" optional>
          <Textarea id="tn" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder={reason === 'sick' ? 'Ej.: fiebre, cita con el médico…' : 'Ej.: cita en el banco'} />
        </Field>
        {reason === 'sick' && (
          <Field label="Foto de la excusa médica" optional hint="Si tienes una excusa, sácale una foto o elígela de tu galería. Solo la ve el administrador.">
            <PhotoInput value={photo} onChange={setPhoto} alt="Foto de la excusa" camera={false} max={1400} />
          </Field>
        )}
      </div>
    </Sheet>
  );
}

/** Lista de solicitudes del empleado, con estado y opción de cancelar las pendientes. */
export function MyTimeOff() {
  const { user } = useActive();
  const toast = useToast();
  const list = useLiveQuery(() => db.timeOff.where('employeeId').equals(user.id).reverse().sortBy('createdAt'), [user.id]) ?? [];
  const recent = list.filter((t) => t.status === 'pending' || t.to >= dayKey()).slice(0, 20);
  if (!recent.length) return null;
  return (
    <Panel className="mb-5" title="Mis solicitudes de tiempo libre">
      <ul>{recent.map((t) => (
        <li key={t.id} className="flex flex-wrap items-center gap-3 border-b border-line/60 px-5 py-3 last:border-0">
          <div className="min-w-0 flex-1">
            <p className="font-semibold">{REASON_LABEL[t.reason]} <Badge tone={STATUS[t.status].tone}>{STATUS[t.status].label}</Badge>{t.paid && <> <Badge tone="good">Pagado · {t.paidHours} h</Badge></>}</p>
            <p className="num text-sm text-ink-2">{describeTimeOff(t)}</p>
            {t.decisionNote && <p className="text-sm text-ink-2">Nota: {t.decisionNote}</p>}
          </div>
          {t.status === 'pending' && <Button size="sm" variant="ghost" onClick={() => cancelTimeOff(t.id).then(() => toast('Solicitud cancelada'), (e) => toast(errMsg(e), 'bad'))}>Cancelar</Button>}
        </li>
      ))}</ul>
    </Panel>
  );
}

/** Solicitudes pendientes para el admin. */
export function TimeOffRequests({ storeId, names }: { storeId: string; names: Map<string, string> }) {
  const pending = useLiveQuery(() => db.timeOff.where('status').equals('pending').filter((t) => t.storeId === storeId).sortBy('from'), [storeId]) ?? [];
  const [open, setOpen] = useState<{ t: TimeOff; approve: boolean } | null>(null);
  if (!pending.length) return null;
  return (
    <Panel className="mb-5" title={`Solicitudes de tiempo libre (${pending.length})`}>
      <ul>{pending.map((t) => (
        <li key={t.id} className="flex flex-wrap items-center gap-3 border-b border-line/60 px-5 py-3 last:border-0">
          <div className="min-w-0 flex-1">
            <p className="font-semibold">{names.get(t.employeeId) ?? '—'} · {REASON_LABEL[t.reason]} {t.photo && <Badge tone="facade"><FileImage className="size-3" />Excusa</Badge>}</p>
            <p className="num text-sm text-ink-2">{describeTimeOff(t)} · pedido {fmtDateTime(t.createdAt)}</p>
            {t.note && <p className="text-sm text-ink-2">“{t.note}”</p>}
          </div>
          <Button size="sm" variant="ghost" icon={<X className="size-4" />} onClick={() => setOpen({ t, approve: false })}>Rechazar</Button>
          <Button size="sm" icon={<Check className="size-4" />} onClick={() => setOpen({ t, approve: true })}>{t.photo ? 'Ver y aprobar' : 'Aprobar'}</Button>
        </li>
      ))}</ul>
      {open && <DecideTimeOff {...open} name={names.get(open.t.employeeId) ?? ''} onClose={() => setOpen(null)} />}
    </Panel>
  );
}

function DecideTimeOff({ t, approve, name, onClose }: { t: TimeOff; approve: boolean; name: string; onClose: () => void }) {
  const toast = useToast();
  const [note, setNote] = useState('');
  const [paid, setPaid] = useState(false);
  const [hours, setHours] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { void suggestedPaidHours(t).then((h) => setHours(h ? String(h) : '')); }, [t]);
  async function go() {
    setBusy(true);
    try {
      await decideTimeOff(t.id, approve, { note, paid, paidHours: Number(hours) });
      toast(approve ? 'Tiempo libre aprobado' : 'Solicitud rechazada'); onClose();
    } catch (e) { toast(errMsg(e), 'bad'); } finally { setBusy(false); }
  }
  return (
    <Sheet open onClose={onClose} title={approve ? 'Aprobar tiempo libre' : 'Rechazar solicitud'}
      footer={<Button size="lg" className="w-full" variant={approve ? 'primary' : 'danger'} busy={busy} onClick={go}>{approve ? 'Aprobar' : 'Rechazar'}</Button>}>
      <p className="font-semibold">{name} · {REASON_LABEL[t.reason]}</p>
      <p className="num mb-3 text-ink-2">{describeTimeOff(t)}</p>
      {t.note && <p className="mb-3 rounded-xl bg-cal px-4 py-3 text-ink-2">“{t.note}”</p>}
      {t.photo && (
        <a href={t.photo} target="_blank" rel="noreferrer" className="mb-4 block overflow-hidden rounded-xl ring-1 ring-line">
          <img src={t.photo} alt="Excusa médica" className="max-h-80 w-full bg-cal object-contain" />
        </a>
      )}
      {approve && (
        <div className="mb-4 rounded-xl bg-cal px-4 py-3">
          <Checkbox label={<b>Se paga</b>} checked={paid} onChange={setPaid} />
          {paid && (
            <div className="mt-3"><Field label="Horas que se pagan" htmlFor="ph" hint="Sugerido: las horas de su turno en esos días. Sale en el talonario como línea aparte.">
              <Input id="ph" inputMode="decimal" className="num w-32" value={hours} onChange={(e) => setHours(e.target.value)} />
            </Field></div>
          )}
        </div>
      )}
      <p className="mb-4 text-sm text-ink-2">La decisión no se puede cambiar después. El empleado recibe un aviso.</p>
      <Field label="Nota para el empleado" htmlFor="tdn" optional><Input id="tdn" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
    </Sheet>
  );
}
