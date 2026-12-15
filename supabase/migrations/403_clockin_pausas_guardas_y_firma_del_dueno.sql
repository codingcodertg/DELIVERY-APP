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
-- OJO (comprobado 2026-12-15): las dos guardas vivas tienen search_path 'clockin, public' como UN solo nombre de esquema
-- y llaman auth_is_manager() sin esquema: con ese path no se encuentra (to_regproc = null) y, enganchadas tal cual,
-- TODA edición o borrado de una pausa por un usuario con sesión fallaría (también cerrar el almuerzo). Por eso se
-- recrean desde la definición viva con sólo dos cambios: search_path 'clockin', 'public' y clockin.auth_is_manager().

CREATE OR REPLACE FUNCTION clockin.enforce_exception_employee_write()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'clockin', 'public'
AS $function$
begin
  if auth.uid() is null then
    return new;
  end if;
  if clockin.auth_is_manager() then
    return new;
  end if;

  if old.returned_at is not null then
    raise exception 'This break is already recorded and cannot be changed.'
      using errcode = 'check_violation';
  end if;
  if new.returned_at is null then
    raise exception 'Employees can only end an open break.'
      using errcode = 'check_violation';
  end if;
  if new.employee_id   is distinct from old.employee_id
     or new.company_id   is distinct from old.company_id
     or new.time_entry_id is distinct from old.time_entry_id
     or new.type         is distinct from old.type
     or new.reason       is distinct from old.reason
     or new.left_at      is distinct from old.left_at
     or new.latitude     is distinct from old.latitude
     or new.longitude    is distinct from old.longitude
     or new.photo_path   is distinct from old.photo_path
     or new.resolved     is distinct from old.resolved
  then
    raise exception 'Employees cannot edit a recorded break. Ask your manager.'
      using errcode = 'check_violation';
  end if;

  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION clockin.block_employee_exception_delete()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'clockin', 'public'
AS $function$
begin
  if auth.uid() is not null and not clockin.auth_is_manager() then
    raise exception 'Employees cannot delete a recorded break. Ask your manager.'
      using errcode = 'check_violation';
  end if;
  return old;
end;
$function$;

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
insert into public.schema_migrations (name, checksum) values ('403_clockin_pausas_guardas_y_firma_del_dueno.sql', 'eaa037811ab3d8c9dec60b99c68380f1ab055f4a722f86522164bb0961dc70b1') on conflict (name) do nothing;
