-- StockPOS · esquema en Supabase.
-- Cada tabla sincronizada guarda el documento de la app en `data` (jsonb) y expone
-- en columnas lo que necesita la seguridad por fila: tienda, usuario y tipo.
-- La app trabaja local (IndexedDB) y sincroniza por `updated_at`.

create extension if not exists pgcrypto;

-- ---------- Tablas ----------
do $$
declare t text;
begin
  foreach t in array array[
    'stores','profiles','products','stock_moves','sales','payments','shifts','punches',
    'schedules','deductions','bonuses','pay_stubs','cert_requests','docs','outbox','notices','settings'
  ] loop
    execute format($f$
      create table if not exists public.%I (
        id text primary key,
        store_id text,
        user_id text,
        kind text,
        data jsonb not null default '{}'::jsonb,
        updated_at timestamptz not null default clock_timestamp(),
        deleted boolean not null default false
      )$f$, t);
    execute format('create index if not exists %I on public.%I (updated_at)', t || '_updated_at', t);
    execute format('create index if not exists %I on public.%I (store_id)', t || '_store_id', t);
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

alter table public.punches add column if not exists seq bigint unique;
alter table public.punches add column if not exists hash text unique;

-- Secretos: solo el admin (y las funciones del servidor) los leen.
create table if not exists public.store_secrets (
  id text primary key,                -- = store id
  store_id text,
  user_id text,
  kind text,
  data jsonb not null default '{}'::jsonb,   -- { punchSecret }
  updated_at timestamptz not null default clock_timestamp(),
  deleted boolean not null default false
);
create index if not exists store_secrets_updated_at on public.store_secrets (updated_at);
alter table public.store_secrets enable row level security;

-- Llave privada de firma: ninguna política, solo la service role (funciones) la lee.
create table if not exists public.server_secrets (
  key text primary key,
  value jsonb not null
);
alter table public.server_secrets enable row level security;

-- ---------- updated_at ----------
create or replace function public.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := clock_timestamp();
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array[
    'stores','profiles','products','stock_moves','sales','payments','shifts','punches',
    'schedules','deductions','bonuses','pay_stubs','cert_requests','docs','outbox','notices','settings','store_secrets'
  ] loop
    execute format('drop trigger if exists touch on public.%I', t);
    execute format('create trigger touch before insert or update on public.%I for each row execute function public.touch_updated_at()', t);
  end loop;
end $$;

-- ---------- Quién soy ----------
create or replace function public.me_profile() returns public.profiles
language sql stable security definer set search_path = '' as $$
  select * from public.profiles where id = (select auth.uid())::text and not deleted
    and coalesce((data->>'active')::boolean, true)
$$;

-- Admin con MFA del día cumplido en esta sesión (aal2).
create or replace function public.admin_ok() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select kind = 'admin' from public.me_profile()), false)
     and coalesce((select auth.jwt()->>'aal'), '') = 'aal2'
$$;

create or replace function public.in_my_store(s text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.admin_ok()
      or coalesce(s = any(array(select jsonb_array_elements_text((public.me_profile()).data->'storeIds'))), false)
$$;

create or replace function public.me_active() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = (select auth.uid())::text and not deleted
    and coalesce((data->>'active')::boolean, true))
$$;

create or replace function public.is_me(u text) returns boolean
language sql stable set search_path = '' as $$
  select u is not null and u = (select auth.uid())::text and public.me_active()
$$;

revoke execute on function public.me_profile, public.admin_ok, public.in_my_store, public.is_me, public.me_active from public, anon;
grant execute on function public.me_profile, public.admin_ok, public.in_my_store, public.is_me, public.me_active to authenticated;

-- ---------- Inventario: la cantidad la controla el servidor ----------
-- Los clientes no pueden sobrescribir `quantity`; cambia solo por ventas y movimientos.
create or replace function public.products_keep_quantity() returns trigger
language plpgsql set search_path = '' as $$
begin
  if coalesce(current_setting('stockpos.stock_write', true), '') <> '1' then
    new.data := jsonb_set(new.data, '{quantity}', coalesce(old.data->'quantity', '0'::jsonb));
  end if;
  return new;
end $$;
drop trigger if exists keep_quantity on public.products;
create trigger keep_quantity before update on public.products
  for each row execute function public.products_keep_quantity();

create or replace function public.apply_stock(p_product text, p_delta int) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform set_config('stockpos.stock_write', '1', true);
  update public.products
     set data = jsonb_set(data, '{quantity}', to_jsonb(coalesce((data->>'quantity')::int, 0) + p_delta))
   where id = p_product;
  perform set_config('stockpos.stock_write', '', true);
end $$;
revoke execute on function public.apply_stock from public, anon, authenticated;

create or replace function public.sales_apply_stock() returns trigger
language plpgsql security definer set search_path = '' as $$
declare it jsonb;
begin
  if coalesce(new.data->>'status', 'completed') = 'completed' then
    for it in select * from jsonb_array_elements(coalesce(new.data->'items', '[]'::jsonb)) loop
      perform public.apply_stock(it->>'productId', -((it->>'qty')::int));
    end loop;
  end if;
  return new;
end $$;
drop trigger if exists apply_stock on public.sales;
create trigger apply_stock after insert on public.sales
  for each row execute function public.sales_apply_stock();

create or replace function public.moves_apply_stock() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.apply_stock(new.data->>'productId', (new.data->>'delta')::int);
  return new;
end $$;
drop trigger if exists apply_stock on public.stock_moves;
create trigger apply_stock after insert on public.stock_moves
  for each row execute function public.moves_apply_stock();

-- Ventas y movimientos no se editan ni se borran (solo el admin anula ventas).
create or replace function public.block_change() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'Este registro no se puede modificar' using errcode = '42501';
end $$;
drop trigger if exists immutable on public.stock_moves;
create trigger immutable before update or delete on public.stock_moves
  for each row execute function public.block_change();
drop trigger if exists immutable on public.punches;
create trigger immutable before update or delete on public.punches
  for each row execute function public.block_change();
drop trigger if exists immutable on public.docs;
create trigger immutable before update or delete on public.docs
  for each row execute function public.block_change();

-- ---------- Políticas ----------
-- stores
create policy stores_read on public.stores for select to authenticated using (public.in_my_store(id));
create policy stores_admin on public.stores for all to authenticated using (public.admin_ok()) with check (public.admin_ok());
-- store_secrets
create policy secrets_admin on public.store_secrets for all to authenticated using (public.admin_ok()) with check (public.admin_ok());
-- profiles (los crea la función `users`)
create policy profiles_read on public.profiles for select to authenticated using (id = (select auth.uid())::text or public.admin_ok());
create policy profiles_admin_update on public.profiles for update to authenticated using (public.admin_ok()) with check (public.admin_ok());
-- products
create policy products_read on public.products for select to authenticated using (public.in_my_store(store_id));
create policy products_insert on public.products for insert to authenticated with check (public.in_my_store(store_id));
create policy products_update on public.products for update to authenticated
  using (public.in_my_store(store_id)) with check (public.in_my_store(store_id) and (not deleted or public.admin_ok()));
-- stock_moves (auditoría: quién movió inventario)
create policy moves_read on public.stock_moves for select to authenticated using (public.in_my_store(store_id));
create policy moves_insert on public.stock_moves for insert to authenticated with check (public.in_my_store(store_id) and public.is_me(user_id));
-- sales
create policy sales_read on public.sales for select to authenticated using (public.is_me(user_id) or public.admin_ok());
create policy sales_insert on public.sales for insert to authenticated with check (public.is_me(user_id) and public.in_my_store(store_id));
create policy sales_admin on public.sales for update to authenticated using (public.admin_ok()) with check (public.admin_ok());
-- payments
create policy payments_all on public.payments for all to authenticated using (public.in_my_store(store_id)) with check (public.in_my_store(store_id));
-- shifts
create policy shifts_read on public.shifts for select to authenticated using (public.is_me(user_id) or public.admin_ok());
create policy shifts_insert on public.shifts for insert to authenticated with check (public.is_me(user_id) and public.in_my_store(store_id));
create policy shifts_update on public.shifts for update to authenticated using (public.is_me(user_id) or public.admin_ok()) with check (public.is_me(user_id) or public.admin_ok());
-- punches (los inserta solo la función `punch`)
create policy punches_read on public.punches for select to authenticated using (public.is_me(user_id) or public.admin_ok());
-- schedules, bonuses, pay_stubs
create policy schedules_read on public.schedules for select to authenticated using (public.is_me(user_id) or public.admin_ok());
create policy schedules_admin on public.schedules for all to authenticated using (public.admin_ok()) with check (public.admin_ok());
create policy bonuses_read on public.bonuses for select to authenticated using (public.is_me(user_id) or public.admin_ok());
create policy bonuses_admin on public.bonuses for all to authenticated using (public.admin_ok()) with check (public.admin_ok());
create policy stubs_read on public.pay_stubs for select to authenticated using (public.is_me(user_id) or public.admin_ok());
create policy stubs_admin on public.pay_stubs for all to authenticated using (public.admin_ok()) with check (public.admin_ok());
-- deductions, settings
create policy deductions_read on public.deductions for select to authenticated using (true);
create policy deductions_admin on public.deductions for all to authenticated using (public.admin_ok()) with check (public.admin_ok());
create policy settings_read on public.settings for select to authenticated using (true);
create policy settings_admin on public.settings for all to authenticated using (public.admin_ok()) with check (public.admin_ok());
-- cert_requests
create policy certs_read on public.cert_requests for select to authenticated using (public.is_me(user_id) or public.admin_ok());
create policy certs_insert on public.cert_requests for insert to authenticated with check (public.is_me(user_id));
create policy certs_admin on public.cert_requests for update to authenticated using (public.admin_ok()) with check (public.admin_ok());
-- docs (los inserta solo la función `sign`)
create policy docs_read on public.docs for select to authenticated using (public.is_me(user_id) or public.admin_ok());
-- outbox
create policy outbox_insert on public.outbox for insert to authenticated with check (public.me_active());
create policy outbox_admin on public.outbox for all to authenticated using (public.admin_ok()) with check (public.admin_ok());
-- notices: kind = 'admin' (para administradores) o 'employee' (para user_id)
create policy notices_read on public.notices for select to authenticated using ((kind = 'admin' and public.admin_ok()) or public.is_me(user_id));
create policy notices_insert on public.notices for insert to authenticated with check (public.me_active());
create policy notices_update on public.notices for update to authenticated
  using ((kind = 'admin' and public.admin_ok()) or public.is_me(user_id))
  with check ((kind = 'admin' and public.admin_ok()) or public.is_me(user_id));

-- ¿Ya existe un administrador? (para la pantalla de configuración inicial)
create or replace function public.needs_setup() returns boolean
language sql stable security definer set search_path = '' as $$
  select not exists (select 1 from public.profiles where kind = 'admin' and not deleted)
$$;
grant execute on function public.needs_setup to anon, authenticated;
