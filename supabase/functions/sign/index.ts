// Firma documentos (talonarios, cartas, reportes) con la llave del negocio y los guarda.
import { admin, caller, canonical, handler, HttpError, json, sha256, signHash } from '../_shared/common.ts';

const EMPLOYEE_KINDS = new Set(['shift-report', 'punch-export']);

Deno.serve(handler(async (req) => {
  const db = admin();
  const me = await caller(req, db);
  const { doc } = await req.json();
  if (!doc?.id || !doc?.kind || !doc?.title || typeof doc.createdAt !== 'number') throw new HttpError(400, 'Documento incompleto.');
  if (!me.adminOk) {
    if (!EMPLOYEE_KINDS.has(doc.kind) || doc.employeeId !== me.id) throw new HttpError(403, 'No puedes firmar este documento.');
  }
  const body = { id: doc.id, kind: doc.kind, title: doc.title, payload: doc.payload, createdAt: doc.createdAt, storeId: doc.storeId, employeeId: doc.employeeId };
  const hash = await sha256(canonical(body));
  const signature = await signHash(db, hash);
  const full = { ...body, hash, signature };
  const { error } = await db.from('docs').insert({ id: doc.id, store_id: doc.storeId ?? null, user_id: doc.employeeId ?? null, kind: doc.kind, data: full });
  if (error) {
    // Reintento con el mismo id: devolver la firma ya guardada.
    const { data } = await db.from('docs').select('data').eq('id', doc.id).maybeSingle();
    if (data?.data?.hash === hash) return json({ hash, signature: data.data.signature });
    throw new HttpError(409, 'Ese documento ya existe con otro contenido.');
  }
  return json({ hash, signature });
}));
