-- Para abrir un turno de caja, el empleado tiene que haber ponchado su entrada
-- (y no estar en break). El admin verificado queda exento.
create or replace function private.punched_in(u text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select kind in ('in', 'break-end') from public.punches
                   where user_id = u order by seq desc limit 1), false)
$$;
grant execute on function private.punched_in(text) to authenticated;

drop policy if exists shifts_insert on public.shifts;
create policy shifts_insert on public.shifts for insert to authenticated
  with check (private.admin_ok() or (private.is_me(user_id) and private.in_my_store(store_id) and private.punched_in(user_id)));
