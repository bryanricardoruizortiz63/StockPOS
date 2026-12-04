import { Clock } from 'lucide-react';
import { db } from '../lib/db';
import { useActive } from '../lib/session';
import { DEFAULT_TZ, fmtClock, tzLabel } from '../lib/util';
import { Panel, Segmented } from './ui';
import { useToast } from './toast';

/** Formato de hora del usuario (cada quien elige) y la zona de su tienda (la fija el admin). */
export function TimePrefsPanel() {
  const { user, store, isAdmin } = useActive();
  const toast = useToast();
  const h12 = user.prefs?.hour12 ?? true;
  async function set(v: '12' | '24') {
    await db.users.update(user.id, { prefs: { ...user.prefs, hour12: v === '12' } });
    toast(v === '12' ? 'Horas en formato de 12 horas' : 'Horas en formato de 24 horas');
  }
  return (
    <Panel title="Hora">
      <div className="flex flex-col gap-5 px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-semibold">Formato de hora</p>
            <p className="num text-sm text-ink-2">Ejemplo: {fmtClock('14:30')}</p>
          </div>
          <Segmented label="Formato de hora" value={h12 ? '12' : '24'} onChange={set}
            options={[{ value: '12', label: '12 horas' }, { value: '24', label: '24 horas' }]} />
        </div>
        <div className="flex items-start gap-3">
          <Clock className="mt-0.5 size-5 shrink-0 text-ink-3" />
          <div>
            <p className="font-semibold">Zona horaria: {tzLabel(store.timezone ?? DEFAULT_TZ)}</p>
            <p className="text-sm text-ink-2">{isAdmin ? `Es la zona de ${store.name}. La cambias en Tiendas.` : `Es la zona de ${store.name}; la fija el administrador.`}</p>
          </div>
        </div>
      </div>
    </Panel>
  );
}
