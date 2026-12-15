// Entrar con Face ID / huella (passkeys / WebAuthn).
// - register_options / register: quien ya entró registra la llave pública de su equipo.
// - login_options / login: el servidor verifica la firma del equipo y entrega una sesión.
// - list / delete: cada quien ve y quita sus propios equipos.
// La biometría nunca sale del teléfono; aquí solo llegan firmas y llaves públicas.
// verify_jwt está apagado porque login no tiene sesión; las acciones de cuenta validan el token con caller().
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { admin, caller, handler, HttpError, json, requireLicense } from '../_shared/common.ts';

const ORIGINS = ['https://bryanricardoruizortiz63.github.io', 'https://stockpos.pages.dev',
  ...(Deno.env.get('PASSKEY_ORIGINS') ?? '').split(',').map((s) => s.trim()).filter(Boolean)];
// localhost sirve para probar: una llave de localhost solo la puede crear el dueño de la cuenta ya dentro.
const allowedOrigin = (o: string) => ORIGINS.includes(o) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o);

const enc = new TextEncoder();
const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const str = (v: unknown, max = 4096) => { const s = typeof v === 'string' ? v : ''; if (!s || s.length > max) throw new HttpError(400, 'Solicitud inválida'); return s; };
const FAIL = 'No pudimos reconocer este Face ID o huella. Entra con tu contraseña y vuelve a activarlo.';
const TTL_MS = 2 * 60_000;

/** El JSON del cliente: tipo, reto y origen correctos. Devuelve el dominio (rpId). */
function checkClientData(raw: string, type: string, challenge: string) {
  let c: { type?: string; challenge?: string; origin?: string };
  try { c = JSON.parse(new TextDecoder().decode(fromB64url(raw))); } catch { throw new HttpError(400, 'Solicitud inválida'); }
  if (c.type !== type || c.challenge !== challenge || !c.origin || !allowedOrigin(c.origin)) throw new HttpError(401, FAIL);
  return new URL(c.origin).hostname;
}

/** DER ECDSA → r||s (64 bytes) para WebCrypto. */
function derToRaw(der: Uint8Array) {
  let p = 2;
  const read = () => {
    if (der[p++] !== 0x02) throw new Error('DER');
    const len = der[p++];
    let v = der.slice(p, p + len); p += len;
    while (v.length > 32 && v[0] === 0) v = v.slice(1);
    const out = new Uint8Array(32); out.set(v, 32 - v.length); return out;
  };
  const raw = new Uint8Array(64); raw.set(read(), 0); raw.set(read(), 32); return raw;
}

async function importKey(spkiB64: string, alg: number) {
  if (alg === -7) return crypto.subtle.importKey('spki', fromB64(spkiB64), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  if (alg === -257) return crypto.subtle.importKey('spki', fromB64(spkiB64), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  throw new HttpError(400, 'Tipo de llave no soportado');
}

async function takeChallenge(db: ReturnType<typeof admin>, id: string, kind: string, userId: string | null) {
  const { data } = await db.from('passkey_challenges').delete().eq('id', id).eq('kind', kind).select('challenge, user_id, created_at').maybeSingle();
  if (!data || Date.now() - new Date(data.created_at).getTime() > TTL_MS || (userId && data.user_id !== userId)) throw new HttpError(401, FAIL);
  return data.challenge as string;
}

async function newChallenge(db: ReturnType<typeof admin>, kind: string, userId: string | null) {
  await db.from('passkey_challenges').delete().lt('created_at', new Date(Date.now() - TTL_MS).toISOString());
  const { count } = await db.from('passkey_challenges').select('id', { count: 'exact', head: true });
  if ((count ?? 0) > 2000) throw new HttpError(429, 'Demasiados intentos. Espera un minuto.');
  const challenge = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const { data, error } = await db.from('passkey_challenges').insert({ challenge, kind, user_id: userId }).select('id').single();
  if (error) throw error;
  return { challengeId: data.id as string, challenge };
}

Deno.serve(handler(async (req) => {
  const db = admin();
  const b = await req.json().catch(() => ({}));

  // ---------- Sin sesión: entrar ----------
  if (b.action === 'login_options') {
    await requireLicense(db);
    return json(await newChallenge(db, 'login', null));
  }

  if (b.action === 'login') {
    await requireLicense(db);
    const challenge = await takeChallenge(db, str(b.challengeId, 64), 'login', null);
    const rpId = checkClientData(str(b.clientDataJSON), 'webauthn.get', challenge);
    const { data: pk } = await db.from('passkeys').select('*').eq('id', str(b.credentialId, 1024)).maybeSingle();
    if (!pk || pk.rp_id !== rpId) throw new HttpError(401, FAIL);

    const auth = fromB64url(str(b.authenticatorData));
    if (auth.length < 37) throw new HttpError(401, FAIL);
    const rpHash = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(rpId)));
    if (!rpHash.every((v, i) => v === auth[i])) throw new HttpError(401, FAIL);
    const flags = auth[32];
    if (!(flags & 0x01) || !(flags & 0x04)) throw new HttpError(401, FAIL); // presencia + verificación (Face ID/huella)
    const counter = new DataView(auth.buffer, auth.byteOffset + 33, 4).getUint32(0);
    if ((counter > 0 || pk.sign_count > 0) && counter <= pk.sign_count) throw new HttpError(401, FAIL); // posible copia

    const clientHash = new Uint8Array(await crypto.subtle.digest('SHA-256', fromB64url(b.clientDataJSON)));
    const signed = new Uint8Array(auth.length + 32); signed.set(auth, 0); signed.set(clientHash, auth.length);
    const sig = fromB64url(str(b.signature));
    const key = await importKey(pk.public_key, pk.alg);
    let ok = false;
    try {
      ok = pk.alg === -7
        ? await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, derToRaw(sig), signed)
        : await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, sig, signed);
    } catch { ok = false; }
    if (!ok) throw new HttpError(401, FAIL);

    // La cuenta tiene que seguir activa.
    const { data: prof } = await db.from('profiles').select('deleted, data').eq('id', pk.user_id).maybeSingle();
    if (!prof || prof.deleted || prof.data?.active === false) throw new HttpError(403, 'Esta cuenta está desactivada. Habla con tu administrador.');
    const { data: u } = await db.auth.admin.getUserById(pk.user_id);
    if (!u?.user?.email || (u.user.banned_until && new Date(u.user.banned_until) > new Date())) throw new HttpError(403, 'Esta cuenta está desactivada. Habla con tu administrador.');

    await db.from('passkeys').update({ sign_count: counter, last_used_at: new Date().toISOString() }).eq('id', pk.id);

    // Sesión normal de Supabase: un enlace de un solo uso (no se envía por correo) canjeado aquí mismo.
    const { data: link, error: le } = await db.auth.admin.generateLink({ type: 'magiclink', email: u.user.email });
    if (le || !link?.properties?.hashed_token) throw new Error(le?.message ?? 'generateLink');
    const once = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: v, error: ve } = await once.auth.verifyOtp({ type: 'magiclink', token_hash: link.properties.hashed_token });
    if (ve || !v.session) throw new Error(ve?.message ?? 'verifyOtp');
    return json({ access_token: v.session.access_token, refresh_token: v.session.refresh_token });
  }

  // ---------- Con sesión: manejar mis equipos ----------
  const me = await caller(req, db);

  if (b.action === 'register_options') {
    const { data: mine } = await db.from('passkeys').select('id').eq('user_id', me.id);
    if ((mine?.length ?? 0) >= 10) throw new HttpError(400, 'Ya tienes 10 equipos con Face ID o huella. Quita uno en Preferencias.');
    const { data: u } = await db.auth.admin.getUserById(me.id);
    const c = await newChallenge(db, 'register', me.id);
    return json({ ...c, user: { id: me.id, email: u?.user?.email ?? '', name: String(me.profile.name ?? '') }, exclude: (mine ?? []).map((m) => m.id) });
  }

  if (b.action === 'register') {
    const challenge = await takeChallenge(db, str(b.challengeId, 64), 'register', me.id);
    const rpId = checkClientData(str(b.clientDataJSON), 'webauthn.create', challenge);
    const alg = Number(b.alg);
    const publicKey = str(b.publicKey);
    await importKey(publicKey, alg); // que sea una llave válida
    const label = String(b.label ?? '').trim().slice(0, 60) || 'Equipo';
    const { error } = await db.from('passkeys').insert({ id: str(b.credentialId, 1024), user_id: me.id, rp_id: rpId, public_key: publicKey, alg, label });
    if (error) throw new HttpError(400, error.code === '23505' ? 'Este equipo ya estaba registrado.' : 'No se pudo guardar.');
    return json({ ok: true });
  }

  if (b.action === 'list') {
    const { data } = await db.from('passkeys').select('id, label, created_at, last_used_at').eq('user_id', me.id).order('created_at');
    return json({ passkeys: data ?? [] });
  }

  if (b.action === 'delete') {
    await db.from('passkeys').delete().eq('id', str(b.id, 1024)).eq('user_id', me.id);
    return json({ ok: true });
  }

  throw new HttpError(400, 'Acción desconocida');
}));
