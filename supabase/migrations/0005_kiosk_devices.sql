-- Tabletas autorizadas como reloj de ponche. Se registran una vez (admin) y luego piden
-- el QR al servidor firmando con una llave que nunca sale de la tableta.
create table if not exists public.kiosk_devices (
  id text primary key,
  store_id text,
  user_id text,                 -- admin que la autorizó
  kind text,
  data jsonb not null default '{}'::jsonb,   -- { name, publicKey, createdAt, revoked, lastSeen }
  updated_at timestamptz not null default clock_timestamp(),
  deleted boolean not null default false
);
create index if not exists kiosk_devices_updated_at on public.kiosk_devices (updated_at);
alter table public.kiosk_devices enable row level security;
drop trigger if exists touch on public.kiosk_devices;
create trigger touch before insert or update on public.kiosk_devices for each row execute function public.touch_updated_at();

-- Solo el admin verificado las ve y las revoca; las crea la función `kiosk`.
create policy kiosk_read on public.kiosk_devices for select to authenticated using (private.admin_ok());
create policy kiosk_update on public.kiosk_devices for update to authenticated using (private.admin_ok()) with check (private.admin_ok());
