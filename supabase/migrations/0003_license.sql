-- Licencia: interruptor que controla el desarrollador (no el cliente).
-- status: 'trial' (vale hasta trial_ends_at), 'active' (pagada) o 'suspended' (bloqueada).
-- Se cambia desde el panel de Supabase (Table Editor › license) o con SQL; los usuarios de la app no pueden.
create table if not exists private.license (
  id int primary key default 1 check (id = 1),
  status text not null default 'trial' check (status in ('trial', 'active', 'suspended')),
  trial_ends_at timestamptz,
  message text,
  updated_at timestamptz not null default now()
);
insert into private.license (id, status, trial_ends_at)
  values (1, 'trial', now() + interval '14 days') on conflict (id) do nothing;
revoke all on private.license from public, anon, authenticated;

create or replace function private.license_ok() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select status = 'active' or (status = 'trial' and (trial_ends_at is null or now() < trial_ends_at))
                   from private.license where id = 1), false)
$$;

-- Estado visible para la app (para mostrar "La prueba terminó").
create or replace function public.license_status() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('ok', private.license_ok(), 'status', status, 'trialEndsAt', trial_ends_at, 'message', message)
  from private.license where id = 1
$$;
grant execute on function public.license_status() to anon, authenticated;

-- Todas las reglas de acceso pasan por estas funciones: sin licencia, nadie lee ni escribe.
create or replace function private.me_active() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.license_ok() and exists (select 1 from public.profiles where id = (select auth.uid())::text and not deleted
    and coalesce((data->>'active')::boolean, true))
$$;

create or replace function private.admin_ok() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.license_ok()
     and coalesce((select kind = 'admin' from private.me_profile()), false)
     and coalesce((select auth.jwt()->>'aal'), '') = 'aal2'
$$;

create or replace function private.in_my_store(s text) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.admin_ok()
      or (private.license_ok() and coalesce(s = any(array(select jsonb_array_elements_text((private.me_profile()).data->'storeIds'))), false))
$$;

-- Lecturas abiertas a todo usuario conectado: también dependen de la licencia.
drop policy if exists deductions_read on public.deductions;
create policy deductions_read on public.deductions for select to authenticated using (private.me_active());
drop policy if exists settings_read on public.settings;
create policy settings_read on public.settings for select to authenticated using (private.me_active());
drop policy if exists profiles_read on public.profiles;
create policy profiles_read on public.profiles for select to authenticated
  using ((id = (select auth.uid())::text and private.license_ok()) or private.admin_ok());
