-- ---------------------------------------------------------------------------
-- 395 · Realtime: fuera public.security_login_blocks de la publicación (auditoría de caídas de Supabase, D-NEXT)
-- ---------------------------------------------------------------------------
-- POR QUÉ. Cada tabla de supabase_realtime hace que el servidor de realtime decodifique sus cambios aunque nadie
-- escuche. El dueño pidió quitar las que nadie escucha en vivo. Revisado tabla por tabla con grep en src
-- (`postgres_changes`, 2026-12-10):
--   · security_login_blocks: NADIE la escucha (PanelDeSeguridad.tsx escucha security_devices,
--     security_device_users, security_policy y security_web_blocks — TABLAS_EN_VIVO). → SE QUITA.
--   · security_devices / security_device_users / security_policy / security_web_blocks: el panel de Seguridad las
--     escucha para refrescarse solo. → SE QUEDAN.
--   · timetracker.screenshots: la escucha el diario del Time Tracker (timetracker-data-provider.tsx, canal
--     timetracker-shots, filtrado al propio empleado). → SE QUEDA.
--   · timetracker.audit: la escucha el panel de admin del Time Tracker (INSERT). → SE QUEDA.
--   · driver_locations: la escucha el mapa en vivo (Track, Rutas, Almacén), solo mientras esa pantalla está abierta
--     (ubicaciones-de-choferes.tsx, contador de usos). → SE QUEDA.
-- Las demás de la publicación también tienen quien las escuche.
--
-- Sin begin/commit propios: quien aplica envuelve el fichero. Idempotente.
-- SIN APLICAR hasta que el dueño dé el OK.
--
-- Para deshacer: alter publication supabase_realtime add table public.security_login_blocks;
--                delete from public.schema_migrations where name = '395_realtime_sin_login_blocks.sql';
-- ---------------------------------------------------------------------------

do $$
begin
  if exists (select 1 from pg_publication_tables
              where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'security_login_blocks') then
    alter publication supabase_realtime drop table public.security_login_blocks;
  end if;
end $$;

do $$
begin
  if exists (select 1 from pg_publication_tables
              where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'security_login_blocks') then
    raise exception 'La 395 no quitó security_login_blocks de supabase_realtime';
  end if;
  -- Las que SÍ se escuchan siguen dentro.
  if (select count(*) from pg_publication_tables where pubname = 'supabase_realtime'
        and (schemaname, tablename) in (('public','driver_locations'), ('public','security_devices'),
          ('public','security_device_users'), ('public','security_policy'), ('public','security_web_blocks'),
          ('timetracker','screenshots'), ('timetracker','audit'))) <> 7 then
    raise exception 'La 395 encontró fuera de supabase_realtime una tabla que la app escucha';
  end if;
end $$;
-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('395_realtime_sin_login_blocks.sql', '49084494bfd6a440d213c424cbe80f554d9923d7b19856013481365d7b16e546') on conflict (name) do nothing;
