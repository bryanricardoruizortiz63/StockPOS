import { useEffect, useRef, useState } from 'react';
import { UserRoundCheck, UserRoundPlus } from 'lucide-react';
import { useActive } from '../lib/session';
import { customerName, findCustomer, fmtPhone, normPhone, optInText, registerCustomer, type FoundCustomer } from '../lib/customers';
import { Button, Checkbox, Field, Input, Sheet } from './ui';
import { errMsg } from './toast';

/**
 * Paso del cliente al empezar la venta: teléfono → si ya existe, sigue; si no, nombre y apellido.
 * Siempre se puede saltar; nunca bloquea la caja.
 */
export function CustomerStep({ open, onDone, onSkip }: { open: boolean; onDone: (c: FoundCustomer) => void; onSkip: () => void }) {
  const { user, store } = useActive();
  const [phone, setPhone] = useState('');
  const [step, setStep] = useState<'phone' | 'found' | 'new'>('phone');
  const [found, setFound] = useState<FoundCustomer | null>(null);
  const [first, setFirst] = useState('');
  const [last, setLast] = useState('');
  const [promo, setPromo] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const phoneRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setPhone(''); setStep('phone'); setFound(null); setFirst(''); setLast(''); setPromo(false); setError(null);
    setTimeout(() => phoneRef.current?.focus(), 50);
  }, [open]);

  async function lookup() {
    setError(null);
    if (!normPhone(phone)) return setError('Escribe un teléfono de 10 dígitos.');
    setBusy(true);
    try {
      const c = await findCustomer(store.id, phone);
      if (c) { setFound(c); setStep('found'); } else setStep('new');
    } catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  }

  async function register() {
    setError(null);
    if (!first.trim()) return setError('Escribe el nombre.');
    setBusy(true);
    try {
      onDone(await registerCustomer({ storeId: store.id, storeName: store.name, phone, firstName: first, lastName: last, promoOptIn: promo, by: user.id }));
    } catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  }

  const skip = <Button variant="ghost" className="w-full" onClick={onSkip}>Saltar · el cliente no quiere dar datos</Button>;

  return (
    <Sheet open={open} onClose={onSkip} title="Cliente"
      footer={
        <div className="flex flex-col gap-2">
          {step === 'phone' && <Button size="lg" className="w-full" busy={busy} onClick={lookup}>Continuar</Button>}
          {step === 'found' && found && <Button size="lg" className="w-full" autoFocus onClick={() => onDone(found)}>Seguir con {found.firstName}</Button>}
          {step === 'new' && <Button size="lg" className="w-full" busy={busy} onClick={register} icon={<UserRoundPlus className="size-5" />}>Registrar y seguir</Button>}
          {skip}
        </div>
      }>
      {step === 'phone' && (
        <form onSubmit={(e) => { e.preventDefault(); void lookup(); }}>
          <Field label="Teléfono del cliente" htmlFor="cph" error={error}>
            <Input id="cph" ref={phoneRef} type="tel" inputMode="tel" autoComplete="off" className="num h-14 text-2xl font-bold" placeholder="787 555 1234"
              value={phone} onChange={(e) => setPhone(e.target.value)} />
          </Field>
        </form>
      )}
      {step === 'found' && found && (
        <div className="flex flex-col items-center py-4 text-center">
          <UserRoundCheck className="size-12 text-good" aria-hidden />
          <p className="mt-3 text-2xl font-bold">{customerName(found)}</p>
          <p className="num text-ink-2">{fmtPhone(found.phone)}</p>
          <button className="mt-4 text-sm font-semibold text-facade-deep underline" onClick={() => setStep('phone')}>No es este cliente</button>
        </div>
      )}
      {step === 'new' && (
        <div className="flex flex-col gap-4">
          <p className="text-ink-2">El <span className="num font-semibold text-ink">{fmtPhone(normPhone(phone)!)}</span> no está registrado. Pídele su nombre.</p>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Nombre" htmlFor="cfn"><Input id="cfn" autoFocus autoComplete="off" autoCapitalize="words" value={first} onChange={(e) => setFirst(e.target.value)} maxLength={60} /></Field>
            <Field label="Apellido" htmlFor="cln" optional><Input id="cln" autoComplete="off" autoCapitalize="words" value={last} onChange={(e) => setLast(e.target.value)} maxLength={60} /></Field>
          </div>
          <div className="rounded-xl bg-cal px-4 py-3">
            <p className="mb-2 text-sm text-ink-2">Pregúntale: “{optInText(store.name)}”</p>
            <Checkbox label={<b>Sí, acepta recibir promociones</b>} checked={promo} onChange={setPromo} />
          </div>
          {error && <p className="text-sm font-semibold text-bad" role="alert">{error}</p>}
          <button className="self-start text-sm font-semibold text-facade-deep underline" onClick={() => setStep('phone')}>Cambiar teléfono</button>
        </div>
      )}
    </Sheet>
  );
}
