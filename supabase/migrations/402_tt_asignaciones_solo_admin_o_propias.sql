-- 402: auditoría de seguridad 2026-12-14, hallazgos MEDIOS 19 y 52.
-- ESCRITA, SIN APLICAR. Preparada el 2026-12-15 partiendo de la definición VIVA en producción (consulta de sólo lectura),
-- no del repo. Ver C:/CLAUDE/auditorias/2026-12-14/lote-base-de-datos.md.

set local lock_timeout = '5s';

-- VIVO: "tt assignments read" = (select has_timetracker_access()) -> cualquier empleado con Time Tracker leía la tarifa por
-- hora, horas extra y forma de pago de TODOS. La app ya pide sólo las suyas (employee_uid = me.id) salvo en reloadAdmin,
-- que sólo corre para el admin de Time Tracker. Después: admin de Time Tracker, o la fila propia.

drop policy if exists "tt assignments read" on timetracker.assignments;
create policy "tt assignments read" on timetracker.assignments
  for select to authenticated
  using ((select public.is_timetracker_admin()) or employee_uid = (select auth.uid()));

-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('402_tt_asignaciones_solo_admin_o_propias.sql', '34d890644dd6717c447d42ed4f1fa1b44af2844b8d760b6148dba669c36e53bf') on conflict (name) do nothing;
