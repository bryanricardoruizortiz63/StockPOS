import { Home } from 'lucide-react';
import { db } from '../lib/db';
import { useActive } from '../lib/session';
import { homeFor, navItemsFor } from './Shell';
import { Panel, Select } from './ui';
import { useToast } from './toast';

/** Preferencias › Al abrir la app: con qué pantalla empieza. */
export function HomePrefPanel() {
  const { user, isAdmin } = useActive();
  const toast = useToast();
  const items = navItemsFor(isAdmin);
  async function set(to: string) {
    await db.users.update(user.id, { prefs: { ...user.prefs, home: to } });
    toast(`La app abrirá en ${items.find((i) => i.to === to)?.label ?? 'esa pantalla'}`);
  }
  return (
    <Panel title="Al abrir la app" className="mt-6">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
        <div className="flex items-start gap-3">
          <Home className="mt-0.5 size-5 shrink-0 text-ink-3" />
          <div>
            <p className="font-semibold">Pantalla de inicio</p>
            <p className="text-sm text-ink-2">La primera que ves al abrir StockPOS.</p>
          </div>
        </div>
        <Select aria-label="Pantalla de inicio" value={homeFor(user)} onChange={(e) => void set(e.target.value)} className="w-auto min-w-48">
          {items.map((i) => <option key={i.to} value={i.to}>{i.label}</option>)}
        </Select>
      </div>
    </Panel>
  );
}
