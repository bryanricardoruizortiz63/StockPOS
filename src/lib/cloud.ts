import { createClient } from '@supabase/supabase-js';
import { PROJECT_REF, SUPABASE_KEY, SUPABASE_URL } from './config';
import { reportError } from './errorlog';

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, storageKey: `stockpos-auth-${PROJECT_REF}` },
});

export class CloudError extends Error {
  constructor(message: string, public status?: number) { super(message); }
}

/** Llama una función del servidor y devuelve su JSON, con el mensaje de error en español. */
export async function callFn<T>(name: string, body?: unknown, method: 'POST' | 'GET' = 'POST', query = ''): Promise<T> {
  const send = (token?: string) => fetch(`${SUPABASE_URL}/functions/v1/${name}${query}`, {
    method,
    headers: {
      apikey: SUPABASE_KEY,
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
  }).catch(() => { throw new CloudError('Sin conexión. Revisa el internet e intenta de nuevo.'); });
  const { data: s } = await supabase.auth.getSession();
  let res = await send(s.session?.access_token);
  // La sesión venció o se renovó en otro lado: renovarla una vez y reintentar.
  if (res.status === 401 && s.session) {
    const { data: r } = await supabase.auth.refreshSession();
    if (!r.session) throw new CloudError('Tu sesión se cerró; vuelve a entrar.', 401);
    res = await send(r.session.access_token);
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && /sesi[oó]n|jwt|token/i.test(json.error ?? 'jwt')) throw new CloudError('Tu sesión se cerró; vuelve a entrar.', 401);
    if (res.status >= 500) reportError('servidor', `${name} respondió ${res.status}: ${json.error ?? 'sin mensaje'}`);
    throw new CloudError(json.error || 'El servidor no respondió.', res.status);
  }
  return json as T;
}

export interface License { ok: boolean; status: 'trial' | 'active' | 'suspended'; trialEndsAt: string | null; message: string | null }

export async function licenseStatus(): Promise<License | null> {
  const { data, error } = await supabase.rpc('license_status');
  return error ? null : (data as License);
}
