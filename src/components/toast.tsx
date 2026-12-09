import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { CircleAlert, CircleCheck } from 'lucide-react';
import { clsx } from '../lib/util';

export interface ToastAction { label: string; run: () => void }
interface Toast { id: number; tone: 'good' | 'bad'; text: string; action?: ToastAction }
const Ctx = createContext<(text: string, tone?: 'good' | 'bad', action?: ToastAction) => void>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const close = useCallback((id: number) => setItems((xs) => xs.filter((x) => x.id !== id)), []);
  const push = useCallback((text: string, tone: 'good' | 'bad' = 'good', action?: ToastAction) => {
    const id = Date.now() + Math.random();
    setItems((xs) => [...xs, { id, tone, text, action }]);
    // Con "Deshacer" se deja más tiempo para alcanzar a tocarlo.
    setTimeout(() => close(id), action ? 8000 : tone === 'bad' ? 6000 : 3500);
  }, [close]);
  return (
    <Ctx.Provider value={push}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-24 z-50 flex flex-col items-center gap-2 px-4 lg:bottom-6">
        {items.map((t) => (
          <div key={t.id} className={clsx('pop pointer-events-auto flex max-w-md items-center gap-2.5 rounded-xl px-4 py-3 text-sm font-semibold shadow-[var(--shadow-lift)]',
            t.tone === 'good' ? 'bg-adoquin text-on-adoquin' : 'bg-bad text-white')}>
            {t.tone === 'good' ? <CircleCheck className="size-5 shrink-0" /> : <CircleAlert className="size-5 shrink-0" />}
            <span className="min-w-0 flex-1">{t.text}</span>
            {t.action && (
              <button onClick={() => { close(t.id); t.action!.run(); }} className="-my-1 ml-1 shrink-0 rounded-lg px-2.5 py-1.5 font-bold text-facade underline-offset-2 hover:underline">
                {t.action.label}
              </button>
            )}
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}
export const useToast = () => useContext(Ctx);

/** Mensaje legible de cualquier error. */
export const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
