import { db } from './db';
import { uid } from './util';
import { CLOUD } from './config';
import { callFn } from './cloud';
import type { Notice, OutboxMail } from './types';

export async function notify(n: Omit<Notice, 'id' | 'read' | 'createdAt'>) {
  await db.notices.add({ ...n, id: uid(), read: false, createdAt: Date.now() });
}

/**
 * Cola de correo. Sin backend los correos quedan en la bandeja de salida,
 * listos para descargar o reenviar. Con Supabase configurado se envían con la
 * Edge Function `send-email` (ver supabase/functions/send-email).
 */
export async function queueMail(m: Omit<OutboxMail, 'id' | 'status' | 'createdAt'>) {
  const mail: OutboxMail = { ...m, id: uid(), status: 'queued', createdAt: Date.now() };
  await db.outbox.add(mail);
  void trySend(mail);
  return mail;
}

export const emailBackendConfigured = () => CLOUD;

async function blobToB64(b: Blob) {
  const buf = new Uint8Array(await b.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Envía con la función `send-email` del servidor (Resend), con la sesión del usuario. */
export async function trySend(mail: OutboxMail) {
  if (!emailBackendConfigured()) return;
  try {
    await callFn('send-email', {
      key: mail.id, to: mail.to, subject: mail.subject, text: mail.body, html: mail.html,
      attachment: mail.attachment ? { filename: mail.attachmentName, content: await blobToB64(mail.attachment) } : undefined,
    });
    await db.outbox.update(mail.id, { status: 'sent' });
  } catch (e) {
    console.warn('send-email', e instanceof Error ? e.message : e);
    await db.outbox.update(mail.id, { status: 'failed' });
  }
}
