import { db } from './db';
import { notify } from './notify';
import { actor } from './actor';
import { fmtDateTime, uid } from './util';
import type { Punch, PunchCorrection } from './types';

/** El empleado puede pedir corregir ponches de hasta 30 días atrás. */
export const CORRECTION_WINDOW_DAYS = 30;
const DAY = 864e5;

export const canRequestCorrection = (p: Punch, now = Date.now()) => now - p.at <= CORRECTION_WINDOW_DAYS * DAY;

export async function requestCorrection(punch: Punch, requestedAt: number, reason?: string, now = Date.now()): Promise<PunchCorrection> {
  if (punch.employeeId !== actor()) throw new Error('Solo puedes corregir tus propios ponches.');
  if (!canRequestCorrection(punch, now)) throw new Error(`Solo puedes corregir ponches de los últimos ${CORRECTION_WINDOW_DAYS} días.`);
  if (!Number.isFinite(requestedAt)) throw new Error('Escribe la hora correcta.');
  if (requestedAt > now + 5 * 60_000) throw new Error('La hora no puede ser en el futuro.');
  if (requestedAt < now - (CORRECTION_WINDOW_DAYS + 1) * DAY) throw new Error('Esa hora es demasiado antigua.');
  if (Math.abs(requestedAt - punch.at) < 60_000) throw new Error('La hora nueva es igual a la del ponche.');
  const pending = await db.punchCorrections.where('punchId').equals(punch.id).filter((c) => c.status === 'pending').first();
  if (pending) throw new Error('Ya tienes una solicitud pendiente para ese ponche.');
  const c: PunchCorrection = {
    id: uid(), punchId: punch.id, employeeId: punch.employeeId, storeId: punch.storeId,
    originalAt: punch.at, originalType: punch.type, requestedAt, reason: reason?.trim() || undefined,
    status: 'pending', createdAt: now,
  };
  await db.punchCorrections.add(c);
  const emp = await db.users.get(punch.employeeId);
  await notify({ forRole: 'admin', storeId: punch.storeId, title: 'Corrección de ponche',
    body: `${emp?.name ?? 'Un empleado'} pide cambiar ${fmtDateTime(punch.at)} a ${fmtDateTime(requestedAt)}.`, link: '/ponches' });
  return c;
}

export async function decideCorrection(id: string, approve: boolean, note?: string) {
  const c = await db.punchCorrections.get(id);
  if (!c) throw new Error('Solicitud no encontrada.');
  if (c.status !== 'pending') throw new Error('Esta solicitud ya fue decidida.');
  await db.punchCorrections.put({ ...c, status: approve ? 'approved' : 'rejected', decidedAt: Date.now(), decidedBy: actor(), decisionNote: note?.trim() || undefined });
  await notify({ forRole: 'employee', userId: c.employeeId, storeId: c.storeId,
    title: approve ? 'Corrección de ponche aprobada' : 'Corrección de ponche rechazada',
    body: `${fmtDateTime(c.originalAt)} → ${fmtDateTime(c.requestedAt)}${note?.trim() ? ` · ${note.trim()}` : ''}`, link: '/ponchar' });
}

/**
 * Hora efectiva de cada ponche: la aprobada si hay corrección, si no la original.
 * El ponche guardado no cambia; esto se usa para horas y nómina.
 */
export function applyCorrections(punches: Punch[], corrections: PunchCorrection[]): (Punch & { correctedFrom?: number })[] {
  const approved = new Map<string, PunchCorrection>();
  for (const c of corrections) {
    if (c.status !== 'approved') continue;
    const prev = approved.get(c.punchId);
    if (!prev || (c.decidedAt ?? 0) > (prev.decidedAt ?? 0)) approved.set(c.punchId, c);
  }
  return punches.map((p) => {
    const c = approved.get(p.id);
    return c ? { ...p, at: c.requestedAt, correctedFrom: p.at } : p;
  });
}
