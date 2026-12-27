-- =====================================================================================================================
-- 445 — Los teléfonos Android (device_tokens) se registran solo por la ruta del servidor. ESCRITA, SIN APLICAR.
--
-- ORDEN: se aplica DESPUÉS de publicar la web que registra por POST /api/push/app. Antes no: la web anterior escribe la tabla
-- desde el navegador y dejaría de registrar teléfonos, sin decir nada. La web nueva funciona igual antes y después.
--
-- Qué pasaba: el navegador hacía el upsert con la sesión de la persona. Cuando el teléfono era de otra, la política
-- «tokens update own» (049, 080) rechazaba el cambio y el teléfono seguía recibiendo los avisos de la persona anterior.
--
-- Qué hace: quita INSERT y UPDATE sobre public.device_tokens a las sesiones del navegador. Se quedan SELECT y DELETE de lo
-- propio (sus políticas no cambian) y todo lo del servidor (service_role). No borra ni cambia ninguna fila, no recrea ninguna
-- función y no toca roles. Se puede repetir.
--   · También a anon y a PUBLIC: anon tiene el permiso por los que Supabase da por defecto (sus políticas ya no le dejaban
--     escribir nada), y si PUBLIC lo tuviera, authenticated lo heredaría.
--
-- Para deshacer:  grant insert, update on public.device_tokens to authenticated;
-- =====================================================================================================================

revoke insert, update on public.device_tokens from public, anon, authenticated;

do $chk$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if has_any_column_privilege(r, 'public.device_tokens', 'insert') or has_any_column_privilege(r, 'public.device_tokens', 'update') then
      raise exception '445: % todavia puede escribir en device_tokens', r;
    end if;
  end loop;
  if not (has_table_privilege('authenticated', 'public.device_tokens', 'select') and has_table_privilege('authenticated', 'public.device_tokens', 'delete')) then
    raise exception '445: authenticated perdio la lectura o el borrado de lo suyo';
  end if;
  if not (has_table_privilege('service_role', 'public.device_tokens', 'select') and has_table_privilege('service_role', 'public.device_tokens', 'insert')
      and has_table_privilege('service_role', 'public.device_tokens', 'update') and has_table_privilege('service_role', 'public.device_tokens', 'delete')) then
    raise exception '445: el servidor no puede registrar telefonos';
  end if;
end $chk$;

notify pgrst, 'reload schema';
-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('445_telefonos_solo_por_la_ruta.sql', '54e8c61438cae4c567087b8c854b9a17470c6e8ecedd65a97c7d2521e1a6edb0') on conflict (name) do nothing;
