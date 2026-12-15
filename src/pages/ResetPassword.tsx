import { useEffect, useState } from 'react';
import { Button, Field, Input, PasswordInput } from '../components/ui';
import { errMsg } from '../components/toast';
import { AuthLayout } from './AuthLayout';
import { validatePassword } from '../lib/auth';
import { loadProfile, openRecoverySession, sendPasswordLink, setOwnPassword } from '../lib/cloudAuth';
import { supabase } from '../lib/cloud';

/** Pantalla del enlace del correo: la persona escoge su contraseña (cuenta nueva u olvidada). */
export function ResetPasswordPage() {
  const [state, setState] = useState<'loading' | 'form' | 'expired' | 'done'>('loading');
  const [admin, setAdmin] = useState(false);
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [code, setCode] = useState('');
  const [needCode, setNeedCode] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);

  useEffect(() => {
    void (async () => {
      if (!(await openRecoverySession().catch(() => false))) return setState('expired');
      const { data } = await supabase.auth.getUser();
      const p = data.user ? await loadProfile(data.user.id).catch(() => undefined) : undefined;
      setAdmin(p?.role === 'admin');
      setState('form');
    })();
  }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    const rule = admin ? validatePassword(pw) : pw.length < 6 ? 'Usa al menos 6 caracteres (puede ser un PIN de 6 a 8 dígitos).' : null;
    if (rule) return setErr(rule);
    if (pw !== pw2) return setErr('Las dos no son iguales.');
    setBusy(true);
    try {
      const r = await setOwnPassword(pw, needCode ? code : undefined);
      if (r === 'need_code') { setNeedCode(true); setErr('Escribe el código de Microsoft Authenticator para confirmar.'); return; }
      setState('done');
    } catch (e2) { setErr(errMsg(e2)); } finally { setBusy(false); }
  }

  async function resend(e: React.FormEvent) {
    e.preventDefault();
    setErr(null); setBusy(true);
    try { await sendPasswordLink(email); setSent(true); } catch (e2) { setErr(errMsg(e2)); } finally { setBusy(false); }
  }

  const home = () => location.replace(import.meta.env.BASE_URL);

  if (state === 'loading') return <AuthLayout title="Un momento…"><p className="text-ink-2">Abriendo el enlace.</p></AuthLayout>;

  if (state === 'done') return (
    <AuthLayout title="Contraseña guardada" intro="Ya puedes usar StockPOS con tu correo y tu contraseña nueva.">
      <Button size="lg" className="w-full" onClick={home}>Entrar a StockPOS</Button>
    </AuthLayout>
  );

  if (state === 'expired') return (
    <AuthLayout title="El enlace venció" intro="Los enlaces sirven una sola vez y por tiempo limitado. Pide uno nuevo con tu correo.">
      {sent ? <p className="rounded-xl bg-cal px-4 py-3 text-ink-2">Si ese correo tiene cuenta, te llegó un enlace nuevo. Revisa también “Spam”.</p> : (
        <form onSubmit={resend} className="flex flex-col gap-5">
          <Field label="Correo electrónico" htmlFor="re"><Input id="re" type="email" required autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
          {err && <p className="text-sm font-medium text-bad" role="alert">{err}</p>}
          <Button type="submit" size="lg" busy={busy}>Enviar enlace nuevo</Button>
        </form>
      )}
      <button type="button" onClick={home} className="mt-6 text-sm font-semibold text-ink-2 underline underline-offset-2">Volver a entrar</button>
    </AuthLayout>
  );

  return (
    <AuthLayout title="Escoge tu contraseña" intro={admin ? 'Al menos 10 caracteres, con letras y números. Nadie más la va a ver.' : 'Al menos 6 caracteres. Puede ser un PIN de 6 a 8 dígitos. Nadie más la va a ver.'}>
      <form onSubmit={save} className="flex flex-col gap-5">
        <Field label="Contraseña nueva" htmlFor="np"><PasswordInput id="np" required autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
        <Field label="Repítela" htmlFor="np2"><PasswordInput id="np2" required autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} /></Field>
        {needCode && <Field label="Código de Microsoft Authenticator" htmlFor="nc"><Input id="nc" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} className="num text-center text-xl tracking-[0.3em]" /></Field>}
        {err && <p className="text-sm font-medium text-bad" role="alert">{err}</p>}
        <Button type="submit" size="lg" busy={busy}>Guardar contraseña</Button>
      </form>
    </AuthLayout>
  );
}
