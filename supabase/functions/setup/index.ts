// Configuración inicial: crea el primer administrador y la primera tienda.
// Solo funciona mientras no exista ningún administrador.
import { admin, handler, HttpError, json } from '../_shared/common.ts';

const BUILTIN = [
  { id: 'ss', name: 'Seguro Social', kind: 'percent', value: 0.062, active: true, builtin: true },
  { id: 'medicare', name: 'Medicare', kind: 'percent', value: 0.0145, active: true, builtin: true },
  { id: 'plan-medico', name: 'Plan médico', kind: 'healthPlan', value: 0, active: true, builtin: true },
];
const COLORS = ['coral', 'mango', 'turquesa', 'verdemar', 'lila', 'rosa'];

function base32Secret() {
  const a = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => a[b % 32]).join('');
}

Deno.serve(handler(async (req) => {
  const db = admin();
  const { data: needs } = await db.rpc('needs_setup');
  if (req.method === 'GET') return json({ needsSetup: needs === true });
  if (needs !== true) throw new HttpError(409, 'StockPOS ya está configurado.');

  const b = await req.json();
  const email = String(b.email ?? '').trim().toLowerCase();
  const name = String(b.adminName ?? '').trim();
  const storeName = String(b.storeName ?? '').trim();
  const password = String(b.password ?? '');
  const ivuRate = Number(b.ivuRate);
  if (!email || !name || !storeName) throw new HttpError(400, 'Faltan datos.');
  if (password.length < 10 || !/[a-zA-Z]/.test(password) || !/\d/.test(password)) throw new HttpError(400, 'La contraseña debe tener al menos 10 caracteres, con letras y números.');
  if (!(ivuRate >= 0 && ivuRate <= 0.3)) throw new HttpError(400, 'IVU inválido.');
  const color = COLORS.includes(b.color) ? b.color : 'coral';

  const { data: created, error } = await db.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { name } });
  if (error) throw new HttpError(400, error.message);
  const uid = created.user.id;
  const now = Date.now();
  const storeId = crypto.randomUUID();

  await db.from('stores').insert({ id: storeId, store_id: storeId, data: {
    id: storeId, name: storeName, color, ivuRate, defaultAlertThreshold: 5, categoryThresholds: {}, createdAt: now,
  } });
  await db.from('store_secrets').insert({ id: storeId, store_id: storeId, data: { id: storeId, punchSecret: base32Secret() } });
  await db.from('deductions').upsert(BUILTIN.map((d) => ({ id: d.id, data: d })));
  const { error: pe } = await db.from('profiles').insert({ id: uid, kind: 'admin', data: {
    id: uid, name, email, role: 'admin', storeIds: [storeId], active: true,
    hourlyRate: 0, weeklyHours: 40, deductionIds: [], createdAt: now,
  } });
  if (pe) {
    await db.auth.admin.deleteUser(uid);
    throw new HttpError(500, 'No se pudo crear el perfil.');
  }
  return json({ ok: true, storeId });
}));
