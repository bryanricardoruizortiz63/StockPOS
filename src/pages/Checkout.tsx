import { useEffect, useRef, useState } from 'react';
import { Banknote, CheckCircle2, Smartphone } from 'lucide-react';
import { beginPayment, commitSale } from '../lib/sales';
import { computeChange, money, quickTenders, type Totals } from '../lib/money';
import { validAthReference } from '../lib/payments/athmovil';
import { canonical } from '../lib/crypto';
import { clsx, uid } from '../lib/util';
import type { PayMethod, Sale, SaleItem, Store } from '../lib/types';
import { Banner, Button, Field, Input, MoneyInput, Sheet } from '../components/ui';
import { errMsg } from '../components/toast';

const METHODS: { id: PayMethod; label: string; icon: typeof Banknote }[] = [
  { id: 'cash', label: 'Efectivo', icon: Banknote },
  { id: 'athmovil', label: 'ATH Móvil', icon: Smartphone },
];

/**
 * Cobro. La llave de idempotencia se crea al abrir y se conserva mientras el carrito
 * sea el mismo: doble toque, reintento o pago confirmado con error de red nunca
 * generan una segunda venta ni un segundo cargo.
 */
export function Checkout({ open, initialMethod = 'cash', onClose, store, shiftId, employeeId, items, totals, customer, onDone }: {
  open: boolean; initialMethod?: PayMethod; onClose: () => void; store: Store; shiftId: string; employeeId: string; items: SaleItem[]; totals: Totals;
  customer?: { id: string; phone: string; name?: string }; onDone: () => void;
}) {
  const cartSig = canonical(items.map((i) => [i.productId, i.qty, i.unitPrice]));
  const keyRef = useRef<{ sig: string; key: string } | null>(null);
  if (open && (!keyRef.current || keyRef.current.sig !== cartSig)) keyRef.current = { sig: cartSig, key: uid() };
  const key = keyRef.current?.key ?? '';

  const [method, setMethod] = useState<PayMethod>(initialMethod);
  const [tendered, setTendered] = useState<number | undefined>();
  const [ref, setRef] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Sale | null>(null);
  const lock = useRef(false);

  useEffect(() => {
    if (open) { setDone(null); setError(null); setTendered(undefined); setRef(''); setMethod(initialMethod === 'card' ? 'cash' : initialMethod); }
  }, [open, initialMethod]);

  const change = tendered != null ? computeChange(totals.total, tendered) : null;

  async function finish(m: PayMethod, extra: { tendered?: number; paymentRef?: string }) {
    const { sale } = await commitSale({ idempotencyKey: key, store, shiftId, employeeId, items, method: m, customer, ...extra });
    setDone(sale);
    keyRef.current = null;
    onDone();
  }

  /** Un solo cobro a la vez, aunque se toque el botón varias veces. */
  async function run(fn: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(null);
    try { await fn(); } catch (e) { setError(errMsg(e)); } finally { lock.current = false; setBusy(false); }
  }

  const payCash = () => run(async () => {
    if (change == null) throw new Error('El efectivo recibido no cubre el total.');
    await beginPayment(key, store.id, 'cash', totals.total);
    await finish('cash', { tendered });
  });

  const payAthManual = () => run(async () => {
    if (!validAthReference(ref)) throw new Error('Escribe el número de referencia que aparece en la confirmación de ATH Móvil.');
    await beginPayment(key, store.id, 'athmovil', totals.total);
    await finish('athmovil', { paymentRef: ref.trim() });
  });

  const close = onClose;

  if (done) {
    return (
      <Sheet open={open} onClose={onClose} title="Venta completada"
        footer={<Button size="lg" className="w-full" onClick={onClose} autoFocus>Nueva venta</Button>}>
        <div className="flex flex-col items-center py-4 text-center">
          <CheckCircle2 className="pop size-16 text-good" aria-hidden />
          <p className="num mt-3 text-ink-2">Total cobrado {money(done.total)}</p>
          {done.customerName && <p className="mt-1 font-semibold">Cliente: {done.customerName}</p>}
          {done.method === 'cash' ? (
            <>
              <p className="mt-6 text-lg font-semibold">Cambio a devolver</p>
              <p className="num pop text-[64px] leading-none font-bold tracking-[-0.03em] text-good">{money(done.change ?? 0)}</p>
            </>
          ) : (
            <p className="mt-6 font-semibold">ATH Móvil · Referencia <span className="num">{done.paymentRef}</span></p>
          )}
        </div>
      </Sheet>
    );
  }

  return (
    <Sheet open={open} onClose={close} title="Cobrar">
      <div className="rounded-2xl bg-adoquin px-5 py-4 text-on-adoquin">
        <div className="num flex justify-between text-sm text-on-adoquin-2"><span>Subtotal {money(totals.subtotal)}</span><span>IVU {money(totals.ivu)}</span></div>
        <div className="mt-1 flex items-baseline justify-between"><span className="font-semibold">Total</span><span className="num text-[44px] leading-none font-bold tracking-[-0.02em]">{money(totals.total)}</span></div>
      </div>

      <div role="tablist" aria-label="Método de pago" className="mt-5 grid grid-cols-2 gap-2">
        {METHODS.map((m) => (
          <button key={m.id} role="tab" aria-selected={method === m.id} disabled={busy} onClick={() => { setMethod(m.id); setError(null); setRef(''); }}
            className={clsx('flex h-16 flex-col items-center justify-center gap-1 rounded-xl text-sm font-semibold ring-1 transition', method === m.id ? 'bg-facade-wash text-ink ring-[3px] ring-facade' : 'bg-white text-ink-2 ring-line hover:text-ink')}>
            <m.icon className="size-5" />{m.label}
          </button>
        ))}
      </div>

      <div className="mt-5 flex flex-col gap-4">
        {method === 'cash' && (
          <>
            <Field label="Efectivo recibido" htmlFor="tender">
              <MoneyInput id="tender" value={tendered} onChange={setTendered} autoFocus className="h-14 text-2xl font-bold" />
            </Field>
            <div className="flex flex-wrap gap-2">
              {quickTenders(totals.total).map((t) => (
                <button key={t} onClick={() => setTendered(t)} className={clsx('num h-11 rounded-xl px-4 font-semibold ring-1', tendered === t ? 'bg-ink text-cal ring-ink' : 'bg-white ring-line hover:bg-cal-2')}>
                  {t === totals.total ? 'Exacto' : money(t)}
                </button>
              ))}
            </div>
            <div className={clsx('flex items-baseline justify-between rounded-2xl px-5 py-4', change != null ? 'bg-good-wash text-good' : 'bg-cal-2 text-ink-3')}>
              <span className="font-semibold">Cambio</span>
              <span className="num text-[40px] leading-none font-bold tracking-[-0.02em]">{change != null ? money(change) : tendered != null ? `Faltan ${money(totals.total - tendered)}` : '—'}</span>
            </div>
            <Button size="lg" busy={busy} disabled={change == null} onClick={payCash}>Completar venta</Button>
          </>
        )}

        {method === 'athmovil' && (
          <>
            <Banner tone="facade" icon={<Smartphone className="size-5 shrink-0" />}>
              El cliente paga <b className="num">{money(totals.total)}</b> a la cuenta ATH Business de {store.name}. Escribe el número de referencia de su confirmación.
            </Banner>
            <Field label="Número de referencia ATH Móvil" htmlFor="ath-ref">
              <Input id="ath-ref" autoComplete="off" value={ref} onChange={(e) => setRef(e.target.value)} className="num h-14 text-xl" autoFocus />
            </Field>
            <Button size="lg" busy={busy} disabled={!ref.trim()} onClick={payAthManual}>Adjuntar y completar</Button>
          </>
        )}

        {error && <p className="text-sm font-medium text-bad" role="alert">{error}</p>}
        <p className="num text-center text-xs text-ink-3">Transacción {key.slice(0, 8).toUpperCase()} · se registra una sola vez</p>
      </div>
    </Sheet>
  );
}
