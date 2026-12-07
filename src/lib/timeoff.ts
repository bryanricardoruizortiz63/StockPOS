import { db } from './db';
import { notify } from './notify';
import { actor } from './actor';
import { blockHours, occurrences } from './schedules';
import { addDays, dayKey, fmtClock, fmtDate, uid, weekdayOf } from './util';
import type { Closure, Schedule, TimeOff, TimeOffReason } from './types';

export const REASON_LABEL: Record<TimeOffReason, string> = {
  appointment: 'Cita',
  personal: 'Día libre / personal',
  sick: 'Enfermedad',
  other: 'Otro',
};
/** Cómo se llama en el talonario cuando se paga. */
const PAY_LABEL: Record<TimeOffReason, string> = {
  appointment: 'Cita',
  personal: 'Día personal',
  sick: 'Licencia por enfermedad',
  other: 'Tiempo libre',
};

const days = (from: string, to: string) => {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
};

export function describeTimeOff(t: Pick<TimeOff, 'from' | 'to' | 'allDay' | 'startTime' | 'endTime'>) {
  const range = t.from === t.to ? fmtDate(t.from, { dateStyle: 'medium' }) : `${fmtDate(t.from, { dateStyle: 'medium' })} – ${fmtDate(t.to, { dateStyle: 'medium' })}`;
  return t.allDay ? `${range} · día completo` : `${range} · ${fmtClock(t.startTime!)} – ${fmtClock(t.endTime!)}`;
}

// ---------------- Solicitudes del empleado ----------------

export interface TimeOffInput {
  storeId: string;
  from: string;
  to: string;
  allDay: boolean;
  startTime?: string;
  endTime?: string;
  reason: TimeOffReason;
  note?: string;
  photo?: string;
}

export async function requestTimeOff(i: TimeOffInput, today = dayKey()): Promise<TimeOff> {
  const employeeId = actor();
  if (!employeeId) throw new Error('Inicia sesión para pedir tiempo libre.');
  if (!i.from || !i.to) throw new Error('Elige la fecha.');
  if (i.to < i.from) throw new Error('La fecha final no puede ser antes de la inicial.');
  if (i.to > addDays(today, 366)) throw new Error('Solo puedes pedir hasta un año por adelantado.');
  if (i.from < addDays(today, -30)) throw new Error('Solo puedes reportar ausencias de los últimos 30 días.');
  if (!i.allDay) {
    if (!i.startTime || !i.endTime) throw new Error('Escribe desde qué hora y hasta qué hora.');
    if (i.endTime <= i.startTime) throw new Error('La hora final tiene que ser después de la inicial.');
  }
  const t: TimeOff = {
    id: uid(), employeeId, storeId: i.storeId, from: i.from, to: i.to, allDay: i.allDay,
    startTime: i.allDay ? undefined : i.startTime, endTime: i.allDay ? undefined : i.endTime,
    reason: i.reason, note: i.note?.trim() || undefined, photo: i.reason === 'sick' ? i.photo : undefined,
    status: 'pending', createdAt: Date.now(),
  };
  await db.timeOff.add(t);
  const emp = await db.users.get(employeeId);
  await notify({ forRole: 'admin', storeId: i.storeId, title: `Solicitud de tiempo libre: ${REASON_LABEL[i.reason]}`,
    body: `${emp?.name ?? 'Un empleado'} · ${describeTimeOff(t)}`, link: '/horarios' });
  return t;
}

export async function cancelTimeOff(id: string) {
  const t = await db.timeOff.get(id);
  if (!t || t.employeeId !== actor()) throw new Error('Solicitud no encontrada.');
  if (t.status !== 'pending') throw new Error('Ya fue decidida; habla con tu administrador.');
  await db.timeOff.put({ ...t, status: 'cancelled' });
}

/** Horas de turno del empleado en un día (según su horario, publicado o no). */
export function scheduledHours(scheds: Schedule[], day: string, storeId?: string) {
  return scheds.filter((s) => !storeId || s.storeId === storeId)
    .flatMap((s) => occurrences(s, day, day)).reduce((h, o) => h + blockHours(o.start, o.end), 0);
}

/** Horas que se sugieren pagar: las de su turno en esos días (o la duración pedida si son unas horas). */
export async function suggestedPaidHours(t: TimeOff) {
  const scheds = await db.schedules.where('employeeId').equals(t.employeeId).toArray();
  const list = days(t.from, t.to);
  if (!t.allDay) return Math.round(blockHours(t.startTime!, t.endTime!) * list.length * 100) / 100;
  return Math.round(list.reduce((h, d) => h + scheduledHours(scheds, d), 0) * 100) / 100;
}

export async function decideTimeOff(id: string, approve: boolean, o: { note?: string; paid?: boolean; paidHours?: number } = {}) {
  const t = await db.timeOff.get(id);
  if (!t) throw new Error('Solicitud no encontrada.');
  if (t.status !== 'pending') throw new Error('Esta solicitud ya fue decidida.');
  const paid = approve && !!o.paid;
  if (paid && !(Number(o.paidHours) > 0)) throw new Error('Escribe cuántas horas se pagan.');
  await db.timeOff.put({
    ...t, status: approve ? 'approved' : 'rejected', decidedAt: Date.now(), decidedBy: actor(),
    decisionNote: o.note?.trim() || undefined, paid, paidHours: paid ? Number(o.paidHours) : undefined,
  });
  await notify({ forRole: 'employee', userId: t.employeeId, storeId: t.storeId,
    title: approve ? 'Tiempo libre aprobado' : 'Tiempo libre no aprobado',
    body: `${REASON_LABEL[t.reason]} · ${describeTimeOff(t)}${paid ? ` · se pagan ${o.paidHours} h` : ''}${o.note?.trim() ? ` · ${o.note.trim()}` : ''}`, link: '/horario' });
}

// ---------------- Días festivos y cierres ----------------

export const closureAppliesTo = (c: Closure, storeId: string) => !c.storeId || c.storeId === storeId;

/** Turnos que ya hay en esos días (para avisar antes de guardar un cierre). */
export async function closureConflicts(c: Pick<Closure, 'from' | 'to' | 'storeId'>) {
  const scheds = (await db.schedules.toArray()).filter((s) => !c.storeId || s.storeId === c.storeId);
  return scheds.flatMap((s) => occurrences(s, c.from, c.to)).length;
}

export async function saveClosure(input: Omit<Closure, 'id' | 'createdAt' | 'createdBy'>, id?: string) {
  if (!input.name.trim()) throw new Error('Escribe el nombre del día (por ejemplo, "Día de Reyes").');
  if (!input.from || !input.to || input.to < input.from) throw new Error('Revisa las fechas.');
  if (input.paid && input.paidHours != null && !(input.paidHours > 0)) throw new Error('Las horas pagadas tienen que ser más de 0.');
  const prev = id ? await db.closures.get(id) : undefined;
  const c: Closure = { ...input, name: input.name.trim(), id: id ?? uid(), createdAt: prev?.createdAt ?? Date.now(), createdBy: prev?.createdBy ?? actor() };
  await db.closures.put(c);
  if (!prev) {
    const emps = await db.users.filter((u) => u.role === 'employee' && u.active && (!c.storeId || u.storeIds.includes(c.storeId))).toArray();
    const when = c.from === c.to ? fmtDate(c.from, { dateStyle: 'full' }) : `${fmtDate(c.from)} – ${fmtDate(c.to)}`;
    for (const e of emps) {
      await notify({ forRole: 'employee', userId: e.id, storeId: c.storeId, title: `${c.kind === 'holiday' ? 'Día feriado' : 'Tienda cerrada'}: ${c.name}`,
        body: `${when}. No se trabaja${c.paid ? '; este día se paga' : ''}.`, link: '/horario' });
    }
  }
  return c;
}

/** Domingo de Pascua (algoritmo gregoriano anónimo). */
function easter(y: number) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}
const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
/** n-ésimo día de la semana del mes (n = -1: el último). */
function nth(y: number, m: number, weekday: number, n: number) {
  if (n > 0) {
    let d = iso(y, m, 1);
    while (weekdayOf(d) !== weekday) d = addDays(d, 1);
    return addDays(d, 7 * (n - 1));
  }
  let d = addDays(iso(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1, 1), -1);
  while (weekdayOf(d) !== weekday) d = addDays(d, -1);
  return d;
}

/** Feriados de Puerto Rico de un año. El admin escoge cuáles aplican a su negocio. */
export function prHolidays(y: number): { day: string; name: string }[] {
  return [
    { day: iso(y, 1, 1), name: 'Año Nuevo' },
    { day: iso(y, 1, 6), name: 'Día de Reyes' },
    { day: nth(y, 1, 1, 3), name: 'Natalicio de Martin Luther King Jr.' },
    { day: nth(y, 2, 1, 3), name: 'Día de los Presidentes y Próceres' },
    { day: iso(y, 3, 22), name: 'Día de la Abolición de la Esclavitud' },
    { day: addDays(easter(y), -2), name: 'Viernes Santo' },
    { day: nth(y, 5, 1, -1), name: 'Día de la Recordación' },
    { day: iso(y, 7, 4), name: 'Día de la Independencia de EE. UU.' },
    { day: iso(y, 7, 25), name: 'Día de la Constitución de Puerto Rico' },
    { day: nth(y, 9, 1, 1), name: 'Día del Trabajo' },
    { day: nth(y, 10, 1, 2), name: 'Día de la Raza' },
    { day: iso(y, 11, 11), name: 'Día del Veterano' },
    { day: iso(y, 11, 19), name: 'Día del Descubrimiento de Puerto Rico' },
    { day: nth(y, 11, 4, 4), name: 'Día de Acción de Gracias' },
    { day: iso(y, 12, 25), name: 'Día de Navidad' },
  ].sort((a, b) => a.day.localeCompare(b.day));
}

// ---------------- Publicar horarios y avisar cambios ----------------

/** Resumen de qué días cambian en las próximas 3 semanas ("Martes 9: 9:00 a. m.–5:00 p. m. → Libre"). */
export function scheduleChanges(before: Schedule | undefined, after: Schedule, today = dayKey()) {
  const end = addDays(today, 20);
  const fmt = (s: Schedule | undefined, d: string) => {
    const o = s ? occurrences(s, d, d) : [];
    return o.length ? o.map((x) => `${fmtClock(x.start)}–${fmtClock(x.end)}`).join(', ') : 'Libre';
  };
  const out: string[] = [];
  for (const d of days(today, end)) {
    const a = fmt(before, d), b = fmt(after, d);
    if (a !== b) out.push(`${fmtDate(d, { weekday: 'long', day: 'numeric', month: 'short' })}: ${a} → ${b}`);
  }
  return out;
}

/** Publica horarios: el empleado los ve y recibe un aviso (horario nuevo o con cambios). */
export async function publishSchedules(next: Schedule[], previous: Map<string, Schedule | undefined>) {
  const now = Date.now();
  for (const s of next) {
    const prev = previous.get(s.id);
    const wasPublished = prev && prev.published !== false;
    await db.schedules.put({ ...s, published: true, publishedAt: now, updatedAt: now });
    if (!wasPublished) {
      await notify({ forRole: 'employee', userId: s.employeeId, storeId: s.storeId, title: 'Tu horario está listo', body: 'Ya puedes verlo en Mi horario.', link: '/horario' });
    } else {
      const changes = scheduleChanges(prev, s);
      if (changes.length) {
        await notify({ forRole: 'employee', userId: s.employeeId, storeId: s.storeId, title: 'Tu horario cambió',
          body: changes.slice(0, 4).join('\n') + (changes.length > 4 ? `\n…y ${changes.length - 4} días más` : ''), link: '/horario' });
      }
    }
  }
}

// ---------------- Nómina ----------------

/** Líneas pagadas de feriados y ausencias aprobadas dentro del periodo. */
export async function leaveLines(employeeId: string, storeId: string, from: string, to: string, hourlyRate: number) {
  const lines: { label: string; hours: number; amount: number }[] = [];
  const scheds = await db.schedules.where('employeeId').equals(employeeId).toArray();
  const closures = (await db.closures.toArray()).filter((c) => c.paid && closureAppliesTo(c, storeId) && c.to >= from && c.from <= to);
  for (const c of closures) {
    for (const d of days(c.from < from ? from : c.from, c.to > to ? to : c.to)) {
      const h = c.paidHours ?? scheduledHours(scheds, d, storeId);
      if (h > 0) lines.push({ label: `Feriado: ${c.name} (${fmtDate(d, { day: 'numeric', month: 'short' })})`, hours: h, amount: Math.round(h * hourlyRate) });
    }
  }
  const offs = (await db.timeOff.where('employeeId').equals(employeeId).toArray())
    .filter((t) => t.status === 'approved' && t.paid && (t.paidHours ?? 0) > 0 && t.from >= from && t.from <= to);
  for (const t of offs) {
    const when = t.from === t.to ? fmtDate(t.from, { day: 'numeric', month: 'short' }) : `${fmtDate(t.from, { day: 'numeric', month: 'short' })}–${fmtDate(t.to, { day: 'numeric', month: 'short' })}`;
    lines.push({ label: `${PAY_LABEL[t.reason]} (${when})`, hours: t.paidHours!, amount: Math.round(t.paidHours! * hourlyRate) });
  }
  return lines;
}
