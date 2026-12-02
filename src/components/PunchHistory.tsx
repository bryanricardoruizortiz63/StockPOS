import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Pencil } from 'lucide-react';
import { db } from '../lib/db';
import { CORRECTION_WINDOW_DAYS, canRequestCorrection, requestCorrection } from '../lib/corrections';
import { PUNCH_LABEL } from '../lib/timeclock';
import { punchMethodLabel } from '../lib/flows';
import { fmtDateTime } from '../lib/util';
import type { Punch, PunchCorrection } from '../lib/types';
import { Badge, Button, Field, Input, Panel, Sheet, Textarea } from './ui';
import { errMsg, useToast } from './toast';

/** Hora local de PR en formato para <input type="datetime-local">. */
const toLocalInput = (ts: number) => new Date(ts - 4 * 3600e3).toISOString().slice(0, 16);
const fromLocalInput = (v: string) => new Date(`${v}:00-04:00`).getTime();

/**
 * Ponches del empleado de los últimos 30 días. Puede pedir corregir la hora de cualquiera;
 * la corrección no cuenta hasta que el administrador la aprueba.
 */
export function PunchHistory({ userId }: { userId: string }) {
  const since = Date.now() - CORRECTION_WINDOW_DAYS * 864e5;
  const punches = useLiveQuery(() => db.punches.where('[employeeId+at]').between([userId, since], [userId, Infinity]).reverse().toArray(), [userId]) ?? [];
  const corrections = useLiveQuery(() => db.punchCorrections.where('employeeId').equals(userId).toArray(), [userId]) ?? [];
  const [editing, setEditing] = useState<Punch | null>(null);
  const byPunch = useMemo(() => {
    const m = new Map<string, PunchCorrection[]>();
    for (const c of corrections) m.set(c.punchId, [...(m.get(c.punchId) ?? []), c].sort((a, b) => b.createdAt - a.createdAt));
    return m;
  }, [corrections]);

  return (
    <Panel className="mt-5" title={`Mis ponches (${CORRECTION_WINDOW_DAYS} días)`}>
      <p className="px-5 pt-3 text-sm text-ink-2">¿Un ponche quedó con la hora equivocada? Toca “Corregir” y pide el cambio. Cuenta en tu nómina cuando el administrador lo apruebe.</p>
      {punches.length === 0 ? <p className="px-5 py-8 text-center text-ink-2">Sin ponches recientes.</p> : (
        <ul className="mt-2">{punches.map((p) => {
          const cs = byPunch.get(p.id) ?? [];
          const pending = cs.find((c) => c.status === 'pending');
          const approved = cs.find((c) => c.status === 'approved');
          const rejected = !pending && !approved ? cs.find((c) => c.status === 'rejected') : undefined;
          return (
            <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line/60 px-5 py-2.5 last:border-0">
              <Badge tone={p.type === 'in' ? 'good' : p.type.startsWith('break') ? 'warn' : 'neutral'}>{PUNCH_LABEL[p.type]}</Badge>
              <span className="num min-w-0 flex-1">
                {approved ? <><s className="text-ink-3">{fmtDateTime(p.at)}</s> {fmtDateTime(approved.requestedAt)}</> : fmtDateTime(p.at)}
                <span className="block text-sm text-ink-2">
                  {punchMethodLabel(p.method)}
                  {pending && ` · pediste ${fmtDateTime(pending.requestedAt)}`}
                  {rejected && ` · corrección rechazada${rejected.decisionNote ? `: ${rejected.decisionNote}` : ''}`}
                </span>
              </span>
              {pending ? <Badge tone="warn">Pendiente</Badge>
                : approved ? <Badge tone="good">Corregido</Badge>
                : canRequestCorrection(p) && <Button size="sm" variant="ghost" icon={<Pencil className="size-4" />} onClick={() => setEditing(p)}>Corregir</Button>}
            </li>
          );
        })}</ul>
      )}
      {editing && <CorrectionSheet punch={editing} onClose={() => setEditing(null)} />}
    </Panel>
  );
}

function CorrectionSheet({ punch, onClose }: { punch: Punch; onClose: () => void }) {
  const toast = useToast();
  const [when, setWhen] = useState(toLocalInput(punch.at));
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  async function send() {
    setBusy(true);
    try {
      await requestCorrection(punch, fromLocalInput(when), reason);
      toast('Solicitud enviada al administrador');
      onClose();
    } catch (e) { toast(errMsg(e), 'bad'); } finally { setBusy(false); }
  }
  return (
    <Sheet open onClose={onClose} title={`Corregir ${PUNCH_LABEL[punch.type].toLowerCase()}`}
      footer={<Button size="lg" className="w-full" busy={busy} onClick={send}>Pedir aprobación</Button>}>
      <p className="mb-5 text-ink-2">Ponchaste a las <b className="num text-ink">{fmtDateTime(punch.at)}</b>. Escribe la hora correcta. El ponche original se queda guardado; el cambio cuenta cuando el administrador lo apruebe.</p>
      <div className="flex flex-col gap-4">
        <Field label="Hora correcta (hora de PR)" htmlFor="ct"><Input id="ct" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} /></Field>
        <Field label="Razón" htmlFor="cr" optional><Textarea id="cr" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ej.: salí a las 3:30, pero ponché antes de cerrar la caja" /></Field>
      </div>
    </Sheet>
  );
}
