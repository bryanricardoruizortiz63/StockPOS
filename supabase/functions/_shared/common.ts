// Código compartido por las funciones de StockPOS (Deno / Supabase Edge Functions).
import { createClient, type SupabaseClient } from 'jsr:@supabase/supabase-js@2';

export const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export function handler(fn: (req: Request) => Promise<Response>) {
  return async (req: Request) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
    try {
      return await fn(req);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: 'Error del servidor' }, 500);
    }
  };
}

export function admin(): SupabaseClient {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** Interruptor de licencia del desarrollador (tabla private.license). */
export async function requireLicense(db: SupabaseClient) {
  const { data } = await db.rpc('license_status');
  if (!data?.ok) throw new HttpError(402, data?.message || 'El período de StockPOS terminó. Comunícate con el proveedor.');
}

export interface Caller { id: string; isAdmin: boolean; adminOk: boolean; profile: Record<string, unknown> }

/** Valida el token del usuario y carga su perfil. adminOk = admin con MFA (aal2). */
export async function caller(req: Request, db: SupabaseClient): Promise<Caller> {
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token) throw new HttpError(401, 'Sin sesión');
  await requireLicense(db);
  const { data, error } = await db.auth.getUser(token);
  if (error || !data.user) throw new HttpError(401, 'Sesión inválida');
  const claims = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
  const { data: prof } = await db.from('profiles').select('kind, data, deleted').eq('id', data.user.id).maybeSingle();
  if (!prof || prof.deleted || prof.data?.active === false) throw new HttpError(403, 'Usuario inactivo');
  const isAdmin = prof.kind === 'admin';
  return { id: data.user.id, isAdmin, adminOk: isAdmin && claims.aal === 'aal2', profile: prof.data };
}

// ---------- Criptografía (debe coincidir con src/lib/crypto.ts) ----------
const enc = new TextEncoder();

export function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  const obj = value as Record<string, unknown>;
  return '{' + Object.keys(obj).filter((k) => obj[k] !== undefined).sort()
    .map((k) => JSON.stringify(k) + ':' + canonical(obj[k])).join(',') + '}';
}

export const toHex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
export const b64 = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b)));
export const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export const sha256 = async (s: string) => toHex(await crypto.subtle.digest('SHA-256', enc.encode(s)));

const ALG = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const SIGN = { name: 'ECDSA', hash: 'SHA-256' } as const;
let keys: { priv: CryptoKey; pub: CryptoKey } | null = null;

/** Llave de firma del negocio: se crea una vez y vive en server_secrets (sin acceso para clientes). */
export async function signingKeys(db: SupabaseClient) {
  if (keys) return keys;
  let { data } = await db.from('server_secrets').select('value').eq('key', 'signingKey').maybeSingle();
  if (!data) {
    const kp = await crypto.subtle.generateKey(ALG, true, ['sign', 'verify']);
    const value = { privateJwk: await crypto.subtle.exportKey('jwk', kp.privateKey), publicJwk: await crypto.subtle.exportKey('jwk', kp.publicKey) };
    const ins = await db.from('server_secrets').insert({ key: 'signingKey', value });
    if (ins.error) ({ data } = await db.from('server_secrets').select('value').eq('key', 'signingKey').single());
    else data = { value };
    const pub = data!.value.publicJwk;
    await db.from('settings').upsert({ id: 'publicKey', data: { key: 'publicKey', value: { kty: pub.kty, crv: pub.crv, x: pub.x, y: pub.y } } });
  }
  const v = data!.value;
  keys = {
    priv: await crypto.subtle.importKey('jwk', v.privateJwk, ALG, false, ['sign']),
    pub: await crypto.subtle.importKey('jwk', v.publicJwk, ALG, false, ['verify']),
  };
  return keys;
}

export async function signHash(db: SupabaseClient, hashHex: string) {
  const { priv } = await signingKeys(db);
  return b64(await crypto.subtle.sign(SIGN, priv, enc.encode(hashHex)));
}
export async function verifyHash(db: SupabaseClient, hashHex: string, sig: string) {
  const { pub } = await signingKeys(db);
  try { return await crypto.subtle.verify(SIGN, pub, fromB64(sig), enc.encode(hashHex)); } catch { return false; }
}

// ---------- TOTP (QR dinámico del kiosko) ----------
function base32(s: string) {
  const a = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const c of s.replace(/=+$/, '').toUpperCase()) bits += a.indexOf(c).toString(2).padStart(5, '0');
  const out = new Uint8Array(Math.floor(bits.length / 8));
  for (let i = 0; i < out.length; i++) out[i] = parseInt(bits.slice(i * 8, i * 8 + 8), 2);
  return out;
}
async function hotp(secret: string, counter: number) {
  const key = await crypto.subtle.importKey('raw', base32(secret), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const buf = new ArrayBuffer(8);
  new DataView(buf).setUint32(4, counter);
  const h = new Uint8Array(await crypto.subtle.sign('HMAC', key, buf));
  const o = h[19] & 15;
  const n = (((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1e6;
  return String(n).padStart(6, '0');
}
export async function verifyTotp(secret: string, token: string, period = 30, window = 1) {
  const c = Math.floor(Date.now() / 1000 / period);
  for (let w = -window; w <= window; w++) if ((await hotp(secret, c + w)) === token) return true;
  return false;
}

/** Código TOTP vigente (para el QR del reloj de ponche). */
export async function totpNow(secret: string, period = 30) {
  return hotp(secret, Math.floor(Date.now() / 1000 / period));
}
