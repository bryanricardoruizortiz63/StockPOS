/** Conexión con Supabase. La llave publicable es pública por diseño; la seguridad la dan las reglas por fila. */
export const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined) || 'https://dtvokxqjkswguqocvccz.supabase.co';
export const SUPABASE_KEY = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) || 'sb_publishable_vr4-lboGeiAq-FYzRv1dxA_2uY4FKtN';

/** Modo nube (Supabase). Las pruebas automáticas y VITE_LOCAL_ONLY=1 usan solo el dispositivo. */
export const CLOUD = import.meta.env.MODE !== 'test' && import.meta.env.VITE_LOCAL_ONLY !== '1';

export const PROJECT_REF = new URL(SUPABASE_URL).hostname.split('.')[0];
