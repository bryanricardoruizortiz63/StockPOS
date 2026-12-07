import { useEffect, useState } from 'react';
import { CloudOff, TriangleAlert } from 'lucide-react';
import { Button, Sheet } from './ui';

/**
 * Aviso al cerrar sesión con cambios sin subir: cerrar sesión borra los datos de este equipo,
 * así que primero hay que subirlos. Sin internet no se deja salir.
 * Con internet, si el servidor no los acepta, se puede salir descartándolos (con confirmación).
 */
export function PendingSignOut({ count, onRetry, onDiscard, onClose }: {
  count: number; onRetry: () => Promise<void>; onDiscard: () => Promise<void>; onClose: () => void;
}) {
  const [online, setOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine);
  const [busy, setBusy] = useState<'retry' | 'discard' | null>(null);
  const [confirm, setConfirm] = useState(false);
  useEffect(() => {
    const on = () => setOnline(true); const off = () => { setOnline(false); setConfirm(false); };
    window.addEventListener('online', on); window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);
  const what = count === 1 ? '1 cambio' : `${count} cambios`;
  const run = async (k: 'retry' | 'discard', f: () => Promise<void>) => { setBusy(k); try { await f(); } finally { setBusy(null); } };

  return (
    <Sheet open onClose={onClose} title="Todavía no puedes cerrar sesión">
      <div className="flex flex-col gap-4">
        <div className="flex gap-3">
          {online ? <TriangleAlert className="size-6 shrink-0 text-warn" aria-hidden /> : <CloudOff className="size-6 shrink-0 text-bad" aria-hidden />}
          {online ? (
            <p>Hay <b>{what}</b> (ventas, ponches u otros) que el servidor no aceptó. Siguen guardados en este equipo y se le avisó al proveedor de la app. Si cierras sesión, se borran de este equipo.</p>
          ) : (
            <p>Hay <b>{what}</b> (ventas, ponches u otros) guardados solo en este equipo porque no hay internet. Si cierras sesión ahora, <b>se perderían</b>. Conéctate a internet y vuelve a intentarlo: se suben solos.</p>
          )}
        </div>
        <div className="flex flex-col gap-2">
          <Button busy={busy === 'retry'} disabled={!!busy} onClick={() => void run('retry', onRetry)}>
            {online ? 'Intentar subir de nuevo' : 'Ya tengo internet, intentar'}
          </Button>
          <Button variant="secondary" disabled={!!busy} onClick={onClose}>Seguir trabajando</Button>
          {online && (confirm ? (
            <Button variant="danger" busy={busy === 'discard'} disabled={!!busy} onClick={() => void run('discard', onDiscard)}>
              Sí, borrar {what} y salir
            </Button>
          ) : (
            <button className="min-h-11 text-sm font-semibold text-bad" disabled={!!busy} onClick={() => setConfirm(true)}>
              Salir y descartar {what}…
            </button>
          ))}
        </div>
      </div>
    </Sheet>
  );
}
