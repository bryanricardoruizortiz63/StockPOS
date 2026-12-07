import { beforeEach, describe, expect, it } from 'vitest';
import { useTestDb } from './db';
import { computeChange, computeTotals, quickTenders, toCents } from './money';
import { resetKeyCache } from './crypto';
import { initialSetup } from './setup';
import { saveProduct, transferProducts } from './inventory';
import { beginPayment, commitSale, DuplicatePaymentError } from './sales';
import { recordPunch, verifyChain } from './timeclock';
import { computeHours, pairPunches, DEFAULT_RULES, computeDeductions } from './payroll';
import { occurrences } from './schedules';
import { createSignedDoc, verifyDocument, verificationCode } from './docs';
import { createStore } from './setup';
import type { Punch, Schedule, User } from './types';

let n = 0;
beforeEach(() => { useTestDb('t' + ++n); resetKeyCache(); });

async function setup() {
  const { store, admin } = await initialSetup({ adminName: 'Ana', email: 'ana@x.pr', password: 'clave12345', storeName: 'Colmado', ivuRate: 0.115, color: 'coral' });
  const p = await saveProduct({ storeId: store.id, barcode: '123', description: 'Café', salePrice: 1000, quantity: 5 });
  return { store, admin, p };
}

describe('dinero', () => {
  it('calcula IVU 11.5% redondeado al centavo', () => {
    expect(computeTotals([{ qty: 3, unitPrice: 333 }], 0.115)).toEqual({ subtotal: 999, ivu: 115, total: 1114 });
  });
  it('cambio y billetes rápidos', () => {
    expect(computeChange(1114, 2000)).toBe(886);
    expect(computeChange(1114, 1000)).toBeNull();
    expect(quickTenders(1114)).toContain(2000);
    expect(toCents('12.345')).toBe(1235);
  });
});

describe('ventas idempotentes', () => {
  it('la misma llave nunca descuenta ni cobra dos veces', async () => {
    const { store, admin, p } = await setup();
    const items = [{ productId: p.id, description: p.description, barcode: p.barcode, qty: 2, unitPrice: 1000 }];
    const input = { idempotencyKey: 'k1', store, shiftId: 's', employeeId: admin.id, items, method: 'cash' as const, tendered: 5000 };
    const [a, b] = await Promise.all([commitSale(input), commitSale(input)]);
    expect(a.sale.id).toBe(b.sale.id);
    expect([a.duplicate, b.duplicate].sort()).toEqual([false, true]);
    const { db } = await import('./db');
    expect((await db.products.get(p.id))!.quantity).toBe(3);
    expect(await db.sales.count()).toBe(1);
  });
  it('rechaza reusar una confirmación ATH en otra venta', async () => {
    const { store, admin, p } = await setup();
    const items = [{ productId: p.id, description: p.description, barcode: p.barcode, qty: 1, unitPrice: 1000 }];
    await commitSale({ idempotencyKey: 'a', store, shiftId: 's', employeeId: admin.id, items, method: 'athmovil', paymentRef: 'REF-123456' });
    await expect(commitSale({ idempotencyKey: 'b', store, shiftId: 's', employeeId: admin.id, items, method: 'athmovil', paymentRef: 'REF-123456' })).rejects.toBeInstanceOf(DuplicatePaymentError);
  });
  it('un intento de pago ya cobrado se devuelve igual', async () => {
    const { store } = await setup();
    await beginPayment('z', store.id, 'card', 500);
    await expect(beginPayment('z', store.id, 'card', 600)).rejects.toBeInstanceOf(DuplicatePaymentError);
  });
  it('no vende más de lo que hay', async () => {
    const { store, admin, p } = await setup();
    const items = [{ productId: p.id, description: p.description, barcode: p.barcode, qty: 9, unitPrice: 1000 }];
    await expect(commitSale({ idempotencyKey: 'x', store, shiftId: 's', employeeId: admin.id, items, method: 'cash', tendered: 99999 })).rejects.toThrow(/Solo quedan/);
  });
});

describe('inventario entre tiendas', () => {
  it('exporta solo la descripción y transfiere existencias', async () => {
    const { p } = await setup();
    const other = await createStore({ name: 'Sucursal', color: 'mango', ivuRate: 0.115 });
    expect(await transferProducts([p.id], other.id, 'description')).toEqual({ created: 1, updated: 0 });
    await transferProducts([p.id], other.id, 'stock', { [p.id]: 2 });
    const { db } = await import('./db');
    const dest = await db.products.where('storeId').equals(other.id).first();
    expect(dest).toMatchObject({ description: 'Café', quantity: 2, salePrice: 0 });
    expect((await db.products.get(p.id))!.quantity).toBe(3);
  });
});

describe('ponches', () => {
  it('cadena de hashes detecta alteraciones', async () => {
    const { store, admin } = await setup();
    await recordPunch({ storeId: store.id, employeeId: admin.id, method: 'kiosk' });
    const out = await recordPunch({ storeId: store.id, employeeId: admin.id, method: 'kiosk' });
    expect(out.type).toBe('out');
    expect((await verifyChain()).ok).toBe(true);
    const { db } = await import('./db');
    await db.punches.update(out.id, { at: out.at - 3_600_000 });
    expect(await verifyChain()).toMatchObject({ ok: false, brokenAt: 2 });
  });
});

describe('nómina', () => {
  const P = (type: 'in' | 'out', iso: string) => ({ type, at: Date.parse(iso) }) as Punch;
  it('horas extra diarias (>8) y semanales (>40)', () => {
    const punches: Punch[] = [];
    for (const d of ['2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06']) {
      punches.push(P('in', `${d}T08:00:00-04:00`), P('out', `${d}T18:00:00-04:00`));
    }
    const { intervals } = pairPunches(punches);
    expect(computeHours(intervals, DEFAULT_RULES)).toMatchObject({ regularHours: 40, overtimeHours: 10 });
  });
  it('el break no pagado se descuenta; el pagado no', () => {
    const d = '2026-03-02';
    const punches = [P('in', `${d}T08:00:00-04:00`), { type: 'break-start', at: Date.parse(`${d}T12:00:00-04:00`) } as Punch,
      { type: 'break-end', at: Date.parse(`${d}T13:00:00-04:00`) } as Punch, P('out', `${d}T17:00:00-04:00`)];
    expect(computeHours(pairPunches(punches).intervals, DEFAULT_RULES)).toMatchObject({ regularHours: 8, overtimeHours: 0 });
    expect(computeHours(pairPunches(punches, true).intervals, DEFAULT_RULES)).toMatchObject({ regularHours: 8, overtimeHours: 1 });
  });
  it('deducciones de porcentaje, fijas y plan médico', () => {
    const user = { deductionIds: ['ss', 'medicare', 'plan-medico', 'x'], healthPlan: 5000 } as User;
    const lines = computeDeductions(100000, user, [
      { id: 'ss', name: 'Seguro Social', kind: 'percent', value: 0.062, active: true },
      { id: 'medicare', name: 'Medicare', kind: 'percent', value: 0.0145, active: true },
      { id: 'plan-medico', name: 'Plan médico', kind: 'healthPlan', value: 0, active: true },
      { id: 'x', name: 'Préstamo', kind: 'fixed', value: 2500, active: true },
    ]);
    expect(lines.map((l) => l.amount)).toEqual([6200, 1450, 5000, 2500]);
  });
});

describe('correcciones de ponche', () => {
  it('solo el dueño, hasta 30 días, y la nómina usa la hora aprobada', async () => {
    const { store, admin } = await setup();
    const { db } = await import('./db');
    const { setActor } = await import('./actor');
    const { requestCorrection, decideCorrection, applyCorrections } = await import('./corrections');
    setActor(admin.id);
    const inP = await recordPunch({ storeId: store.id, employeeId: admin.id, method: 'kiosk', type: 'in', at: Date.parse('2026-03-02T08:00:00-04:00') });
    const outP = await recordPunch({ storeId: store.id, employeeId: admin.id, method: 'kiosk', type: 'out', at: Date.parse('2026-03-02T15:00:00-04:00') });
    const now = Date.parse('2026-03-10T12:00:00-04:00');
    const c = await requestCorrection(outP, Date.parse('2026-03-02T15:30:00-04:00'), 'Olvidé ponchar', now);
    await expect(requestCorrection(outP, Date.parse('2026-03-02T15:45:00-04:00'), '', now)).rejects.toThrow(/pendiente/);
    await expect(requestCorrection(inP, Date.parse('2026-03-02T08:30:00-04:00'), '', Date.parse('2026-04-15T12:00:00-04:00'))).rejects.toThrow(/30 días/);
    setActor('otro');
    await expect(requestCorrection(inP, Date.parse('2026-03-02T08:30:00-04:00'), '', now)).rejects.toThrow(/propios/);
    setActor(admin.id);
    const hours = () => db.punchCorrections.toArray().then((cs) => computeHours(pairPunches(applyCorrections([inP, outP], cs)).intervals, DEFAULT_RULES).regularHours);
    expect(await hours()).toBe(7);
    await decideCorrection(c.id, true);
    expect(await hours()).toBe(7.5);
    expect((await db.punches.get(outP.id))!.at).toBe(outP.at); // el ponche original no cambia
    await expect(decideCorrection(c.id, false)).rejects.toThrow(/decidida/);
  });
});

describe('horarios rotativos', () => {
  it('alterna semanas en un ciclo de 2', () => {
    const s: Schedule = { id: 's', employeeId: 'e', storeId: 'x', kind: 'rotation', cycleWeeks: 2, startDate: '2026-03-01', updatedAt: 0,
      blocks: [{ week: 0, weekday: 1, start: '08:00', end: '16:00' }, { week: 1, weekday: 1, start: '14:00', end: '22:00' }] };
    expect(occurrences(s, '2026-03-01', '2026-03-21').map((o) => o.start)).toEqual(['08:00', '14:00', '08:00']);
  });
});

describe('documentos firmados', () => {
  it('verifica y detecta alteración', async () => {
    await setup();
    const doc = await createSignedDoc('pay-stub', 'Talonario', { net: 1000 });
    expect((await verifyDocument(verificationCode(doc))).status).toBe('valid');
    const { db } = await import('./db');
    await db.docs.update(doc.id, { payload: { net: 999999 } });
    expect((await verifyDocument(verificationCode(doc))).status).toBe('tampered');
  });
});

describe('zona horaria y formato de hora', async () => {
  const u = await import('./util');
  it('convierte hora de pared de la tienda a instante y de vuelta', () => {
    expect(new Date(u.zonedToTs('2026-12-03T09:30', 'America/Puerto_Rico')).toISOString()).toBe('2026-12-03T13:30:00.000Z');
    expect(new Date(u.zonedToTs('2026-12-03T09:30', 'America/New_York')).toISOString()).toBe('2026-12-03T14:30:00.000Z');
    expect(new Date(u.zonedToTs('2026-07-03T09:30', 'America/New_York')).toISOString()).toBe('2026-07-03T13:30:00.000Z'); // horario de verano
    expect(u.tsToZonedInput(Date.parse('2026-12-03T13:30:00Z'), 'America/Puerto_Rico')).toBe('2026-12-03T09:30');
    expect(u.dayKey(Date.parse('2026-12-04T02:00:00Z'), 'America/Puerto_Rico')).toBe('2026-12-03');
    expect(u.dayEnd('2026-12-03', 'America/Puerto_Rico') - u.dayStart('2026-12-03', 'America/Puerto_Rico')).toBe(864e5 - 1);
  });
  it('muestra la hora en 12 o 24 horas según la preferencia', () => {
    u.setTimePrefs({ hour12: true });
    expect(u.fmtClock('14:05')).toBe('2:05 p. m.');
    expect(u.fmtClock('00:30')).toBe('12:30 a. m.');
    expect(u.fmtClock('09:00', true)).toBe('9:00a');
    u.setTimePrefs({ hour12: false });
    expect(u.fmtClock('14:05')).toBe('14:05');
    expect(u.fmtTime(Date.parse('2026-12-03T18:05:00Z'))).toMatch(/14:05/);
    u.setTimePrefs({ hour12: true });
    expect(u.fmtTime(Date.parse('2026-12-03T18:05:00Z'))).toMatch(/2:05/);
  });
  it('una zona inválida vuelve a Puerto Rico', () => {
    u.setTimePrefs({ tz: 'Nada/Inventado' });
    expect(u.activeTz()).toBe('America/Puerto_Rico');
  });
});

describe('tiempo libre, feriados y horarios', () => {
  it('feriados de PR con fechas que se mueven', async () => {
    const { prHolidays } = await import('./timeoff');
    const h = Object.fromEntries(prHolidays(2026).map((x) => [x.name, x.day]));
    expect(h['Viernes Santo']).toBe('2026-04-03');
    expect(h['Día del Trabajo']).toBe('2026-09-07');
    expect(h['Día de Acción de Gracias']).toBe('2026-11-26');
    expect(h['Día de la Recordación']).toBe('2026-05-25');
  });

  it('el aviso de cambio de horario dice qué día cambió', async () => {
    const { scheduleChanges } = await import('./timeoff');
    const { setTimePrefs } = await import('./util');
    setTimePrefs({ hour12: true });
    const base: Schedule = { id: 's', employeeId: 'e', storeId: 'x', kind: 'fixed', cycleWeeks: 1, startDate: '2026-11-29', blocks: [{ week: 0, weekday: 2, start: '09:00', end: '17:00' }], updatedAt: 0 };
    const after: Schedule = { ...base, blocks: [{ week: 0, weekday: 2, start: '13:00', end: '21:00' }] };
    const ch = scheduleChanges(base, after, '2026-12-06');
    expect(ch).toHaveLength(3); // tres martes en 3 semanas
    expect(ch[0]).toContain('9:00 a. m.–5:00 p. m. → 1:00 p. m.–9:00 p. m.');
  });

  it('la nómina paga el feriado y la licencia aprobada como líneas aparte', async () => {
    const { store, admin } = await setup();
    const { db } = await import('./db');
    const { setActor } = await import('./actor');
    const { saveClosure, requestTimeOff, decideTimeOff } = await import('./timeoff');
    const { draftPayStub } = await import('./payroll');
    const emp: User = { ...admin, id: 'emp1', email: 'emp@x.pr', role: 'employee', hourlyRate: 1000, deductionIds: [] };
    await db.users.add(emp);
    await db.schedules.add({ id: 'sc', employeeId: 'emp1', storeId: store.id, kind: 'fixed', cycleWeeks: 1, startDate: '2026-11-29', blocks: [1, 2, 3, 4, 5].map((d) => ({ week: 0, weekday: d, start: '09:00', end: '17:00' })), updatedAt: 0 });
    setActor(admin.id);
    await saveClosure({ name: 'Cierre', from: '2026-12-08', to: '2026-12-08', kind: 'closed', storeId: store.id, paid: true });
    setActor('emp1');
    const t = await requestTimeOff({ storeId: store.id, from: '2026-12-10', to: '2026-12-10', allDay: true, reason: 'sick' }, '2026-12-04');
    setActor(admin.id);
    await expect(decideTimeOff(t.id, true, { paid: true })).rejects.toThrow('horas');
    await decideTimeOff(t.id, true, { paid: true, paidHours: 4 });
    await expect(decideTimeOff(t.id, false)).rejects.toThrow('decidida');
    const d = await draftPayStub(emp, store.id, '2026-12-06', '2026-12-12');
    expect(d.leave).toEqual([
      { label: expect.stringContaining('Feriado: Cierre'), hours: 8, amount: 8000 },
      { label: expect.stringContaining('Licencia por enfermedad'), hours: 4, amount: 4000 },
    ]);
    expect(d.gross).toBe(12000);
    const notices = await db.notices.where('userId').equals('emp1').toArray();
    expect(notices.map((n) => n.title)).toEqual(expect.arrayContaining(['Tienda cerrada: Cierre', 'Tiempo libre aprobado']));
  });

  it('clientes: teléfono, registro en la venta, visitas y contactos', async () => {
    const { store, admin, p } = await setup();
    const { normPhone, findCustomer, registerCustomer, statsByPhone, toVcf, canPromo } = await import('./customers');
    const { db } = await import('./db');
    expect(normPhone('(787) 555-1234')).toBe('7875551234');
    expect(normPhone('+1 787 555 1234')).toBe('7875551234');
    expect(normPhone('555-1234')).toBeNull();
    expect(await findCustomer(store.id, '787-555-1234')).toBeNull();
    const c = await registerCustomer({ storeId: store.id, storeName: store.name, phone: '787 555 1234', firstName: ' Luis ', lastName: 'Ortiz', promoOptIn: true, by: admin.id });
    expect(c.firstName).toBe('Luis');
    expect((await findCustomer(store.id, '7875551234'))?.id).toBe(c.id);
    const row = (await db.customers.get(c.id))!;
    expect(row.optInText).toContain('BAJA');
    for (const k of ['k1', 'k2']) {
      await commitSale({ idempotencyKey: k, store, shiftId: 's', employeeId: admin.id, items: [{ productId: p.id, description: 'Café', barcode: '123', qty: 1, unitPrice: 1000 }], method: 'cash', tendered: 2000, customer: { id: c.id, phone: c.phone } });
    }
    const st = statsByPhone(await db.sales.toArray()).get('7875551234');
    expect(st?.visits).toBe(2);
    expect(st?.total).toBe(2230);
    expect(toVcf([row], 'Colmado')).toContain('TEL;TYPE=CELL:+17875551234');
    expect(canPromo({ ...row, doNotContact: true })).toBe(false);
  });

  it('talonario: correo formal sin montos, firma del admin y PDF protegido con el PIN', async () => {
    const { store, admin } = await setup();
    const { db } = await import('./db');
    const { setActor } = await import('./actor');
    const { issuePayroll } = await import('./flows');
    const { draftPayStub } = await import('./payroll');
    const emp: User = { ...admin, id: 'emp2', name: 'Juan Pérez', email: 'juan@x.pr', role: 'employee', hourlyRate: 1000, deductionIds: [] };
    await db.users.add(emp);
    await db.signatures.put({ id: admin.id, userId: admin.id, image: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', name: admin.name, title: 'Dueña', updatedAt: 0 });
    setActor(admin.id);
    const d = await draftPayStub(emp, store.id, '2026-12-06', '2026-12-12');
    await issuePayroll([d], store, admin);
    const mail = (await db.outbox.toArray()).find((m) => m.to === 'juan@x.pr')!;
    expect(mail.body).toContain('Estimado(a) Juan Pérez:');
    expect(mail.body).not.toMatch(/\$\s?\d/);
    expect(mail.body).toContain('PIN');
    expect(mail.html).toContain('<table');
    const pin = (await db.docPins.get('emp2'))!.pin;
    expect(pin).toMatch(/^\d{6}$/);
    expect(mail.body).not.toContain(pin);
    const bytes = new TextDecoder('latin1').decode(await mail.attachment!.arrayBuffer());
    expect(bytes).toContain('/Encrypt');
    const doc = (await db.docs.toArray()).find((x) => x.kind === 'pay-stub')!;
    expect((doc.payload as { signedBy?: { title?: string } }).signedBy?.title).toBe('Dueña');
  });
});
