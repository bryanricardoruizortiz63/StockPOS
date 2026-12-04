// Reloj de ponche: el admin autoriza una tableta una sola vez; después la tableta pide el QR
// firmando con su llave (que nunca sale de ella), sin que nadie tenga que iniciar sesión.
import { admin, caller, fromB64, handler, HttpError, json, requireLicense, totpNow } from '../_shared/common.ts';

const enc = new TextEncoder();

Deno.serve(handler(async (req) => {
  const db = admin();
  const b = await req.json();

  if (b.action === 'register') {
    const me = await caller(req, db);
    if (!me.adminOk) throw new HttpError(403, 'Solo un administrador verificado puede autorizar una tableta.');
    const storeId = String(b.storeId ?? '');
    const name = String(b.name ?? '').trim().slice(0, 60) || 'Tableta';
    const pk = b.publicKey ?? {};
    if (pk.kty !== 'EC' || pk.crv !== 'P-256' || !pk.x || !pk.y) throw new HttpError(400, 'Llave de la tableta inválida.');
    const { data: store } = await db.from('stores').select('data').eq('id', storeId).maybeSingle();
    if (!store) throw new HttpError(404, 'Tienda no encontrada.');
    const id = crypto.randomUUID();
    const data = { id, storeId, name, publicKey: { kty: 'EC', crv: 'P-256', x: pk.x, y: pk.y }, createdAt: Date.now(), createdBy: me.id, revoked: false };
    const { error } = await db.from('kiosk_devices').insert({ id, store_id: storeId, user_id: me.id, kind: 'kiosk', data });
    if (error) throw new HttpError(500, 'No se pudo autorizar la tableta.');
    return json({ deviceId: id, store: { name: store.data.name, color: store.data.color, timezone: store.data.timezone ?? 'America/Puerto_Rico' } });
  }

  if (b.action === 'code') {
    await requireLicense(db);
    const deviceId = String(b.deviceId ?? '');
    const ts = Number(b.ts);
    if (!(Math.abs(Date.now() - ts) < 120_000)) throw new HttpError(400, 'La hora de la tableta no coincide. Revisa la fecha y hora del dispositivo.');
    const { data: dev } = await db.from('kiosk_devices').select('data, store_id, deleted').eq('id', deviceId).maybeSingle();
    if (!dev || dev.deleted || dev.data.revoked) throw new HttpError(403, 'Esta tableta ya no está autorizada como reloj de ponche.');
    const key = await crypto.subtle.importKey('jwk', { ...dev.data.publicKey, ext: true }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, fromB64(String(b.signature ?? '')), enc.encode(`${deviceId}:${ts}`))
      .catch(() => false);
    if (!ok) throw new HttpError(403, 'Esta tableta ya no está autorizada como reloj de ponche.');
    const storeId = dev.store_id as string;
    const [{ data: store }, { data: sec }] = await Promise.all([
      db.from('stores').select('data').eq('id', storeId).maybeSingle(),
      db.from('store_secrets').select('data').eq('id', storeId).maybeSingle(),
    ]);
    if (!store || !sec) throw new HttpError(404, 'La tienda de esta tableta ya no existe.');
    const code = await totpNow(sec.data.punchSecret);
    if (!dev.data.lastSeen || Date.now() - dev.data.lastSeen > 5 * 60_000) {
      await db.from('kiosk_devices').update({ data: { ...dev.data, lastSeen: Date.now() } }).eq('id', deviceId);
    }
    return json({ payload: `stockpos:kiosk:${storeId}:${code}`, store: { name: store.data.name, color: store.data.color, timezone: store.data.timezone ?? 'America/Puerto_Rico' }, period: 30, serverTime: Date.now() });
  }

  throw new HttpError(400, 'Acción desconocida.');
}));
