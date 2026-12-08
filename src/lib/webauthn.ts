import { Capacitor, registerPlugin } from '@capacitor/core';
import { b64, b64url, fromB64, fromB64url } from './crypto';
import { callFn } from './cloud';
import type { Passkey } from './types';

/**
 * Face ID / huella / Windows Hello.
 * - Web y PWA: WebAuthn con autenticador de plataforma y verificación de usuario obligatoria.
 * - App nativa (Capacitor): plugin NativeBiometric (@capgo/capacitor-native-biometric).
 */

interface NativeBiometricPlugin {
  isAvailable(): Promise<{ isAvailable: boolean; biometryType: number }>;
  verifyIdentity(o: { reason: string; title: string }): Promise<void>;
}
const NativeBiometric = registerPlugin<NativeBiometricPlugin>('NativeBiometric');

export async function biometricsAvailable(): Promise<boolean> {
  if (Capacitor.isNativePlatform()) {
    try { return (await NativeBiometric.isAvailable()).isAvailable; } catch { return false; }
  }
  if (!window.PublicKeyCredential) return false;
  try {
    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

const challenge = () => crypto.getRandomValues(new Uint8Array(32));

export async function registerPasskey(user: { id: string; email: string; name: string }, label: string): Promise<Passkey> {
  if (Capacitor.isNativePlatform()) {
    await NativeBiometric.verifyIdentity({ reason: 'Registrar biometría para StockPOS', title: 'StockPOS' });
    return { id: 'native:' + crypto.randomUUID(), publicKey: '', alg: 0, label, createdAt: Date.now() };
  }
  const cred = (await navigator.credentials.create({
    publicKey: {
      challenge: challenge(),
      rp: { name: 'StockPOS', id: location.hostname },
      user: { id: new TextEncoder().encode(user.id), name: user.email, displayName: user.name },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'preferred' },
      timeout: 60_000,
      attestation: 'none',
    },
  })) as PublicKeyCredential | null;
  if (!cred) throw new Error('Registro cancelado');
  const res = cred.response as AuthenticatorAttestationResponse;
  const spki = res.getPublicKey?.();
  if (!spki) throw new Error('Este navegador no expone la llave pública. Actualízalo e intenta de nuevo.');
  return { id: b64url(cred.rawId), publicKey: b64(spki), alg: res.getPublicKeyAlgorithm(), label, createdAt: Date.now() };
}

/** DER ECDSA → r||s crudo (64 bytes) para WebCrypto. */
function derToRaw(der: Uint8Array): Uint8Array<ArrayBuffer> {
  let p = 2;
  const read = () => {
    if (der[p++] !== 0x02) throw new Error('DER inválido');
    let len = der[p++];
    let v = der.slice(p, p + len);
    p += len;
    while (v.length > 32 && v[0] === 0) v = v.slice(1);
    const out = new Uint8Array(32);
    out.set(v, 32 - v.length);
    return out;
  };
  const r = read();
  const s = read();
  const raw = new Uint8Array(new ArrayBuffer(64));
  raw.set(r, 0);
  raw.set(s, 32);
  return raw;
}

export async function verifyWithPasskey(passkeys: Passkey[]): Promise<boolean> {
  if (!passkeys.length) throw new Error('No hay biometría registrada');
  if (Capacitor.isNativePlatform()) {
    await NativeBiometric.verifyIdentity({ reason: 'Confirma tu identidad', title: 'StockPOS' });
    return true;
  }
  const ch = challenge();
  const cred = (await navigator.credentials.get({
    publicKey: {
      challenge: ch,
      rpId: location.hostname,
      allowCredentials: passkeys.filter((p) => !p.id.startsWith('native:')).map((p) => ({ type: 'public-key' as const, id: fromB64url(p.id) })),
      userVerification: 'required',
      timeout: 60_000,
    },
  })) as PublicKeyCredential | null;
  if (!cred) return false;
  const pk = passkeys.find((p) => p.id === b64url(cred.rawId));
  if (!pk) return false;
  const res = cred.response as AuthenticatorAssertionResponse;
  const client = JSON.parse(new TextDecoder().decode(res.clientDataJSON));
  if (client.type !== 'webauthn.get' || client.challenge !== b64url(ch) || client.origin !== location.origin) return false;
  const auth = new Uint8Array(res.authenticatorData);
  const flags = auth[32];
  if (!(flags & 0x01) || !(flags & 0x04)) return false; // presencia + verificación de usuario
  const clientHash = new Uint8Array(await crypto.subtle.digest('SHA-256', res.clientDataJSON));
  const signed = new Uint8Array(auth.length + clientHash.length);
  signed.set(auth, 0);
  signed.set(clientHash, auth.length);
  const sig = new Uint8Array(res.signature);
  if (pk.alg === -7) {
    const key = await crypto.subtle.importKey('spki', fromB64(pk.publicKey), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, derToRaw(sig), signed);
  }
  const key = await crypto.subtle.importKey('spki', fromB64(pk.publicKey), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  return crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, sig, signed);
}

/** Face ID / huella registrados en ESTE dispositivo (modo nube: no se suben al servidor). */
const PK_KEY = (uid: string) => `stockpos.passkeys.${uid}`;
export function devicePasskeys(uid: string): Passkey[] {
  try { return JSON.parse(localStorage.getItem(PK_KEY(uid)) || '[]'); } catch { return []; }
}
export function saveDevicePasskeys(uid: string, list: Passkey[]) {
  try { localStorage.setItem(PK_KEY(uid), JSON.stringify(list)); } catch { /* */ }
}

// ---------- Nube: entrar con Face ID / huella (la función `passkey` del servidor verifica) ----------

/** ¿Este equipo puede entrar con Face ID / huella en la nube? (WebAuthn con biometría; no en la app nativa). */
export async function accountPasskeysAvailable(): Promise<boolean> {
  if (Capacitor.isNativePlatform() || !window.PublicKeyCredential) return false;
  try { return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable(); } catch { return false; }
}

const HERE_KEY = 'stockpos.passkeyHere';
/** ¿Ya se usó Face ID / huella para entrar en este equipo? (solo para poner ese botón primero). */
export function passkeyHere() { try { return localStorage.getItem(HERE_KEY) === '1'; } catch { return false; } }
function markPasskeyHere() { try { localStorage.setItem(HERE_KEY, '1'); } catch { /* */ } }

const PK_ALGS = [{ type: 'public-key' as const, alg: -7 }, { type: 'public-key' as const, alg: -257 }];

/** Nombre del equipo para la lista ("iPhone", "Android", "Mac"…). */
export function deviceLabel() {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) return 'iPad';
  if (/Android/.test(ua)) return 'Android';
  if (/Mac OS X/.test(ua)) return 'Mac';
  if (/Windows/.test(ua)) return 'Windows';
  return 'Este equipo';
}

/** Registra Face ID / huella de este equipo en la cuenta (hay que haber entrado). */
export async function registerAccountPasskey(label = deviceLabel()) {
  const o = await callFn<{ challengeId: string; challenge: string; user: { id: string; email: string; name: string }; exclude: string[] }>('passkey', { action: 'register_options' });
  const cred = (await navigator.credentials.create({
    publicKey: {
      challenge: fromB64url(o.challenge),
      rp: { name: 'StockPOS', id: location.hostname },
      user: { id: new TextEncoder().encode(o.user.id), name: o.user.email, displayName: o.user.name || o.user.email },
      pubKeyCredParams: PK_ALGS,
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'required', requireResidentKey: true },
      excludeCredentials: o.exclude.map((id) => ({ type: 'public-key' as const, id: fromB64url(id) })),
      timeout: 60_000,
      attestation: 'none',
    },
  })) as PublicKeyCredential | null;
  if (!cred) throw new Error('Se canceló.');
  const res = cred.response as AuthenticatorAttestationResponse;
  const spki = res.getPublicKey?.();
  if (!spki) throw new Error('Este navegador no permite Face ID o huella para entrar. Actualízalo e intenta de nuevo.');
  await callFn('passkey', {
    action: 'register', challengeId: o.challengeId, credentialId: b64url(cred.rawId), publicKey: b64(spki),
    alg: res.getPublicKeyAlgorithm(), clientDataJSON: b64url(res.clientDataJSON), label,
  });
  markPasskeyHere();
}

/** Pide Face ID / huella y devuelve la sesión que entrega el servidor. */
export async function signInWithAccountPasskey(): Promise<{ access_token: string; refresh_token: string }> {
  const o = await callFn<{ challengeId: string; challenge: string }>('passkey', { action: 'login_options' });
  const cred = (await navigator.credentials.get({
    publicKey: { challenge: fromB64url(o.challenge), rpId: location.hostname, userVerification: 'required', timeout: 60_000 },
  })) as PublicKeyCredential | null;
  if (!cred) throw new Error('Se canceló.');
  const res = cred.response as AuthenticatorAssertionResponse;
  const session = await callFn<{ access_token: string; refresh_token: string }>('passkey', {
    action: 'login', challengeId: o.challengeId, credentialId: b64url(cred.rawId),
    clientDataJSON: b64url(res.clientDataJSON), authenticatorData: b64url(res.authenticatorData), signature: b64url(res.signature),
  });
  markPasskeyHere();
  return session;
}

export interface AccountPasskey { id: string; label: string; created_at: string; last_used_at: string | null }
export const listAccountPasskeys = () => callFn<{ passkeys: AccountPasskey[] }>('passkey', { action: 'list' }).then((r) => r.passkeys);
export const deleteAccountPasskey = (id: string) => callFn('passkey', { action: 'delete', id });

/** Mensaje claro cuando el usuario cancela o el navegador se niega. */
export function passkeyError(e: unknown): string | null {
  const name = (e as { name?: string })?.name;
  if (name === 'NotAllowedError' || name === 'AbortError') return null; // canceló o se venció: sin mensaje
  if (name === 'InvalidStateError') return 'Este equipo ya tiene Face ID o huella activado para tu cuenta.';
  return e instanceof Error ? e.message : 'No se pudo usar Face ID o huella.';
}
