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
export const cloudSetPassword = (userId: string, password: string) => callFn('users', { action: 'set_password', userId, password });
export async function cloudSetActive(userId: string, active: boolean) {
  await callFn('users', { action: 'set_active', userId, active });
  const u = await db.users.get(userId);
  if (u) await db.users.put({ ...u, active, [FROM_SERVER]: true } as User);
}

export { CloudError };
