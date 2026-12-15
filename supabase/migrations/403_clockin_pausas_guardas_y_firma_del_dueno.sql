-- 403: auditoría de seguridad 2026-12-14, hallazgos MEDIOS 20, 21 y 53.
-- ESCRITA, SIN APLICAR. Preparada el 2026-12-15 partiendo de la definición VIVA en producción (consulta de sólo lectura),
-- no del repo. Ver C:/CLAUDE/auditorias/2026-12-14/lote-base-de-datos.md.

set local lock_timeout = '5s';

-- 1) clockin.exceptions: las funciones guarda enforce_exception_employee_write() y block_employee_exception_delete()
--    EXISTEN en producción pero no hay ningún trigger que las use (pg_trigger, 2026-12-15). Se enganchan tal cual, sin
--    tocar las funciones. Efecto: un empleado (no gerente) sólo puede CERRAR su pausa abierta (returned_at y las columnas
--    returned_* de la foto/GPS, que es lo que hace endLeave) y no puede borrar pausas. Gerentes y servicio, igual que hoy.
-- 2) clockin.pay_period_signoffs: "pps_manage" (FOR ALL, auth_is_manager) dejaba a un gerente de tienda firmar o quitar la
--    firma del dueño. Se parte en: leer = gerente (como hoy); escribir = dueño (auth_is_owner), la misma regla que ya
--    aplica la app (reports.ts: "Only the owner can sign off"). timesheet_approvals NO se toca: aprobar la hoja semanal
--    sí es trabajo del gerente (reports.ts:45).
-- Roles {public}, como estaban.

drop trigger if exists exceptions_guard_employee on clockin.exceptions;
create trigger exceptions_guard_employee
  before update on clockin.exceptions
  for each row execute function clockin.enforce_exception_employee_write();

drop trigger if exists exceptions_block_employee_delete on clockin.exceptions;
create trigger exceptions_block_employee_delete
  before delete on clockin.exceptions
  for each row execute function clockin.block_employee_exception_delete();

drop policy if exists pps_manage on clockin.pay_period_signoffs;
create policy pps_read on clockin.pay_period_signoffs
  for select
  using ((company_id = (select clockin.auth_company_id())) and (select clockin.auth_is_manager()));
create policy pps_owner_write on clockin.pay_period_signoffs
  for all
  using ((company_id = (select clockin.auth_company_id())) and (select clockin.auth_is_owner()))
  with check ((company_id = (select clockin.auth_company_id())) and (select clockin.auth_is_owner()));

-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('403_clockin_pausas_guardas_y_firma_del_dueno.sql', '06dafe5ed3409382f3ff6ce4663ccbec66e84e3ff6b6fd8309f693f1e687abfe') on conflict (name) do nothing;
