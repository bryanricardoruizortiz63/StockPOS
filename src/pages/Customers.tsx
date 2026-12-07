import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Contact, FileSpreadsheet, MessageCircle, MessageSquareText, Search, Trash2, UsersRound } from 'lucide-react';
import { db } from '../lib/db';
import { useActive } from '../lib/session';
import { canPromo, customerName, fmtPhone, normPhone, optInText, smsLink, statsByPhone, toVcf, waLink } from '../lib/customers';
import { buildXlsx } from '../lib/exporters';
import { money } from '../lib/money';
import { dayKey, downloadBlob, fmtDate } from '../lib/util';
import type { Customer } from '../lib/types';
import { Badge, Button, Checkbox, Empty, Field, Input, PageHeader, Panel, Segmented, Sheet, Stat, Textarea } from '../components/ui';
import { errMsg, useToast } from '../components/toast';

export default function CustomersPage() {
  const { store } = useActive();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<'all' | 'promo'>('all');
  const [edit, setEdit] = useState<Customer | null>(null);
  const [msg, setMsg] = useState(`¡Hola! Esta semana en ${store.name}: … \nResponde BAJA para no recibir más.`);
  const [compose, setCompose] = useState(false);

  const data = useLiveQuery(async () => {
    const list = await db.customers.where('storeId').equals(store.id).toArray();
    const sales = await db.sales.where('storeId').equals(store.id).filter((s) => !!s.customerPhone).toArray();
    return { list, stats: statsByPhone(sales) };
  }, [store.id]);

  const shown = useMemo(() => {
    if (!data) return [];
    const t = q.trim().toLowerCase();
    const digits = t.replace(/\D/g, '');
    return data.list
      .filter((c) => (filter === 'all' || canPromo(c)) && (!t || customerName(c).toLowerCase().includes(t) || (digits.length >= 3 && c.phone.includes(digits))))
      .sort((a, b) => (data.stats.get(b.phone)?.last ?? b.createdAt) - (data.stats.get(a.phone)?.last ?? a.createdAt));
  }, [data, q, filter]);

  if (!data) return null;
  const promoList = data.list.filter(canPromo);

  async function exportXlsx() {
    try {
      downloadBlob(await buildXlsx([{
        name: 'Clientes',
        head: ['Nombre', 'Apellido', 'Teléfono', 'Correo', 'Acepta promociones', 'Fecha del consentimiento', 'Visitas', 'Total comprado', 'Última compra', 'Registrado'],
        rows: data!.list.map((c) => {
          const st = data!.stats.get(c.phone);
          return [c.firstName, c.lastName ?? '', fmtPhone(c.phone), c.email ?? '', canPromo(c) ? 'Sí' : c.doNotContact ? 'Pidió baja' : 'No',
            c.optInAt ? fmtDate(c.optInAt) : '', st?.visits ?? 0, (st?.total ?? 0) / 100, st?.last ? fmtDate(st.last) : '', fmtDate(c.createdAt)];
        }),
      }]), `clientes-${store.name}-${dayKey()}.xlsx`);
    } catch (e) { toast(errMsg(e), 'bad'); }
  }

  function exportVcf() {
    if (!promoList.length) return toast('Ningún cliente ha aceptado promociones todavía.', 'bad');
    downloadBlob(new Blob([toVcf(promoList, store.name)], { type: 'text/vcard' }), `promociones-${store.name}-${dayKey()}.vcf`);
    toast(`${promoList.length} contactos exportados`);
  }

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title="Clientes" description="Los que se registran en la caja. Solo los que aceptaron promociones entran en las listas para enviar mensajes."
        actions={<>
          <Button variant="secondary" onClick={exportXlsx} icon={<FileSpreadsheet className="size-4" />}>Excel</Button>
          <Button variant="secondary" onClick={exportVcf} icon={<Contact className="size-4" />}>Contactos (.vcf)</Button>
          <Button onClick={() => { setFilter('promo'); setCompose(true); }} icon={<MessageCircle className="size-4" />}>Enviar promoción</Button>
        </>} />

      {!store.askCustomer && (
        <p className="mb-5 rounded-xl bg-warn-wash px-4 py-3 text-sm font-medium text-warn">La caja de {store.name} no está pidiendo datos de clientes. Actívalo en Tiendas › {store.name} › “Pedir datos del cliente al vender”.</p>
      )}

      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Stat label="Registrados" value={data.list.length} />
        <Stat label="Aceptan promociones" value={promoList.length} tone="good" />
        <Stat label="Compras de clientes" value={[...data.stats.values()].reduce((n, s) => n + s.visits, 0)} />
      </div>

      {compose && (
        <Panel className="mb-5" title="Enviar promoción" actions={<Button size="sm" variant="ghost" onClick={() => setCompose(false)}>Cerrar</Button>}>
          <div className="flex flex-col gap-3 px-5 py-4">
            <Field label="Mensaje" htmlFor="pmsg" hint="Incluye siempre cómo darse de baja. Si alguien responde BAJA, ábrelo y marca “Pidió no recibir más”.">
              <Textarea id="pmsg" rows={4} maxLength={900} value={msg} onChange={(e) => setMsg(e.target.value)} />
            </Field>
            <details className="rounded-xl bg-cal px-4 py-3 text-sm text-ink-2">
              <summary className="cursor-pointer font-semibold text-ink">Enviar a todos de una vez (gratis, con WhatsApp Business)</summary>
              <ol className="mt-2 list-decimal space-y-1 pl-5">
                <li>Toca <b>Contactos (.vcf)</b> y abre el archivo en el teléfono del negocio para guardarlos.</li>
                <li>En WhatsApp Business: Chats › ⋮ › <b>Nueva difusión</b>, y elige esos contactos (máximo 256 por lista).</li>
                <li>Pega el mensaje. Solo lo reciben quienes tengan guardado el número del negocio.</li>
              </ol>
            </details>
            <p className="text-sm text-ink-2">O envíalo uno a uno con los botones de cada cliente ({promoList.length} aceptan promociones).</p>
          </div>
        </Panel>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="relative min-w-56 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-ink-3" aria-hidden />
          <Input aria-label="Buscar cliente" className="pl-11" placeholder="Buscar por nombre o teléfono" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <Segmented label="Mostrar" value={filter} onChange={setFilter} options={[{ value: 'all', label: 'Todos' }, { value: 'promo', label: 'Aceptan promociones' }]} />
      </div>

      <Panel>
        {shown.length === 0 ? (
          <Empty icon={<UsersRound className="size-7" />} title={data.list.length ? 'Nadie coincide' : 'Aún no hay clientes'}>
            {data.list.length ? 'Prueba con otro nombre o teléfono.' : 'Se registran en la caja al empezar una venta.'}
          </Empty>
        ) : (
          <ul>{shown.map((c) => {
            const st = data.stats.get(c.phone);
            return (
              <li key={c.id} className="flex flex-wrap items-center gap-3 border-b border-line/60 px-5 py-3 last:border-0">
                <button className="min-w-0 flex-1 text-left" onClick={() => setEdit(c)}>
                  <p className="font-semibold">{customerName(c)} {canPromo(c) ? <Badge tone="good">Promociones</Badge> : c.doNotContact ? <Badge tone="neutral">Pidió baja</Badge> : null}</p>
                  <p className="num text-sm text-ink-2">{fmtPhone(c.phone)} · {st ? `${st.visits} ${st.visits === 1 ? 'compra' : 'compras'} · ${money(st.total)} · última ${fmtDate(st.last!, { day: 'numeric', month: 'short' })}` : 'Sin compras registradas'}</p>
                </button>
                {compose && canPromo(c) && (
                  <div className="flex gap-2">
                    <a href={waLink(c.phone, msg)} target="_blank" rel="noreferrer"><Button size="sm" variant="secondary" icon={<MessageCircle className="size-4" />}>WhatsApp</Button></a>
                    <a href={smsLink(c.phone, msg)}><Button size="sm" variant="secondary" icon={<MessageSquareText className="size-4" />}>Mensaje</Button></a>
                  </div>
                )}
              </li>
            );
          })}</ul>
        )}
      </Panel>
      {edit && <EditCustomer c={edit} onClose={() => setEdit(null)} />}
    </div>
  );
}

function EditCustomer({ c, onClose }: { c: Customer; onClose: () => void }) {
  const { store } = useActive();
  const toast = useToast();
  const [first, setFirst] = useState(c.firstName);
  const [last, setLast] = useState(c.lastName ?? '');
  const [phone, setPhone] = useState(c.phone);
  const [email, setEmail] = useState(c.email ?? '');
  const [promo, setPromo] = useState(c.promoOptIn);
  const [dnc, setDnc] = useState(!!c.doNotContact);
  const [notes, setNotes] = useState(c.notes ?? '');
  const sales = useLiveQuery(() => db.sales.where('customerPhone').equals(c.phone).filter((x) => x.storeId === c.storeId).reverse().sortBy('createdAt'), [c.phone, c.storeId]) ?? [];
  const names = useLiveQuery(async () => new Map((await db.users.toArray()).map((u) => [u.id, u.name])), []) ?? new Map<string, string>();

  async function save() {
    const ph = normPhone(phone);
    if (!ph) return toast('Teléfono de 10 dígitos.', 'bad');
    if (!first.trim()) return toast('Escribe el nombre.', 'bad');
    if (ph !== c.phone && await db.customers.where('[storeId+phone]').equals([c.storeId, ph]).first()) return toast('Ya hay un cliente con ese teléfono.', 'bad');
    const optIn = promo && !c.promoOptIn ? { optInAt: Date.now(), optInText: `${optInText(store.name)} (marcado por el administrador)` } : {};
    await db.customers.update(c.id, { firstName: first.trim(), lastName: last.trim() || undefined, phone: ph, email: email.trim() || undefined, promoOptIn: promo, doNotContact: dnc, notes: notes.trim() || undefined, updatedAt: Date.now(), ...optIn });
    toast('Cliente guardado'); onClose();
  }

  async function remove() {
    if (!confirm(`¿Borrar los datos de ${customerName(c)}? Úsalo si el cliente lo pide. Sus compras se quedan en los reportes sin su nombre.`)) return;
    await db.customers.delete(c.id);
    toast('Cliente borrado'); onClose();
  }

  return (
    <Sheet open onClose={onClose} title="Cliente"
      footer={<div className="flex gap-2"><Button variant="ghost" onClick={remove} icon={<Trash2 className="size-4" />}>Borrar</Button><Button size="lg" className="flex-1" onClick={save}>Guardar</Button></div>}>
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Nombre" htmlFor="ef"><Input id="ef" value={first} onChange={(e) => setFirst(e.target.value)} /></Field>
          <Field label="Apellido" htmlFor="el" optional><Input id="el" value={last} onChange={(e) => setLast(e.target.value)} /></Field>
        </div>
        <Field label="Teléfono" htmlFor="ep"><Input id="ep" type="tel" className="num" value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
        <Field label="Correo" htmlFor="ee" optional><Input id="ee" type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <div className="flex flex-col gap-2 rounded-xl bg-cal px-4 py-3">
          <Checkbox label={<b>Acepta recibir promociones</b>} checked={promo} onChange={setPromo} />
          {c.optInAt && <p className="pl-8 text-sm text-ink-2">Aceptó el {fmtDate(c.optInAt)}.</p>}
          <Checkbox label="Pidió no recibir más (respondió BAJA)" checked={dnc} onChange={setDnc} />
        </div>
        <Field label="Notas" htmlFor="en" optional><Textarea id="en" maxLength={300} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        <section>
          <h3 className="mb-2 text-sm font-semibold">Compras ({sales.length})</h3>
          {sales.length === 0 ? <p className="text-sm text-ink-2">Sin compras registradas.</p> : (
            <ul className="max-h-72 overflow-y-auto rounded-xl bg-white ring-1 ring-line">{sales.map((x) => (
              <li key={x.id} className="num flex items-center gap-3 border-b border-line/60 px-4 py-2.5 text-[15px] last:border-0">
                <div className="min-w-0 flex-1">
                  <p className="truncate">{x.items.map((i) => `${i.qty}× ${i.description}`).join(', ')}</p>
                  <p className="text-sm text-ink-2">{fmtDate(x.createdAt, { dateStyle: 'medium', timeStyle: 'short' })} · {x.method === 'cash' ? 'Efectivo' : x.method === 'athmovil' ? `ATH Móvil${x.paymentRef ? ` · ref. ${x.paymentRef}` : ''}` : 'Tarjeta'} · {names.get(x.employeeId) ?? ''}{x.status === 'voided' ? ' · anulada' : ''}</p>
                </div>
                <span className="font-semibold">{money(x.total)}</span>
              </li>
            ))}</ul>
          )}
        </section>
      </div>
    </Sheet>
  );
}
