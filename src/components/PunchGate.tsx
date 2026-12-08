import type { ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Link, useLocation } from 'react-router-dom';
import { Coffee, LogIn } from 'lucide-react';
import { useActive } from '../lib/session';
import { lastPunch, workStateOf } from '../lib/timeclock';
import { fmtTime } from '../lib/util';
import { BackLink, Button } from './ui';

/** Lo que un empleado puede abrir sin haber ponchado. */
const OPEN = ['/ponchar', '/horario', '/documentos', '/avisos', '/verificar', '/preferencias', '/mas'];

/**
 * Un empleado no puede cobrar, abrir ni cuadrar caja ni tocar inventario
 * hasta ponchar su entrada (ni mientras está en break). El administrador no tiene esta regla.
 */
export function PunchGate({ children }: { children: ReactNode }) {
  const { user, isAdmin } = useActive();
  const loc = useLocation();
  const last = useLiveQuery(async () => (await lastPunch(user.id)) ?? null, [user.id]);
  if (isAdmin || OPEN.some((p) => loc.pathname.startsWith(p))) return <>{children}</>;
  if (last === undefined) return null;
  const state = workStateOf(last);
  if (state === 'in') return <>{children}</>;
  const onBreak = state === 'break';
  return (
    <>
    {loc.pathname !== '/' && <BackLink />}
    <div className="mx-auto flex max-w-md flex-col items-center px-4 pt-16 text-center">
      <div className="grid size-16 place-items-center rounded-2xl bg-facade-wash text-facade-deep">
        {onBreak ? <Coffee className="size-8" /> : <LogIn className="size-8" />}
      </div>
      <h1 className="mt-5 text-2xl font-bold">{onBreak ? 'Estás en break' : 'Poncha tu entrada para empezar'}</h1>
      <p className="mt-2 text-ink-2">
        {onBreak
          ? `Saliste a las ${fmtTime(last!.at)}. Poncha el regreso de break para volver a cobrar.`
          : 'Para cobrar, abrir o cuadrar la caja y trabajar con el inventario, primero tienes que ponchar.'}
      </p>
      <Link to="/ponchar" className="mt-6"><Button size="lg">{onBreak ? 'Ponchar regreso de break' : 'Ponchar entrada'}</Button></Link>
    </div>
    </>
  );
}
