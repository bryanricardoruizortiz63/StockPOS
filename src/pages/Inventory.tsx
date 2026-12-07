import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRightLeft, BellRing, Boxes, ChevronRight, PackagePlus, Plus, ScanBarcode, Search, TriangleAlert, X } from 'lucide-react';
import { db } from '../lib/db';
import { useActive } from '../lib/session';
import { adjustStock, effectiveThreshold, findByBarcode, isLow } from '../lib/inventory';
import { money } from '../lib/money';
import { clsx } from '../lib/util';
import { Badge, Button, Empty, Input, PageHeader, Panel, Segmented } from '../components/ui';
import { Scanner } from '../components/Scanner';
import { AlertRules } from './AlertRules';

export default function InventoryPage() {
  const { store, isAdmin } = useActive();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const filter = (params.get('filtro') as 'todo' | 'bajo') || 'todo';
  const [q, setQ] = useState('');
  const [scan, setScan] = useState(false);
  const [rules, setRules] = useState(false);
  // Códigos escaneados en modo continuo que aún no están en el inventario.
  const [newCodes, setNewCodes] = useState<string[]>([]);
  const products = useLiveQuery(() => db.products.where('storeId').equals(store.id).toArray(), [store.id]);

  const lowCount = products?.filter((p) => isLow(p, store)).length ?? 0;
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (products ?? [])
      .filter((p) => (filter === 'todo' || isLow(p, store)) && (!t || p.description.toLowerCase().includes(t) || p.barcode.includes(t) || p.category?.toLowerCase().includes(t)))
      .sort((a, b) => (filter === 'bajo' ? a.quantity - b.quantity : a.description.localeCompare(b.description, 'es')));
  }, [products, q, filter, store]);

  async function onScan(code: string, continuous: boolean) {
    const p = await findByBarcode(store.id, code);
    if (!continuous) {
      setScan(false);
      nav(p ? `/inventario/${p.id}?reponer=1` : `/inventario/nuevo?codigo=${encodeURIComponent(code)}`);
      return;
    }
    // Continuo = reponer rápido: +1 por cada escaneo; los códigos nuevos quedan en una lista.
    if (!p) {
      setNewCodes((l) => (l.includes(code) ? l : [...l, code]));
      return { ok: false, text: `${code} no está en el inventario. Queda en la lista para añadirlo.` };
    }
    try {
      await adjustStock(p.id, 1);
      return { ok: true, text: `+1 ${p.description} · ahora ${p.quantity + 1}` };
    } catch (e) { return { ok: false, text: e instanceof Error ? e.message : 'No se pudo sumar.' }; }
  }

  return (
    <>
      <PageHeader
        title="Inventario"
        description={products ? `${products.length} productos en ${store.name}.` : undefined}
        actions={<>
          {isAdmin && <Button variant="secondary" size="sm" onClick={() => setRules(true)} icon={<BellRing className="size-4" />}>Alertas</Button>}
          {isAdmin && <Link to="/inventario/exportar"><Button variant="secondary" size="sm" icon={<ArrowRightLeft className="size-4" />}>Exportar<span className="hidden sm:inline">&nbsp;a otra tienda</span></Button></Link>}
          <Button className="max-sm:hidden" onClick={() => setScan(true)} icon={<ScanBarcode className="size-4" />}>Escanear producto</Button>
        </>}
      />

      {lowCount > 0 && filter === 'todo' && (
        <button onClick={() => setParams({ filtro: 'bajo' })} className="mb-4 flex w-full items-center gap-3 rounded-xl bg-warn-wash px-4 py-3 text-left text-sm font-semibold text-warn">
          <TriangleAlert className="size-5 shrink-0" />
          <span className="flex-1">{lowCount} {lowCount === 1 ? 'producto está' : 'productos están'} en o bajo su alerta.</span>
          <span className="underline underline-offset-4">Ver</span>
        </button>
      )}

      {newCodes.length > 0 && (
        <Panel className="mb-4" title={`Códigos nuevos (${newCodes.length})`} actions={<button onClick={() => setNewCodes([])} className="grid size-9 place-items-center rounded-lg text-ink-2 hover:bg-cal" aria-label="Quitar la lista"><X className="size-4" /></button>}>
          <ul className="divide-y divide-line/70">
            {newCodes.map((c) => (
              <li key={c}>
                <Link to={`/inventario/nuevo?codigo=${encodeURIComponent(c)}`} onClick={() => setNewCodes((l) => l.filter((x) => x !== c))} className="flex min-h-12 items-center gap-3 px-5 py-2 hover:bg-cal">
                  <PackagePlus className="size-5 text-facade-deep" aria-hidden /><span className="num flex-1">{c}</span><span className="text-sm font-semibold text-facade-deep">Añadir</span>
                </Link>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="relative min-w-0 flex-[1_1_15rem]">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-ink-3" aria-hidden />
          <label htmlFor="inv-q" className="sr-only">Buscar</label>
          <Input id="inv-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por descripción, código o categoría" className="pl-11" />
        </div>
        <Segmented label="Filtro" value={filter} onChange={(v) => setParams(v === 'todo' ? {} : { filtro: v })} options={[{ value: 'todo', label: 'Todo' }, { value: 'bajo', label: `Bajos (${lowCount})` }]} />
      </div>

      <Panel>
        {products && products.length === 0 ? (
          <Empty icon={<Boxes className="size-7" />} title="Inventario vacío" action={<Button onClick={() => setScan(true)} icon={<ScanBarcode className="size-4" />}>Escanear el primero</Button>}>
            Escanea el código de barras de un producto (o escríbelo) para añadirlo.
          </Empty>
        ) : shown.length === 0 ? (
          <p className="px-5 py-10 text-center text-ink-2">{filter === 'bajo' ? 'Ningún producto bajo su alerta.' : 'Nada coincide con la búsqueda.'}</p>
        ) : (<>
          <ul className="divide-y divide-line/60 sm:hidden">
            {shown.map((p) => {
              const th = effectiveThreshold(p, store);
              const low = p.quantity <= th;
              return (
                <li key={p.id}>
                  <Link to={`/inventario/${p.id}`} className="flex items-center gap-3 px-4 py-3 active:bg-cal">
                    {p.photo
                      ? <img src={p.photo} alt="" className="size-12 shrink-0 rounded-xl object-cover" />
                      : <span className="h-10 w-1.5 shrink-0 rounded-full bg-facade" aria-hidden />}
                    <span className="min-w-0 flex-1">
                      <span className="line-clamp-2 leading-snug font-semibold">{p.description}</span>
                      <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-sm text-ink-2">
                        <span className="num font-semibold text-ink">{p.salePrice > 0 ? money(p.salePrice) : <Badge tone="warn">Sin precio</Badge>}</span>
                        {p.category && <span className="truncate">· {p.category}</span>}
                      </span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end">
                      <span className={clsx('num text-xl font-bold', p.quantity <= 0 ? 'text-bad' : low ? 'text-warn' : 'text-ink')}>{p.quantity}</span>
                      <span className={clsx('text-xs', low ? 'font-semibold text-warn' : 'text-ink-3')}>{p.quantity <= 0 ? 'Agotado' : low ? 'Bajo' : 'en tienda'}</span>
                    </span>
                    <ChevronRight className="size-4 shrink-0 text-ink-3" aria-hidden />
                  </Link>
                </li>
              );
            })}
          </ul>
          <div className="hidden overflow-x-auto sm:block">
            <table className="w-full min-w-[640px] text-left">
              <thead className="text-sm text-ink-2">
                <tr className="border-b border-line">
                  <th className="px-5 py-3 font-semibold">Producto</th>
                  <th className="px-3 py-3 font-semibold">Código</th>
                  <th className="px-3 py-3 text-right font-semibold">Mercado</th>
                  <th className="px-3 py-3 text-right font-semibold">Venta</th>
                  <th className="px-3 py-3 text-right font-semibold">Cantidad</th>
                  <th className="px-5 py-3 text-right font-semibold">Alerta</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((p) => {
                  const th = effectiveThreshold(p, store);
                  const low = p.quantity <= th;
                  return (
                    <tr key={p.id} onClick={() => nav(`/inventario/${p.id}`)} className="cursor-pointer border-b border-line/60 last:border-0 hover:bg-cal">
                      <td className="px-5 py-3">
                        <Link to={`/inventario/${p.id}`} className="flex items-center gap-3" onClick={(e) => e.stopPropagation()}>
                          {p.photo
                            ? <img src={p.photo} alt="" className="size-11 shrink-0 rounded-xl object-cover" />
                            : <span className="h-9 w-1.5 shrink-0 rounded-full bg-facade" aria-hidden />}
                          <span className="min-w-0">
                            <span className="block truncate font-semibold">{p.description}</span>
                            {p.category && <span className="text-sm text-ink-2">{p.category}</span>}
                          </span>
                        </Link>
                      </td>
                      <td className="num px-3 py-3 text-sm text-ink-2">{p.barcode}</td>
                      <td className="num px-3 py-3 text-right text-ink-2">{p.marketPrice != null ? money(p.marketPrice) : '—'}</td>
                      <td className="num px-3 py-3 text-right font-semibold">{p.salePrice > 0 ? money(p.salePrice) : <Badge tone="warn">Falta</Badge>}</td>
                      <td className={clsx('num px-3 py-3 text-right text-lg font-bold', p.quantity <= 0 ? 'text-bad' : low && 'text-warn')}>{p.quantity}</td>
                      <td className="px-5 py-3 text-right">{low ? <Badge tone={p.quantity <= 0 ? 'bad' : 'warn'}>≤ {th}</Badge> : <span className="num text-sm text-ink-3">≤ {th}</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>)}
      </Panel>
      <Link to="/inventario/nuevo" className="mt-4 inline-block"><Button variant="ghost" icon={<Plus className="size-4" />}>Añadir sin escanear</Button></Link>

      {/* En el teléfono el botón de escanear queda siempre a mano, encima de las pestañas. */}
      <div className="h-16 sm:hidden" aria-hidden />
      <div className="fixed inset-x-0 bottom-16 z-20 px-3 pb-[calc(env(safe-area-inset-bottom)+0.5rem)] sm:hidden">
        <Button size="lg" className="w-full shadow-[var(--shadow-lift)]" onClick={() => setScan(true)} icon={<ScanBarcode className="size-5" />}>Escanear producto</Button>
      </div>

      <Scanner open={scan} onClose={() => setScan(false)} onResult={onScan} title="Escanear producto" continuousKey="inventario"
        continuousHint="Reponer rápido: cada escaneo suma 1 a ese producto. Los códigos que no estén quedan en una lista para añadirlos." />
      {isAdmin && <AlertRules open={rules} onClose={() => setRules(false)} />}
    </>
  );
}
