import { useEffect, useState } from 'react';
import { Cloud, CloudOff, RefreshCw, TriangleAlert } from 'lucide-react';
import { getSyncState, onSyncState, syncNow } from '../lib/sync';
import { CLOUD } from '../lib/config';
import { clsx } from '../lib/util';

/** Estado de la nube: al día, subiendo, sin internet (sigue funcionando) o con error. */
export function SyncBadge() {
  const [s, setS] = useState(getSyncState);
  useEffect(() => onSyncState(setS), []);
  if (!CLOUD) return null;
  const label = !s.online ? `Sin internet · ${s.pending} por subir` : s.error ? 'Error al sincronizar' : s.running ? 'Sincronizando…' : s.pending ? `${s.pending} por subir` : 'Al día';
  const Icon = !s.online ? CloudOff : s.error ? TriangleAlert : s.running ? RefreshCw : Cloud;
  return (
    <button onClick={() => void syncNow()} title={s.error ?? label} aria-label={`Sincronización: ${label}`}
      className={clsx('flex h-9 items-center gap-1.5 rounded-full px-2.5 text-sm font-semibold hover:bg-white/40', (!s.online || s.error) && 'bg-white/55')}>
      <Icon className={clsx('size-4.5', s.running && 'animate-spin', s.error && 'text-bad')} />
      <span className="hidden md:inline">{label}</span>
    </button>
  );
}
