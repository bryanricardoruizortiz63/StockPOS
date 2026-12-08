-- Arreglo: la app guarda ATH Móvil como 'athmovil' (PayMethod), no 'ath'.
-- La migración 0012 solo aceptaba 'ath', así que el servidor rechazaba toda venta con ATH Móvil
-- y el cuadre del turno no sumaba las ventas de ATH.

create or replace function public.sales_check() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  d jsonb := new.data;
  it jsonb;
  n int := 0;
  qty bigint; price bigint;
  sub bigint := 0;
  rate numeric;
  ivu bigint;
  created bigint;
  sh record;
  ref text;
begin
  if not private.client_call() then return new; end if;

  if d->>'id' is distinct from new.id or d->>'storeId' is distinct from new.store_id or d->>'employeeId' is distinct from new.user_id then
    raise exception 'Venta inconsistente' using errcode = '22023';
  end if;
  if coalesce(d->>'status', '') <> 'completed' then raise exception 'Una venta nueva debe estar completada' using errcode = '22023'; end if;
  if coalesce(d->>'method', '') not in ('cash', 'athmovil') then raise exception 'Método de pago no permitido' using errcode = '22023'; end if;

  created := (d->>'createdAt')::bigint;
  if created is null or created > (extract(epoch from now()) * 1000)::bigint + 300000 then
    raise exception 'Fecha de la venta inválida' using errcode = '22023';
  end if;

  -- El turno de caja tiene que ser de quien vende, en esta tienda, y la venta dentro de su horario.
  select (s.data->>'openedAt')::bigint opened, (s.data->>'closedAt')::bigint closed into sh
  from public.shifts s where s.id = d->>'shiftId' and s.user_id = new.user_id and s.store_id = new.store_id;
  if not found then raise exception 'La venta no tiene un turno de caja válido' using errcode = '42501'; end if;
  if created < sh.opened - 60000 or (sh.closed is not null and created > sh.closed + 60000) then
    raise exception 'La venta está fuera del turno de caja' using errcode = '42501';
  end if;

  -- Productos, cantidades y precios reales.
  if jsonb_typeof(d->'items') <> 'array' then raise exception 'La venta no tiene productos' using errcode = '22023'; end if;
  for it in select * from jsonb_array_elements(d->'items') loop
    n := n + 1;
    if coalesce(it->>'qty', '') !~ '^[0-9]+$' or coalesce(it->>'unitPrice', '') !~ '^[0-9]+$' then
      raise exception 'Cantidad o precio inválido' using errcode = '22023';
    end if;
    qty := (it->>'qty')::bigint; price := (it->>'unitPrice')::bigint;
    if qty < 1 or qty > 9999 then raise exception 'Cantidad inválida' using errcode = '22023'; end if;
    if not exists (select 1 from public.products p where p.id = it->>'productId' and p.store_id = new.store_id) then
      raise exception 'Producto que no es de esta tienda' using errcode = '42501';
    end if;
    if not private.value_known('price', it->>'productId', price) then
      raise exception 'El precio no coincide con el del inventario' using errcode = '42501';
    end if;
    sub := sub + qty * price;
  end loop;
  if n = 0 or n > 300 then raise exception 'Cantidad de productos inválida' using errcode = '22023'; end if;

  rate := (d->>'ivuRate')::numeric;
  if rate is null or not private.value_known('ivu', new.store_id, rate) then
    raise exception 'El IVU no coincide con el de la tienda' using errcode = '42501';
  end if;
  ivu := round(sub * rate);
  if (d->>'subtotal')::bigint is distinct from sub
     or abs(coalesce((d->>'ivu')::bigint, -999) - ivu) > 1
     or (d->>'total')::bigint is distinct from sub + (d->>'ivu')::bigint then
    raise exception 'Los totales de la venta no cuadran' using errcode = '42501';
  end if;

  if d->>'method' = 'cash' then
    if coalesce((d->>'tendered')::bigint, -1) < (d->>'total')::bigint
       or (d->>'change')::bigint is distinct from (d->>'tendered')::bigint - (d->>'total')::bigint then
      raise exception 'El efectivo recibido no cuadra' using errcode = '42501';
    end if;
  else
    ref := btrim(coalesce(d->>'paymentRef', ''));
    if ref !~ '^[A-Za-z0-9-]{6,40}$' then raise exception 'Número de referencia de ATH Móvil inválido' using errcode = '22023'; end if;
    if exists (select 1 from public.sales s where s.store_id = new.store_id and s.id <> new.id
               and s.data->>'method' = 'athmovil' and btrim(s.data->>'paymentRef') = ref and coalesce(s.data->>'status', '') <> 'voided') then
      raise exception 'Esa referencia de ATH Móvil ya se usó en otra venta' using errcode = '23505';
    end if;
  end if;

  if d->>'customerPhone' is not null and d->>'customerPhone' !~ '^[0-9]{10}$' then
    raise exception 'Teléfono del cliente inválido' using errcode = '22023';
  end if;
  if length(coalesce(d->>'customerName', '')) > 120 then raise exception 'Nombre del cliente muy largo' using errcode = '22023'; end if;
  return new;
end $$;

drop index if exists public.sales_ath_ref;
create index if not exists sales_ath_ref on public.sales (store_id, (btrim(data->>'paymentRef'))) where data->>'method' = 'athmovil';

create or replace function private.shift_totals(p_shift text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'cashSales', coalesce(sum((data->>'total')::bigint) filter (where data->>'method' = 'cash'), 0),
    'athSales',  coalesce(sum((data->>'total')::bigint) filter (where data->>'method' = 'athmovil'), 0),
    'cardSales', coalesce(sum((data->>'total')::bigint) filter (where data->>'method' = 'card'), 0),
    'salesCount', count(*))
  from public.sales where data->>'shiftId' = p_shift and coalesce(data->>'status', '') = 'completed'
$$;
revoke execute on function private.shift_totals(text) from public, anon, authenticated;
