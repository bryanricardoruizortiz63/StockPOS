// Ponches: valida que el empleado esté en la tienda (sticker NFC, QR dinámico y geocerca),
// encadena el ponche al anterior y lo firma. Los clientes no pueden insertar ponches.
import { admin, caller, canonical, handler, HttpError, json, sha256, signHash, verifyTotp } from '../_shared/common.ts';

const GENESIS = '0'.repeat(64);

function distanceM(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371000, r = (x: number) => (x * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

Deno.serve(handler(async (req) => {
  const db = admin();
  const me = await caller(req, db);
  const b = await req.json();
  const storeId = String(b.storeId ?? '');
  const manual = b.method === 'manual';
  const employeeId = manual ? String(b.employeeId ?? '') : me.id;

  const { data: store } = await db.from('stores').select('data').eq('id', storeId).maybeSingle();
  if (!store) throw new HttpError(404, 'Tienda no encontrada.');
  let method = 'manual', location, dist: number | undefined, note: string | undefined, at = Date.now();

  if (manual) {
    if (!me.adminOk) throw new HttpError(403, 'Solo un administrador verificado puede hacer ponches manuales.');
    if (!String(b.note ?? '').trim()) throw new HttpError(400, 'Explica la razón del ponche manual.');
    const { data: emp } = await db.from('profiles').select('id').eq('id', employeeId).maybeSingle();
    if (!emp) throw new HttpError(404, 'Empleado no encontrado.');
    note = `${String(b.note).trim()} (por ${me.profile.name})`;
    if (typeof b.at === 'number' && b.at < Date.now() + 60_000) at = b.at;
  } else {
    const storeIds = (me.profile.storeIds as string[]) ?? [];
    if (!me.isAdmin && !storeIds.includes(storeId)) throw new HttpError(403, 'No trabajas en esta tienda.');
    const { data: sec } = await db.from('store_secrets').select('data').eq('id', storeId).single();
    const secret = sec!.data.punchSecret as string;
    const [scheme, kind, sid, token] = String(b.payload ?? '').trim().split(':');
    if (scheme !== 'stockpos' || !kind || !sid || !token) throw new HttpError(400, 'Este código no es de StockPOS.');
    if (sid !== storeId) throw new HttpError(400, 'Este código pertenece a otra tienda.');
    if (kind === 'tag') {
      if (token !== (await sha256(secret + ':sticker')).slice(0, 32)) throw new HttpError(400, 'Sticker no válido o reemplazado.');
      method = b.method === 'nfc' ? 'nfc' : 'qr';
    } else if (kind === 'kiosk') {
      if (!(await verifyTotp(secret, token))) throw new HttpError(400, 'El código QR venció. Escanéalo de nuevo.');
      method = 'kiosk';
    } else throw new HttpError(400, 'Código desconocido.');

    const fence = store.data.geofence as { lat: number; lng: number; radiusM: number } | undefined;
    if (fence) {
      const loc = b.location;
      if (!loc || typeof loc.lat !== 'number') throw new HttpError(400, 'Permite el acceso a la ubicación para ponchar.');
      dist = Math.round(distanceM(fence, loc));
      if (dist - Math.min(Number(loc.accuracy) || 0, 50) > fence.radiusM) throw new HttpError(400, `Estás a ${dist} m de la tienda. Debes estar en el local para ponchar.`);
      location = { lat: loc.lat, lng: loc.lng, accuracy: Math.round(Number(loc.accuracy) || 0) };
    }
  }

  const { data: last } = await db.from('punches').select('data').eq('user_id', employeeId).order('seq', { ascending: false }).limit(1).maybeSingle();
  const type = manual && (b.type === 'in' || b.type === 'out') ? b.type : last?.data?.type === 'in' ? 'out' : 'in';

  for (let attempt = 0; attempt < 6; attempt++) {
    const { data: tip } = await db.from('punches').select('seq, hash').order('seq', { ascending: false }).limit(1).maybeSingle();
    const body = { id: crypto.randomUUID(), seq: (tip?.seq ?? 0) + 1, storeId, employeeId, type, at, method, location, distanceM: dist, note, prevHash: tip?.hash ?? GENESIS };
    const hash = await sha256(canonical(body));
    const punch = { ...body, hash, signature: await signHash(db, hash) };
    const { error } = await db.from('punches').insert({ id: punch.id, store_id: storeId, user_id: employeeId, kind: type, seq: punch.seq, hash, data: punch });
    if (!error) return json({ punch });
    if (error.code !== '23505') throw new HttpError(500, 'No se pudo registrar el ponche.');
  }
  throw new HttpError(503, 'Muchos ponches a la vez; intenta de nuevo.');
}));
