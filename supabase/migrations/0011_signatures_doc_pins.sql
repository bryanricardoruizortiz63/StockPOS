-- Firma del administrador (solo la ven los administradores) y PIN de documentos por empleado.
do $$
declare t text;
begin
  foreach t in array array['signatures', 'doc_pins'] loop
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
    execute format('alter table public.%I enable row level security', t);
    execute format('drop trigger if exists touch on public.%I', t);
    execute format('create trigger touch before insert or update on public.%I for each row execute function public.touch_updated_at()', t);
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- Firma: cada admin guarda la suya (id = su usuario). Imagen PNG pequeña.
create or replace function public.signatures_check() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.id <> (select auth.uid())::text and current_user = 'authenticated' then
    raise exception 'Solo puedes guardar tu propia firma' using errcode = '42501';
  end if;
  if length(coalesce(new.data->>'image', '')) > 400000 then raise exception 'La imagen de la firma es demasiado grande' using errcode = '22023'; end if;
  new.user_id := new.id; new.kind := 'signature';
  new.data := new.data || jsonb_build_object('id', new.id, 'userId', new.id);
  return new;
end $$;
revoke execute on function public.signatures_check() from public, anon, authenticated;
drop trigger if exists check_signature on public.signatures;
create trigger check_signature before insert or update on public.signatures for each row execute function public.signatures_check();
create policy signatures_admin on public.signatures for all to authenticated
  using (private.admin_ok()) with check (private.admin_ok());

-- PIN de documentos (id = empleado). Lo ven el empleado y el admin; ambos pueden cambiarlo.
create or replace function public.doc_pins_check() returns trigger
language plpgsql set search_path = '' as $$
begin
  if coalesce(new.data->>'pin', '') !~ '^[0-9]{4,8}$' then raise exception 'El PIN debe tener de 4 a 8 números' using errcode = '22023'; end if;
  if tg_op = 'UPDATE' then new.id := old.id; end if;
  new.user_id := new.id; new.kind := 'pin';
  new.data := new.data || jsonb_build_object('id', new.id, 'employeeId', new.id, 'setBy', (select auth.uid())::text);
  return new;
end $$;
revoke execute on function public.doc_pins_check() from public, anon, authenticated;
drop trigger if exists check_doc_pin on public.doc_pins;
create trigger check_doc_pin before insert or update on public.doc_pins for each row execute function public.doc_pins_check();
create policy doc_pins_read on public.doc_pins for select to authenticated
  using (private.is_me(id) or private.admin_ok());
create policy doc_pins_write on public.doc_pins for insert to authenticated
  with check (private.is_me(id) or private.admin_ok());
create policy doc_pins_update on public.doc_pins for update to authenticated
  using (private.is_me(id) or private.admin_ok()) with check (private.is_me(id) or private.admin_ok());
