-- Solicitudes de corrección de ponche. El ponche original NUNCA cambia (sigue firmado y encadenado);
-- la corrección aprobada es la hora que usa la nómina. Una vez decidida, no se puede modificar.
create table if not exists public.punch_corrections (
  id text primary key,
  store_id text,
  user_id text,                 -- empleado que la pide
  kind text,                    -- 'pending' | 'approved' | 'rejected'
  data jsonb not null default '{}'::jsonb,   -- { punchId, employeeId, storeId, originalAt, originalType, requestedAt, reason, status, createdAt, decidedAt, decidedBy, decisionNote }
  updated_at timestamptz not null default clock_timestamp(),
  deleted boolean not null default false
);
create index if not exists punch_corrections_updated_at on public.punch_corrections (updated_at);
alter table public.punch_corrections enable row level security;
create trigger touch before insert or update on public.punch_corrections for each row execute function public.touch_updated_at();

-- Reglas del lado del servidor: el ponche es del empleado, tiene como máximo 30 días,
-- la nueva hora no es futura ni de hace más de 30 días, y solo hay una solicitud pendiente por ponche.
create or replace function public.punch_corrections_check() returns trigger
language plpgsql security definer set search_path = '' as $$
declare p public.punches; req timestamptz;
begin
  if tg_op = 'INSERT' then
    select * into p from public.punches where id = new.data->>'punchId';
    if p.id is null or p.user_id <> new.user_id then raise exception 'Ponche no encontrado' using errcode = '42501'; end if;
    if to_timestamp((p.data->>'at')::double precision / 1000) < now() - interval '30 days' then
      raise exception 'Solo se pueden corregir ponches de los últimos 30 días' using errcode = '42501';
    end if;
    req := to_timestamp((new.data->>'requestedAt')::double precision / 1000);
    if req > now() + interval '5 minutes' or req < now() - interval '31 days' then
      raise exception 'La hora pedida no es válida' using errcode = '42501';
    end if;
    if exists (select 1 from public.punch_corrections where data->>'punchId' = new.data->>'punchId' and kind = 'pending') then
      raise exception 'Ya hay una solicitud pendiente para ese ponche' using errcode = '42501';
    end if;
    new.kind := 'pending';
    new.data := new.data || jsonb_build_object('status', 'pending', 'originalAt', (p.data->>'at')::double precision, 'originalType', p.data->>'type');
  elsif tg_op = 'UPDATE' then
    if old.kind <> 'pending' then raise exception 'Esta solicitud ya fue decidida' using errcode = '42501'; end if;
    if new.data->>'status' not in ('approved', 'rejected') then raise exception 'Estado inválido' using errcode = '42501'; end if;
    new.kind := new.data->>'status';
    -- La hora pedida y el ponche no se pueden cambiar al decidir.
    new.data := new.data || jsonb_build_object('requestedAt', old.data->'requestedAt', 'punchId', old.data->'punchId',
      'originalAt', old.data->'originalAt', 'decidedAt', (extract(epoch from now()) * 1000)::bigint, 'decidedBy', (select auth.uid())::text);
  end if;
  return new;
end $$;
revoke execute on function public.punch_corrections_check() from public, anon, authenticated;
create trigger check_correction before insert or update on public.punch_corrections
  for each row execute function public.punch_corrections_check();

create policy corrections_read on public.punch_corrections for select to authenticated
  using (private.is_me(user_id) or private.admin_ok());
create policy corrections_insert on public.punch_corrections for insert to authenticated
  with check (private.is_me(user_id) and private.in_my_store(store_id));
create policy corrections_decide on public.punch_corrections for update to authenticated
  using (private.admin_ok()) with check (private.admin_ok());
