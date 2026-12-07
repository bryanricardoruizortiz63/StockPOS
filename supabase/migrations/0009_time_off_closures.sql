-- Tiempo libre (citas, días personales, enfermedad) y días festivos / cierres.
do $$
declare t text;
begin
  foreach t in array array['time_off', 'closures'] loop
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
    execute format('drop trigger if exists touch on public.%I', t);
    execute format('create trigger touch before insert or update on public.%I for each row execute function public.touch_updated_at()', t);
  end loop;
end $$;

-- Reglas de las solicitudes: el empleado crea la suya (pendiente) y solo puede cancelarla mientras esté pendiente;
-- el admin verificado la aprueba o rechaza una vez. Lo que pidió el empleado no se puede cambiar después.
create or replace function public.time_off_check() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if length(coalesce(new.data->>'photo', '')) > 2000000 then raise exception 'La foto es demasiado grande' using errcode = '22023'; end if;
    new.kind := 'pending';
    new.data := (new.data - 'decidedAt' - 'decidedBy' - 'decisionNote' - 'paid' - 'paidHours')
      || jsonb_build_object('status', 'pending', 'employeeId', new.user_id, 'storeId', new.store_id);
    return new;
  end if;
  if old.kind <> 'pending' then raise exception 'Esta solicitud ya fue decidida' using errcode = '42501'; end if;
  new.user_id := old.user_id; new.store_id := old.store_id; new.deleted := old.deleted;
  if current_user = 'authenticated' and not private.admin_ok() then
    if new.data->>'status' <> 'cancelled' then raise exception 'Solo el administrador decide la solicitud' using errcode = '42501'; end if;
    new.kind := 'cancelled';
    new.data := old.data || jsonb_build_object('status', 'cancelled');
    return new;
  end if;
  if new.data->>'status' not in ('approved', 'rejected') then raise exception 'Estado inválido' using errcode = '42501'; end if;
  new.kind := new.data->>'status';
  new.data := old.data || jsonb_build_object(
    'status', new.data->>'status',
    'decisionNote', new.data->'decisionNote',
    'paid', coalesce((new.data->>'paid')::boolean, false) and new.data->>'status' = 'approved',
    'paidHours', case when new.data->>'status' = 'approved' and coalesce((new.data->>'paid')::boolean, false) then new.data->'paidHours' end,
    'decidedAt', (extract(epoch from now()) * 1000)::bigint,
    'decidedBy', (select auth.uid())::text);
  return new;
end $$;
revoke execute on function public.time_off_check() from public, anon, authenticated;
drop trigger if exists check_time_off on public.time_off;
create trigger check_time_off before insert or update on public.time_off
  for each row execute function public.time_off_check();

create policy time_off_read on public.time_off for select to authenticated
  using (private.is_me(user_id) or private.admin_ok());
create policy time_off_insert on public.time_off for insert to authenticated
  with check (private.is_me(user_id) and private.in_my_store(store_id));
create policy time_off_update on public.time_off for update to authenticated
  using (private.is_me(user_id) or private.admin_ok()) with check (private.is_me(user_id) or private.admin_ok());

-- Cierres: todos los de la tienda los ven (store_id vacío = todas las tiendas); solo el admin los crea o cambia.
create policy closures_read on public.closures for select to authenticated
  using (private.me_active() and (store_id is null or private.in_my_store(store_id)));
create policy closures_admin on public.closures for all to authenticated
  using (private.admin_ok()) with check (private.admin_ok());
