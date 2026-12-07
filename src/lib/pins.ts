import { db } from './db';

/** PIN de 6 números al azar. */
export function newPin(): string {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return String(a[0] % 1_000_000).padStart(6, '0');
}

/** PIN de documentos del empleado; se crea la primera vez que hace falta. */
export async function ensurePin(employeeId: string): Promise<string> {
  const cur = await db.docPins.get(employeeId);
  if (cur) return cur.pin;
  const pin = newPin();
  await db.docPins.put({ id: employeeId, employeeId, pin, updatedAt: Date.now() });
  return pin;
}

export async function setPin(employeeId: string, pin: string) {
  if (!/^\d{4,8}$/.test(pin)) throw new Error('El PIN debe tener de 4 a 8 números.');
  await db.docPins.put({ id: employeeId, employeeId, pin, updatedAt: Date.now() });
}
