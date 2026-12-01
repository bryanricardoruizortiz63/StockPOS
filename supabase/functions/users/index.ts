// Empleados y administradores: crear, cambiar contraseña o PIN, activar y desactivar.
// Solo un administrador con la verificación del día (aal2).
import { admin, caller, handler, HttpError, json } from '../_shared/common.ts';

Deno.serve(handler(async (req) => {
  const db = admin();
  const me = await caller(req, db);
  if (!me.adminOk) throw new HttpError(403, 'Solo un administrador verificado puede manejar usuarios.');
  const b = await req.json();

  if (b.action === 'create') {
    const email = String(b.email ?? '').trim().toLowerCase();
    const name = String(b.name ?? '').trim();
    const password = String(b.password ?? '');
    const role = b.role === 'admin' ? 'admin' : 'employee';
    if (!email || !name) throw new HttpError(400, 'Nombre y correo son obligatorios.');
    if (password.length < 6) throw new HttpError(400, 'La contraseña o PIN debe tener al menos 6 caracteres.');
    const { data: created, error } = await db.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { name } });
    if (error) throw new HttpError(400, /already/i.test(error.message) ? 'Ya existe un usuario con ese correo.' : error.message);
    const uid = created.user.id;
    const { data: deds } = await db.from('deductions').select('data').eq('deleted', false);
    const builtin = (deds ?? []).map((d) => d.data).filter((d) => d.builtin && d.active).map((d) => d.id);
    const profile = {
      id: uid, name, email, role, storeIds: Array.isArray(b.storeIds) ? b.storeIds.map(String) : [],
      position: b.position || undefined, hireDate: b.hireDate || undefined, active: true,
      hourlyRate: Number(b.hourlyRate) || 0, weeklyHours: Number(b.weeklyHours) || 40,
      deductionIds: role === 'employee' ? builtin : [], createdAt: Date.now(),
    };
    const { error: pe } = await db.from('profiles').insert({ id: uid, kind: role, data: profile });
    if (pe) { await db.auth.admin.deleteUser(uid); throw new HttpError(500, 'No se pudo crear el perfil.'); }
    return json({ ok: true, profile });
  }

  const userId = String(b.userId ?? '');
  if (!userId) throw new HttpError(400, 'Falta el usuario.');

  if (b.action === 'set_password') {
    const password = String(b.password ?? '');
    if (password.length < 6) throw new HttpError(400, 'La contraseña o PIN debe tener al menos 6 caracteres.');
    const { error } = await db.auth.admin.updateUserById(userId, { password });
    if (error) throw new HttpError(400, error.message);
    return json({ ok: true });
  }

  if (b.action === 'set_active') {
    if (userId === me.id) throw new HttpError(400, 'No puedes desactivar tu propia cuenta.');
    const active = b.active === true;
    const { data: prof } = await db.from('profiles').select('data').eq('id', userId).single();
    await db.from('profiles').update({ data: { ...prof!.data, active } }).eq('id', userId);
    await db.auth.admin.updateUserById(userId, { ban_duration: active ? 'none' : '876000h' });
    return json({ ok: true });
  }

  throw new HttpError(400, 'Acción desconocida.');
}));
