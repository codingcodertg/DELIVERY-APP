-- 401: auditoría de seguridad 2026-12-14, hallazgos MEDIOS 15, 16 y 17 (escritura).
-- ESCRITA, SIN APLICAR. Preparada el 2026-12-15 partiendo de la definición VIVA en producción (consulta de sólo lectura),
-- no del repo. Ver C:/CLAUDE/auditorias/2026-12-14/lote-base-de-datos.md.

set local lock_timeout = '5s';

-- VIVO (2026-12-15): las tres tablas tenían una política FOR ALL «auth write ...» con sólo has_deliveries_access(),
-- así que cualquier usuario de Entregas (chofer, ventas, almacén) podía escribir o borrar filas de OTRO chofer.
--
-- Después:
--   driver_availability: escribe la oficina (admin, manager, logistics) o el chofer sobre SU driver_id.
--                        (Hoy ninguna pantalla escribe esta tabla; 0 filas en 90 días.)
--   driver_shifts:       el chofer abre/cierra SU turno (driver_id = auth.uid(), lo único que hace la app: ShiftClock y
--                        LocationTracker pasan me.id); la oficina, cualquiera. Borrar: sólo la oficina.
--   driver_incidents:    escribe sólo admin, manager, logistics (la pantalla de Rutas; 0 filas en 180 días).
--                        La LECTURA no cambia (la usan los KPI de choferes).
-- Los nombres y la forma (select fn()) siguen a la 083. Roles: authenticated, como estaban.

drop policy if exists "auth write driver_availability" on public.driver_availability;
create policy "auth write driver_availability" on public.driver_availability
  for all to authenticated
  using ((select public.has_deliveries_access())
         and ((select public.current_user_role()) in ('admin','manager','logistics') or driver_id = (select auth.uid())))
  with check ((select public.has_deliveries_access())
         and ((select public.current_user_role()) in ('admin','manager','logistics') or driver_id = (select auth.uid())));

drop policy if exists "auth write driver_shifts" on public.driver_shifts;
create policy "auth write driver_shifts" on public.driver_shifts
  for insert to authenticated
  with check ((select public.has_deliveries_access())
         and ((select public.current_user_role()) in ('admin','manager','logistics') or driver_id = (select auth.uid())));
create policy "auth update driver_shifts" on public.driver_shifts
  for update to authenticated
  using ((select public.has_deliveries_access())
         and ((select public.current_user_role()) in ('admin','manager','logistics') or driver_id = (select auth.uid())))
  with check ((select public.has_deliveries_access())
         and ((select public.current_user_role()) in ('admin','manager','logistics') or driver_id = (select auth.uid())));
create policy "auth delete driver_shifts" on public.driver_shifts
  for delete to authenticated
  using ((select public.has_deliveries_access())
         and (select public.current_user_role()) in ('admin','manager','logistics'));

drop policy if exists "auth write driver_incidents" on public.driver_incidents;
create policy "auth write driver_incidents" on public.driver_incidents
  for all to authenticated
  using ((select public.has_deliveries_access())
         and (select public.current_user_role()) in ('admin','manager','logistics'))
  with check ((select public.has_deliveries_access())
         and (select public.current_user_role()) in ('admin','manager','logistics'));

-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('401_rls_choferes_disponibilidad_turnos_incidentes.sql', 'c41cee8296a75eb24c6d631e17fd61a9761320aee28c5b7a9e255b0c8efec532') on conflict (name) do nothing;
