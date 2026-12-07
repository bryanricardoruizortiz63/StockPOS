import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Download, Eye, EyeOff, FilePlus2, FileText, LockKeyhole } from 'lucide-react';
import { db } from '../lib/db';
import { useActive } from '../lib/session';
import { certificationPdf, exportPunches, payStubPdf } from '../lib/flows';
import { verificationCode } from '../lib/docs';
import { money } from '../lib/money';
import { addDays, dayEnd, dayKey, dayStart, downloadBlob, fmtDate, uid } from '../lib/util';
import { Badge, Button, Checkbox, Empty, Field, Input, PageHeader, Panel, PasswordInput, Sheet } from '../components/ui';
import { ensurePin, setPin } from '../lib/pins';
import { errMsg, useToast } from '../components/toast';

export default function DocumentsPage() {
  const { user, store } = useActive();
  const toast = useToast();
  const [ask, setAsk] = useState(false);
  // Los talonarios se ven solo después de escribir el PIN de documentos (una vez por visita).
  const [unlocked, setUnlocked] = useState(false);
  const [pinTry, setPinTry] = useState('');
  const myPin = useLiveQuery(() => db.docPins.get(user.id), [user.id]);
  const stubs = useLiveQuery(() => db.payStubs.where('employeeId').equals(user.id).reverse().sortBy('periodEnd'), [user.id]) ?? [];
  const certs = useLiveQuery(() => db.certRequests.where('employeeId').equals(user.id).reverse().sortBy('requestedAt'), [user.id]) ?? [];
  const docs = useLiveQuery(async () => new Map((await db.docs.where('employeeId').equals(user.id).toArray()).map((d) => [d.id, d])), [user.id]);

  async function myPunches() {
    try {
      const to = dayKey(), from = addDays(to, -89);
      const r = await exportPunches(dayStart(from), dayEnd(to), `Mis ponches · ${user.name}`, user.id);
      downloadBlob(r.pdf, `mis-ponches-${to}.pdf`);
    } catch (e) { toast(errMsg(e), 'bad'); }
  }

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Mis documentos" description="Talonarios, certificaciones y ponches. Todos llevan un código para verificar que son auténticos."
        actions={<><Button variant="secondary" onClick={myPunches} icon={<Download className="size-4" />}>Mis ponches (90 días)</Button><Button onClick={() => setAsk(true)} icon={<FilePlus2 className="size-4" />}>Pedir certificación</Button></>} />

      <PinPanel />

      <Panel className="mt-5" title="Talonarios de pago">
        {stubs.length > 0 && !unlocked ? (
          <form className="flex flex-wrap items-end gap-3 px-5 py-5" onSubmit={(e) => {
            e.preventDefault();
            if (myPin && pinTry === myPin.pin) { setUnlocked(true); setPinTry(''); } else toast(myPin ? 'PIN incorrecto.' : 'Tu PIN aún no ha llegado; revisa en un momento.', 'bad');
          }}>
            <LockKeyhole className="mb-3 size-5 text-ink-2" aria-hidden />
            <Field label={`Escribe tu PIN de documentos para ver tus ${stubs.length} talonarios`} htmlFor="upin">
              <PasswordInput id="upin" inputMode="numeric" autoComplete="off" maxLength={8} className="num w-40" value={pinTry} onChange={(e) => setPinTry(e.target.value.replace(/\D/g, ''))} />
            </Field>
            <Button type="submit">Ver talonarios</Button>
          </form>
        ) : stubs.length === 0 ? <Empty icon={<FileText className="size-7" />} title="Sin talonarios todavía">Cuando el administrador emita la nómina, tu talonario aparece aquí y te llega por email.</Empty> : (
          <ul>{stubs.map((s) => {
            const d = docs?.get(s.docId);
            return (
              <li key={s.id} className="flex flex-wrap items-center gap-3 border-b border-line/60 px-5 py-3 last:border-0">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{fmtDate(s.periodStart)} – {fmtDate(s.periodEnd)}</p>
                  <p className="num text-sm text-ink-2">{(s.regularHours + s.overtimeHours).toFixed(2)} h · Bruto {money(s.gross)}{d ? ` · ${verificationCode(d)}` : ''}</p>
                </div>
                <span className="num text-lg font-bold">{money(s.net)}</span>
                <Button size="sm" variant="secondary" icon={<Download className="size-4" />} onClick={async () => downloadBlob(await payStubPdf(s), `talonario-${s.periodEnd}.pdf`)}>PDF</Button>
              </li>
            );
          })}</ul>
        )}
      </Panel>

      <Panel className="mt-5" title="Certificaciones de empleo">
        {certs.length === 0 ? <p className="px-5 py-8 text-center text-ink-2">No has pedido certificaciones.</p> : (
          <ul>{certs.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-3 border-b border-line/60 px-5 py-3 last:border-0">
              <div className="min-w-0 flex-1"><p className="font-semibold">{c.addressee || 'A quien pueda interesar'}</p><p className="text-sm text-ink-2">{fmtDate(c.requestedAt)}{c.purpose ? ` · ${c.purpose}` : ''}{c.decisionNote ? ` · ${c.decisionNote}` : ''}</p></div>
              {c.status === 'pending' && <Badge tone="warn">Pendiente</Badge>}
              {c.status === 'denied' && <Badge tone="bad">No aprobada</Badge>}
              {c.status === 'approved' && c.docId && docs?.get(c.docId) && (
                <Button size="sm" variant="secondary" icon={<Download className="size-4" />} onClick={async () => downloadBlob(await certificationPdf(docs.get(c.docId!)!), 'certificacion.pdf')}>PDF</Button>
              )}
            </li>
          ))}</ul>
        )}
      </Panel>
      {unlocked && stubs.length > 0 && <p className="mt-2 text-sm text-ink-2">El PDF que descargues también se abre con tu PIN de documentos.</p>}
      <RequestCert open={ask} onClose={() => setAsk(false)} storeId={store.id} />
    </div>
  );
}

function RequestCert({ open, onClose, storeId }: { open: boolean; onClose: () => void; storeId: string }) {
  const { user } = useActive();
  const toast = useToast();
  const [addressee, setAddressee] = useState('');
  const [purpose, setPurpose] = useState('');
  const [salary, setSalary] = useState(true);
  async function send() {
    await db.certRequests.add({ id: uid(), employeeId: user.id, storeId, addressee: addressee.trim(), purpose: purpose.trim(), includeSalary: salary, status: 'pending', requestedAt: Date.now() });
    await db.notices.add({ id: uid(), forRole: 'admin', storeId, title: 'Solicitud de certificación', body: `${user.name} pidió una certificación de empleo.`, link: '/certificaciones', read: false, createdAt: Date.now() });
    toast('Solicitud enviada al administrador'); setAddressee(''); setPurpose(''); onClose();
  }
  return (
    <Sheet open={open} onClose={onClose} title="Pedir certificación de empleo" footer={<Button size="lg" className="w-full" onClick={send}>Enviar solicitud</Button>}>
      <p className="mb-5 text-ink-2">Cuando el administrador la apruebe, te llega por email firmada y queda aquí para descargar.</p>
      <div className="flex flex-col gap-4">
        <Field label="Dirigida a" htmlFor="ca" optional><Input id="ca" value={addressee} onChange={(e) => setAddressee(e.target.value)} placeholder="A quien pueda interesar" /></Field>
        <Field label="Para qué es" htmlFor="cp" optional><Input id="cp" value={purpose} onChange={(e) => setPurpose(e.target.value)} placeholder="Solicitud de préstamo, alquiler…" /></Field>
        <Checkbox label="Incluir mi salario" checked={salary} onChange={setSalary} />
      </div>
    </Sheet>
  );
}

/** El PIN de documentos del empleado: verlo, copiarlo y cambiarlo. */
function PinPanel() {
  const { user } = useActive();
  const toast = useToast();
  const pin = useLiveQuery(() => db.docPins.get(user.id), [user.id]);
  const [show, setShow] = useState(false);
  const [changing, setChanging] = useState(false);
  const [a, setA] = useState('');
  const [b, setB] = useState('');

  async function create() {
    try { await ensurePin(user.id); setShow(true); } catch (e) { toast(errMsg(e), 'bad'); }
  }
  async function change() {
    if (a !== b) return toast('Los dos PIN no coinciden.', 'bad');
    try { await setPin(user.id, a); toast('PIN cambiado'); setChanging(false); setA(''); setB(''); } catch (e) { toast(errMsg(e), 'bad'); }
  }

  return (
    <Panel title="Mi PIN de documentos">
      <div className="flex flex-col gap-3 px-5 py-4">
        <p className="text-sm text-ink-2">Con este PIN abres tus talonarios, aquí y en el PDF que te llega por email. No se envía por correo; solo lo ves aquí.</p>
        {!pin ? (
          <div><Button variant="secondary" onClick={create}>Crear mi PIN</Button></div>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <span className="num rounded-xl bg-cal px-4 py-2 text-2xl font-bold tracking-[0.3em]" aria-live="polite">{show ? pin.pin : '•'.repeat(pin.pin.length)}</span>
            <Button variant="ghost" onClick={() => setShow(!show)} icon={show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}>{show ? 'Ocultar' : 'Ver'}</Button>
            <Button variant="ghost" onClick={() => setChanging(!changing)}>Cambiar PIN</Button>
          </div>
        )}
        {changing && (
          <div className="flex flex-wrap items-end gap-3">
            <Field label="PIN nuevo (4 a 8 números)" htmlFor="np1"><PasswordInput id="np1" inputMode="numeric" maxLength={8} className="num w-40" value={a} onChange={(e) => setA(e.target.value.replace(/\D/g, ''))} /></Field>
            <Field label="Repítelo" htmlFor="np2"><PasswordInput id="np2" inputMode="numeric" maxLength={8} className="num w-40" value={b} onChange={(e) => setB(e.target.value.replace(/\D/g, ''))} /></Field>
            <Button onClick={change}>Guardar PIN</Button>
            <p className="w-full text-xs text-ink-3">Los talonarios que ya te enviaron por email siguen abriendo con el PIN que tenías en ese momento.</p>
          </div>
        )}
      </div>
    </Panel>
  );
}
