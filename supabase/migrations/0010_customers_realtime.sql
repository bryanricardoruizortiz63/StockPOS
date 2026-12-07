-- Clientes registrados en la caja y sincronización instantánea (Realtime).

create table if not exists public.customers (
  id text primary key,
  store_id text,
  user_id text,
  kind text,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default clock_timestamp(),
  deleted boolean not null default false
);
create index if not exists customers_updated_at on public.customers (updated_at);
create index if not exists customers_store_id on public.customers (store_id);
-- Un teléfono por tienda (los borrados no cuentan, así el cliente se puede volver a registrar).
create unique index if not exists customers_store_phone on public.customers (store_id, (data->>'phone')) where not deleted;
alter table public.customers enable row level security;
drop trigger if exists touch on public.customers;
create trigger touch before insert or update on public.customers for each row execute function public.touch_updated_at();

-- Reglas: teléfono de 10 dígitos y nombre obligatorio. El empleado solo registra; el admin edita y borra.
-- Al borrar (a petición del cliente) se eliminan sus datos personales.
create or replace function public.customers_check() returns trigger
language plpgsql set search_path = '' as $$
declare ph text := regexp_replace(coalesce(new.data->>'phone', ''), '\D', '', 'g');
begin
  if tg_op = 'UPDATE' and new.deleted and not old.deleted then
    new.data := jsonb_build_object('id', old.id, 'storeId', old.store_id, 'erased', true);
    new.kind := 'erased';
    return new;
  end if;
  if length(ph) = 11 and left(ph, 1) = '1' then ph := substr(ph, 2); end if;
  if length(ph) <> 10 then raise exception 'El teléfono debe tener 10 dígitos' using errcode = '22023'; end if;
  if length(trim(coalesce(new.data->>'firstName', ''))) = 0 then raise exception 'Falta el nombre del cliente' using errcode = '22023'; end if;
  if length(new.data::text) > 4000 then raise exception 'Datos del cliente demasiado largos' using errcode = '22023'; end if;
  new.data := new.data || jsonb_build_object('phone', ph, 'storeId', new.store_id);
  if tg_op = 'INSERT' then
    if current_user = 'authenticated' and not private.admin_ok() then
      new.user_id := (select auth.uid())::text;
      new.data := new.data || jsonb_build_object('createdBy', new.user_id);
    end if;
  else
    new.store_id := old.store_id; new.user_id := old.user_id;
    new.data := new.data || jsonb_build_object('createdBy', old.data->'createdBy', 'createdAt', old.data->'createdAt');
  end if;
  new.kind := case when coalesce((new.data->>'promoOptIn')::boolean, false) and not coalesce((new.data->>'doNotContact')::boolean, false) then 'promo' else 'no_promo' end;
  return new;
end $$;
revoke execute on function public.customers_check() from public, anon, authenticated;
drop trigger if exists check_customer on public.customers;
create trigger check_customer before insert or update on public.customers
  for each row execute function public.customers_check();

-- El admin ve y maneja la lista; el empleado solo registra clientes en su tienda.
create policy customers_admin on public.customers for all to authenticated
  using (private.admin_ok()) with check (private.admin_ok());
create policy customers_insert on public.customers for insert to authenticated
  with check (private.me_active() and private.in_my_store(store_id));

-- Búsqueda en la caja: el empleado solo obtiene el cliente del teléfono exacto, nunca la lista.
create or replace function public.find_customer(p_store text, p_phone text)
returns table (id text, first_name text, last_name text, promo_opt_in boolean)
language plpgsql stable security definer set search_path = '' as $$
declare ph text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
begin
  if length(ph) = 11 and left(ph, 1) = '1' then ph := substr(ph, 2); end if;
  if length(ph) <> 10 or not private.me_active() or not private.in_my_store(p_store) then return; end if;
  return query
    select c.id, c.data->>'firstName', c.data->>'lastName', coalesce((c.data->>'promoOptIn')::boolean, false)
    from public.customers c
    where c.store_id = p_store and c.data->>'phone' = ph and not c.deleted
    limit 1;
end $$;
revoke execute on function public.find_customer(text, text) from public, anon;
grant execute on function public.find_customer(text, text) to authenticated;

-- Realtime: el servidor avisa a cada dispositivo en cuanto cambia algo que puede ver (respeta RLS).
do $$
declare t text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  foreach t in array array['stores','store_secrets','profiles','deductions','settings','products','stock_moves','shifts',
    'payments','sales','punches','schedules','bonuses','pay_stubs','cert_requests','docs','outbox','kiosk_devices',
    'punch_corrections','time_off','closures','notices','customers'] loop
    if to_regclass('public.' || t) is not null and not exists (
      select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
