-- Endurecimiento de seguridad (auditoría de 12 puntos, dic 2026).
-- La app funciona sin internet y sube los registros después, así que el servidor
-- revisa cada venta, movimiento de inventario y cierre de turno en vez de confiar en el dispositivo.

-- ¿La llamada viene de la app con sesión de usuario? (no del servidor ni de una función interna)
create or replace function private.client_call() returns boolean
language sql stable set search_path = '' as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'role', '') = 'authenticated'
$$;
grant execute on function private.client_call() to authenticated;

-- ---------- Historial de precios e IVU (para validar ventas hechas sin internet) ----------
create table if not exists private.value_history (
  kind text not null,          -- 'price' (producto) o 'ivu' (tienda)
  ref_id text not null,
  value numeric not null,
  at timestamptz not null default now(),
  primary key (kind, ref_id, value)
);

-- ¿Ese precio o IVU existió alguna vez?
create or replace function private.value_known(p_kind text, p_ref text, p_value numeric) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.value_history where kind = p_kind and ref_id = p_ref and value = p_value)
$$;
revoke execute on function private.value_known(text, text, numeric) from public, anon, authenticated;

insert into private.value_history (kind, ref_id, value)
select 'price', id, (data->>'salePrice')::numeric from public.products where data ? 'salePrice'
on conflict do nothing;
insert into private.value_history (kind, ref_id, value)
select 'ivu', id, (data->>'ivuRate')::numeric from public.stores where data ? 'ivuRate'
on conflict do nothing;
-- La tasa de PR que usaron las ventas viejas antes de cambiar la tienda.
insert into private.value_history (kind, ref_id, value)
select distinct 'ivu', store_id, (data->>'ivuRate')::numeric from public.sales where data ? 'ivuRate'
on conflict do nothing;
insert into private.value_history (kind, ref_id, value)
select distinct 'price', it->>'productId', (it->>'unitPrice')::numeric
from public.sales s, jsonb_array_elements(s.data->'items') it
on conflict do nothing;

create or replace function public.record_value_history() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'products' and new.data ? 'salePrice' then
    insert into private.value_history (kind, ref_id, value) values ('price', new.id, (new.data->>'salePrice')::numeric) on conflict do nothing;
  elsif tg_table_name = 'stores' and new.data ? 'ivuRate' then
    insert into private.value_history (kind, ref_id, value) values ('ivu', new.id, (new.data->>'ivuRate')::numeric) on conflict do nothing;
  end if;
  return null;
end $$;
revoke execute on function public.record_value_history() from public, anon, authenticated;
drop trigger if exists value_history on public.products;
create trigger value_history after insert or update on public.products for each row execute function public.record_value_history();
drop trigger if exists value_history on public.stores;
create trigger value_history after insert or update on public.stores for each row execute function public.record_value_history();

-- ---------- Productos: el empleado no cambia precio, código ni descripción; fotos solo como imagen ----------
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
drop trigger if exists guard on public.products;
create trigger guard before insert or update on public.products for each row execute function public.products_guard();

-- ---------- Movimientos de inventario: el empleado solo puede SUMAR mercancía ----------
create or replace function public.stock_moves_check() returns trigger
language plpgsql security definer set search_path = '' as $$
declare d text := new.data->>'delta';
begin
  if d is null or d !~ '^-?[0-9]+$' or new.data->>'productId' is null then
    raise exception 'Movimiento de inventario inválido' using errcode = '22023';
  end if;
  if not exists (select 1 from public.products p where p.id = new.data->>'productId' and p.store_id = new.store_id) then
    raise exception 'El producto no es de esta tienda' using errcode = '42501';
  end if;
  if private.client_call() and not private.admin_ok() then
    if new.data->>'reason' not in ('initial', 'restock') or d::bigint not between 1 and 100000 then
      raise exception 'Solo el administrador puede sacar o ajustar inventario' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.stock_moves_check() from public, anon, authenticated;
drop trigger if exists check_move on public.stock_moves;
create trigger check_move before insert on public.stock_moves for each row execute function public.stock_moves_check();

-- ---------- Ventas: el servidor recalcula todo ----------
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
  if coalesce(d->>'method', '') not in ('cash', 'ath') then raise exception 'Método de pago no permitido' using errcode = '22023'; end if;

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
               and s.data->>'method' = 'ath' and btrim(s.data->>'paymentRef') = ref and coalesce(s.data->>'status', '') <> 'voided') then
      raise exception 'Esa referencia de ATH Móvil ya se usó en otra venta' using errcode = '23505';
    end if;
  end if;

  if d->>'customerPhone' is not null and d->>'customerPhone' !~ '^[0-9]{10}$' then
    raise exception 'Teléfono del cliente inválido' using errcode = '22023';
  end if;
  if length(coalesce(d->>'customerName', '')) > 120 then raise exception 'Nombre del cliente muy largo' using errcode = '22023'; end if;
  return new;
end $$;
revoke execute on function public.sales_check() from public, anon, authenticated;
drop trigger if exists check_sale on public.sales;
create trigger check_sale before insert on public.sales for each row execute function public.sales_check();
create index if not exists sales_ath_ref on public.sales (store_id, (btrim(data->>'paymentRef'))) where data->>'method' = 'ath';

-- ---------- Cierre de turno: los totales salen de las ventas guardadas en el servidor ----------
create or replace function private.shift_totals(p_shift text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'cashSales', coalesce(sum((data->>'total')::bigint) filter (where data->>'method' = 'cash'), 0),
    'athSales',  coalesce(sum((data->>'total')::bigint) filter (where data->>'method' = 'ath'), 0),
    'cardSales', coalesce(sum((data->>'total')::bigint) filter (where data->>'method' = 'card'), 0),
    'salesCount', count(*))
  from public.sales where data->>'shiftId' = p_shift and coalesce(data->>'status', '') = 'completed'
$$;
revoke execute on function private.shift_totals(text) from public, anon, authenticated;

create or replace function private.close_math(d jsonb, p_shift text) returns jsonb
language sql stable security definer set search_path = '' as $$
  with t as (select private.shift_totals(p_shift) t)
  select d || t.t || jsonb_build_object(
    'expectedCash', coalesce((d->>'openingCash')::bigint, 0) + (t.t->>'cashSales')::bigint,
    'difference', case when d ? 'countedCash' then (d->>'countedCash')::bigint - coalesce((d->>'openingCash')::bigint, 0) - (t.t->>'cashSales')::bigint end)
  from t
$$;
revoke execute on function private.close_math(jsonb, text) from public, anon, authenticated;

create or replace function public.shifts_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if private.client_call() and not private.admin_ok() then
    if tg_op = 'INSERT' then
      new.data := (new.data - 'reviewedByAdmin' - 'expectedCash' - 'difference')
        || jsonb_build_object('employeeId', new.user_id, 'storeId', new.store_id);
      if coalesce(new.data->>'openingCash', '') !~ '^[0-9]+$' then raise exception 'Fondo de caja inválido' using errcode = '22023'; end if;
    elsif old.data->>'closedAt' is not null then
      -- Turno cerrado: el empleado ya no lo cambia (se ignora en silencio para no trabar la sincronización).
      new.data := old.data || case when old.data->>'reportDocId' is null and new.data->>'reportDocId' is not null
                                   then jsonb_build_object('reportDocId', new.data->'reportDocId') else '{}'::jsonb end;
      new.user_id := old.user_id; new.store_id := old.store_id; new.deleted := old.deleted;
    else
      new.user_id := old.user_id; new.store_id := old.store_id; new.deleted := old.deleted;
      new.data := (new.data || jsonb_build_object(
        'id', old.data->'id', 'employeeId', old.data->'employeeId', 'storeId', old.data->'storeId',
        'openedAt', old.data->'openedAt', 'openingCash', old.data->'openingCash'))
        - 'reviewedByAdmin';
    end if;
    if new.data->>'closedAt' is not null and coalesce(new.data->>'countedCash', '') !~ '^[0-9]+$' then
      raise exception 'Falta el efectivo contado' using errcode = '22023';
    end if;
  end if;
  if new.data->>'closedAt' is not null then new.data := private.close_math(new.data, new.id); end if;
  return new;
end $$;
revoke execute on function public.shifts_guard() from public, anon, authenticated;
drop trigger if exists guard on public.shifts;
create trigger guard before insert or update on public.shifts for each row execute function public.shifts_guard();

-- Una venta que llega después del cierre (sin internet) actualiza los totales del turno.
create or replace function public.sales_refresh_shift() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.shifts s set data = private.close_math(s.data, s.id)
  where s.id = new.data->>'shiftId' and s.data->>'closedAt' is not null;
  return null;
end $$;
revoke execute on function public.sales_refresh_shift() from public, anon, authenticated;
drop trigger if exists refresh_shift on public.sales;
create trigger refresh_shift after insert or update on public.sales for each row execute function public.sales_refresh_shift();

-- ---------- Pagos: nadie borra el registro de cobros ----------
drop policy if exists payments_all on public.payments;
create policy payments_read on public.payments for select to authenticated using (private.in_my_store(store_id));
create policy payments_insert on public.payments for insert to authenticated with check (private.me_active() and private.in_my_store(store_id));
create policy payments_update on public.payments for update to authenticated using (private.in_my_store(store_id)) with check (private.in_my_store(store_id));

-- ---------- Avisos: solo enlaces internos y el empleado no le escribe a otros empleados ----------
create or replace function public.notices_check() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.data->>'link' is not null and new.data->>'link' !~ '^/[A-Za-z0-9]' then
    raise exception 'Enlace de aviso no permitido' using errcode = '22023';
  end if;
  if length(coalesce(new.data->>'title', '')) > 200 or length(coalesce(new.data->>'body', '')) > 2000 then
    raise exception 'Aviso demasiado largo' using errcode = '22023';
  end if;
  if tg_op = 'INSERT' and private.client_call() and not private.admin_ok()
     and coalesce(new.kind, '') <> 'admin' and new.user_id is distinct from (select auth.uid())::text then
    raise exception 'No puedes enviar avisos a otros empleados' using errcode = '42501';
  end if;
  return new;
end $$;
revoke execute on function public.notices_check() from public, anon, authenticated;
drop trigger if exists check_notice on public.notices;
create trigger check_notice before insert or update on public.notices for each row execute function public.notices_check();

-- ---------- Excusas de tiempo libre: la foto tiene que ser una imagen ----------
create or replace function public.time_off_photo_check() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.data->>'photo' is not null and new.data->>'photo' !~ '^data:image/(png|jpeg|webp|gif);base64,' then
    raise exception 'La foto de la excusa no es válida' using errcode = '22023';
  end if;
  return new;
end $$;
revoke execute on function public.time_off_photo_check() from public, anon, authenticated;
drop trigger if exists check_photo on public.time_off;
create trigger check_photo before insert or update on public.time_off for each row execute function public.time_off_photo_check();
