export type Role = 'admin' | 'employee';
export type FacadeColor = 'coral' | 'mango' | 'turquesa' | 'verdemar' | 'lila' | 'rosa';
export type PayMethod = 'cash' | 'athmovil' | 'card';

export interface Store {
  id: string;
  name: string;
  color: FacadeColor;
  address?: string;
  /** Tasa de IVU como fracción, p. ej. 0.115 */
  ivuRate: number;
  /** Umbral de alerta por defecto (unidades). */
  defaultAlertThreshold: number;
  /** Reglas de alerta por categoría: categoría → umbral */
  categoryThresholds: Record<string, number>;
  /** Secreto base32 para stickers NFC y QR dinámico de ponches */
  /** Solo en modo local; en la nube vive en storeSecrets (solo admin). */
  punchSecret?: string;
  geofence?: { lat: number; lng: number; radiusM: number };
  /** Zona horaria IANA de la tienda (la fija el admin). Por defecto America/Puerto_Rico. */
  timezone?: string;
  /** Pedir teléfono del cliente al empezar cada venta (lo activa el admin). */
  askCustomer?: boolean;
  createdAt: number;
}

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  storeIds: string[];
  position?: string;
  hireDate?: string;
  active: boolean;
  salt: string;
  passwordHash?: string;
  pinHash?: string;
  totpSecret?: string;
  passkeys: Passkey[];
  mfaVerifiedOn?: string;
  // Nómina
  hourlyRate: number; // centavos
  weeklyHours: number;
  overtimeRate?: number; // centavos por hora; si falta → 1.5x
  healthPlan?: number; // centavos por periodo
  deductionIds: string[];
  /** Preferencias personales que el propio usuario puede cambiar. */
  prefs?: UserPrefs;
  createdAt: number;
}

export interface UserPrefs {
  /** true = 12 horas (por defecto); false = 24 horas. */
  hour12?: boolean;
  /** Pestañas de la barra de abajo en el teléfono (rutas, en orden). Vacío = las de siempre. */
  tabs?: string[];
  /** Pantalla con la que abre la app. Por defecto: empleados en Mi turno, administradores en Vender. */
  home?: string;
}

export interface Passkey {
  id: string; // base64url credential id
  publicKey: string; // base64 SPKI
  alg: number;
  label: string;
  createdAt: number;
}

export interface Product {
  id: string;
  storeId: string;
  barcode: string;
  description: string;
  category?: string;
  marketPrice?: number; // centavos
  salePrice: number; // centavos
  quantity: number;
  alertThreshold?: number;
  photo?: string; // data URL (JPEG comprimido)
  createdAt: number;
  updatedAt: number;
}

export interface SaleItem {
  productId: string;
  description: string;
  barcode: string;
  qty: number;
  unitPrice: number;
}

export interface Sale {
  /** El id ES la llave de idempotencia de la venta. */
  id: string;
  storeId: string;
  shiftId: string;
  employeeId: string;
  items: SaleItem[];
  subtotal: number;
  ivuRate: number;
  ivu: number;
  total: number;
  method: PayMethod;
  tendered?: number;
  change?: number;
  /** Ref. ATH Móvil, id de PaymentIntent de Stripe o autorización de terminal */
  paymentRef?: string;
  cardLast4?: string;
  status: 'completed' | 'voided';
  createdAt: number;
  day: string; // YYYY-MM-DD (hora de PR)
  /** Cliente registrado en la caja (si dio sus datos). */
  customerId?: string;
  customerPhone?: string;
  /** Nombre del cliente al momento de la venta (para verlo en el turno y los reportes). */
  customerName?: string;
}

/** Cliente registrado en la caja. El teléfono (10 dígitos) es único por tienda. */
export interface Customer {
  id: string;
  storeId: string;
  phone: string;
  firstName: string;
  lastName?: string;
  email?: string;
  /** Aceptó recibir promociones (TCPA): cuándo, quién lo registró y el texto que se le leyó. */
  promoOptIn: boolean;
  optInAt?: number;
  optInText?: string;
  /** Pidió no recibir más promociones (respondió BAJA). */
  doNotContact?: boolean;
  notes?: string;
  createdAt: number;
  createdBy?: string;
  updatedAt?: number;
}

export interface PaymentAttempt {
  idempotencyKey: string;
  storeId: string;
  method: PayMethod;
  amount: number;
  status: 'pending' | 'succeeded' | 'failed';
  providerRef?: string;
  error?: string;
  createdAt: number;
  updatedAt: number;
}

export interface Shift {
  id: string;
  storeId: string;
  employeeId: string;
  openedAt: number;
  closedAt?: number;
  openingCash: number;
  countedCash?: number;
  expectedCash?: number;
  cashSales?: number;
  cardSales?: number;
  athSales?: number;
  salesCount?: number;
  difference?: number;
  notes?: string;
  reportDocId?: string;
  reviewedByAdmin?: boolean;
}

/** Entrada, salida, salida a break y regreso de break. */
export type PunchType = 'in' | 'out' | 'break-start' | 'break-end';
export type PunchMethod = 'nfc' | 'qr' | 'kiosk' | 'tablet' | 'manual' | 'self-manual';
export interface Punch {
  id: string;
  seq: number;
  storeId: string;
  employeeId: string;
  type: PunchType;
  at: number;
  method: PunchMethod;
  location?: { lat: number; lng: number; accuracy: number };
  distanceM?: number;
  note?: string;
  prevHash: string;
  hash: string;
  signature: string;
}

export interface ScheduleBlock {
  week: number; // 0..cycleWeeks-1
  weekday: number; // 0=domingo
  start: string; // HH:MM
  end: string;
}
export interface Schedule {
  id: string;
  employeeId: string;
  storeId: string;
  kind: 'fixed' | 'rotation';
  cycleWeeks: number;
  startDate: string; // YYYY-MM-DD, inicio del ciclo
  blocks: ScheduleBlock[];
  updatedAt: number;
  /** false = borrador: el empleado todavía no lo ve. Sin valor = publicado (horarios viejos). */
  published?: boolean;
  publishedAt?: number;
}

export type TimeOffReason = 'appointment' | 'personal' | 'sick' | 'other';

/** Solicitud de tiempo libre del empleado (día completo o unas horas, uno o varios días). */
export interface TimeOff {
  id: string;
  employeeId: string;
  storeId: string;
  from: string; // YYYY-MM-DD
  to: string; // YYYY-MM-DD (igual a `from` si es un solo día)
  allDay: boolean;
  startTime?: string; // HH:mm si no es día completo
  endTime?: string;
  reason: TimeOffReason;
  note?: string;
  /** Foto de la excusa médica (JPEG en data URL), opcional y solo para enfermedad. */
  photo?: string;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  createdAt: number;
  decidedAt?: number;
  decidedBy?: string;
  decisionNote?: string;
  /** El admin decide al aprobar si se paga y cuántas horas. */
  paid?: boolean;
  paidHours?: number;
}

/** Día festivo o cierre que fija el admin: no hay trabajo esos días. */
export interface Closure {
  id: string;
  /** Tienda; sin valor = todas las tiendas. */
  storeId?: string;
  from: string;
  to: string;
  name: string;
  kind: 'holiday' | 'closed';
  /** El admin decide si se paga. paidHours vacío = las horas del turno de cada empleado ese día. */
  paid: boolean;
  paidHours?: number;
  createdAt: number;
  createdBy?: string;
}

export interface DeductionType {
  id: string;
  name: string;
  kind: 'percent' | 'fixed' | 'healthPlan';
  value: number; // percent como fracción; fixed en centavos
  active: boolean;
  builtin?: boolean;
}

export interface Bonus {
  id: string;
  employeeId: string;
  amount: number;
  date: string;
  description: string;
  payStubId?: string;
}

export interface PayStubLine { label: string; amount: number }
export interface PayStub {
  id: string;
  employeeId: string;
  storeId: string;
  periodStart: string;
  periodEnd: string;
  regularHours: number;
  overtimeHours: number;
  hourlyRate: number;
  overtimeRate: number;
  regularPay: number;
  overtimePay: number;
  bonuses: PayStubLine[];
  /** Feriados y ausencias aprobadas que se pagan. */
  leave?: (PayStubLine & { hours: number })[];
  gross: number;
  deductions: PayStubLine[];
  net: number;
  docId: string;
  createdAt: number;
}

export interface CertRequest {
  id: string;
  employeeId: string;
  storeId: string;
  addressee: string;
  purpose: string;
  includeSalary: boolean;
  status: 'pending' | 'approved' | 'denied';
  requestedAt: number;
  decidedAt?: number;
  decisionNote?: string;
  docId?: string;
}

export type DocKind = 'shift-report' | 'pay-stub' | 'certification' | 'punch-archive' | 'punch-export' | 'sales-report';
export interface SignedDoc {
  id: string;
  kind: DocKind;
  title: string;
  storeId?: string;
  employeeId?: string;
  payload: unknown;
  hash: string;
  signature: string;
  createdAt: number;
}

export interface OutboxMail {
  id: string;
  to: string;
  subject: string;
  body: string;
  /** Versión HTML con el diseño de la tienda (el texto queda para clientes de correo simples). */
  html?: string;
  attachmentName?: string;
  attachment?: Blob;
  docId?: string;
  status: 'queued' | 'sent' | 'failed';
  createdAt: number;
}

export interface Notice {
  id: string;
  forRole: Role;
  userId?: string;
  storeId?: string;
  title: string;
  body: string;
  link?: string;
  read: boolean;
  createdAt: number;
}

export interface Setting { key: string; value: unknown }

/** Movimiento de inventario: entrada, ajuste, transferencia o anulación. Queda quién lo hizo. */
export interface StockMove {
  id: string;
  storeId: string;
  productId: string;
  delta: number;
  reason: 'initial' | 'restock' | 'adjust' | 'transfer-in' | 'transfer-out' | 'void';
  userId: string;
  at: number;
}

export interface StoreSecret { id: string; punchSecret: string }

/** Tableta autorizada como reloj de ponche (registro en el servidor; solo admin). */
export interface KioskDeviceRow { id: string; storeId: string; name: string; createdAt: number; createdBy: string; revoked: boolean; lastSeen?: number }

/** Solicitud del empleado para corregir la hora de un ponche (la decide el admin). */
export interface PunchCorrection {
  id: string;
  punchId: string;
  employeeId: string;
  storeId: string;
  originalAt: number;
  originalType: PunchType;
  requestedAt: number;
  reason?: string;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: number;
  decidedAt?: number;
  decidedBy?: string;
  decisionNote?: string;
}

/** Firma del administrador (dibujada o subida). Solo la ven los administradores. */
export interface Signature {
  id: string; // = id del admin
  userId: string;
  image: string; // PNG data URL con fondo transparente
  name: string;
  title?: string; // cargo: "Gerente", "Dueño"
  updatedAt: number;
}

/** Quién firmó un documento; se guarda dentro del documento al aprobarlo. */
export interface SignedBy { userId: string; name: string; title?: string; image?: string; at: number }

/** PIN para abrir los talonarios (uno fijo por empleado). */
export interface DocPin { id: string; employeeId: string; pin: string; updatedAt: number; setBy?: string }
