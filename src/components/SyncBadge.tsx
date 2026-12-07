import { useEffect, useState } from 'react';
import { CloudOff, RefreshCw, TriangleAlert } from 'lucide-react';
import { getSyncState, onSyncState, syncNow } from '../lib/sync';
import { CLOUD } from '../lib/config';
import { clsx } from '../lib/util';

/**
 * La sincronización es automática e instantánea, así que no se muestra nada cuando todo está bien.
 * Solo aparece si no hay internet (con lo que falta por subir) o si algo falló; tocarlo reintenta.
 */
export function SyncBadge() {
  const [s, setS] = useState(getSyncState);
  useEffect(() => onSyncState(setS), []);
  if (!CLOUD || (s.online && !s.error)) return null;
  const label = !s.online ? `Sin internet${s.pending ? ` · ${s.pending} por subir` : ''}` : 'Error al sincronizar';
  const Icon = !s.online ? CloudOff : s.running ? RefreshCw : TriangleAlert;
  return (
    <button onClick={() => void syncNow()} title={s.error ? `${s.error}. Toca para reintentar.` : label} aria-label={`${label}. Toca para reintentar.`}
      className="flex h-9 items-center gap-1.5 rounded-full bg-white/70 px-3 text-sm font-semibold">
      <Icon className={clsx('size-4.5', s.running && 'animate-spin', s.error && s.online && 'text-bad')} />
      <span className="hidden sm:inline">{label}</span>
    </button>
  );
}
