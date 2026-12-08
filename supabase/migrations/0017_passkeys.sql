-- Entrar con Face ID / huella (passkeys / WebAuthn).
-- La biometría nunca sale del teléfono: aquí solo se guarda la llave PÚBLICA de cada equipo.
-- Solo la función `passkey` (con la llave de servicio) lee o escribe estas tablas; la app no
-- tiene acceso directo (RLS sin políticas, como server_secrets).

create table if not exists public.passkeys (
  id text primary key,                         -- id de la credencial (base64url)
  user_id uuid not null references auth.users (id) on delete cascade,
  rp_id text not null,                         -- dominio donde se registró (github.io, etc.)
  public_key text not null,                    -- SPKI en base64
  alg integer not null,                        -- -7 (ES256) o -257 (RS256)
  sign_count bigint not null default 0,
  label text not null default '',
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
create index if not exists passkeys_user on public.passkeys (user_id);
alter table public.passkeys enable row level security;
revoke all on public.passkeys from public, anon, authenticated;

-- Retos de un solo uso (vencen a los 2 minutos).
create table if not exists public.passkey_challenges (
  id uuid primary key default gen_random_uuid(),
  challenge text not null,
  kind text not null check (kind in ('register', 'login')),
  user_id uuid references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
create index if not exists passkey_challenges_created on public.passkey_challenges (created_at);
alter table public.passkey_challenges enable row level security;
revoke all on public.passkey_challenges from public, anon, authenticated;
