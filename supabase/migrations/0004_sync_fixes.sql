-- Un producto nuevo empieza en 0: su cantidad inicial llega como movimiento de inventario
-- (así queda registrado quién la puso y no se pierde al sincronizar desde varios dispositivos).
create or replace function public.products_initial_quantity() returns trigger
language plpgsql set search_path = '' as $$
begin
  if coalesce(current_setting('stockpos.stock_write', true), '') <> '1' then
    new.data := jsonb_set(new.data, '{quantity}', '0'::jsonb);
  end if;
  return new;
end $$;
drop trigger if exists initial_quantity on public.products;
create trigger initial_quantity before insert on public.products
  for each row execute function public.products_initial_quantity();
revoke execute on function public.products_initial_quantity() from public, anon, authenticated;

-- El admin verificado puede guardar perfiles (la app sincroniza con insert/update).
drop policy if exists profiles_admin_insert on public.profiles;
create policy profiles_admin_insert on public.profiles for insert to authenticated with check (private.admin_ok());
