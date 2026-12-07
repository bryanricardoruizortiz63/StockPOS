import { useState } from 'react';
import { Share, X } from 'lucide-react';
import { CLOUD } from '../lib/config';

const KEY = 'stockpos:aviso-instalar';
const iosBrowser = () => typeof navigator !== 'undefined'
  && (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1))
  && !(navigator as Navigator & { standalone?: boolean }).standalone
  && !(typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches);

/**
 * En iPhone/iPad, Safari puede borrar los datos de un sitio que no se abre en 7 días, incluidas
 * las ventas hechas sin internet que no se han subido. Instalada en la pantalla de inicio no pasa.
 */
export function InstallHint() {
  const [hidden, setHidden] = useState(() => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } });
  if (!CLOUD || hidden || !iosBrowser()) return null;
  const close = () => { setHidden(true); try { localStorage.setItem(KEY, '1'); } catch { /* */ } };
  return (
    <div className="flex items-start gap-3 bg-facade-wash px-4 py-3 text-sm text-ink" role="note">
      <Share className="mt-0.5 size-5 shrink-0 text-facade-deep" aria-hidden />
      <p className="min-w-0 flex-1">
        <b>Instala StockPOS en este equipo</b> para que no se borre lo guardado sin internet: toca <b>Compartir</b> y luego <b>Añadir a pantalla de inicio</b>.
      </p>
      <button onClick={close} className="grid size-8 shrink-0 place-items-center rounded-lg text-ink-2" aria-label="Cerrar aviso"><X className="size-4" /></button>
    </div>
  );
}
