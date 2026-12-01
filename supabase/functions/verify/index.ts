// Verificación pública de documentos por su código (sin iniciar sesión).
import { admin, canonical, handler, json, sha256, signingKeys, verifyHash } from '../_shared/common.ts';

Deno.serve(handler(async (req) => {
  const db = admin();
  const url = new URL(req.url);
  if (url.searchParams.has('publicKey')) {
    await signingKeys(db);
    const { data } = await db.from('settings').select('data').eq('id', 'publicKey').single();
    return json({ publicKey: data!.data.value });
  }
  const code = (url.searchParams.get('c') ?? '').trim().toLowerCase();
  const [idPart, hashPart] = code.split('-');
  if (!/^[0-9a-f]{8}$/.test(idPart ?? '') || !/^[0-9a-f]{8}$/.test(hashPart ?? '')) return json({ status: 'not-found' });
  const { data: rows } = await db.from('docs').select('data').like('id', `${idPart}%`).limit(20);
  const doc = (rows ?? []).map((r) => r.data).find((d) => String(d.hash).startsWith(hashPart));
  if (!doc) return json({ status: 'not-found' });
  const { id, kind, title, payload, createdAt, storeId, employeeId } = doc;
  const hash = await sha256(canonical({ id, kind, title, payload, createdAt, storeId, employeeId }));
  const ok = hash === doc.hash && (await verifyHash(db, hash, doc.signature));
  return json({ status: ok ? 'valid' : 'tampered', doc: { id, kind, title, createdAt } });
}));
