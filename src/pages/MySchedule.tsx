import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { CalendarDays, CalendarMinus } from 'lucide-react';
import { db } from '../lib/db';
import { useActive } from '../lib/session';
import { blockHours, occurrences, WEEKDAYS } from '../lib/schedules';
import { closureAppliesTo, REASON_LABEL } from '../lib/timeoff';
import { addDays, clsx, dayKey, fmtClock, parseDay } from '../lib/util';
import { Badge, Button, Empty, PageHeader, Panel } from '../components/ui';
import { MyTimeOff, TimeOffRequestSheet } from '../components/TimeOff';

export default function MySchedulePage() {
  const { user, stores } = useActive();
  const [asking, setAsking] = useState(false);
  const today = dayKey();
  const end = addDays(today, 20);
  const data = useLiveQuery(async () => {
    // Los borradores del admin no se muestran hasta que los publique.
    const scheds = (await db.schedules.where('employeeId').equals(user.id).toArray()).filter((s) => s.published !== false);
    const closures = (await db.closures.toArray()).filter((c) => c.to >= today && c.from <= end && user.storeIds.some((id) => closureAppliesTo(c, id)));
    const off = (await db.timeOff.where('employeeId').equals(user.id).toArray()).filter((t) => (t.status === 'approved' || t.status === 'pending') && t.to >= today && t.from <= end);
    return { occ: scheds.flatMap((s) => occurrences(s, today, end)), closures, off };
  }, [user.id, today]);
  if (!data) return null;
  const names = new Map(stores.map((s) => [s.id, s.name]));
  const days = Array.from({ length: 21 }, (_, i) => addDays(today, i));
  const closedOn = (d: string) => data.closures.find((c) => c.from <= d && c.to >= d);
  const offOn = (d: string) => data.off.filter((t) => t.from <= d && t.to >= d);
  const weekHours = data.occ.filter((o) => o.day <= addDays(today, 6) && !closedOn(o.day)).reduce((h, o) => h + blockHours(o.start, o.end), 0);
  const empty = data.occ.length === 0 && data.closures.length === 0 && data.off.length === 0;

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Mi horario" description={data.occ.length ? `${weekHours.toFixed(1)} horas en los próximos 7 días.` : undefined}
        actions={<Button variant="secondary" onClick={() => setAsking(true)} icon={<CalendarMinus className="size-4" />}>Pedir tiempo libre</Button>} />
      <MyTimeOff />
      {empty ? <Panel><Empty icon={<CalendarDays className="size-7" />} title="Sin horario asignado">Tu administrador todavía no te ha asignado un horario, o no lo ha publicado.</Empty></Panel> : (
        <Panel>
          <ul>
            {days.map((d) => {
              const occ = data.occ.filter((o) => o.day === d);
              const closed = closedOn(d);
              const off = offOn(d);
              const fullOff = off.find((t) => t.allDay && t.status === 'approved');
              const date = parseDay(d);
              return (
                <li key={d} className={clsx('flex items-center gap-4 border-b border-line/60 px-5 py-3 last:border-0', d === today && 'bg-facade-wash')}>
                  <div className="w-14 text-center">
                    <p className="text-xs font-semibold text-ink-2">{WEEKDAYS[date.getUTCDay()].slice(0, 3)}</p>
                    <p className="num text-2xl font-bold">{date.getUTCDate()}</p>
                  </div>
                  <div className="min-w-0 flex-1">
                    {closed ? (
                      <p className="font-semibold text-warn">{closed.kind === 'holiday' ? 'Feriado' : 'Cerrado'} · {closed.name}{closed.paid && <span className="font-normal text-ink-2"> · se paga</span>}</p>
                    ) : occ.length === 0 ? <p className="text-ink-3">Libre</p> : occ.map((o, i) => (
                      <p key={i} className={clsx('num font-semibold', fullOff && 'text-ink-3 line-through')}>{fmtClock(o.start)} – {fmtClock(o.end)} <span className="font-normal text-ink-2">· {names.get(o.storeId) ?? ''} · {blockHours(o.start, o.end).toFixed(1)} h</span></p>
                    ))}
                    {!closed && off.map((t) => (
                      <p key={t.id} className="mt-0.5 text-sm">
                        <Badge tone={t.status === 'approved' ? 'good' : 'warn'}>{REASON_LABEL[t.reason]}{t.allDay ? '' : ` ${fmtClock(t.startTime!)}–${fmtClock(t.endTime!)}`} · {t.status === 'approved' ? 'aprobado' : 'pendiente'}</Badge>
                      </p>
                    ))}
                  </div>
                  {d === today && <span className="text-sm font-bold text-facade-deep">Hoy</span>}
                </li>
              );
            })}
          </ul>
        </Panel>
      )}
      <TimeOffRequestSheet open={asking} onClose={() => setAsking(false)} />
    </div>
  );
}
