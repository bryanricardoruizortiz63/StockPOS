-- El empleado solo cambia categoría, foto y precio de mercado de un producto existente.
create or replace function public.products_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare photo text := new.data->>'photo';
begin
  if photo is not null and (photo !~ '^data:image/(png|jpeg|webp|gif);base64,' or length(photo) > 1500000) then
    raise exception 'La foto del producto no es válida' using errcode = '22023';
  end if;
  if new.data->>'salePrice' is not null and not ((new.data->>'salePrice') ~ '^[0-9]+$' and (new.data->>'salePrice')::bigint between 1 and 100000000) then
    raise exception 'Precio de venta inválido' using errcode = '22023';
  end if;
  if tg_op = 'UPDATE' and private.client_call() and not private.admin_ok() then
    -- El empleado solo cambia categoría, foto, precio de mercado y la fecha; lo demás se queda como estaba.
    new.data := old.data || (select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) from jsonb_each(new.data) e(k, v)
                             where k in ('category', 'photo', 'marketPrice', 'updatedAt'));
    new.store_id := old.store_id; new.deleted := old.deleted;
  end if;
  return new;
end $$;
revoke execute on function public.products_guard() from public, anon, authenticated;
