-- 466 — Notification Center para todos: la configuración de avisos solo la lee el admin. ESCRITA, SIN APLICAR.
--
-- El dueño (2026-12-28): que cada quien vea lo suyo en el Notification Center; quién recibe qué sigue siendo solo del admin.
-- Cambiarla ya era solo del admin (387). Leerla la podía cualquiera con sesión: desde aquí, solo el admin.
-- Quien la usa por dentro no lo nota: el trigger `avisos_config_filtra` y `avisa_al_telefono` son security definer, y el push
-- del servidor lee con la llave de servicio. La pantalla de Settings la lee con la sesión del admin.
--
-- ORDEN: después de publicar la web o antes, da igual. Sin datos nuevos; se puede repetir.
-- Para deshacer: volver a crear las dos políticas con using (true).

drop policy if exists avisos_config_lee on public.avisos_config;
create policy avisos_config_lee on public.avisos_config for select to authenticated using ((select public.is_admin()));

drop policy if exists avisos_config_celdas_lee on public.avisos_config_celdas;
create policy avisos_config_celdas_lee on public.avisos_config_celdas for select to authenticated using ((select public.is_admin()));

do $chk$
begin
  if not (select bool_and(relrowsecurity) from pg_class where oid in ('public.avisos_config'::regclass, 'public.avisos_config_celdas'::regclass)) then
    raise exception '466: falta RLS en la configuración de avisos';
  end if;
  if exists (select 1 from pg_policies where schemaname = 'public' and tablename in ('avisos_config', 'avisos_config_celdas') and coalesce(qual, with_check) not like '%is_admin%') then
    raise exception '466: hay otra política que abre la configuración de avisos';
  end if;
end $chk$;

notify pgrst, 'reload schema';
-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('466_config_de_avisos_solo_admin.sql', '0794f69f320f3384f882cc9dd327e8c66a7d84e5ec1880f35723b3b26ad21f90') on conflict (name) do nothing;
