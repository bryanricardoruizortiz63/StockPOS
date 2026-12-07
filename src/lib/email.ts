import { appUrl } from './util';
import type { FacadeColor, Store } from './types';

const ACCENT: Record<FacadeColor, string> = {
  coral: '#e58a70', mango: '#f1b84a', turquesa: '#57bdb6', verdemar: '#74bb8e', lila: '#b19bd8', rosa: '#ec9db0',
};

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export interface MailContent {
  /** Nombre completo de quien recibe: "Estimado(a) Juan Pérez:". */
  toName: string;
  paragraphs: string[];
  /** Botón opcional hacia la app. */
  action?: { label: string; path: string };
  /** Nota destacada (por ejemplo, dónde está el PIN). */
  note?: string;
}

/**
 * Correo formal con el nombre y color de la tienda. Sin montos ni datos sensibles en el cuerpo:
 * esos van en el documento adjunto o dentro de la app.
 */
export function formalMail(store: Pick<Store, 'name' | 'address' | 'color'>, m: MailContent): { text: string; html: string } {
  const greeting = `Estimado(a) ${m.toName}:`;
  const footer = 'Este es un correo automático; por favor no lo responda. Si tiene preguntas, comuníquese con la administración de la tienda.';
  const text = [
    greeting, '', ...m.paragraphs.flatMap((p) => [p, '']),
    ...(m.note ? [m.note, ''] : []),
    ...(m.action ? [`${m.action.label}: ${appUrl(m.action.path)}`, ''] : []),
    'Cordialmente,', store.name, ...(store.address ? [store.address] : []), '', footer,
  ].join('\n');

  const accent = ACCENT[store.color] ?? ACCENT.coral;
  const html = `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(store.name)}</title></head>
<body style="margin:0;padding:0;background:#f6f4ef;font-family:Helvetica,Arial,sans-serif;color:#1d2433">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f4ef;padding:24px 12px">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #e3dfd6">
<tr><td style="background:#2b3a52;padding:18px 24px">
  <table role="presentation" cellpadding="0" cellspacing="0"><tr>
    <td style="vertical-align:middle"><img src="${appUrl('logo-mail.png')}" width="36" height="36" alt="StockPOS" style="display:block;border-radius:8px"></td>
    <td style="vertical-align:middle;padding-left:12px;color:#f6f4ef;font-size:18px;font-weight:bold">${esc(store.name)}</td>
  </tr></table>
</td></tr>
<tr><td style="height:5px;background:${accent}"></td></tr>
<tr><td style="padding:28px 28px 8px;font-size:16px;line-height:1.55">
  <p style="margin:0 0 16px">${esc(greeting)}</p>
  ${m.paragraphs.map((p) => `<p style="margin:0 0 16px">${esc(p)}</p>`).join('\n  ')}
  ${m.note ? `<p style="margin:0 0 16px;padding:12px 16px;background:#f6f4ef;border-left:4px solid ${accent};border-radius:6px">${esc(m.note)}</p>` : ''}
  ${m.action ? `<p style="margin:8px 0 24px"><a href="${appUrl(m.action.path)}" style="display:inline-block;background:#2b3a52;color:#f6f4ef;text-decoration:none;font-weight:bold;padding:12px 20px;border-radius:10px">${esc(m.action.label)}</a></p>` : ''}
  <p style="margin:0">Cordialmente,</p>
  <p style="margin:4px 0 0;font-weight:bold">${esc(store.name)}</p>
  ${store.address ? `<p style="margin:2px 0 0;color:#5b6475;font-size:14px">${esc(store.address)}</p>` : ''}
</td></tr>
<tr><td style="padding:20px 28px 24px;font-size:12px;line-height:1.5;color:#7a8191;border-top:1px solid #eeebe4">${esc(footer)}<br>Enviado con StockPOS.</td></tr>
</table>
</td></tr></table>
</body></html>`;
  return { text, html };
}
