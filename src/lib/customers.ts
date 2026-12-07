import { db } from './db';
import { supabase } from './cloud';
import { CLOUD } from './config';
import { uid } from './util';
import type { Customer, Sale } from './types';

/** 10 dígitos (quita el 1 de EE. UU./PR al principio) o null si no es un teléfono válido. */
export function normPhone(raw: string): string | null {
  let d = raw.replace(/\D/g, '');
  if (d.length === 11 && d.startsWith('1')) d = d.slice(1);
  return d.length === 10 ? d : null;
}
export const fmtPhone = (p: string) => (p.length === 10 ? `(${p.slice(0, 3)}) ${p.slice(3, 6)}-${p.slice(6)}` : p);
export const customerName = (c: Pick<Customer, 'firstName' | 'lastName'>) => [c.firstName, c.lastName].filter(Boolean).join(' ');

/** Texto que el empleado le lee al cliente; se guarda con el consentimiento (TCPA). */
export const optInText = (store: string) =>
  `¿Acepta recibir promociones de ${store} por mensaje de texto o WhatsApp? Puede darse de baja en cualquier momento respondiendo BAJA.`;

export interface FoundCustomer { id: string; phone: string; firstName: string; lastName?: string; promoOptIn: boolean }

/**
 * Busca por teléfono exacto. Primero en este dispositivo; en la nube, el empleado no tiene la lista,
 * así que pregunta al servidor solo por ese número.
 */
export async function findCustomer(storeId: string, raw: string): Promise<FoundCustomer | null> {
  const phone = normPhone(raw);
  if (!phone) throw new Error('Escribe un teléfono de 10 dígitos.');
  const local = await db.customers.where('[storeId+phone]').equals([storeId, phone]).first();
  if (local) return { id: local.id, phone, firstName: local.firstName, lastName: local.lastName, promoOptIn: local.promoOptIn };
  if (!CLOUD || (typeof navigator !== 'undefined' && !navigator.onLine)) return null;
  const { data, error } = await supabase.rpc('find_customer', { p_store: storeId, p_phone: phone });
  if (error) { console.warn('find_customer', error.message); return null; }
  const r = (data as { id: string; first_name: string; last_name: string | null; promo_opt_in: boolean }[] | null)?.[0];
  return r ? { id: r.id, phone, firstName: r.first_name, lastName: r.last_name ?? undefined, promoOptIn: r.promo_opt_in } : null;
}

export async function registerCustomer(i: { storeId: string; storeName: string; phone: string; firstName: string; lastName?: string; promoOptIn: boolean; by: string }): Promise<FoundCustomer> {
  const phone = normPhone(i.phone);
  if (!phone) throw new Error('Escribe un teléfono de 10 dígitos.');
  const firstName = i.firstName.trim();
  if (!firstName) throw new Error('Escribe el nombre del cliente.');
  const now = Date.now();
  const c: Customer = {
    id: uid(), storeId: i.storeId, phone, firstName, lastName: i.lastName?.trim() || undefined,
    promoOptIn: i.promoOptIn, optInAt: i.promoOptIn ? now : undefined, optInText: i.promoOptIn ? optInText(i.storeName) : undefined,
    createdAt: now, createdBy: i.by,
  };
  await db.customers.add(c);
  return { id: c.id, phone, firstName, lastName: c.lastName, promoOptIn: c.promoOptIn };
}

/** "Luis Ortiz · (787) 555-1234" para mostrar en una venta, o '' si no dio datos. */
export const saleCustomer = (s: Pick<Sale, 'customerName' | 'customerPhone'>) =>
  [s.customerName, s.customerPhone && fmtPhone(s.customerPhone)].filter(Boolean).join(' · ');

export const canPromo = (c: Customer) => c.promoOptIn && !c.doNotContact;

export interface CustomerStats { visits: number; total: number; last?: number }
/** Visitas y total por teléfono (así cuentan también las ventas hechas sin internet). */
export function statsByPhone(sales: Sale[]): Map<string, CustomerStats> {
  const m = new Map<string, CustomerStats>();
  for (const s of sales) {
    if (!s.customerPhone || s.status !== 'completed') continue;
    const x = m.get(s.customerPhone) ?? { visits: 0, total: 0 };
    x.visits++; x.total += s.total; x.last = Math.max(x.last ?? 0, s.createdAt);
    m.set(s.customerPhone, x);
  }
  return m;
}

const vEsc = (s: string) => s.replace(/\\/g, '\\\\').replace(/[,;]/g, (m) => `\\${m}`).replace(/\n/g, '\\n');
/** Contactos para el teléfono del negocio (WhatsApp Business › lista de difusión). */
export function toVcf(list: Customer[], tag: string): string {
  return list.map((c) => [
    'BEGIN:VCARD', 'VERSION:3.0',
    `N:${vEsc(c.lastName ?? '')};${vEsc(c.firstName)};;;`,
    `FN:${vEsc(customerName(c))}`,
    `TEL;TYPE=CELL:+1${c.phone}`,
    `ORG:${vEsc(tag)}`,
    'END:VCARD',
  ].join('\r\n')).join('\r\n') + '\r\n';
}

export const waLink = (phone: string, text: string) => `https://wa.me/1${phone}?text=${encodeURIComponent(text)}`;
export const smsLink = (phone: string, text: string) => `sms:+1${phone}?&body=${encodeURIComponent(text)}`;
