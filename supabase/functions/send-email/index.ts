// Edge Function: envía talonarios, certificaciones y reportes por email (Resend).
// Secretos: RESEND_API_KEY, MAIL_FROM. Solo usuarios activos de StockPOS, y solo a correos
// de empleados o administradores registrados. Idempotente por `key` (o el header Idempotency-Key).
import { admin, caller, handler, HttpError, json } from '../_shared/common.ts';

const MAX_ATTACHMENT = 6 * 1024 * 1024;

Deno.serve(handler(async (req) => {
  if (req.method !== 'POST') throw new HttpError(405, 'Método no permitido');
  const db = admin();
  const me = await caller(req, db);
  const body = await req.json();
  const { to, subject, text, html, attachment } = body ?? {};
  const key = String(body?.key ?? req.headers.get('Idempotency-Key') ?? crypto.randomUUID()).slice(0, 100);
  if (typeof to !== 'string' || typeof subject !== 'string' || typeof text !== 'string') throw new HttpError(400, 'Correo incompleto.');
  if (subject.length > 200 || text.length > 20000 || (html && String(html).length > 100000)) throw new HttpError(400, 'Correo demasiado largo.');
  if (attachment && String(attachment.content ?? '').length > MAX_ATTACHMENT) throw new HttpError(400, 'Adjunto demasiado grande.');

  // Solo a personas de StockPOS (empleados y administradores activos), comparando el correo exacto
  // (sin comodines). Un empleado solo puede escribirle a un administrador (p. ej., el cierre de turno).
  const dest = to.trim().toLowerCase();
  if (!/^[^\s@<>",;]+@[^\s@<>",;]+\.[a-z]{2,}$/i.test(dest)) throw new HttpError(400, 'Correo inválido.');
  const { data: rows } = await db.from('profiles').select('kind, data').eq('deleted', false).ilike('data->>email', dest.replace(/[\\%_*]/g, (c) => '\\' + c));
  const target = rows?.find((r) => String(r.data?.email ?? '').trim().toLowerCase() === dest && r.data?.active !== false);
  if (!target) throw new HttpError(403, 'Ese correo no pertenece a un usuario de StockPOS.');
  if (!me.adminOk && target.kind !== 'admin') throw new HttpError(403, 'Solo puedes enviar correos a la administración.');

  const apiKey = Deno.env.get('RESEND_API_KEY');
  const from = Deno.env.get('MAIL_FROM');
  if (!apiKey || !from) throw new HttpError(503, 'El envío de correos no está configurado (falta la llave de Resend).');
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': key },
    body: JSON.stringify({ from, to: dest, subject, text, html: html || undefined, attachments: attachment ? [{ filename: attachment.filename, content: attachment.content }] : undefined }),
  });
  const out = await res.text();
  if (!res.ok) { console.error('resend', res.status, out.slice(0, 300)); throw new HttpError(502, 'El servicio de correo no aceptó el envío.'); }
  return json({ ok: true });
}));
