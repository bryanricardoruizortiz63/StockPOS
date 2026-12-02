-- Las funciones de seguridad viven en un esquema que la API no expone.
create schema if not exists private;
grant usage on schema private to authenticated;

alter function public.me_profile() set schema private;
alter function public.admin_ok() set schema private;
alter function public.in_my_store(text) set schema private;
alter function public.me_active() set schema private;
alter function public.is_me(text) set schema private;
alter function public.apply_stock(text, int) set schema private;

create or replace function private.admin_ok() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select kind = 'admin' from private.me_profile()), false)
     and coalesce((select auth.jwt()->>'aal'), '') = 'aal2'
$$;

create or replace function private.in_my_store(s text) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.admin_ok()
      or coalesce(s = any(array(select jsonb_array_elements_text((private.me_profile()).data->'storeIds'))), false)
$$;

create or replace function private.is_me(u text) returns boolean
language sql stable set search_path = '' as $$
  select u is not null and u = (select auth.uid())::text and private.me_active()
$$;

create or replace function public.sales_apply_stock() returns trigger
language plpgsql security definer set search_path = '' as $$
declare it jsonb;
begin
  if coalesce(new.data->>'status', 'completed') = 'completed' then
    for it in select * from jsonb_array_elements(coalesce(new.data->'items', '[]'::jsonb)) loop
      perform private.apply_stock(it->>'productId', -((it->>'qty')::int));
    end loop;
  end if;
  return new;
end $$;

create or replace function public.moves_apply_stock() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.apply_stock(new.data->>'productId', (new.data->>'delta')::int);
  return new;
end $$;

-- Las funciones de trigger no se llaman por la API.
revoke execute on function public.sales_apply_stock(), public.moves_apply_stock(),
  public.products_keep_quantity(), public.block_change(), public.touch_updated_at()
  from public, anon, authenticated;
