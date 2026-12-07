import Dexie, { type DBCore, type DBCoreMutateRequest, type Table } from 'dexie';
import type {
  Store, User, Product, Sale, PaymentAttempt, Shift, Punch, Schedule, DeductionType,
  Bonus, PayStub, CertRequest, SignedDoc, OutboxMail, Notice, Setting, StockMove, StoreSecret, KioskDeviceRow, PunchCorrection,
  TimeOff, Closure, Customer, Signature, DocPin,
} from './types';
import { CLOUD, PROJECT_REF } from './config';

/** Tablas que se sincronizan con Supabase (ver sync.ts). */
export const SYNCED = new Set([
  'stores', 'storeSecrets', 'users', 'products', 'stockMoves', 'sales', 'payments', 'shifts', 'punches',
  'schedules', 'deductions', 'bonuses', 'payStubs', 'certRequests', 'docs', 'outbox', 'notices', 'settings', 'kioskDevices', 'punchCorrections',
  'timeOff', 'closures', 'customers', 'signatures', 'docPins',
]);

/** Marca en un objeto que viene del servidor: se guarda limpio y no se vuelve a subir. */
export const FROM_SERVER = '__fromServer';

type WriteListener = (table: string, deletedKeys?: unknown[]) => void;
let onWrite: WriteListener = () => {};
export function setWriteListener(fn: WriteListener) { onWrite = fn; }

let serverDeletes = 0;
/** Borra filas por orden del servidor sin registrarlas como borrado local. */
export async function deleteFromServer(table: Table, keys: unknown[]) {
  serverDeletes++;
  try { await table.bulkDelete(keys as never[]); } finally { serverDeletes--; }
}

function syncMiddleware(down: DBCore): DBCore {
  return {
    ...down,
    table(name) {
      const t = down.table(name);
      if (!SYNCED.has(name)) return t;
      return {
        ...t,
        async mutate(req: DBCoreMutateRequest) {
          let fromServer = false;
          if (req.type === 'add' || req.type === 'put') {
            const values = req.values.map((v) => {
              if (v && typeof v === 'object' && (v as Record<string, unknown>)[FROM_SERVER]) {
                fromServer = true;
                const { [FROM_SERVER]: _m, ...rest } = v as Record<string, unknown>;
                void _m;
                return { ...rest, _dirty: 0 };
              }
              return { ...(v as object), _dirty: 1, _ts: Date.now() + Math.random() };
            });
            req = { ...req, values } as DBCoreMutateRequest;
          }
          const res = await t.mutate(req);
          if (req.type === 'delete' && !serverDeletes) onWrite(name, req.keys as unknown[]);
          else if (!fromServer && req.type !== 'delete') onWrite(name);
          return res;
        },
      };
    },
  };
}

export class StockDB extends Dexie {
  stores!: Table<Store, string>;
  users!: Table<User, string>;
  products!: Table<Product, string>;
  sales!: Table<Sale, string>;
  payments!: Table<PaymentAttempt, string>;
  shifts!: Table<Shift, string>;
  punches!: Table<Punch, string>;
  schedules!: Table<Schedule, string>;
  deductions!: Table<DeductionType, string>;
  bonuses!: Table<Bonus, string>;
  payStubs!: Table<PayStub, string>;
  certRequests!: Table<CertRequest, string>;
  docs!: Table<SignedDoc, string>;
  outbox!: Table<OutboxMail, string>;
  notices!: Table<Notice, string>;
  settings!: Table<Setting, string>;
  stockMoves!: Table<StockMove, string>;
  storeSecrets!: Table<StoreSecret, string>;
  kioskDevices!: Table<KioskDeviceRow, string>;
  punchCorrections!: Table<PunchCorrection, string>;
  timeOff!: Table<TimeOff, string>;
  closures!: Table<Closure, string>;
  customers!: Table<Customer, string>;
  signatures!: Table<Signature, string>;
  docPins!: Table<DocPin, string>;

  constructor(name = 'stockpos') {
    super(name);
    this.version(1).stores({
      stores: 'id, name',
      users: 'id, &email, role, *storeIds',
      products: 'id, storeId, [storeId+barcode], description, category',
      sales: 'id, storeId, shiftId, employeeId, day, createdAt, [storeId+day], paymentRef',
      payments: 'idempotencyKey, status',
      shifts: 'id, storeId, employeeId, openedAt, closedAt, [employeeId+closedAt]',
      punches: 'id, &seq, storeId, employeeId, at, [employeeId+at]',
      schedules: 'id, employeeId, storeId',
      deductions: 'id',
      bonuses: 'id, employeeId, date, payStubId',
      payStubs: 'id, employeeId, periodEnd',
      certRequests: 'id, employeeId, status, storeId',
      docs: 'id, kind, employeeId, storeId, createdAt',
      outbox: 'id, status, createdAt',
      notices: 'id, forRole, userId, read, createdAt',
      settings: 'key',
    });
    // v2: sincronización con Supabase. `_dirty` marca lo que falta subir.
    this.version(2).stores({
      stores: 'id, name, _dirty',
      users: 'id, &email, role, *storeIds, _dirty',
      products: 'id, storeId, [storeId+barcode], description, category, _dirty',
      sales: 'id, storeId, shiftId, employeeId, day, createdAt, [storeId+day], paymentRef, _dirty',
      payments: 'idempotencyKey, status, _dirty',
      shifts: 'id, storeId, employeeId, openedAt, closedAt, [employeeId+closedAt], _dirty',
      punches: 'id, &seq, storeId, employeeId, at, [employeeId+at], _dirty',
      schedules: 'id, employeeId, storeId, _dirty',
      deductions: 'id, _dirty',
      bonuses: 'id, employeeId, date, payStubId, _dirty',
      payStubs: 'id, employeeId, periodEnd, _dirty',
      certRequests: 'id, employeeId, status, storeId, _dirty',
      docs: 'id, kind, employeeId, storeId, createdAt, _dirty',
      outbox: 'id, status, createdAt, _dirty',
      notices: 'id, forRole, userId, read, createdAt, _dirty',
      settings: 'key, _dirty',
      stockMoves: 'id, storeId, productId, at, _dirty',
      storeSecrets: 'id, _dirty',
    });
    this.version(3).stores({ kioskDevices: 'id, storeId, _dirty' });
    this.version(4).stores({ punchCorrections: 'id, punchId, employeeId, status, createdAt, _dirty' });
    this.version(5).stores({ timeOff: 'id, employeeId, storeId, status, from, _dirty', closures: 'id, storeId, from, _dirty' });
    this.version(6).stores({ customers: 'id, storeId, [storeId+phone], _dirty', sales: 'id, storeId, shiftId, employeeId, day, createdAt, [storeId+day], paymentRef, customerPhone, _dirty' });
    this.version(7).stores({ signatures: 'id, _dirty', docPins: 'id, _dirty' });
    this.use({ stack: 'dbcore', name: 'sync', create: syncMiddleware });
  }
}

export const DB_NAME = CLOUD ? `stockpos-${PROJECT_REF}` : 'stockpos';
export let db = new StockDB(DB_NAME);

/** Borra los datos locales (al cerrar sesión en modo nube, para que el siguiente usuario no vea lo del anterior). */
export async function resetLocalDb() {
  db.close();
  await db.delete();
  db = new StockDB(DB_NAME);
  return db;
}

/** Solo para pruebas: usa una base de datos aislada. */
export function useTestDb(name: string) {
  db = new StockDB(name);
  return db;
}

export async function getSetting<T>(key: string): Promise<T | undefined> {
  return (await db.settings.get(key))?.value as T | undefined;
}
export async function setSetting(key: string, value: unknown) {
  await db.settings.put({ key, value });
}
