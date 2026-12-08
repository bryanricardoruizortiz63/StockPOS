import { useEffect, useState } from 'react';
import { Fingerprint, Trash2 } from 'lucide-react';
import { CLOUD } from '../lib/config';
import { useActive } from '../lib/session';
import { fmtDateTime } from '../lib/util';
import {
  accountPasskeysAvailable, deleteAccountPasskey, deviceLabel, listAccountPasskeys, passkeyError, passkeyHere,
  registerAccountPasskey, type AccountPasskey,
} from '../lib/webauthn';
import { Button, Panel, Sheet } from './ui';
import { useToast } from './toast';

const OFFER_KEY = (uid: string) => `stockpos.passkeyOffer.${uid}`;

/** Después de entrar con contraseña, ofrece una vez por equipo activar Face ID / huella. */
export function PasskeyOffer() {
  const { user } = useActive();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!CLOUD || passkeyHere()) return;
    try { if (localStorage.getItem(OFFER_KEY(user.id))) return; } catch { return; }
    let alive = true;
    void accountPasskeysAvailable().then((ok) => { if (alive && ok) setOpen(true); });
    return () => { alive = false; };
  }, [user.id]);

  const dismiss = () => { try { localStorage.setItem(OFFER_KEY(user.id), '1'); } catch { /* */ } setOpen(false); };
  async function activate() {
    setBusy(true); setError(null);
    try { await registerAccountPasskey(deviceLabel()); dismiss(); toast('Listo: la próxima vez entras con Face ID o huella'); }
    catch (e) { setError(passkeyError(e)); }
    finally { setBusy(false); }
  }

  return (
    <Sheet open={open} onClose={dismiss} title="Entra más rápido"
      footer={<div className="flex flex-col gap-2 sm:flex-row-reverse">
        <Button size="lg" busy={busy} onClick={activate} icon={<Fingerprint className="size-5" />}>Activar Face ID o huella</Button>
        <Button size="lg" variant="ghost" onClick={dismiss}>Ahora no</Button>
      </div>}>
      <div className="flex flex-col gap-3 px-5 py-4">
        <p>La próxima vez que abras StockPOS en este equipo podrás entrar con Face ID o tu huella, sin escribir la contraseña.</p>
        <p className="text-sm text-ink-2">Tu cara o huella no salen del equipo; StockPOS solo recibe una firma que confirma que eres tú. Lo puedes quitar cuando quieras en Preferencias.</p>
        {error && <p className="text-sm font-medium text-bad" role="alert">{error}</p>}
      </div>
    </Sheet>
  );
}

/** Preferencias › Face ID o huella: equipos activados, activar este, quitar. */
export function PasskeysPanel() {
  const toast = useToast();
  const [list, setList] = useState<AccountPasskey[] | null>(null);
  const [can, setCan] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = () => listAccountPasskeys().then(setList).catch(() => setList([]));
  useEffect(() => { if (CLOUD) { void load(); void accountPasskeysAvailable().then(setCan); } }, []);
  if (!CLOUD) return null;

  async function add() {
    setBusy('add'); setError(null);
    try { await registerAccountPasskey(deviceLabel()); toast('Face ID o huella activado en este equipo'); await load(); }
    catch (e) { setError(passkeyError(e)); }
    finally { setBusy(null); }
  }
  async function remove(p: AccountPasskey) {
    if (!confirm(`¿Quitar Face ID o huella de "${p.label}"? En ese equipo tendrás que entrar con tu contraseña.`)) return;
    setBusy(p.id); setError(null);
    try { await deleteAccountPasskey(p.id); toast('Quitado'); await load(); }
    catch (e) { setError(passkeyError(e)); }
    finally { setBusy(null); }
  }

  return (
    <Panel title="Face ID o huella" className="mt-6">
      <div className="flex flex-col gap-4 px-5 py-4">
        <p className="text-sm text-ink-2">Entra sin escribir la contraseña en los equipos que actives aquí.</p>
        {list === null ? <p className="text-sm text-ink-3">Cargando…</p> : list.length === 0 ? (
          <p className="text-sm text-ink-2">Todavía no lo has activado en ningún equipo.</p>
        ) : (
          <ul className="divide-y divide-line/60 rounded-xl border border-line">
            {list.map((p) => (
              <li key={p.id} className="flex items-center gap-3 px-4 py-3">
                <Fingerprint className="size-5 shrink-0 text-ink-3" />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{p.label}</p>
                  <p className="text-sm text-ink-2">{p.last_used_at ? `Último uso: ${fmtDateTime(Date.parse(p.last_used_at))}` : `Activado: ${fmtDateTime(Date.parse(p.created_at))}`}</p>
                </div>
                <Button variant="ghost" size="sm" busy={busy === p.id} onClick={() => remove(p)} icon={<Trash2 className="size-4" />} aria-label={`Quitar ${p.label}`}>Quitar</Button>
              </li>
            ))}
          </ul>
        )}
        {error && <p className="text-sm font-medium text-bad" role="alert">{error}</p>}
        {can ? (
          <Button variant="secondary" busy={busy === 'add'} onClick={add} icon={<Fingerprint className="size-5" />}>Activar en este equipo</Button>
        ) : (
          <p className="text-sm text-ink-3">Este equipo o navegador no tiene Face ID ni huella disponibles.</p>
        )}
      </div>
    </Panel>
  );
}
