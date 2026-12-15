import { supabase, callFn, CloudError } from './cloud';
import { db, FROM_SERVER, resetLocalDb } from './db';
import { clearSyncMarks, pendingChanges, stopSync, pushPending } from './sync';
import { dayKey } from './util';
import type { User } from './types';
import { signInWithAccountPasskey } from './webauthn';

/** Autenticación en la nube (Supabase Auth). Contraseñas y MFA las guarda Supabase, no el dispositivo. */

const MFA_DAY = (uid: string) => `stockpos.mfaDay.${uid}`;
export const mfaDoneToday = (uid: string) => { try { return localStorage.getItem(MFA_DAY(uid)) === dayKey(); } catch { return false; } };
export const markMfaToday = (uid: string) => { try { localStorage.setItem(MFA_DAY(uid), dayKey()); } catch { /* */ } };

const SERVER_DOWN = 'El servidor no responde ahora mismo. Espera unos minutos e intenta otra vez; tus datos están guardados.';

export async function loadProfile(uid: string): Promise<User | undefined> {
  const { data, error } = await supabase.from('profiles').select('data').eq('id', uid).maybeSingle();
  // Si el servidor falla (caído o reiniciándose) no es lo mismo que "no tienes acceso".
  if (error) throw new Error(SERVER_DOWN);
  if (!data) return undefined;
  const profile = data.data as User;
  await db.users.put({ ...profile, [FROM_SERVER]: true } as User);
  return profile;
}

export async function cloudSignIn(email: string, password: string): Promise<User> {
  const { data, error } = await supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
  if (error || !data.user) {
    if (error?.message?.toLowerCase().includes('banned')) throw new Error('Esta cuenta está desactivada. Habla con tu administrador.');
    if (error && /fetch|network/i.test(error.message)) throw new Error('Sin conexión. Para entrar la primera vez necesitas internet.');
    if (error && (error.status ?? 0) >= 500) throw new Error(SERVER_DOWN);
    throw new Error('Correo o contraseña incorrectos.');
  }
  return finishSignIn(data.user.id);
}

/** Entrar con Face ID / huella: el servidor verifica la firma del equipo y entrega la sesión. */
export async function cloudPasskeySignIn(): Promise<User> {
  const t = await signInWithAccountPasskey();
  const { data, error } = await supabase.auth.setSession(t);
  if (error || !data.user) throw new Error('No se pudo abrir la sesión. Intenta de nuevo.');
  return finishSignIn(data.user.id);
}

async function finishSignIn(uid: string): Promise<User> {
  const profile = await loadProfile(uid);
  if (!profile) {
    await supabase.auth.signOut({ scope: 'local' });
    throw new Error('Tu cuenta no tiene acceso a StockPOS. Habla con tu administrador.');
  }
  if (profile.active === false) {
    await supabase.auth.signOut({ scope: 'local' });
    throw new Error('Esta cuenta está desactivada. Habla con tu administrador.');
  }
  return profile;
}

/** Cierra sesión: sube lo pendiente y borra los datos locales del dispositivo. */
/**
 * Cierra la sesión y borra los datos de este equipo. Antes intenta subir lo pendiente; si algo
 * queda sin subir, NO cierra y devuelve cuántos cambios faltan (a menos que `discard` sea true).
 */
export async function cloudSignOut(discard = false): Promise<number> {
  if (!discard) {
    // Sin internet no se intenta subir (tardaría en fallar): se avisa enseguida.
    if (navigator.onLine) try { await pushPending(); } catch { /* sin internet */ }
    const left = await pendingChanges().catch(() => 0);
    if (left > 0) return left;
  }
  stopSync();
  await supabase.auth.signOut({ scope: 'local' });
  await resetLocalDb();
  clearSyncMarks();
  return 0;
}

export async function currentAal(): Promise<'aal1' | 'aal2' | null> {
  const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  return (data?.currentLevel as 'aal1' | 'aal2' | null) ?? null;
}

export async function totpFactor() {
  const { data } = await supabase.auth.mfa.listFactors();
  return data?.totp?.find((f) => f.status === 'verified');
}

/** Empieza a registrar Microsoft Authenticator. Devuelve el QR (SVG) y la clave. */
export async function enrollTotp() {
  const { data: list } = await supabase.auth.mfa.listFactors();
  for (const f of list?.all ?? []) if (f.factor_type === 'totp' && f.status !== 'verified') await supabase.auth.mfa.unenroll({ factorId: f.id });
  const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: `StockPOS ${Date.now()}` });
  if (error || !data) throw new Error('No se pudo iniciar la configuración. Intenta de nuevo.');
  return { factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret };
}

export async function verifyTotpCode(factorId: string, code: string, uid: string) {
  // Si la red cambia de IP entre el desafío y la verificación (datos móviles), Supabase lo rechaza: se reintenta.
  for (let i = 0; i < 8; i++) {
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code: code.replace(/\s/g, '') });
    if (!error) { markMfaToday(uid); return; }
    if ((error as { code?: string }).code !== 'mfa_ip_address_mismatch') break;
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error('Código incorrecto o vencido.');
}

export async function needsSetup(): Promise<boolean> {
  const r = await callFn<{ needsSetup: boolean }>('setup', undefined, 'GET');
  return r.needsSetup;
}

export async function cloudSetup(input: { adminName: string; email: string; password: string; storeName: string; ivuRate: number; color: string }) {
  await callFn('setup', input);
  return cloudSignIn(input.email, input.password);
}

// ---------- Usuarios (solo admin verificado) ----------
export async function cloudCreateUser(input: Record<string, unknown>): Promise<User> {
  const r = await callFn<{ profile: User }>('users', { action: 'create', ...input });
  await db.users.put({ ...r.profile, [FROM_SERVER]: true } as User);
  return r.profile;
}
// ---------- Contraseña por correo (olvidé mi contraseña e invitaciones) ----------
export const RESET_PATH = '/nueva-contrasena';
const resetUrl = () => `${location.origin}${import.meta.env.BASE_URL.replace(/\/$/, '')}${RESET_PATH}`;

/**
 * Manda el enlace para crear o cambiar la contraseña. No dice si el correo existe (para no revelar
 * quién tiene cuenta); solo avisa si hay que esperar o si no hay internet.
 */
export async function sendPasswordLink(email: string) {
  const { error } = await supabase.auth.resetPasswordForEmail(email.trim().toLowerCase(), { redirectTo: resetUrl() });
  if (!error) return;
  if (error.status === 429) throw new Error('Se mandaron muchos correos seguidos. Espera unos minutos e intenta otra vez.');
  if (/fetch|network/i.test(error.message)) throw new Error('Sin conexión. Intenta de nuevo con internet.');
  if ((error.status ?? 0) >= 500) throw new Error('No se pudo enviar el correo ahora mismo. Intenta más tarde.');
}

/** Una contraseña al azar que nadie ve: la persona pone la suya con el enlace del correo. */
function randomSecret() {
  const a = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  return Array.from(crypto.getRandomValues(new Uint8Array(28)), (b) => a[b % a.length]).join('') + '7a';
}

/** Crea la cuenta y le manda el correo para que la persona escoja su propia contraseña. */
export async function cloudInviteUser(input: Record<string, unknown> & { email: string }): Promise<User> {
  const profile = await cloudCreateUser({ ...input, password: randomSecret() });
  try { await sendPasswordLink(input.email); }
  catch { throw new Error(`Se creó la cuenta, pero no salió el correo. Ábrela en Empleados y toca "Enviar enlace de contraseña".`); }
  return profile;
}

/** Desde el enlace del correo: abre la sesión (formato token_hash o el del enlace normal). */
export async function openRecoverySession(): Promise<boolean> {
  const q = new URLSearchParams(location.search);
  const h = new URLSearchParams(location.hash.slice(1));
  if (q.get('error_description') || h.get('error_description')) return false;
  const tokenHash = q.get('token_hash');
  if (tokenHash) {
    const type = (q.get('type') === 'invite' ? 'invite' : 'recovery') as 'invite' | 'recovery';
    const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });
    if (error) return false;
  }
  // El enlace normal trae la sesión en el # y la librería la abre sola al cargar.
  const { data } = await supabase.auth.getSession();
  history.replaceState(null, '', location.pathname);
  return !!data.session;
}

/** Guarda la contraseña nueva. Si la cuenta usa Authenticator, Supabase pide el código primero. */
export async function setOwnPassword(password: string, totp?: string): Promise<'ok' | 'need_code'> {
  let { error } = await supabase.auth.updateUser({ password });
  if (error && /aal2|insufficient_aal/i.test(`${(error as { code?: string }).code} ${error.message}`)) {
    if (!totp) return 'need_code';
    const factor = await totpFactor();
    const { data } = await supabase.auth.getUser();
    if (!factor || !data.user) throw new Error('No se pudo verificar el código. Pide un enlace nuevo.');
    await verifyTotpCode(factor.id, totp, data.user.id);
    ({ error } = await supabase.auth.updateUser({ password }));
  }
  if (!error) return 'ok';
  if ((error as { code?: string }).code === 'same_password') throw new Error('Esa es la contraseña que ya tenías. Escoge otra.');
  if (/weak|short/i.test(error.message)) throw new Error('Esa contraseña es muy débil. Usa al menos 10 caracteres con letras y números.');
  throw new Error('No se pudo guardar. El enlace pudo haber vencido: pide uno nuevo.');
}

export const cloudSetPassword =(userId: string, password: string) => callFn('users', { action: 'set_password', userId, password });
export async function cloudSetActive(userId: string, active: boolean) {
  await callFn('users', { action: 'set_active', userId, active });
  const u = await db.users.get(userId);
  if (u) await db.users.put({ ...u, active, [FROM_SERVER]: true } as User);
}

export { CloudError };
