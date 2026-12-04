import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Check, X } from 'lucide-react';
import { db } from '../lib/db';
import { decideCorrection } from '../lib/corrections';
import { PUNCH_LABEL } from '../lib/timeclock';
import { fmtDateTime } from '../lib/util';
import type { PunchCorrection } from '../lib/types';
import { Button, Field, Input, Panel, Sheet } from './ui';
import { errMsg, useToast } from './toast';

/** Solicitudes de corrección de ponche pendientes, para que el admin las apruebe o rechace. */
export function CorrectionRequests({ storeId, names }: { storeId: string; names: Map<string, string> }) {
  const pending = useLiveQuery(() => db.punchCorrections.where('status').equals('pending').filter((c) => c.storeId === storeId).sortBy('createdAt'), [storeId]) ?? [];
  const [deciding, setDeciding] = useState<{ c: PunchCorrection; approve: boolean } | null>(null);
  if (!pending.length) return null;
  return (
    <Panel className="mt-5" title={`Correcciones pendientes (${pending.length})`}>
      <ul>{pending.map((c) => {
        const mins = Math.round((c.requestedAt - c.originalAt) / 60000);
        return (
          <li key={c.id} className="flex flex-wrap items-center gap-3 border-b border-line/60 px-5 py-3 last:border-0">
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{names.get(c.employeeId) ?? '—'} · {PUNCH_LABEL[c.originalType]}</p>
              <p className="num text-sm text-ink-2">
                <s>{fmtDateTime(c.originalAt)}</s> → <b className="text-ink">{fmtDateTime(c.requestedAt)}</b> ({mins > 0 ? '+' : ''}{mins} min)
              </p>
              {c.reason && <p className="text-sm text-ink-2">“{c.reason}”</p>}
            </div>
            <Button size="sm" variant="ghost" icon={<X className="size-4" />} onClick={() => setDeciding({ c, approve: false })}>Rechazar</Button>
            <Button size="sm" icon={<Check className="size-4" />} onClick={() => setDeciding({ c, approve: true })}>Aprobar</Button>
          </li>
        );
      })}</ul>
      {deciding && <DecideSheet {...deciding} onClose={() => setDeciding(null)} />}
    </Panel>
  );
}

function DecideSheet({ c, approve, onClose }: { c: PunchCorrection; approve: boolean; onClose: () => void }) {
  const toast = useToast();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true);
    try { await decideCorrection(c.id, approve, note); toast(approve ? 'Corrección aprobada' : 'Corrección rechazada'); onClose(); }
    catch (e) { toast(errMsg(e), 'bad'); } finally { setBusy(false); }
  }
  return (
    <Sheet open onClose={onClose} title={approve ? 'Aprobar corrección' : 'Rechazar corrección'}
      footer={<Button size="lg" className="w-full" variant={approve ? 'primary' : 'danger'} busy={busy} onClick={go}>{approve ? 'Aprobar' : 'Rechazar'}</Button>}>
      <p className="num mb-4 text-ink-2">{fmtDateTime(c.originalAt)} → <b className="text-ink">{fmtDateTime(c.requestedAt)}</b></p>
      <p className="mb-4 text-sm text-ink-2">{approve ? 'La nómina usará la hora nueva. El ponche original queda guardado como evidencia.' : 'El ponche se queda con su hora original.'} La decisión no se puede cambiar después.</p>
      <Field label="Nota para el empleado" htmlFor="dn" optional><Input id="dn" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
    </Sheet>
  );
}
