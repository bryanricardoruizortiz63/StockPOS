import { createClient } from '@supabase/supabase-js';
import { PROJECT_REF, SUPABASE_KEY, SUPABASE_URL } from './config';

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, storageKey: `stockpos-auth-${PROJECT_REF}` },
});

export class CloudError extends Error {
  constructor(message: string, public status?: number) { super(message); }
}

/** Llama una función del servidor y devuelve su JSON, con el mensaje de error en español. */
export async function callFn<T>(name: string, body?: unknown, method: 'POST' | 'GET' = 'POST', query = ''): Promise<T> {
  const { data: s } = await supabase.auth.getSession();
  const res = await fetch(`${SUPABASE_URL}/functions/v1/${name}${query}`, {
    method,
    headers: {
      apikey: SUPABASE_KEY,
      'Content-Type': 'application/json',
      ...(s.session ? { Authorization: `Bearer ${s.session.access_token}` } : {}),
    },
    body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
  }).catch(() => { throw new CloudError('Sin conexión. Revisa el internet e intenta de nuevo.'); });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new CloudError(json.error || 'El servidor no respondió.', res.status);
  return json as T;
}

export interface License { ok: boolean; status: 'trial' | 'active' | 'suspended'; trialEndsAt: string | null; message: string | null }

export async function licenseStatus(): Promise<License | null> {
  const { data, error } = await supabase.rpc('license_status');
  return error ? null : (data as License);
}
