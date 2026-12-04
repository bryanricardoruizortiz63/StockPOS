-- Cada usuario puede guardar sus propias preferencias (formato de hora) en su perfil.
-- Solo eso: si no es un admin verificado, el servidor conserva todo lo demás del perfil tal cual.
create policy profiles_self_update on public.profiles for update to authenticated
  using (id = (select auth.uid())::text and private.me_active())
  with check (id = (select auth.uid())::text);

create or replace function public.profiles_self_limit() returns trigger
language plpgsql set search_path = '' as $$
begin
  -- Solo aplica a llamadas de usuarios de la app (no a funciones del servidor ni al SQL del dueño).
  if current_user = 'authenticated' and not private.admin_ok() then
    new.data := old.data || jsonb_build_object('prefs', coalesce(new.data->'prefs', old.data->'prefs', '{}'::jsonb));
    new.kind := old.kind;
    new.deleted := old.deleted;
    new.store_id := old.store_id;
    new.user_id := old.user_id;
  end if;
  return new;
end $$;
revoke execute on function public.profiles_self_limit() from public, anon, authenticated;
drop trigger if exists self_limit on public.profiles;
create trigger self_limit before update on public.profiles
  for each row execute function public.profiles_self_limit();
