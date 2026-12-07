import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Plus, Trash2 } from 'lucide-react';
import { db } from '../lib/db';
import { useActive } from '../lib/session';
import { closureAppliesTo, closureConflicts, prHolidays, saveClosure } from '../lib/timeoff';
import { dayKey, fmtDate } from '../lib/util';
import type { Closure } from '../lib/types';
import { Badge, Button, Checkbox, Field, Input, Segmented, Sheet } from './ui';
import { errMsg, useToast } from './toast';

const when = (c: Pick<Closure, 'from' | 'to'>) => (c.from === c.to ? fmtDate(c.from, { weekday: 'short', day: 'numeric', month: 'short' }) : `${fmtDate(c.from, { day: 'numeric', month: 'short' })} – ${fmtDate(c.to, { day: 'numeric', month: 'short' })}`);
const payTxt = (c: Pick<Closure, 'paid' | 'paidHours'>) => (!c.paid ? 'No se paga' : c.paidHours ? `Se pagan ${c.paidHours} h` : 'Se paga su turno normal');

/** Días festivos y cierres: el admin los añade, decide si se pagan y puede cargar los feriados de PR. */
export function ClosuresSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { store, stores } = useActive();
  const toast = useToast();
  const [year, setYear] = useState(Number(dayKey().slice(0, 4)));
  const [mode, setMode] = useState<'list' | 'add' | 'pr'>('list');
  const list = useLiveQuery(() => db.closures.filter((c) => closureAppliesTo(c, store.id) && c.to.startsWith(String(year))).sortBy('from'), [store.id, year]) ?? [];

  async function remove(c: Closure) {
    if (!confirm(`¿Quitar "${c.name}"? Los empleados lo dejarán de ver en su horario.`)) return;
    await db.closures.delete(c.id);
    toast('Día quitado');
  }

  return (
    <Sheet open={open} onClose={onClose} title="Días festivos y cierres" wide>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Segmented label="Vista" value={mode} onChange={setMode} options={[{ value: 'list', label: `Días de ${year}` }, { value: 'add', label: 'Añadir día' }, { value: 'pr', label: 'Feriados de PR' }]} />
        {mode !== 'add' && (
          <div className="ml-auto flex items-center gap-1">
            <Button size="sm" variant="secondary" onClick={() => setYear(year - 1)} aria-label="Año anterior">‹</Button>
            <span className="num w-14 text-center font-semibold">{year}</span>
            <Button size="sm" variant="secondary" onClick={() => setYear(year + 1)} aria-label="Año siguiente">›</Button>
          </div>
        )}
      </div>
      {mode === 'list' && (list.length === 0
        ? <p className="rounded-2xl bg-cal px-5 py-8 text-center text-ink-2">No hay días festivos ni cierres en {year}. Añade uno o carga los feriados de Puerto Rico.</p>
        : (
          <ul className="rounded-2xl bg-white ring-1 ring-line">{list.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-3 border-b border-line/60 px-4 py-3 last:border-0">
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{c.name} <Badge tone={c.kind === 'holiday' ? 'facade' : 'neutral'}>{c.kind === 'holiday' ? 'Feriado' : 'Cerrado'}</Badge></p>
                <p className="num text-sm text-ink-2">{when(c)} · {c.storeId ? (stores.find((s) => s.id === c.storeId)?.name ?? 'Esta tienda') : 'Todas las tiendas'} · {payTxt(c)}</p>
              </div>
              <Button size="sm" variant="ghost" aria-label={`Quitar ${c.name}`} onClick={() => remove(c)}><Trash2 className="size-4" /></Button>
            </li>
          ))}</ul>
        ))}
      {mode === 'add' && <AddClosure onDone={() => setMode('list')} />}
      {mode === 'pr' && <PrHolidays year={year} existing={list} onDone={() => setMode('list')} />}
    </Sheet>
  );
}

function PayFields({ paid, setPaid, hours, setHours }: { paid: boolean; setPaid: (v: boolean) => void; hours: string; setHours: (v: string) => void }) {
  return (
    <div className="rounded-xl bg-cal px-4 py-3">
      <Checkbox label={<b>Este día se paga</b>} checked={paid} onChange={setPaid} />
      {paid && (
        <div className="mt-3">
          <Field label="Horas que se pagan" htmlFor="cph" optional hint="Déjalo vacío para pagar a cada empleado las horas de su turno de ese día.">
            <Input id="cph" inputMode="decimal" className="num w-32" value={hours} onChange={(e) => setHours(e.target.value)} placeholder="Su turno" />
          </Field>
        </div>
      )}
    </div>
  );
}

function AddClosure({ onDone }: { onDone: () => void }) {
  const { store, stores } = useActive();
  const toast = useToast();
  const [name, setName] = useState('');
  const [from, setFrom] = useState(dayKey());
  const [to, setTo] = useState(dayKey());
  const [kind, setKind] = useState<Closure['kind']>('holiday');
  const [scope, setScope] = useState<'store' | 'all'>('store');
  const [paid, setPaid] = useState(false);
  const [hours, setHours] = useState('');
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    try {
      const c = { name, from, to: to < from ? from : to, kind, storeId: scope === 'all' ? undefined : store.id, paid, paidHours: paid && hours.trim() ? Number(hours) : undefined };
      const n = await closureConflicts(c);
      if (n > 0 && !confirm(`Hay ${n} ${n === 1 ? 'turno asignado' : 'turnos asignados'} en esas fechas. Esos empleados verán el día como cerrado. ¿Guardar?`)) return;
      await saveClosure(c);
      toast('Día guardado; los empleados recibieron un aviso');
      onDone();
    } catch (e) { toast(errMsg(e), 'bad'); } finally { setBusy(false); }
  }

  return (
    <div className="flex flex-col gap-4">
      <Field label="Nombre" htmlFor="cn"><Input id="cn" value={name} onChange={(e) => setName(e.target.value)} placeholder="Día de Reyes, Cierre por inventario…" /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Desde" htmlFor="cf"><Input id="cf" type="date" value={from} onChange={(e) => { setFrom(e.target.value); if (to < e.target.value) setTo(e.target.value); }} /></Field>
        <Field label="Hasta" htmlFor="ct"><Input id="ct" type="date" min={from} value={to} onChange={(e) => setTo(e.target.value)} /></Field>
      </div>
      <div className="flex flex-wrap gap-4">
        <Segmented label="Tipo" value={kind} onChange={setKind} options={[{ value: 'holiday', label: 'Feriado' }, { value: 'closed', label: 'Tienda cerrada' }]} />
        {stores.length > 1 && <Segmented label="Aplica a" value={scope} onChange={setScope} options={[{ value: 'store', label: store.name }, { value: 'all', label: 'Todas las tiendas' }]} />}
      </div>
      <PayFields paid={paid} setPaid={setPaid} hours={hours} setHours={setHours} />
      <Button size="lg" busy={busy} onClick={save} icon={<Plus className="size-5" />}>Guardar día</Button>
    </div>
  );
}

function PrHolidays({ year, existing, onDone }: { year: number; existing: Closure[]; onDone: () => void }) {
  const { store, stores } = useActive();
  const toast = useToast();
  const all = useMemo(() => prHolidays(year), [year]);
  const taken = new Set(existing.map((c) => c.from));
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [paid, setPaid] = useState(false);
  const [hours, setHours] = useState('');
  const [scope, setScope] = useState<'store' | 'all'>('all');
  const [busy, setBusy] = useState(false);

  async function load() {
    if (!sel.size) return toast('Marca los feriados que aplican a tu negocio.', 'bad');
    setBusy(true);
    try {
      for (const h of all.filter((x) => sel.has(x.day))) {
        await saveClosure({ name: h.name, from: h.day, to: h.day, kind: 'holiday', storeId: scope === 'all' ? undefined : store.id, paid, paidHours: paid && hours.trim() ? Number(hours) : undefined });
      }
      toast(`${sel.size} feriados añadidos`);
      onDone();
    } catch (e) { toast(errMsg(e), 'bad'); } finally { setBusy(false); }
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-ink-2">Marca los que aplican a tu negocio. Revisa las fechas con tu calendario laboral; los que ya añadiste aparecen marcados como "Ya está".</p>
      <ul className="rounded-2xl bg-white ring-1 ring-line">{all.map((h) => (
        <li key={h.day} className="flex items-center gap-3 border-b border-line/60 px-4 py-2.5 last:border-0">
          {taken.has(h.day)
            ? <><span className="flex-1">{h.name} <span className="num text-sm text-ink-2">· {fmtDate(h.day, { weekday: 'short', day: 'numeric', month: 'short' })}</span></span><Badge tone="good">Ya está</Badge></>
            : <Checkbox className="flex-1" checked={sel.has(h.day)} onChange={(v) => setSel((s) => { const n = new Set(s); if (v) n.add(h.day); else n.delete(h.day); return n; })}
                label={<span>{h.name} <span className="num text-sm text-ink-2">· {fmtDate(h.day, { weekday: 'short', day: 'numeric', month: 'short' })}</span></span>} />}
        </li>
      ))}</ul>
      {stores.length > 1 && <Segmented label="Aplica a" value={scope} onChange={setScope} options={[{ value: 'all', label: 'Todas las tiendas' }, { value: 'store', label: store.name }]} />}
      <PayFields paid={paid} setPaid={setPaid} hours={hours} setHours={setHours} />
      <Button size="lg" busy={busy} onClick={load}>Añadir {sel.size || ''} {sel.size === 1 ? 'feriado' : 'feriados'}</Button>
    </div>
  );
}
