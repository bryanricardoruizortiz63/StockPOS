-- La firma del patrono sale impresa en los talonarios y certificaciones de cada empleado, así que
-- cualquier usuario con perfil activo puede LEERLA (para pintar documentos emitidos antes de que
-- el admin guardara su firma). Escribirla sigue siendo solo del admin, y solo la suya.
-- Solo los administradores pueden crear filas aquí (política signatures_admin + trigger), así
-- que toda fila es la firma de un admin.
drop policy if exists signatures_read on public.signatures;
create policy signatures_read on public.signatures for select to authenticated
  using (not deleted and (select (private.me_profile()).id) is not null);
