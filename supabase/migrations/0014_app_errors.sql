-- Registro de errores para el dueño de la app (el proveedor), no para las tiendas.
-- Las tablas viven en el esquema private: la app solo puede ESCRIBIR por medio de log_app_error()
-- y nadie de la app puede leerlas. Se ven en el panel de Supabase (Table Editor › schema private ›
-- errores / app_errors), igual que el interruptor de la licencia.
-- Nunca se guardan nombres, correos, teléfonos, montos ni llaves: el servidor los borra del texto.

create table if not exists private.app_errors (
  id bigint generated always as identity primary key,
  fingerprint text not null,
  app_version text not null default '',
  source text not null,              -- 'app' o 'servidor'
  kind text not null,                -- error, promesa, pantalla, sync, servidor
  message text not null,
  detail text,                       -- pila de llamadas (sin direcciones con parámetros)
  route text,                        -- pantalla, con los ids cambiados por :id
  browser text,
  role text,                         -- admin, employee o sin sesión
  store_id text,
  users text[] not null default '{}', -- ids de quienes lo vieron (máximo 50), sin nombres
  count integer not null default 1,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  resolved boolean not null default false,
  note text,
  unique (fingerprint, app_version)
);
create index if not exists app_errors_last_seen on private.app_errors (last_seen desc);
revoke all on private.app_errors from public, anon, authenticated;

-- Límite de envíos para que nadie llene la tabla.
create table if not exists private.app_error_rate (
  who text primary key,
  window_start timestamptz not null,
  n integer not null
);
revoke all on private.app_error_rate from public, anon, authenticated;

-- Quita datos personales o secretos de un texto.
create or replace function private.scrub(t text) returns text
language sql immutable set search_path = '' as $$
  select regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
    coalesce(t, ''),
    '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}', '[correo]', 'g'),
    'eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+', '[token]', 'g'),
    '(sb_[a-z]+_|sk_|pk_|re_)[A-Za-z0-9_-]{8,}', '[llave]', 'g'),
    '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}', ':id', 'g'),
    '(https?://[^\s?#)]*)[?#][^\s)]*', '\1', 'g'),
    '\$?\d[\d,. -]{5,}\d', '[número]', 'g')
$$;

create or replace function public.log_app_error(p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  is_server boolean := coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'role', '') = 'service_role';
  uid text := (select auth.uid())::text;
  v_who text := case when is_server then 'servidor' else coalesce(uid, 'anon') end;
  cap integer := case when is_server then 300 when uid is null then 60 else 30 end;
  v_n integer;
  prof public.profiles;
  v_kind text := left(coalesce(nullif(p->>'kind', ''), 'error'), 20);
  v_msg text := left(private.scrub(p->>'message'), 500);
  v_detail text := nullif(left(private.scrub(p->>'stack'), 4000), '');
  v_route text := left(private.scrub(regexp_replace(coalesce(p->>'route', ''), '[?#].*$', '')), 120);
  v_ver text := left(regexp_replace(coalesce(p->>'version', ''), '[^A-Za-z0-9._-]', '', 'g'), 40);
  v_browser text := left(regexp_replace(coalesce(p->>'browser', ''), '[^A-Za-z0-9 ._/()-]', '', 'g'), 80);
  v_store text := p->>'storeId';
  v_role text;
  fp text;
begin
  if v_msg = '' then return; end if;

  -- Límite: 30 por usuario, 60 entre todos los que no han entrado, cada 10 minutos.
  insert into private.app_error_rate as r (who, window_start, n) values (v_who, now(), 1)
  on conflict (who) do update set
    n = case when r.window_start < now() - interval '10 minutes' then 1 else r.n + 1 end,
    window_start = case when r.window_start < now() - interval '10 minutes' then now() else r.window_start end
  returning r.n into v_n;
  if v_n > cap then return; end if;

  -- El rol y la tienda los decide el servidor, no lo que diga el teléfono.
  if uid is not null then
    select * into prof from private.me_profile();
    v_role := prof.kind;
    if v_store is not null and not (
         (prof.kind = 'admin' and exists (select 1 from public.stores s where s.id = v_store))
      or coalesce(v_store = any(array(select jsonb_array_elements_text(prof.data->'storeIds'))), false)) then
      v_store := null;
    end if;
  else
    v_role := case when is_server then null else 'sin sesión' end;
    v_store := null;
  end if;

  -- Mismo error = misma huella (sin números), para agruparlo y contar las veces.
  fp := md5(v_kind || '|' || regexp_replace(v_msg, '\d+', 'N', 'g') || '|' ||
            regexp_replace(coalesce(split_part(v_detail, E'\n', 2), ''), '\d+', 'N', 'g'));

  -- Tope de filas: si hay demasiados errores distintos, solo se suman a los conocidos.
  -- Sin sesión, a lo más 500 errores distintos, para que nadie de afuera llene el registro.
  if not exists (select 1 from private.app_errors where fingerprint = fp and app_version = v_ver)
     and ((select count(*) from private.app_errors) >= 5000
          or (uid is null and not is_server
              and (select count(*) from private.app_errors where role = 'sin sesión') >= 500)) then
    return;
  end if;

  insert into private.app_errors as e
    (fingerprint, app_version, source, kind, message, detail, route, browser, role, store_id, users)
  values (fp, v_ver, case when is_server then 'servidor' else 'app' end, v_kind, v_msg, v_detail,
          nullif(v_route, ''), nullif(v_browser, ''), v_role, v_store,
          case when uid is null then '{}'::text[] else array[uid] end)
  on conflict (fingerprint, app_version) do update set
    count = least(e.count + 1, 1000000000),
    last_seen = now(),
    resolved = false,                -- si vuelve a pasar, se reabre
    route = coalesce(excluded.route, e.route),
    browser = coalesce(excluded.browser, e.browser),
    role = coalesce(excluded.role, e.role),
    store_id = coalesce(excluded.store_id, e.store_id),
    users = case when uid is null or uid = any(e.users) or cardinality(e.users) >= 50 then e.users
                 else e.users || uid end;

  -- Limpieza ocasional: errores de hace más de 90 días.
  if random() < 0.02 then
    delete from private.app_errors where last_seen < now() - interval '90 days';
    delete from private.app_error_rate where window_start < now() - interval '1 day';
  end if;
end $$;
revoke all on function public.log_app_error(jsonb) from public;
grant execute on function public.log_app_error(jsonb) to anon, authenticated, service_role;

-- Vista para leer en el panel: lo más reciente primero, con el nombre de la tienda.
create or replace view private.errores as
select e.id,
       e.last_seen as ultima_vez,
       e.count as veces,
       cardinality(e.users) as personas,
       e.resolved as resuelto,
       e.source as origen,
       e.kind as tipo,
       e.message as mensaje,
       e.route as pantalla,
       e.role as rol,
       s.data->>'name' as tienda,
       e.browser as navegador,
       e.app_version as version,
       e.first_seen as primera_vez,
       e.detail as detalle,
       e.note as nota
from private.app_errors e
left join public.stores s on s.id = e.store_id
order by e.resolved, e.last_seen desc;
revoke all on private.errores from public, anon, authenticated;
