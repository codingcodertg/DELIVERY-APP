-- ---------------------------------------------------------------------------
-- 394 · Limpieza diaria de driver_locations: fuera lo de más de 31 días (auditoría de caídas de Supabase, D-NEXT)
-- ---------------------------------------------------------------------------
-- POR QUÉ. driver_locations es la tabla que más se escribe (un punto cada ~5 s por chofer con turno) y está en
-- realtime. El 2026-12-10: 111.794 filas, 29 MB, la más vieja del 2026-10-30. La poda que existía (D-200) la llama la
-- app desde roll-schedules con 90 días; el dueño pidió bajarla a 30 y que la haga la base (pg_cron), como las otras
-- limpiezas (353, «purga-caches-de-google»).
--
-- 31 Y NO 30: «Reportes de choferes» y «Marcas contra GPS» piden hasta 31 días seguidos; con 31 el rango entero que
-- deja pedir la pantalla queda con su teléfono.
--
-- QUÉ SE PIERDE (léelo antes de aplicar). Quien lee driver_locations por fecha que el usuario elige:
--   · Puntualidad (src/app/api/puntualidad/route.ts): rango de hasta 62 días; las «millas por GPS» de los días de
--     más de 31 días salen sin teléfono. Las llegadas por GPS ya guardadas en el plan no se tocan.
--   · Reportes de choferes / Marcas contra GPS (src/lib/reportes-choferes/carga.ts): un día de hace más de 31 días
--     sale sin rastro del teléfono (el del camión, TrackSolid en truck_track_days, sigue).
--   · Track / Recorrido del día y Route plan actuals: lo mismo para una fecha vieja.
-- Si eso importa, cambiar '63 days' por '63 days' abajo (y en la comprobación) antes de aplicar.
--
-- La poda de la app (90 días, src/lib/driver-locations-prune.ts) se queda: con esto ya no encuentra nada que borrar.
-- Índice: driver_locations_time_idx (recorded_at desc) ya existe; el primer día borra ~10 días (~27 mil filas).
-- Hora: 9:50 UTC (3:50 a. m. en Texas), diez minutos después de la 353.
--
-- Sin begin/commit propios: quien aplica envuelve el fichero. Idempotente (unschedule si ya existe).
-- SIN APLICAR hasta que el dueño dé el OK.
--
-- Para deshacer: select cron.unschedule('limpia-gps-de-choferes');
--                delete from public.schema_migrations where name = '394_limpia_gps_de_choferes.sql';
-- (lo borrado no vuelve)
-- ---------------------------------------------------------------------------

do $$
begin
  if exists (select 1 from cron.job where jobname = 'limpia-gps-de-choferes') then
    perform cron.unschedule('limpia-gps-de-choferes');
  end if;
end $$;

select cron.schedule('limpia-gps-de-choferes', '50 9 * * *', $cron$
  delete from public.driver_locations where recorded_at < now() - interval '63 days';
$cron$);

do $$
begin
  if not exists (select 1 from cron.job where jobname = 'limpia-gps-de-choferes' and schedule = '50 9 * * *'
                   and command like '%driver_locations%63 days%') then
    raise exception 'La 394 no programó limpia-gps-de-choferes';
  end if;
end $$;
-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('394_limpia_gps_de_choferes.sql', '11f871633254c873374a1a9aa6ce505a5cf235c171b93291da27ee2c907c0dab') on conflict (name) do nothing;
