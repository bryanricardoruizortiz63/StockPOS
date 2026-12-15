import { useEffect, useState } from 'react';
import { Fingerprint } from 'lucide-react';
import { Button, Field, Input, PasswordInput } from '../components/ui';
import { errMsg } from '../components/toast';
import { loginWithPasskey, loginWithSecret } from '../lib/auth';
import { accountPasskeysAvailable, biometricsAvailable, passkeyError, passkeyHere } from '../lib/webauthn';
import { useSession } from '../lib/session';
import { AuthLayout } from './AuthLayout';
import { CLOUD } from '../lib/config';
import { cloudPasskeySignIn, cloudSignIn, sendPasswordLink } from '../lib/cloudAuth';
import type { KioskDevice } from '../lib/kioskDevice';
import { Clock } from 'lucide-react';

export function LoginPage({ kiosk, onClock }: { kiosk?: KioskDevice; onClock?: () => void } = {}) {
  const { signIn } = useSession();
  const [email, setEmail] = useState(() => { try { return localStorage.getItem('stockpos.lastEmail') ?? ''; } catch { return ''; } });
  const [secret, setSecret] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'pw' | 'bio' | null>(null);
  const [bio, setBio] = useState(false);
  const [forgot, setForgot] = useState<'idle' | 'busy' | 'sent'>('idle');
  useEffect(() => { void (CLOUD ? accountPasskeysAvailable() : biometricsAvailable()).then(setBio); }, []);
  // En un equipo donde ya se usó Face ID / huella, ese botón va primero.
  const bioFirst = CLOUD && bio && passkeyHere();

  const remember = () => { try { localStorage.setItem('stockpos.lastEmail', email.trim()); } catch { /* */ } };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null); setBusy('pw');
    try { const u = CLOUD ? await cloudSignIn(email, secret) : await loginWithSecret(email, secret); remember(); signIn(u); }
    catch (err) { setError(errMsg(err)); setSecret(''); }
    finally { setBusy(null); }
  }
  async function withBio() {
    if (!CLOUD && !email.trim()) return setError('Escribe tu correo primero.');
    setError(null); setBusy('bio');
    try { const u = CLOUD ? await cloudPasskeySignIn() : await loginWithPasskey(email); if (!CLOUD) remember(); signIn(u); }
    catch (err) { setError(CLOUD ? passkeyError(err) : errMsg(err)); }
    finally { setBusy(null); }
  }
  async function forgotPassword() {
    if (!email.trim()) return setError('Escribe tu correo arriba y vuelve a tocar “¿Olvidaste tu contraseña?”.');
    setError(null); setForgot('busy');
    try { await sendPasswordLink(email); remember(); setForgot('sent'); }
    catch (err) { setError(errMsg(err)); setForgot('idle'); }
  }
  const bioButton = bio && (
    <Button type="button" size="lg" variant={bioFirst ? 'primary' : 'secondary'} busy={busy === 'bio'} onClick={withBio} icon={<Fingerprint className="size-5" />}>
      Entrar con Face ID o huella
    </Button>
  );

  return (
    <AuthLayout title="Entrar" intro={CLOUD ? "Entra con Face ID o huella, o con tu correo y contraseña o PIN. Los administradores verifican su identidad una vez al día." : "Empleados: correo y PIN o contraseña. Administradores: contraseña o Face ID / huella, y verificación una vez al día."}>
      {kiosk && onClock && (
        <div className="mb-8">
          <button type="button" onClick={onClock}
            className="flex w-full items-center gap-4 rounded-2xl bg-adoquin px-5 py-5 text-left text-on-adoquin transition active:scale-[0.99]">
            <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-facade text-ink"><Clock className="size-6" /></span>
            <span className="min-w-0">
              <span className="block text-lg font-bold">Reloj de ponche</span>
              <span className="block text-sm text-on-adoquin-2">Muestra el QR para que los empleados ponchen con su teléfono · {kiosk.storeName}</span>
            </span>
          </button>
          <p className="mt-6 text-sm font-semibold text-ink-2">O entra como empleado o administrador:</p>
        </div>
      )}
      {bioFirst && (
        <div className="mb-6 flex flex-col gap-3">
          {bioButton}
          {error && busy === null && <p className="text-sm font-medium text-bad" role="alert">{error}</p>}
          <p className="mt-2 text-sm font-semibold text-ink-2">O con tu correo:</p>
        </div>
      )}
      <form onSubmit={submit} className="flex flex-col gap-5">
        <Field label="Correo electrónico" htmlFor="email"><Input id="email" type="email" required autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Field label="Contraseña o PIN" htmlFor="pw"><PasswordInput id="pw" required autoComplete="current-password" value={secret} onChange={(e) => setSecret(e.target.value)} /></Field>
        {error && !bioFirst && <p className="text-sm font-medium text-bad" role="alert">{error}</p>}
        <Button type="submit" size="lg" variant={bioFirst ? 'secondary' : 'primary'} busy={busy === 'pw'}>Entrar</Button>
        {!bioFirst && bioButton}
        {!CLOUD ? <p className="text-sm text-ink-2">¿Olvidaste tu contraseña? Pide al administrador que la cambie desde Empleados.</p>
          : forgot === 'sent' ? <p className="rounded-xl bg-cal px-4 py-3 text-sm text-ink-2" role="status">Si ese correo tiene cuenta, te llegó un enlace para escoger una contraseña nueva. Revisa también “Spam”. Vence en poco tiempo.</p>
          : <button type="button" onClick={forgotPassword} disabled={forgot === 'busy'} className="self-start text-sm font-semibold text-ink-2 underline underline-offset-2 disabled:opacity-50">{forgot === 'busy' ? 'Enviando…' : '¿Olvidaste tu contraseña o PIN?'}</button>}
      </form>
    </AuthLayout>
  );
}
