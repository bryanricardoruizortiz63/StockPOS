import Dexie, { type Table } from 'dexie';
import { b64 } from './crypto';
import { callFn } from './cloud';
import { PROJECT_REF } from './config';

/**
 * Esta tableta como reloj de ponche.
 * La llave privada se crea aquí sin posibilidad de exportarla y se guarda en una base aparte,
 * que NO se borra al cerrar sesión. El servidor solo conoce la llave pública.
 */
export interface KioskDevice { id: 'this'; deviceId: string; storeId?: string; storeName: string; color: string; timezone?: string; key: CryptoKey; createdAt: number }

class DeviceDB extends Dexie {
  device!: Table<KioskDevice, string>;
  constructor() {
    super(`stockpos-device-${PROJECT_REF}`);
    this.version(1).stores({ device: 'id' });
  }
}
const ddb = new DeviceDB();

export async function thisKiosk(): Promise<KioskDevice | undefined> {
  try { return await ddb.device.get('this'); } catch { return undefined; }
}

/** Lo hace el administrador UNA vez en la tableta. */
export async function registerThisDevice(storeId: string, name: string) {
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
  const pub = await crypto.subtle.exportKey('jwk', kp.publicKey);
  const r = await callFn<{ deviceId: string; store: { name: string; color: string; timezone?: string } }>('kiosk', {
    action: 'register', storeId, name, publicKey: { kty: pub.kty, crv: pub.crv, x: pub.x, y: pub.y },
  });
  const dev: KioskDevice = { id: 'this', deviceId: r.deviceId, storeId, storeName: r.store.name, color: r.store.color, timezone: r.store.timezone, key: kp.privateKey, createdAt: Date.now() };
  await ddb.device.put(dev);
  return dev;
}

export async function forgetThisDevice() { await ddb.device.delete('this'); }

export interface KioskCode { payload: string; store: { name: string; color: string; timezone?: string }; period: number; serverTime: number }

/** Prueba firmada de que la petición sale de esta tableta. */
export async function deviceProof(dev: KioskDevice) {
  const ts = Date.now();
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, dev.key, new TextEncoder().encode(`${dev.deviceId}:${ts}`));
  return { deviceId: dev.deviceId, ts, signature: b64(sig) };
}

/** Pide el QR vigente firmando "deviceId:hora" con la llave de la tableta. */
export async function fetchKioskCode(dev: KioskDevice): Promise<KioskCode> {
  const ts = Date.now();
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, dev.key, new TextEncoder().encode(`${dev.deviceId}:${ts}`));
  return callFn<KioskCode>('kiosk', { action: 'code', deviceId: dev.deviceId, ts, signature: b64(sig) });
}
